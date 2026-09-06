import { useEffect, useState } from 'react'
import type { PeriodChanges } from './usePrices.ts'
import type { Candle } from '../lib/tokens.ts'

interface TokenHistory {
  periods: PeriodChanges | null
  candles: Candle[]
}

// Always the full real history for this token — the chart's range
// selector (7D/30D/90D/1Y/All) only changes which part of it is initially
// visible (see TokenDetail.tsx), not what gets fetched, so the user can
// always scroll/zoom back past whatever range is selected instead of
// hitting the edge of a shorter dataset.
export function useTokenHistory(tokenId: string | undefined) {
  const [data, setData] = useState<TokenHistory | null>(null)

  useEffect(() => {
    if (!tokenId) {
      setData(null)
      return
    }
    // Guards against a stale response landing after tokenId has already
    // changed (found via code review — without this, quickly switching
    // from token A's page to token B's before the slower response
    // arrives could overwrite the correct chart/period data with stale
    // data). Same pattern useTokenTrades.ts already uses.
    let cancelled = false
    fetch(`/api/tokens/${tokenId}/history`)
      .then((res) => res.json() as Promise<TokenHistory>)
      .then((history) => {
        if (!cancelled) setData(history)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [tokenId])

  return data
}
