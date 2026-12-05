import { useEffect, useState } from 'react'
import { useRefreshKey } from '../lib/refresh.tsx'

export interface NftMetadata {
  tokenId: string
  name: string
  description: string | null
  image: string | null
  collection: string | null
  index: number | null
}

// Lazy, on-demand — called only once an NFT's modal actually opens
// (NftModal.tsx), never prefetched for a whole grid of held NFTs just
// sitting on the page.
export function useNftMetadata(tokenId: string | null) {
  const [data, setData] = useState<NftMetadata | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useRefreshKey()
  useEffect(() => {
    setData(null)
    setError(null)
    if (!tokenId) return
    let cancelled = false
    setLoading(true)
    fetch(`/api/tokens/${tokenId}/nft`)
      .then((res) => {
        if (!res.ok) throw new Error(`Request failed (${res.status})`)
        return res.json() as Promise<NftMetadata>
      })
      .then((meta) => {
        if (!cancelled) setData(meta)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load NFT metadata')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [tokenId, refresh])

  return { data, loading, error }
}
