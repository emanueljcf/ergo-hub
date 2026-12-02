import { useEffect, useState } from 'react'
import { X, ExternalLink, Image as ImageIcon, Copy, Check } from 'lucide-react'
import { useNftMetadata } from '../hooks/useNftMetadata.ts'
import { colorForSymbol } from '../lib/tokens.ts'

interface Props {
  tokenId: string
  fallbackName: string
  amount: number
  onClose: () => void
}

// Opened by clicking an NFT tile in PortfolioPanels' grid — a zoomed-in
// look at that one NFT (image, collection/number if we found them,
// description, token id) instead of the small placeholder tile alone.
export function NftModal({ tokenId, fallbackName, amount, onClose }: Props) {
  const { data, loading, error } = useNftMetadata(tokenId)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const name = data?.name ?? fallbackName
  const color = colorForSymbol(name)

  const copyTokenId = () => {
    navigator.clipboard.writeText(tokenId).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/70 flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="bg-ergo-panel border border-ergo-border rounded-lg max-w-md w-full max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-ergo-border">
          <h2 className="font-semibold text-sm truncate pr-3">{name}</h2>
          <button type="button" onClick={onClose} className="text-ergo-muted hover:text-ergo-text transition-colors flex-none" title="Close">
            <X size={18} />
          </button>
        </div>

        <div className="aspect-square bg-ergo-raised flex items-center justify-center overflow-hidden">
          {data?.image ? (
            <img src={data.image} alt={name} className="w-full h-full object-contain" />
          ) : (
            <div
              className="w-full h-full flex items-center justify-center text-white/70"
              style={{ background: `linear-gradient(135deg, ${color}33, ${color}11)` }}
            >
              <ImageIcon size={48} />
            </div>
          )}
        </div>

        <div className="p-4 flex flex-col gap-3 text-sm">
          {loading && <p className="text-ergo-muted text-xs">Loading metadata…</p>}
          {error && <p className="text-ergo-down text-xs">{error}</p>}

          {(data?.collection || data?.index != null) && (
            <div className="flex items-center gap-2 flex-wrap">
              {data?.collection && (
                <span className="text-xs font-mono bg-ergo-raised border border-ergo-chrome/20 rounded-full px-2.5 py-1 text-ergo-muted">
                  {data.collection}
                </span>
              )}
              {data?.index != null && (
                <span className="text-xs font-mono bg-ergo-raised border border-ergo-chrome/20 rounded-full px-2.5 py-1 text-ergo-muted">
                  #{data.index}
                </span>
              )}
            </div>
          )}

          {data?.description && <p className="text-ergo-muted text-xs leading-relaxed">{data.description}</p>}

          <div className="flex items-center justify-between text-xs">
            <span className="text-ergo-muted">Amount held</span>
            <span className="font-mono">{amount}</span>
          </div>

          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-ergo-muted flex-none">Token ID</span>
            <button
              type="button"
              onClick={copyTokenId}
              title="Copy token id"
              className="font-mono text-ergo-muted hover:text-ergo-text transition-colors flex items-center gap-1.5 min-w-0"
            >
              <span className="truncate">{tokenId}</span>
              {copied ? <Check size={12} className="text-ergo-up flex-none" /> : <Copy size={12} className="flex-none" />}
            </button>
          </div>

          <a
            href={`https://explorer.ergoplatform.com/en/token/${tokenId}`}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-center gap-1.5 text-xs text-ergo-muted hover:text-ergo-orange transition-colors border border-ergo-chrome/20 rounded-md px-3 py-2 mt-1"
          >
            View on Explorer <ExternalLink size={11} />
          </a>
        </div>
      </div>
    </div>
  )
}
