import type { FastifyInstance } from 'fastify'
import { getErgPriceUsd } from '../prices/coingecko.js'
import { getTokenPricesInErg, getAllErgMarkets, type ErgMarket } from '../prices/spectrum.js'
import { getTokenStats, type TokenStats } from '../prices/tokenStats.js'

export async function pricesRoutes(app: FastifyInstance) {
  app.get('/', async () => {
    const [ergUsd, tokenPrices, stats, allMarkets] = await Promise.all([
      getErgPriceUsd().catch(() => null),
      getTokenPricesInErg().catch(() => ({})),
      getTokenStats().catch(() => ({}) as Record<string, TokenStats>),
      getAllErgMarkets().catch(() => [] as ErgMarket[]),
    ])

    const tokens: Record<
      string,
      {
        priceErg: number
        priceUsd: number | null
        volumeErg: number
        volumeUsd: number | null
        marketCapUsd: number | null
        holders: number | null
      }
    > = {}

    for (const [symbol, { priceErg, volumeErg }] of Object.entries(tokenPrices)) {
      const priceUsd = ergUsd != null ? priceErg * ergUsd : null
      const tokenStats = stats[symbol]

      tokens[symbol] = {
        priceErg,
        priceUsd,
        volumeErg,
        volumeUsd: ergUsd != null ? volumeErg * ergUsd : null,
        marketCapUsd: tokenStats && priceUsd != null ? tokenStats.circulatingSupply * priceUsd : null,
        holders: tokenStats?.holders ?? null,
      }
    }

    const list = allMarkets.map((m) => ({
      tokenId: m.tokenId,
      symbol: m.symbol,
      priceErg: m.priceErg,
      priceUsd: ergUsd != null ? m.priceErg * ergUsd : null,
      volumeErg: m.volumeErg,
      volumeUsd: ergUsd != null ? m.volumeErg * ergUsd : null,
    }))

    return { ergUsd, tokens, list }
  })
}
