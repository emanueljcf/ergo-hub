import { BadgeCheck } from 'lucide-react'

// Shown next to a verified NFT collection's name (the site owner's curated
// list, backend data/verifiedCollections.ts).
export function VerifiedBadge({ size = 14 }: { size?: number }) {
  return (
    <span title="Verified collection" className="inline-flex text-ergo-orange flex-none" aria-label="Verified collection">
      <BadgeCheck size={size} />
    </span>
  )
}
