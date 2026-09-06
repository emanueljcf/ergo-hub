import { useEffect, useState } from 'react'
import type { PeriodChanges } from './usePrices.ts'
import type { Candle, CandleResolution } from '../lib/tokens.ts'

interface TokenHistory {
  periods: PeriodChanges | null
  candles: Candle[]
}

// `resolution` mirrors the chart's range selector (7D/30D/90D/1Y/All),
// each range paired with a candle size — see TokenDetail.tsx's
// RANGE_OPTIONS. 1d/1w resolutions always get the full real history from
// the backend; 5m/1h are bounded to a recent window (see backend
// history.ts's RESOLUTION_WINDOW_DAYS) since the full history of a busy
// token at 5-minute resolution would be several MB of years-old data
// nobody opens a 5-minute chart to look at.
export function useTokenHistory(tokenId: string | undefined, resolution: CandleResolution) {
  const [data, setData] = useState<TokenHistory | null>(null)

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
    fetch(`/api/tokens/${tokenId}/history?resolution=${resolution}`)
      .then((res) => res.json() as Promise<TokenHistory>)
      .then((history) => {
        if (!cancelled) setData(history)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [tokenId, resolution])

  return data
}
