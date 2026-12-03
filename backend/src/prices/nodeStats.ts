import { memoizeWithTtl } from '../util/memoize.js'
import { NODE_URL } from '../ergo/nodeClient.js'
import { EXPLORER_URL } from '../ergo/explorerClient.js'
import { getNodeHealth } from '../ergo/nodeHealth.js'

// A hung node would otherwise stall the /api/prices refresh loop indefinitely.
const REQUEST_TIMEOUT_MS = 10_000
const TTL_MS = 30_000
const TARGET_BLOCK_TIME_SECONDS = 120 // Ergo protocol parameter

export interface NodeStats {
  // null when the node itself is unreachable (the network hashrate then
  // still comes from Explorer — the mempool has no equivalent there).
  mempoolTxs: number | null
  networkHashrateHs: number
}

// Cross-checked against 2miners' reported networkhashps for the same
// difficulty (535.7 GH/s at difficulty 71,634,098,585,600, using their
// realized average block time of 133.71s over their recent window). Using
// the protocol's 120s target instead of a realized average is the standard
// "difficulty-implied" hashrate estimate — it'll differ from any single
// pool's realized-average figure by however far actual pace is from target
// at that moment (~11% at the time of checking), which is expected
// variance between two legitimate methodologies, not an error.
async function fetchNodeStats(): Promise<NodeStats> {
  let res: Response
  try {
    res = await fetch(`${NODE_URL}/info`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    if (!res.ok) throw new Error(`Ergo node ${res.status}`)
  } catch {
    // Node down or restarting — the header's network hashrate shouldn't
    // vanish with it.
    return { mempoolTxs: null, networkHashrateHs: (await fetchExplorerTipDifficulty()) / TARGET_BLOCK_TIME_SECONDS }
  }
  const data = (await res.json()) as {
    unconfirmedCount?: number
    difficulty?: number
  }
  // A stalled node keeps reporting the difficulty of the block it's stuck
  // on — after a retarget that's off by up to ~15% (seen 2026-12-03:
  // 66.0T stuck vs 75.6T live) — and a node still starting up reports no
  // difficulty at all. Either way, take the live tip's from Explorer.
  // A lagging index doesn't affect either figure; a syncing/stalled chain
  // affects both (a node that isn't at the tip has no real mempool).
  const { state } = await getNodeHealth()
  const current = state === 'ok' || state === 'indexing'
  const difficulty =
    typeof data.difficulty === 'number' && current ? data.difficulty : await fetchExplorerTipDifficulty()
  return {
    mempoolTxs: current && typeof data.unconfirmedCount === 'number' ? data.unconfirmedCount : null,
    networkHashrateHs: difficulty / TARGET_BLOCK_TIME_SECONDS,
  }
}

async function fetchExplorerTipDifficulty(): Promise<number> {
  const res = await fetch(`${EXPLORER_URL}/api/v1/blocks?limit=1&sortBy=height&sortDirection=desc`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`Explorer ${res.status}`)
  const d = ((await res.json()) as { items?: { difficulty?: number }[] }).items?.[0]?.difficulty
  if (typeof d !== 'number') throw new Error('Explorer: missing difficulty')
  return d
}

const getStats = memoizeWithTtl(fetchNodeStats, TTL_MS, { staleOnError: true })

export async function getNodeStats(): Promise<NodeStats | null> {
  try {
    return await getStats()
  } catch {
    return null
  }
}
