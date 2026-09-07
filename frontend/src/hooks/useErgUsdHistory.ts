import { useEffect, useState } from 'react'

// Real historical ERG/USD rates, one per UTC calendar day — fetched once
// (small, daily-granularity dataset, doesn't need the 15s cadence
// usePrices() uses). Powers TokenDetail's chart currency toggle: each
// historical candle gets converted using the REAL rate from its own day,
// not today's rate applied uniformly (see backend prices/ergHistory.ts
// for why that distinction matters, and its documented limit — only the
// last 365 days have a real rate available, a CoinGecko free-tier cap).
export function useErgUsdHistory(): Record<string, number> {
  const [dailyRates, setDailyRates] = useState<Record<string, number>>({})

  useEffect(() => {
    fetch('/api/erg-history')
      .then((res) => res.json() as Promise<{ dailyRates: Record<string, number> }>)
      .then((data) => setDailyRates(data.dailyRates))
      .catch(() => {})
  }, [])

  return dailyRates
}
