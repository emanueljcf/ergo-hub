import type { FastifyInstance } from 'fastify'
import { getAllHolderSnapshots, getCurrentHolderCounts, getBackfillProgress } from '../db/ergBalances.js'
import { getChainTipHeight, getErgHoldersLastCheckedAt } from '../prices/ergHolders.js'
import { getPoolRanking, getPoolHashrateLastCheckedAt, WINDOW_BLOCKS } from '../prices/poolHashrate.js'
import { getNodeStats } from '../prices/nodeStats.js'

// "Chain Metrics" — real chain-wide statistics that don't belong to any
// one token, the first being ERG holder counts/history (see
// prices/ergHolders.ts for how these are actually computed: a genesis-
// to-now replay, not a live query, since nothing else retains ERG's
// historical balance distribution).
export async function chainMetricsRoutes(app: FastifyInstance) {
  app.get('/erg-holders', async () => {
    const progress = getBackfillProgress()
    // Fetched fresh on every request (not reused from the sync loop's own
    // last-seen tip) so a caller comparing it to lastProcessedHeight gets
    // an honest "caught up as of right now", not a stale one.
    const tip = await getChainTipHeight()
    return {
      // Right now, as of wherever the backfill has actually reached —
      // real, not an estimate, but see backfill.lastProcessedHeight vs
      // backfill.tip below: this figure understates the true current
      // total until those two meet. A consumer showing this as a live
      // "holders now" stat must gate on lastProcessedHeight >= tip first.
      current: getCurrentHolderCounts(),
      // One entry per *completed* UTC day the backfill has passed —
      // today (still in progress) deliberately has no row yet, see
      // ergHolders.ts's processFrom for why.
      history: getAllHolderSnapshots().map((r) => ({
        date: r.date,
        totalHolders: r.total_holders,
        gte100: r.gte_100,
        gte1000: r.gte_1000,
        gte10000: r.gte_10000,
        gte100000: r.gte_100000,
      })),
      backfill: {
        lastProcessedHeight: progress.lastProcessedHeight,
        // Null only if the node itself was unreachable for this request.
        tip,
        // Epoch ms of the last time the sync loop successfully reached
        // the node, regardless of whether there was new work to do — a
        // consumer should treat this as stale (loop/backend likely down,
        // not just "no new blocks yet") past a generous multiple of the
        // ~2min live-poll interval, e.g. 10+ minutes.
        lastCheckedAt: getErgHoldersLastCheckedAt(),
      },
    }
  })

  app.get('/pool-hashrate', async () => {
    const stats = await getNodeStats()
    return {
      pools: getPoolRanking(stats?.networkHashrateHs ?? null, 10),
      networkHashrateHs: stats?.networkHashrateHs ?? null,
      windowBlocks: WINDOW_BLOCKS,
      lastCheckedAt: getPoolHashrateLastCheckedAt(),
    }
  })
}
