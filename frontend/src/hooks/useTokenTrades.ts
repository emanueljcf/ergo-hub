import { useEffect, useState } from 'react'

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

  useEffect(() => {
    if (!tokenId) return
    let cancelled = false

    const load = () => {
      fetch(`/api/tokens/${tokenId}/trades`)
        .then((res) => res.json() as Promise<{ trades: SwapTrade[] }>)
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
  }, [tokenId])

  return trades
}
