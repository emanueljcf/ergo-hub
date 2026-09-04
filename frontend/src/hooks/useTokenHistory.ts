import { useEffect, useState } from 'react'
import type { PeriodChanges } from './usePrices.ts'
import type { Candle } from '../lib/tokens.ts'

interface TokenHistory {
  periods: PeriodChanges | null
  candles: Candle[]
}

// `days` mirrors the chart's range selector (7D/30D/90D/1Y) — omitted or
// 0 means the full real history, not a guessed range.
export function useTokenHistory(tokenId: string | undefined, days?: number) {
  const [data, setData] = useState<TokenHistory | null>(null)

  useEffect(() => {
    if (!tokenId) {
      setData(null)
      return
    }
    // Guards against a stale response landing after tokenId/days has
    // already changed (found via code review — without this, quickly
    // switching from token A's page to token B's, or flipping the range
    // selector, before the slower response arrives could overwrite the
    // correct chart/period data with stale data). Same pattern
    // useTokenTrades.ts already uses.
    let cancelled = false
    const query = days ? `?days=${days}` : ''
    fetch(`/api/tokens/${tokenId}/history${query}`)
      .then((res) => res.json() as Promise<TokenHistory>)
      .then((history) => {
        if (!cancelled) setData(history)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [tokenId, days])

  return data
}
