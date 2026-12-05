import { useEffect, useState } from 'react'
import { fetchJson } from '../lib/api.ts'
import { useRefreshKey } from '../lib/refresh.tsx'

export interface SwapTrade {
  txId: string
  timestamp: number
  type: 'buy' | 'sell'
  priceErg: number
  amountToken: number
  amountErg: number
  wallet: string
}

const POLL_MS = 25_000

// Confirmed-only feed, refreshed by polling rather than mempool — trades
// show up once included in a block (~2min average), which is the tradeoff
// we picked for simplicity over true real-time.
export function useTokenTrades(tokenId: string | undefined) {
  const [trades, setTrades] = useState<SwapTrade[]>([])

  const refresh = useRefreshKey()
  useEffect(() => {
    if (!tokenId) return
    let cancelled = false

    const load = () => {
      fetchJson<{ trades: SwapTrade[] }>(`/api/tokens/${tokenId}/trades`)
        .then((data) => {
          if (!cancelled) setTrades(data.trades)
        })
        .catch(() => {})
    }

    load()
    const interval = setInterval(load, POLL_MS)
    return () => {
      cancelled = true
      clearInterval(interval)
    }
  }, [tokenId, refresh])

  return trades
}
