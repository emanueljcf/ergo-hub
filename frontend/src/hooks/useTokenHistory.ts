import { useEffect, useState } from 'react'
import { fetchJson } from '../lib/api.ts'
import type { PeriodChanges } from './usePrices.ts'
import type { Candle, CandleResolution } from '../lib/tokens.ts'
import { useRefreshKey } from '../lib/refresh.tsx'

interface TokenHistory {
  periods: PeriodChanges | null
  candles: Candle[]
}

// `resolution` mirrors the chart's range selector (1D/7D/30D/90D/1Y/All),
// each range paired with a candle size — see TokenDetail.tsx's
// RANGE_OPTIONS. Every resolution gets the FULL real history from the
// backend, including 5m/1h — several MB for the busiest tokens, a
// deliberate tradeoff (real data or nothing beats trimming a trader's
// own history to save bandwidth).
export function useTokenHistory(tokenId: string | undefined, resolution: CandleResolution) {
  const [data, setData] = useState<TokenHistory | null>(null)

  const refresh = useRefreshKey()
  useEffect(() => {
    if (!tokenId) {
      setData(null)
      return
    }
    // Guards against a stale response landing after tokenId/resolution has
    // already changed (found via code review — without this, quickly
    // switching from token A's page to token B's, or flipping the range
    // selector, before the slower response arrives could overwrite the
    // correct chart/period data with stale data). Same pattern
    // useTokenTrades.ts already uses.
    let cancelled = false
    fetchJson<TokenHistory>(`/api/tokens/${tokenId}/history?resolution=${resolution}`)
      .then((history) => {
        if (!cancelled) setData(history)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [tokenId, resolution, refresh])

  return data
}
