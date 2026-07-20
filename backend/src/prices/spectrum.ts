const TTL_MS = 60_000
const NANOERG_PER_ERG = 1_000_000_000

interface SpectrumMarket {
  baseSymbol: string
  quoteId: string
  quoteSymbol: string
  lastPrice: number
  baseVolume: { value: number }
}

let cache: { data: SpectrumMarket[]; ts: number } | null = null

async function getMarkets(): Promise<SpectrumMarket[]> {
  if (cache && Date.now() - cache.ts < TTL_MS) return cache.data
  const res = await fetch('https://api.spectrum.fi/v1/price-tracking/markets')
  if (!res.ok) throw new Error(`Spectrum API ${res.status}`)
  const data = (await res.json()) as SpectrumMarket[]
  cache = { data, ts: Date.now() }
  return data
}

// Maps our mock token symbols to Spectrum's actual market tickers — these
// don't always match (e.g. our "CMT" is listed there as "COMET").
const TICKER_MAP: Record<string, string> = {
  SigUSD: 'SigUSD',
  CMT: 'COMET',
  PAI: 'Paideia',
  RSN: 'RSN',
  EXLE: 'EXLE',
}

export interface TokenErgPrice {
  priceErg: number
  volumeErg: number
}

// Ergo AMM pools trade against ERG, so a token's price only exists relative
// to ERG here — USD conversion happens by multiplying by the ERG/USD rate
// from CoinGecko, one layer up.
export async function getTokenPricesInErg(): Promise<Record<string, TokenErgPrice>> {
  const markets = await getMarkets()
  const result: Record<string, TokenErgPrice> = {}

  for (const [ourSymbol, ticker] of Object.entries(TICKER_MAP)) {
    const pairs = markets.filter((m) => m.baseSymbol === 'ERG' && m.quoteSymbol === ticker)
    if (!pairs.length) continue

    // Several pools can exist for the same pair — pick the one with the
    // most ERG volume as the canonical/liquid one.
    const best = pairs.reduce((a, b) => (a.baseVolume.value > b.baseVolume.value ? a : b))
    if (best.lastPrice <= 0) continue

    result[ourSymbol] = {
      priceErg: 1 / best.lastPrice,
      volumeErg: best.baseVolume.value / NANOERG_PER_ERG,
    }
  }

  return result
}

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
