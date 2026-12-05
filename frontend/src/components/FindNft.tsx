import { useEffect, useState } from 'react'
import { ExternalLink, Loader2 } from 'lucide-react'
import { fetchJson } from '../lib/api.ts'
import { NftImage } from './NftImage.tsx'
import { VerifiedBadge } from './VerifiedBadge.tsx'
import { useRefreshKey } from '../lib/refresh.tsx'

interface Found {
  collections: { id: string; name: string; verified: boolean }[]
  nfts: { tokenId: string; name: string; hasImage: boolean; sensitive: boolean; collection: { id: string; name: string; verified: boolean } | null }[]
}

// "Find NFT": the market search, widened to every NFT on chain (by name or
// token id), each with its collection; listed or not. Click an NFT to open
// it here, its collection to browse it, or the arrow for the chain explorer.
export function FindNft({ query, onOpen, onCollection }: { query: string; onOpen: (tokenId: string) => void; onCollection: (id: string) => void }) {
  const [data, setData] = useState<Found | null>(null)
  const [loading, setLoading] = useState(false)
  const q = query.trim()

  const refresh = useRefreshKey()
  useEffect(() => {
    setData(null)
    if (q.length < 3) return
    let cancelled = false
    const t = setTimeout(() => {
      setLoading(true)
      fetchJson<Found>(`/api/nft/find?q=${encodeURIComponent(q)}`)
        .then((d) => !cancelled && setData(d))
        .catch(() => !cancelled && setData({ collections: [], nfts: [] }))
        .finally(() => !cancelled && setLoading(false))
    }, 450)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [q, refresh])

  if (q.length < 3) return null
  return (
    <div className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-3 mb-4">
      <div className="flex items-center gap-2 text-xs text-ergo-muted mb-2">
        Everything on chain named “{q}”, listed or not
        {loading && <Loader2 size={12} className="animate-spin" />}
      </div>
      {data && data.collections.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-3">
          {data.collections.map((c) => (
            <button key={c.id} type="button" onClick={() => onCollection(c.id)} className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-full border border-ergo-border hover:border-ergo-orange/60 hover:text-ergo-orange">
              {c.name}
              {c.verified && <VerifiedBadge size={12} />}
            </button>
          ))}
        </div>
      )}
      {data && data.nfts.length === 0 && !loading && <p className="text-ergo-muted text-xs">No NFT on chain matches that name.</p>}
      {data && data.nfts.length > 0 && (
        <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
          {data.nfts.map((n) => (
            <li key={n.tokenId} className="flex items-center gap-2 rounded-md p-1.5 hover:bg-white/5">
              <button type="button" onClick={() => onOpen(n.tokenId)} className="flex items-center gap-2 min-w-0 flex-1 text-left">
                <NftImage tokenId={n.tokenId} name={n.name} hasImage={n.hasImage} sensitive={n.sensitive} className="w-10 h-10 rounded flex-none" />
                <span className="min-w-0">
                  <span className="block text-sm truncate">{n.name}</span>
                  <span className="flex items-center gap-1 text-[0.7rem] text-ergo-muted min-w-0">
                    <span className="truncate">{n.collection?.name ?? '…'}</span>
                    {n.collection?.verified && <VerifiedBadge size={11} />}
                  </span>
                </span>
              </button>
              {n.collection && (
                <button type="button" onClick={() => onCollection(n.collection!.id)} className="text-[0.65rem] text-ergo-muted hover:text-ergo-orange flex-none" title="Open this collection">
                  collection
                </button>
              )}
              <a href={`/token/${n.tokenId}`} target="_blank" rel="noopener noreferrer" className="p-1 text-ergo-muted hover:text-ergo-orange flex-none" title="Token on the chain explorer">
                <ExternalLink size={12} />
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
