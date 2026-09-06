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
  // Real 24h volume summed across the centralized exchanges CoinGecko
  // tracks for ERG (MEXC, KuCoin, CoinEx, Gate, Nonkyc.io as of writing —
  // whichever set CoinGecko is currently tracking, not a hardcoded list).
  // null if CoinGecko returned no ticker data at all, not a guessed 0 —
  // distinct from a real "no CEX volume right now."
  cexVolumeUsd24h: number | null
  // How many individual exchange/pair rows the sum above came from — real
  // transparency about the figure's own coverage, not a claim of
  // completeness (CoinGecko tracks whichever exchanges chose to integrate
  // with it, not necessarily literally every place ERG is ever listed).
  cexTickerCount: number
  // Real % price change, straight from CoinGecko's own market_data — ERG
  // isn't one of our own tracked tokens (it's the base currency everything
  // else is priced in, not traded "against itself"), so history.ts's
  // trade-ledger-based getPeriodChanges() doesn't apply to it. CoinGecko
  // already computes these from ERG's real, liquid CEX markets, in the
  // same response this module already fetches every 5 minutes for supply/
  // market cap — no extra request. null only if that specific field was
  // missing from the response, not a guessed 0.
  periods: { h1: number | null; h24: number | null; d7: number | null; m1: number | null; y1: number | null }
}

// Exported for coingecko.test.ts — pure, no network/DB, safe to test
// directly against fixture tickers rather than a live CoinGecko response.
export interface CoinGeckoTicker {
  market?: { identifier?: string }
  converted_volume?: { usd?: number }
  is_anomaly?: boolean
  is_stale?: boolean
}

// Our own Spectrum/ErgoDEX volume is already computed independently, from
// our own real trade ledger (see routes/prices.ts's dexVolumeUsd24h) —
// CoinGecko also lists it as one of ERG's "tickers" (identifier
// 'spectrum_finance'), so it has to be excluded here or it would be
// double-counted once as "DEX" and again inside "CEX." Confirmed via a
// live fetch: CoinGecko's own tickers array has no explicit CEX/DEX flag,
// just individual exchange identifiers — this is the one identifier that
// is not a real CEX and needs naming explicitly for that reason.
const NON_CEX_TICKER_IDENTIFIERS = new Set(['spectrum_finance'])

export function sumCexVolume(tickers: CoinGeckoTicker[]): { volumeUsd: number; count: number } {
  let volumeUsd = 0
  let count = 0
  for (const t of tickers) {
    const identifier = t.market?.identifier
    if (!identifier || NON_CEX_TICKER_IDENTIFIERS.has(identifier)) continue
    // Real reliability flags CoinGecko itself computes per ticker — an
    // anomaly or stale quote is exactly the kind of bad data "real data or
    // nothing" means excluding, not summing anyway because it's there.
    if (t.is_anomaly || t.is_stale) continue
    const usd = t.converted_volume?.usd
    if (typeof usd !== 'number') continue
    volumeUsd += usd
    count++
  }
  return { volumeUsd, count }
}

async function fetchMarketData(): Promise<ErgMarketData> {
  const res = await fetch(
    'https://api.coingecko.com/api/v3/coins/ergo?localization=false&tickers=true&market_data=true&community_data=false&developer_data=false',
  )
  if (!res.ok) throw new Error(`CoinGecko API ${res.status}`)
  const data = (await res.json()) as {
    market_data?: {
      circulating_supply?: number
      total_supply?: number
      market_cap?: { usd?: number }
      price_change_percentage_1h_in_currency?: { usd?: number }
      price_change_percentage_24h?: number
      price_change_percentage_7d?: number
      price_change_percentage_30d?: number
      price_change_percentage_1y?: number
    }
    tickers?: CoinGeckoTicker[]
  }
  const md = data.market_data
  if (
    typeof md?.circulating_supply !== 'number' ||
    typeof md?.total_supply !== 'number' ||
    typeof md?.market_cap?.usd !== 'number'
  ) {
    throw new Error('CoinGecko: missing ERG market data')
  }
  const cex = Array.isArray(data.tickers) ? sumCexVolume(data.tickers) : null
  const num = (n: number | undefined): number | null => (typeof n === 'number' ? n : null)
  return {
    circulatingSupply: md.circulating_supply,
    totalSupply: md.total_supply,
    marketCapUsd: md.market_cap.usd,
    cexVolumeUsd24h: cex ? cex.volumeUsd : null,
    cexTickerCount: cex?.count ?? 0,
    periods: {
      h1: num(md.price_change_percentage_1h_in_currency?.usd),
      h24: num(md.price_change_percentage_24h),
      d7: num(md.price_change_percentage_7d),
      m1: num(md.price_change_percentage_30d),
      y1: num(md.price_change_percentage_1y),
    },
  }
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
