// Real, current hashrate per mining pool — the second "Chain Metrics"
// (see prices/ergHolders.ts for the first). The block header itself
// carries the miner's public key (powSolutions.pk) directly — no
// transaction parsing needed, unlike most of what else this project reads
// off-chain. Converted to a P2PK address with the same ergoTreeToAddress
// used everywhere else, then matched against data/poolLabels.ts's
// manually-verified address→pool-name list; an unmatched address shows
// up as "Unknown" with its address rather than a guessed name.
//
// Only a rolling recent window is kept (block_miners is pruned after
// every sync) — unlike ergHolders.ts's genesis-to-now replay, "current
// hashrate" only needs a recent sample, and re-deriving it from scratch
// every poll would mean re-fetching the same old blocks forever for no
// reason.
import {
  recordBlockMiner,
  getMaxMinerHeight,
  pruneBlockMinersBefore,
  getBlockMinerCounts,
  touchMinerAddress,
  getMinerFirstSeenHeights,
  getRecentHeightsForAddress,
  getWindowNetworkHashrateHs,
  getHeightsMissingDifficulty,
} from '../db/blockMiners.js'
import { ergoTreeToAddress } from '../ergo/address.js'
import { NODE_URL } from '../ergo/nodeClient.js'
import { nodeIndexHealthy } from '../ergo/fallbackClient.js'
import { EXPLORER_URL } from '../ergo/explorerClient.js'
import { POOL_LABELS } from '../data/poolLabels.js'

const REQUEST_TIMEOUT_MS = 10_000
const CONCURRENCY = 8
// A new block lands every ~2min on average — checking every minute picks
// it up quickly without hammering the node for nothing in between.
const LIVE_POLL_MS = 60_000
// ~24h at Ergo's ~2min average block time. Long enough that a mid-size
// pool's share isn't swamped by short-term luck variance, short enough
// that this reflects *current* hashrate, not months-old history.
export const WINDOW_BLOCKS = 720

const poolNameByAddress = new Map(POOL_LABELS.map((p) => [p.address, p.name]))

async function fetchJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    if (!res.ok) return null
    return (await res.json()) as T
  } catch {
    return null
  }
}

interface HeaderFields {
  powSolutions?: { pk: string }
  timestamp: number
  // The node reports difficulty as a numeric string, Explorer as a number.
  difficulty: string | number
}

// Node-first, public Explorer fallback when the node is down or its chain
// has stalled (see fallbackClient.ts's isChainCurrent) — Explorer serves
// the same header, pk included, so attribution is identical either way.
async function fetchBlockMiner(
  height: number,
  useNode: boolean,
): Promise<{ height: number; address: string; timestamp: number; difficulty: number } | null> {
  let header: HeaderFields | null | undefined
  if (useNode) {
    const ids = await fetchJson<string[]>(`${NODE_URL}/blocks/at/${height}`)
    if (!ids || ids.length === 0) return null
    header = await fetchJson<HeaderFields>(`${NODE_URL}/blocks/${ids[0]}/header`)
  } else {
    const ids = await fetchJson<string[]>(`${EXPLORER_URL}/api/v0/blocks/at/${height}`)
    if (!ids || ids.length === 0) return null
    header = (await fetchJson<{ block: { header: HeaderFields } }>(`${EXPLORER_URL}/api/v1/blocks/${ids[0]}`))?.block.header
  }
  const pk = header?.powSolutions?.pk
  if (!pk || !header) return null
  return {
    height,
    address: ergoTreeToAddress('0008cd' + pk, 1),
    timestamp: header.timestamp,
    difficulty: Number(header.difficulty),
  }
}

async function getChainTipHeight(useNode: boolean): Promise<number | null> {
  if (useNode) {
    const info = await fetchJson<{ fullHeight: number }>(`${NODE_URL}/info`)
    return info?.fullHeight ?? null
  }
  const state = await fetchJson<{ height: number }>(`${EXPLORER_URL}/api/v1/networkState`)
  return state?.height ?? null
}

let lastCheckedAt: number | null = null
let lastTipHeight: number | null = null

export function getPoolHashrateLastCheckedAt(): number | null {
  return lastCheckedAt
}

export function getPoolHashrateTipHeight(): number | null {
  return lastTipHeight
}

let running = false

// Idempotent and resumable, same shape as ergHolders.ts's sync — picks up
// from wherever block_miners' highest recorded height left off, or jumps
// straight to tip - WINDOW_BLOCKS on a first-ever run instead of walking
// from genesis (there's no reason to: anything older falls outside the
// window and gets pruned immediately anyway).
export async function runPoolHashrateSync(): Promise<void> {
  if (running) return
  running = true
  try {
    const useNode = await nodeIndexHealthy()
    const fetchMiner = (h: number) => fetchBlockMiner(h, useNode)
    const tip = await getChainTipHeight(useNode)
    if (tip == null) return
    lastCheckedAt = Date.now()
    lastTipHeight = tip

    // One-time backfill for rows written before the difficulty column
    // existed — see its migration comment in db/database.ts. Harmless to
    // run every cycle: once every row has a difficulty, this is empty.
    const missing = getHeightsMissingDifficulty()
    for (let i = 0; i < missing.length; i += CONCURRENCY) {
      const results = await Promise.all(missing.slice(i, i + CONCURRENCY).map(fetchMiner))
      for (const r of results) {
        if (r) recordBlockMiner(r.height, r.address, r.timestamp, r.difficulty)
      }
    }

    const lastHeight = getMaxMinerHeight()
    const startHeight = lastHeight != null ? lastHeight + 1 : Math.max(1, tip - WINDOW_BLOCKS)
    for (let height = startHeight; height <= tip; ) {
      const batchHeights = Array.from({ length: CONCURRENCY }, (_, i) => height + i).filter((h) => h <= tip)
      const results = await Promise.all(batchHeights.map(fetchMiner))
      for (const r of results) {
        if (r) {
          recordBlockMiner(r.height, r.address, r.timestamp, r.difficulty)
          touchMinerAddress(r.address, r.height)
        }
      }
      height += batchHeights.length
    }

    pruneBlockMinersBefore(tip - WINDOW_BLOCKS)
    warnOnNewUnidentifiedPools(tip)
  } finally {
    running = false
  }
}

