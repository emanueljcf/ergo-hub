import type { FastifyInstance } from 'fastify'
import { getRecentSwaps } from '../prices/swaps.js'
import { getPeriodChanges, getCandles, type CandleResolution } from '../prices/history.js'

const VALID_RESOLUTIONS: readonly CandleResolution[] = ['5m', '1h', '1d', '1w', '1mo', '1y']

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

  app.get<{ Params: { tokenId: string }; Querystring: { resolution?: string } }>('/:tokenId/history', async (req, reply) => {
    const { tokenId } = req.params
    if (!TOKEN_ID_PATTERN.test(tokenId)) return reply.code(400).send({ error: 'invalid tokenId' })
    const requested = req.query.resolution
    const resolution: CandleResolution = VALID_RESOLUTIONS.includes(requested as CandleResolution)
      ? (requested as CandleResolution)
      : '1d'
    return { periods: getPeriodChanges(tokenId), candles: getCandles(tokenId, resolution) }
  })
}
