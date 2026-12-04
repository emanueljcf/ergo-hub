import { useState } from 'react'
import { EyeOff, Image as ImageIcon } from 'lucide-react'
import { colorForSymbol } from '../lib/tokens.ts'
import { useShowSensitive } from '../hooks/useShowSensitive.ts'

// Bumped when served images change meaning (v2: flagged images became
// thumbnails), so browsers don't keep an old cached copy.
const IMAGE_VERSION = 2

// An NFT's image through our backend proxy (/api/nft/image), never straight
// from the minter's host: the visitor's IP stays private. Images flagged as
// nudity (backend nft/nsfw.ts) arrive as a tiny thumbnail, shown blurred
// with a click-to-view; the full image is only fetched once revealed.
export function NftImage({
  tokenId,
  name,
  hasImage = true,
  sensitive = false,
  className = '',
}: {
  tokenId: string
  name: string
  hasImage?: boolean
  sensitive?: boolean
  className?: string
}) {
  const [failed, setFailed] = useState(false)
  const [showAll] = useShowSensitive()
  const [revealed, setRevealed] = useState(false)
  if (!hasImage || failed || !tokenId) {
    return (
      <div className={`flex items-center justify-center ${className}`} style={{ background: `${colorForSymbol(name)}22` }}>
        <ImageIcon size={22} className="text-ergo-muted" />
      </div>
    )
  }
  const reveal = !sensitive || showAll || revealed
  const src = `/api/nft/image/${tokenId}?v=${IMAGE_VERSION}${sensitive && reveal ? '&reveal=1' : ''}`
  return (
    <div className={`relative overflow-hidden ${className}`}>
      <img
        src={src}
        alt={name}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className={`w-full h-full object-cover bg-ergo-raised ${reveal ? '' : 'blur-xl scale-110'}`}
      />
      {!reveal && (
        <span
          role="button"
          tabIndex={0}
          onClick={(e) => {
            e.stopPropagation()
            setRevealed(true)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.stopPropagation()
              setRevealed(true)
            }
          }}
          className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/40 text-ergo-text text-xs font-medium cursor-pointer"
        >
          <EyeOff size={18} />
          Sensitive
          <span className="text-[0.65rem] text-ergo-muted">click to view</span>
        </span>
      )}
    </div>
  )
}
