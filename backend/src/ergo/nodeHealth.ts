import { NODE_URL } from './nodeClient.js'
import { EXPLORER_URL } from './explorerClient.js'

// One place that decides whether the local node can be trusted, used both
// for node-first/Explorer-fallback routing (fallbackClient.ts) and for the
// public /api/status page.
//
// The hard case is a node that answers every request but has stopped
// advancing — found 2026-12-03: a LevelDB checksum error made it stop
// applying blocks for ~9h while /info and the index both looked fine.
// The node's own numbers can't be trusted to reveal that (its headers and
// peer heights can freeze along with it, e.g. if it loses its peers), so
// two independent checks back them up:
//   1. the public Explorer's chain height, a source outside our machine;
//   2. wall-clock time since our height last rose. Ergo targets one block
//      every 2 minutes, so 30 minutes without one is ~e^-15 odds for a
//      healthy node — used when the Explorer is unreachable.
export type NodeState = 'ok' | 'indexing' | 'syncing' | 'stalled' | 'down'

export interface NodeHealth {
  state: NodeState
  reason: string
  checkedAt: number
  fullHeight: number | null
  headersHeight: number | null
  indexedHeight: number | null
  // Best height known from outside our node's own chain state: the max of
  // its headers height, its peers' heights and the public Explorer's.
  networkHeight: number | null
  explorerHeight: number | null
  peersCount: number | null
  // When fullHeight last rose (ms epoch) — null until it has been seen once.
  lastBlockSeenAt: number | null
}

export const MAX_LAG_BLOCKS = 5
// Behind the network and no progress of any kind (headers, blocks, index)
// for this long: stuck, not syncing.
export const SYNC_STALL_MS = 10 * 60_000
// At the network's height by the node's own account, but fullHeight
// unchanged this long and no Explorer to compare against.
export const NO_NEW_BLOCK_MS = 30 * 60_000
const HEALTH_TTL_MS = 30_000
const TIMEOUT_MS = 5_000

// Resolves `fallback` after `ms` if `p` hasn't settled by then.
function withDeadline<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms)
  })
  return Promise.race([p, deadline]).finally(() => clearTimeout(timer))
}

// The abort signal alone is not enough: on 2026-12-05 one probe fetch hung
// for 3.5 days despite AbortSignal.timeout, and because every caller shares
// the in-flight probe, /api/status and every node-or-Explorer read hung
// with it. A plain timer race guarantees each request gives up.
async function getJson<T>(url: string): Promise<T | null> {
  const ctrl = new AbortController()
  const run = (async () => {
    try {
      const res = await fetch(url, { signal: ctrl.signal })
      return res.ok ? ((await res.json()) as T) : null
    } catch {
      return null
    }
  })()
  const out = await withDeadline(run, TIMEOUT_MS, null)
  ctrl.abort()
  return out
}

export interface NodeInfo {
  fullHeight: number | null
  headersHeight: number | null
  maxPeerHeight: number | null
  peersCount: number | null
}

let lastFullHeight: number | null = null
let lastBlockSeenAt: number | null = null
let lastProgressKey = ''
let lastProgressAt = Date.now()

async function probe(): Promise<NodeHealth> {
  const now = Date.now()
  const [info, idx, explorer] = await Promise.all([
    getJson<NodeInfo>(`${NODE_URL}/info`),
    getJson<{ indexedHeight: number }>(`${NODE_URL}/blockchain/indexedHeight`),
    getJson<{ height: number }>(`${EXPLORER_URL}/api/v1/networkState`),
  ])
  const explorerHeight = typeof explorer?.height === 'number' ? explorer.height : null
  const base = {
    checkedAt: now,
    fullHeight: info?.fullHeight ?? null,
    headersHeight: info?.headersHeight ?? null,
    indexedHeight: idx?.indexedHeight ?? null,
    explorerHeight,
    peersCount: info?.peersCount ?? null,
  }

  if (!info) {
    return { ...base, state: 'down', reason: 'Node not responding', networkHeight: explorerHeight, lastBlockSeenAt }
  }

  const full = info.fullHeight
  if (full != null && full !== lastFullHeight) {
    if (lastFullHeight != null && full > lastFullHeight) lastBlockSeenAt = now
    lastFullHeight = full
    lastBlockSeenAt ??= now
  }
  // Headers only count as progress before the first full block: the
  // 2026-12-03 stall kept syncing headers while fullHeight sat still, and
  // counting them would have read as "syncing" forever.
  const progressKey = full == null ? `h:${info.headersHeight}` : `f:${full}`
  if (progressKey !== lastProgressKey) {
    lastProgressKey = progressKey
    lastProgressAt = now
  }

  return {
    ...base,
    ...classifyNode({
      info,
      indexedHeight: idx?.indexedHeight ?? null,
      explorerHeight,
      now,
      lastProgressAt,
      lastBlockSeenAt,
    }),
    lastBlockSeenAt,
  }
}