// Logged once per address per process lifetime (not every 60s sync) so a
// real new pool doesn't get buried in noise — this is the "surface it"
// half of the unidentified-pool signal; data/poolLabels.ts is the manual
// half, see getUnidentifiedPools below for what a human needs to act on it.
const warnedAddresses = new Set<string>()

function warnOnNewUnidentifiedPools(tip: number): void {
  for (const p of getUnidentifiedPools(tip)) {
    if (warnedAddresses.has(p.address)) continue
    warnedAddresses.add(p.address)
    console.warn(
      `[pool-hashrate] unidentified miner ${p.address} — ${p.blocks} blocks (${(p.blockShare * 100).toFixed(1)}%)` +
        (p.isNew ? ', first seen recently' : '') +
        ` — recent heights: ${p.recentHeights.join(', ')}`,
    )
  }
}

export async function poolHashrateSyncLoop(): Promise<void> {
  for (;;) {
    try {
      await runPoolHashrateSync()
    } catch (err) {
      console.error('pool hashrate sync failed — retrying next cycle', err)
    }
    await new Promise((resolve) => setTimeout(resolve, LIVE_POLL_MS))
  }
}

export interface PoolRanking {
  name: string | null
  address: string
  blocks: number
  blockShare: number
  hashrateHs: number | null
}

// Deliberately NOT the instantaneous tip-difficulty figure from
// prices/nodeStats.ts (used for the header's own "Network Hashrate" and
// still returned alongside this ranking for that display) — blockShare
// is itself averaged over the whole retained window, so multiplying it
// by an instant-in-time rate is inconsistent by however far the chain's
// pace has drifted from target since the last retarget. Using the
// window's own realized rate (block_miners' difficulty column) keeps
// every row's hashrateHs internally consistent with the share it's
// derived from, and means Σ hashrateHs across every row equals this
// figure, by construction.
export function getPoolRanking(limit = 10): PoolRanking[] {
  const counts = getBlockMinerCounts()
  const total = counts.reduce((s, c) => s + c.count, 0)
  const networkHashrateHs = getWindowNetworkHashrateHs()
  const rows: PoolRanking[] = counts.map((c) => {
    const blockShare = total > 0 ? c.count / total : 0
    return {
      name: poolNameByAddress.get(c.address) ?? null,
      address: c.address,
      blocks: c.count,
      blockShare,
      hashrateHs: networkHashrateHs != null ? blockShare * networkHashrateHs : null,
    }
  })
  rows.sort((a, b) => b.blocks - a.blocks)
  return rows.slice(0, limit)
}

// A pool only needs manual identification (data/poolLabels.ts or
// data/poolApis.ts) once it's clearly a real, sustained operation rather
// than luck — 15 of the last 720 blocks (~2% of the network) over ~24h
// can't be explained by variance the way 1-2 blocks can. Below that, an
// address is far more likely a solo miner or one participant of a
// decentralized pool like Lithos (see its own entry in poolApis.ts),
// where many addresses each find a handful of blocks and none of them
// individually represents a "pool" worth naming.
const UNIDENTIFIED_BLOCK_THRESHOLD = 15
// ~7 days at Ergo's ~2min average block time — how recently an address
// must have *first* appeared to count as "new" rather than just "still
// unidentified".
const NEW_ADDRESS_WINDOW_BLOCKS = 5040

export interface UnidentifiedPool {
  address: string
  blocks: number
  blockShare: number
  firstSeenHeight: number | null
  isNew: boolean
  recentHeights: number[]
}

// Surfaces exactly what a human (or an AI assistant) needs to go find and
// name a pool the same way every entry in poolLabels.ts was confirmed:
// the address, its real share, and a handful of real heights to cross-
// reference against that pool's own publicly reported blocks. Nothing
// here guesses a name — see the research behind this feature for why
// that's deliberately left as the one manual step.
export function getUnidentifiedPools(tipHeight: number): UnidentifiedPool[] {
  const counts = getBlockMinerCounts()
  const total = counts.reduce((s, c) => s + c.count, 0)
  const firstSeen = getMinerFirstSeenHeights()
  return counts
    .filter((c) => c.count >= UNIDENTIFIED_BLOCK_THRESHOLD && !poolNameByAddress.has(c.address))
    .map((c) => {
      const firstSeenHeight = firstSeen.get(c.address) ?? null
      return {
        address: c.address,
        blocks: c.count,
        blockShare: total > 0 ? c.count / total : 0,
        firstSeenHeight,
        isNew: firstSeenHeight != null && tipHeight - firstSeenHeight <= NEW_ADDRESS_WINDOW_BLOCKS,
        recentHeights: getRecentHeightsForAddress(c.address, 5),
      }
    })
    .sort((a, b) => b.blocks - a.blocks)
}
