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
} from '../db/blockMiners.js'
import { ergoTreeToAddress } from '../ergo/address.js'
import { NODE_URL } from '../ergo/nodeClient.js'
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

async function fetchBlockMiner(height: number): Promise<{ height: number; address: string; timestamp: number } | null> {
  const ids = await fetchJson<string[]>(`${NODE_URL}/blocks/at/${height}`)
  if (!ids || ids.length === 0) return null
  const header = await fetchJson<{ powSolutions?: { pk: string }; timestamp: number }>(`${NODE_URL}/blocks/${ids[0]}/header`)
  const pk = header?.powSolutions?.pk
  if (!pk || !header) return null
  return { height, address: ergoTreeToAddress('0008cd' + pk, 1), timestamp: header.timestamp }
}

async function getChainTipHeight(): Promise<number | null> {
  const info = await fetchJson<{ fullHeight: number }>(`${NODE_URL}/info`)
  return info?.fullHeight ?? null
}

let lastCheckedAt: number | null = null

export function getPoolHashrateLastCheckedAt(): number | null {
  return lastCheckedAt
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
    const tip = await getChainTipHeight()
    if (tip == null) return
    lastCheckedAt = Date.now()

    const lastHeight = getMaxMinerHeight()
    const startHeight = lastHeight != null ? lastHeight + 1 : Math.max(1, tip - WINDOW_BLOCKS)
    for (let height = startHeight; height <= tip; ) {
      const batchHeights = Array.from({ length: CONCURRENCY }, (_, i) => height + i).filter((h) => h <= tip)
      const results = await Promise.all(batchHeights.map(fetchBlockMiner))
      for (const r of results) {
        if (r) recordBlockMiner(r.height, r.address, r.timestamp)
      }
      height += batchHeights.length
    }

    pruneBlockMinersBefore(tip - WINDOW_BLOCKS)
  } finally {
    running = false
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

// `networkHashrateHs` is the difficulty-implied figure already computed
// for the header stats (prices/nodeStats.ts) — reused rather than
// re-derived, so this and the header's own "Network Hashrate" figure
// never quietly disagree.
export function getPoolRanking(networkHashrateHs: number | null, limit = 10): PoolRanking[] {
  const counts = getBlockMinerCounts()
  const total = counts.reduce((s, c) => s + c.count, 0)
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
