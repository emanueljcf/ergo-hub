import { memoizeWithTtl } from '../util/memoize.js'

const TTL_MS = 60_000

export interface ErgRates {
  usd: number
  eur: number
  btc: number
}

async function fetchRates(): Promise<ErgRates> {
  const res = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=ergo&vs_currencies=usd,eur,btc')
  if (!res.ok) throw new Error(`CoinGecko API ${res.status}`)
  const data = (await res.json()) as { ergo?: { usd: number; eur: number; btc: number } }
  if (typeof data.ergo?.usd !== 'number' || typeof data.ergo?.eur !== 'number' || typeof data.ergo?.btc !== 'number') {
    throw new Error('CoinGecko: missing ERG rate')
  }
  return { usd: data.ergo.usd, eur: data.ergo.eur, btc: data.ergo.btc }
}

// Single call fetches all three vs_currencies at once, so USD/EUR/BTC
// always come from the same cached snapshot instead of drifting between
// separately cached requests. staleOnError: found via code review — this
// used to reject outright on a transient CoinGecko failure, unlike its
// sibling getErgMarketData below (same file) which already served stale
// data instead; a coingecko outage used to blank ergUsd (and every
// price/volume/market-cap figure that depends on it) instead of degrading
// to a slightly-stale-but-real rate.
const getRates = memoizeWithTtl(fetchRates, TTL_MS, { staleOnError: true })

export async function getErgPriceUsd(): Promise<number> {
  return (await getRates()).usd
}

export async function getErgRates(): Promise<ErgRates> {
  return getRates()
}

const MARKET_DATA_TTL_MS = 300_000 // heavier endpoint, stricter free-tier rate limit — 5min is plenty for supply/market cap, which don't move fast

export interface ErgMarketData {
  circulatingSupply: number
  totalSupply: number
  marketCapUsd: number
}

async function fetchMarketData(): Promise<ErgMarketData> {
  const res = await fetch(
    'https://api.coingecko.com/api/v3/coins/ergo?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false',
  )
  if (!res.ok) throw new Error(`CoinGecko API ${res.status}`)
  const data = (await res.json()) as {
    market_data?: { circulating_supply?: number; total_supply?: number; market_cap?: { usd?: number } }
  }
  const md = data.market_data
  if (
    typeof md?.circulating_supply !== 'number' ||
    typeof md?.total_supply !== 'number' ||
    typeof md?.market_cap?.usd !== 'number'
  ) {
    throw new Error('CoinGecko: missing ERG market data')
  }
  return { circulatingSupply: md.circulating_supply, totalSupply: md.total_supply, marketCapUsd: md.market_cap.usd }
}

const getMarketData = memoizeWithTtl(fetchMarketData, MARKET_DATA_TTL_MS, { staleOnError: true })

export async function getErgMarketData(): Promise<ErgMarketData | null> {
  // Public contract is `| null` on total failure (no cache to fall back
  // to at all) — memoizeWithTtl's staleOnError only saves the day once
  // something has been cached successfully at least once.
  try {
    return await getMarketData()
  } catch {
    return null
  }
}