export interface ClassifyInput {
  info: NodeInfo
  indexedHeight: number | null
  explorerHeight: number | null
  now: number
  // When any of headers/full/indexed height last changed.
  lastProgressAt: number
  // When fullHeight last rose.
  lastBlockSeenAt: number | null
}

// Pure — see the file header for the rules.
export function classifyNode(i: ClassifyInput): { state: NodeState; reason: string; networkHeight: number | null } {
  const full = i.info.fullHeight
  const networkHeight = Math.max(i.info.headersHeight ?? 0, i.info.maxPeerHeight ?? 0, i.explorerHeight ?? 0) || null
  const behind = full == null ? Infinity : (networkHeight ?? full) - full
  const out = (state: NodeState, reason: string) => ({ state, reason, networkHeight })

  if (behind > MAX_LAG_BLOCKS) {
    if (i.now - i.lastProgressAt > SYNC_STALL_MS) {
      return out('stalled', `Stuck ${full == null ? '' : `${behind} blocks `}behind the network`)
    }
    return out(
      'syncing',
      full == null
        ? `Downloading headers (${i.info.headersHeight ?? 0} / ${networkHeight ?? '?'})`
        : `Syncing — ${behind} blocks behind`,
    )
  }
  if (i.explorerHeight == null && i.lastBlockSeenAt != null && i.now - i.lastBlockSeenAt > NO_NEW_BLOCK_MS) {
    return out('stalled', `No new block for ${Math.round((i.now - i.lastBlockSeenAt) / 60_000)} min`)
  }
  if (i.indexedHeight == null || full! - i.indexedHeight > MAX_LAG_BLOCKS) {
    return out('indexing', i.indexedHeight == null ? 'Index unavailable' : `Index ${full! - i.indexedHeight} blocks behind`)
  }
  return out('ok', 'In sync')
}

let current: NodeHealth | null = null
let inFlight: Promise<NodeHealth> | null = null
let onChange: ((prev: NodeHealth | null, next: NodeHealth) => void) | null = null

export function onNodeHealthChange(fn: (prev: NodeHealth | null, next: NodeHealth) => void): void {
  onChange = fn
}

// Shared by every concurrent caller: hundreds of node reads can be in
// flight at once, and without this each one ran its own probe the moment
// the cached result expired.
export function getNodeHealth(): Promise<NodeHealth> {
  if (current && Date.now() - current.checkedAt < HEALTH_TTL_MS) return Promise.resolve(current)
  // Belt and braces: even if probe() itself never settles, callers get an
  // answer and the next call starts a fresh probe.
  inFlight ??= withDeadline(probe(), TIMEOUT_MS * 2, null)
    .then((result) => {
      const next: NodeHealth = result ?? {
        ...(current ?? { fullHeight: null, headersHeight: null, indexedHeight: null, networkHeight: null, explorerHeight: null, peersCount: null }),
        state: 'down',
        reason: 'Health check timed out',
        checkedAt: Date.now(),
        lastBlockSeenAt,
      }
      const prev = current
      current = next
      if (prev?.state !== next.state) onChange?.(prev, next)
      return next
    })
    .finally(() => (inFlight = null))
  return inFlight
}
