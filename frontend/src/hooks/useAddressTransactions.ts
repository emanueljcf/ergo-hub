import { useEffect, useState } from 'react'

export interface AddressTxSummary {
  id: string
  timestamp: number
  numConfirmations: number
}

export function useAddressTransactions(address: string | undefined) {
  const [transactions, setTransactions] = useState<AddressTxSummary[]>([])

  useEffect(() => {
    if (!address) return
    // Guards against a stale response landing after `address` has already
    // changed (found via code review — same fix as useTokenHistory.ts).
    let cancelled = false
    fetch(`/api/portfolio/${address}/transactions`)
      .then((res) => res.json() as Promise<{ transactions: AddressTxSummary[] }>)
      .then((data) => {
        if (!cancelled) setTransactions(data.transactions)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [address])

  return transactions
}
