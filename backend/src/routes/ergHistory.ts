import type { FastifyInstance } from 'fastify'
import { ensureErgHistoryLoaded, getErgUsdDailyRates } from '../prices/ergHistory.js'

// Real historical ERG/USD daily rates (see prices/ergHistory.ts) — a
// small, rarely-changing dataset (~365 entries), fetched once by the
// frontend rather than folded into the 15s-refreshed /api/prices payload
// it has no reason to ride along with.
export async function ergHistoryRoutes(app: FastifyInstance) {
  app.get('/', async () => {
    await ensureErgHistoryLoaded()
    return { dailyRates: getErgUsdDailyRates() }
  })
}
