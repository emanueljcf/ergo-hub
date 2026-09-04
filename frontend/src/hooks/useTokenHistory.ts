import { useEffect, useState } from 'react'
import type { PeriodChanges } from './usePrices.ts'
import type { Candle } from '../lib/tokens.ts'

interface TokenHistory {
  periods: PeriodChanges | null
  candles: Candle[]
}

export function useTokenHistory(tokenId: string | undefined) {
  const [data, setData] = useState<TokenHistory | null>(null)

  useEffect(() => {
    if (!tokenId) {
      setData(null)
      return
    }
    // Guards against a stale response landing after tokenId has already
    // changed (found via code review — without this, quickly switching
    // from token A's page to token B's before A's slower response arrives
    // could overwrite B's correct chart/period data with A's). Same
    // pattern useTokenTrades.ts already uses.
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
