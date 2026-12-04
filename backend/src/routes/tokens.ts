import type { FastifyInstance } from 'fastify'
import { parseNftMetadata } from '../nft/parseMetadata.js'
export { parseNftMetadata } from '../nft/parseMetadata.js'
import { getRecentSwaps } from '../prices/swaps.js'
import { getPeriodChanges, getCandles, type CandleResolution } from '../prices/history.js'
import { fallbackErgoClient } from '../ergo/fallbackClient.js'

const VALID_RESOLUTIONS: readonly CandleResolution[] = ['5m', '1h', '1d', '1w', '1mo', '1y']


// There's no single standard for where an Ergo NFT's image/collection
// lives — EIP-004 only standardizes a free-text `description` field, and
// different minters fill it differently. Two real shapes handled here,
// both confirmed live against actual minted tokens (an Ergnome, via the
// public Explorer's token search):
//   1. {"721": {"<collection-slug>": {image, index, name, description, ...}}}
//      — a Cardano-CIP-25-style wrapper some Ergo projects adopted, the
//      only one of the two with a resolved image URL.
//   2. a plain object with its own top-level `image`/`index` (no "721"
//      wrapper) — some mints skip the wrapper entirely.
// A `description` that's just plain prose (not JSON at all — the common
// case for most tokens, NFT or not) is kept as-is, with no image/
// collection/index guessed. Same for JSON that parses but matches neither
// shape: safer to show nothing than to misread an unfamiliar schema as
// something it isn't.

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

  // Lazy, on-demand — only fetched when an NFT's modal is actually opened
  // (PortfolioPanels/NftModal), not prefetched for a whole wallet's worth
  // of held NFTs just sitting in a grid.
  app.get<{ Params: { tokenId: string } }>('/:tokenId/nft', async (req, reply) => {
    const { tokenId } = req.params
    if (!TOKEN_ID_PATTERN.test(tokenId)) return reply.code(400).send({ error: 'invalid tokenId' })
    try {
      const info = await fallbackErgoClient.getTokenInfo(tokenId)
      return parseNftMetadata(tokenId, info.name ?? 'Unknown', info.description)
    } catch {
      return reply.code(502).send({ error: 'failed to load token metadata' })
    }
  })
}
