import { useEffect, useState } from 'react'

export interface TokenPrice {
  priceErg: number
  priceUsd: number | null
  volumeErg: number
  volumeUsd: number | null
  marketCapUsd: number | null
  holders: number | null
}

export interface MarketListEntry {
  tokenId: string
  symbol: string
  priceErg: number
  priceUsd: number | null
  volumeErg: number
  volumeUsd: number | null
}

export interface PricesResponse {
  ergUsd: number | null
  tokens: Record<string, TokenPrice>
  list: MarketListEntry[]
}

export function usePrices() {
  const [data, setData] = useState<PricesResponse | null>(null)

  useEffect(() => {
    fetch('/api/prices')
      .then((res) => res.json() as Promise<PricesResponse>)
      .then(setData)
      .catch(() => {})
  }, [])

  return data
}
