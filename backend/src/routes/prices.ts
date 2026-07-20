import type { FastifyInstance } from 'fastify'
import { getErgPriceUsd } from '../prices/coingecko.js'
import { getTokenPricesInErg } from '../prices/spectrum.js'

export async function pricesRoutes(app: FastifyInstance) {
  app.get('/', async () => {
    const [ergUsd, tokenPrices] = await Promise.all([
      getErgPriceUsd().catch(() => null),
      getTokenPricesInErg().catch(() => ({})),
    ])

    const tokens: Record<string, { priceErg: number; priceUsd: number | null; volumeErg: number; volumeUsd: number | null }> = {}
    for (const [symbol, { priceErg, volumeErg }] of Object.entries(tokenPrices)) {
      tokens[symbol] = {
        priceErg,
        priceUsd: ergUsd != null ? priceErg * ergUsd : null,
        volumeErg,
        volumeUsd: ergUsd != null ? volumeErg * ergUsd : null,
      }
    }

    return { ergUsd, tokens }
  })
}
