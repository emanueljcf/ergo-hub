// Real historical ERG/USD daily rates — lets the frontend show a token's
// price CHART in USD using the actual exchange rate from each historical
// day, not today's rate applied uniformly across the whole chart (which
// would badly distort the shape for any token whose history spans more
// than a few days, given how much ERG/USD itself moves — confirmed
// directly: ERG went from ~$0.82 to ~$0.26 over the last 12 months alone).
//
// Real, known limitation: CoinGecko's free tier caps `market_chart` at
// the last 365 days (`days=max` errors with "exceeds allowed time
// range"), daily granularity only. A token with real trade history older
// than that (several of ours go back 2+ years) has no real historical
// FX rate for those older days — getUsdCandles (history.ts) drops a
// candle rather than guess one, matching this project's "real data or
// nothing" rule.
const COINGECKO_URL = 'https://api.coingecko.com/api/v3/coins/ergo/market_chart?vs_currency=usd&days=365'
// Daily data — no reason to refetch every few minutes; refreshed a few
// times a day mainly to pick up "today"'s rate as it moves intraday.
const REFRESH_MS = 4 * 60 * 60 * 1000

let dailyRates: Record<string, number> = {}
let firstLoadPromise: Promise<void> | null = null

function dayKey(timestampMs: number): string {
  return new Date(timestampMs).toISOString().slice(0, 10) // 'YYYY-MM-DD', UTC
}

async function fetchDailyRates(): Promise<Record<string, number>> {
  const res = await fetch(COINGECKO_URL)
  if (!res.ok) throw new Error(`CoinGecko market_chart returned ${res.status}`)
  const data = (await res.json()) as { prices: [number, number][] }
  const rates: Record<string, number> = {}
  // Last point wins for a given day — CoinGecko can return more than one
  // sample for "today" as the day progresses; later samples are more
  // current for the day that's still in motion.
  for (const [ts, price] of data.prices) rates[dayKey(ts)] = price
  return rates
}

async function refreshLoop(): Promise<void> {
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, REFRESH_MS))
    try {
      dailyRates = await fetchDailyRates()
    } catch (err) {
      console.error('ergHistory refresh failed — keeping the previous rates', err)
    }
  }
}

export function ensureErgHistoryLoaded(): Promise<void> {
  if (!firstLoadPromise) {
    firstLoadPromise = fetchDailyRates()
      .then((rates) => {
        dailyRates = rates
      })
      .catch((err) => {
        console.error('ergHistory initial load failed — serving an empty rate map until the next retry', err)
      })
    void refreshLoop()
  }
  return firstLoadPromise
}

export function getErgUsdDailyRates(): Record<string, number> {
  return dailyRates
}
