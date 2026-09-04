import type { FastifyInstance } from 'fastify'
import { getRecentSwaps } from '../prices/swaps.js'
import { getPeriodChanges, getDailyCandles } from '../prices/history.js'

// A real Ergo token id is a 32-byte hash, hex-encoded — always exactly 64
// hex characters. Rejecting anything else before it reaches
// getRecentSwaps/getPeriodChanges matters beyond input hygiene: found via
// code review, swaps.ts's cache/inFlight Maps are keyed directly by this
// param with no validation and no eviction — every distinct garbage
// string a client sends resolves successfully (a nonexistent token isn't
// an error, just an empty result) and gets cached forever, unauthenticated
// unbounded memory growth on a public endpoint.
const TOKEN_ID_PATTERN = /^[0-9a-f]{64}$/i

export async function tokenRoutes(app: FastifyInstance) {
  app.get<{ Params: { tokenId: string } }>('/:tokenId/trades', async (req, reply) => {
    if (!TOKEN_ID_PATTERN.test(req.params.tokenId)) return reply.code(400).send({ error: 'invalid tokenId' })
    return { trades: getRecentSwaps(req.params.tokenId) }
  })

  app.get<{ Params: { tokenId: string }; Querystring: { days?: string } }>('/:tokenId/history', async (req, reply) => {
    const { tokenId } = req.params
    if (!TOKEN_ID_PATTERN.test(tokenId)) return reply.code(400).send({ error: 'invalid tokenId' })
    // Range selector on the frontend (7D/30D/90D/1Y/All) — days=0 or
    // omitted means the full real history, not a guessed/synthetic range.
    const days = req.query.days ? Number(req.query.days) : undefined
    return { periods: getPeriodChanges(tokenId), candles: getDailyCandles(tokenId, days) }
  })
}
