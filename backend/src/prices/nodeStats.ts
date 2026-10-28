import { memoizeWithTtl } from '../util/memoize.js'
import { NODE_URL } from '../ergo/nodeClient.js'

// A hung node would otherwise stall the /api/prices refresh loop indefinitely.
const REQUEST_TIMEOUT_MS = 10_000
const TTL_MS = 30_000
const TARGET_BLOCK_TIME_SECONDS = 120 // Ergo protocol parameter

export interface NodeStats {
  mempoolTxs: number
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
  const res = await fetch(`${NODE_URL}/info`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`Ergo node ${res.status}`)
  const data = (await res.json()) as { unconfirmedCount?: number; difficulty?: number }
  if (typeof data.unconfirmedCount !== 'number' || typeof data.difficulty !== 'number') {
    throw new Error('Ergo node: missing info fields')
  }
  return {
    mempoolTxs: data.unconfirmedCount,
    networkHashrateHs: data.difficulty / TARGET_BLOCK_TIME_SECONDS,
  }
}

const getStats = memoizeWithTtl(fetchNodeStats, TTL_MS, { staleOnError: true })

export async function getNodeStats(): Promise<NodeStats | null> {
  try {
    return await getStats()
  } catch {
    return null
  }
}
