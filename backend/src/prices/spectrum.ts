import { memoizeWithTtl } from '../util/memoize.js'

const TTL_MS = 60_000
const NANOERG_PER_ERG = 1_000_000_000

// IMPORTANT: baseVolume/quoteVolume are NOT a 24h figure despite the field
// living under a "price-tracking" API — every entry's `window` is
// `{from: null, to: null}`, and passing `?window=24h` on the request
// changes nothing (tested directly: identical values with and without it).
// This is unwindowed cumulative volume for the pool, full stop. We
// initially treated it as 24h volume everywhere in the UI, which was
// wrong — fixed by labeling it "Total Volume" wherever this feeds the UI,
// and computing genuine 24h volume for tracked tokens from our own trade
// ledger instead (see prices/history.ts get24hVolume).
interface SpectrumMarket {
  baseSymbol: string
  quoteId: string
  quoteSymbol: string
  lastPrice: number
  baseVolume: { value: number }
}

// Found via code review: this used to hand-roll its own cache with no
// in-flight-dedup guard and no stale-on-error fallback — unlike
// coingecko.ts's getErgMarketData, which already had both. A cold-cache
// thundering herd (several requests racing the moment the TTL expires)
// used to fire one upstream fetch per request instead of sharing one, and
// a transient Spectrum error right at that moment blanked the entire
// token table instead of serving the still-good data from moments
// earlier.
const getMarkets = memoizeWithTtl<SpectrumMarket[]>(
  async () => {
    const res = await fetch('https://api.spectrum.fi/v1/price-tracking/markets')
    if (!res.ok) throw new Error(`Spectrum API ${res.status}`)
    return (await res.json()) as SpectrumMarket[]
  },
  TTL_MS,
  { staleOnError: true },
)

export interface ErgMarket {
  tokenId: string
  symbol: string
  priceErg: number
  volumeErg: number
}

// Every token with an ERG-quoted pool on Spectrum, deduped by token id
// (several pools can trade the same token — keep the one with the most ERG
// volume). Ticker symbols are NOT unique on a permissionless DEX, so token
// id is the only trustworthy key here.
export async function getAllErgMarkets(): Promise<ErgMarket[]> {
  const markets = await getMarkets()
  const byToken = new Map<string, SpectrumMarket>()

  for (const m of markets) {
    if (m.baseSymbol !== 'ERG' || m.lastPrice <= 0) continue
    const existing = byToken.get(m.quoteId)
    if (!existing || m.baseVolume.value > existing.baseVolume.value) {
      byToken.set(m.quoteId, m)
    }
  }

  return Array.from(byToken.values())
    .map((m) => ({
      tokenId: m.quoteId,
      symbol: m.quoteSymbol.trim(),
      priceErg: 1 / m.lastPrice,
      volumeErg: m.baseVolume.value / NANOERG_PER_ERG,
    }))
    .sort((a, b) => b.volumeErg - a.volumeErg)
}
