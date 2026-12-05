import { useEffect, useState } from 'react'
import { fetchJson } from '../lib/api.ts'
import { useRefreshKey } from '../lib/refresh.tsx'

// Present only when this transaction is a real, detected swap by this
// address — same ledger TokenDetail's own trade feed reads (see
// db/trades.ts's getTradesByWallet). Absent for a plain transfer/other tx,
// which the UI falls back to showing as a bare txId + time for.
export interface AddressTxTrade {
  tokenId: string
  symbol: string
  type: 'buy' | 'sell'
  priceErg: number
  amountToken: number
  amountErg: number
}

export interface AddressTxSummary {
  id: string
  timestamp: number
  numConfirmations: number
  trade: AddressTxTrade | null
  // An NFT market trade or a mint by this wallet (backend nft/activity.ts).
  nft: { nftId: string; name: string | null; priceNano: string; role: string; venue: 'hub' | 'skyharbor' } | null
}

export function useAddressTransactions(address: string | undefined) {
  const [transactions, setTransactions] = useState<AddressTxSummary[]>([])

  const refresh = useRefreshKey()
  useEffect(() => {
    if (!address) return
    // Guards against a stale response landing after `address` has already
    // changed (found via code review — same fix as useTokenHistory.ts).
    let cancelled = false
    fetchJson<{ transactions: AddressTxSummary[] }>(`/api/portfolio/${address}/transactions`)
      .then((data) => {
        if (!cancelled) setTransactions(data.transactions)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [address, refresh])

  return transactions
}
