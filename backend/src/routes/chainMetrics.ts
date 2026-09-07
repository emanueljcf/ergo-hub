import type { FastifyInstance } from 'fastify'
import { getAllHolderSnapshots, getCurrentHolderCounts, getBackfillProgress } from '../db/ergBalances.js'

// "Chain Metrics" — real chain-wide statistics that don't belong to any
// one token, the first being ERG holder counts/history (see
// prices/ergHolders.ts for how these are actually computed: a genesis-
// to-now replay, not a live query, since nothing else retains ERG's
// historical balance distribution).
export async function chainMetricsRoutes(app: FastifyInstance) {
  app.get('/erg-holders', async () => {
    const progress = getBackfillProgress()
    return {
      // Right now, as of wherever the backfill has actually reached —
      // real, not an estimate, but see backfill.lastProcessedHeight if
      // it hasn't caught up to the live chain tip yet.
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
      backfill: { lastProcessedHeight: progress.lastProcessedHeight },
    }
  })
}
