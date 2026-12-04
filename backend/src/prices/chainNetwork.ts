// Daily network history for Chain Metrics' Network tab: blocks per day,
// average block time, difficulty and realized hashrate. Built from block
// headers alone, walked once from genesis (~1.9M headers take minutes,
// see ergo/nodeBlocks.ts) and then followed at the tip.
import { applyHeaders, getMetricProgress } from '../db/chainDaily.js'
import { headersInRange, nodeHeights } from '../ergo/nodeBlocks.js'

const SLICE = 2_000
// Stay this far behind the tip so a short reorg never lands in a day row.
export const CONFIRMATIONS = 10
const POLL_MS = 2 * 60_000

let lastCheckedAt: number | null = null
export function getChainNetworkLastCheckedAt(): number | null {
  return lastCheckedAt
}

async function syncOnce(): Promise<void> {
  const heights = await nodeHeights()
  if (!heights) return
  lastCheckedAt = Date.now()
  const target = heights.headersHeight - CONFIRMATIONS
  let done = getMetricProgress('network')
  while (done < target) {
    const to = Math.min(done + SLICE, target)
    const headers = await headersInRange(done + 1, to)
    if (!headers) return // retried next cycle; progress only moves with a full batch
    applyHeaders(
      headers.map((h) => ({ height: h.height, timestamp: h.timestamp, difficulty: h.difficulty })),
      to,
    )
    done = to
  }
}

export async function chainNetworkSyncLoop(): Promise<void> {
  for (;;) {
    try {
      await syncOnce()
    } catch (err) {
      console.error('chain network sync failed, retrying next cycle', err)
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
}
