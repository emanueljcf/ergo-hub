import { useEffect, useState } from 'react'
import { useRefreshKey } from '../lib/refresh.tsx'

export interface PortfolioToken {
  tokenId: string
  name: string
  amount: number
  decimals: number
  isNft: boolean
}

export interface AddressLabel {
  org: string
  label: string
  description: string
}

export interface PortfolioData {
  addresses: string[]
  addressLabel: AddressLabel | null
  ergAmount: number
  ergPriceUsd: number | null
  ergValueUsd: number | null
  totalValueUsd: number | null
  // Timestamp (ms) of the earliest transaction across every one of this
  // wallet's addresses — "wallet age", not "oldest held ERG": a UTXO
  // consolidation resets which box is oldest, but can't erase that the
  // address itself transacted back on day one. Null if it couldn't be
  // determined (e.g. every address lookup failed).
  walletSince: number | null
  tokens: PortfolioToken[]
  nfts: PortfolioToken[]
}

// Shared by the connected-wallet Portfolio page and the hidden per-address
// wallet view (opened from a token's trade feed) — the backend endpoint
// already takes arbitrary comma-separated addresses, not just the
// connected wallet's.
export function useAddressPortfolio(addresses: string[] | undefined) {
  const [data, setData] = useState<PortfolioData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const addressKey = addresses?.join(',')

  const refresh = useRefreshKey()
  useEffect(() => {
    if (!addressKey) {
      setData(null)
      return
    }
    setLoading(true)
    setError(null)
    fetch(`/api/portfolio/${addressKey}`)
      .then((res) => {
        if (!res.ok) throw new Error(`Request failed (${res.status})`)
        return res.json() as Promise<PortfolioData>
      })
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load portfolio'))
      .finally(() => setLoading(false))
  }, [addressKey, refresh])

  return { data, loading, error }
}
