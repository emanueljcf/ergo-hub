import { useState } from 'react'
import { Image as ImageIcon } from 'lucide-react'
import { colorForSymbol } from '../lib/tokens.ts'

// An NFT's image through our backend proxy (/api/nft/image), never straight
// from the minter's host: the visitor's IP stays private. Falls back to a
// coloured tile with the name's initial.
export function NftImage({ tokenId, name, hasImage = true, className = '' }: { tokenId: string; name: string; hasImage?: boolean; className?: string }) {
  const [failed, setFailed] = useState(false)
  if (!hasImage || failed) {
    return (
      <div className={`flex items-center justify-center ${className}`} style={{ background: `${colorForSymbol(name)}22` }}>
        <ImageIcon size={22} className="text-ergo-muted" />
      </div>
    )
  }
  return (
    <img
      src={`/api/nft/image/${tokenId}`}
      alt={name}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={`object-cover bg-ergo-raised ${className}`}
    />
  )
}
