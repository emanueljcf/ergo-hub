// NFT collections for the marketplace. Ergo NFTs rarely carry a reliable
// collection field (Ergoats' "collection" differs on every token), so a
// collection here is: the NFT's base name (its name minus the numbering)
// plus the address that minted it (the owner of its issuer box). The
// minter keeps a copycat with the same name apart; verified collections
// (data/verifiedCollections.ts) can span several minters.
import { createHash } from 'node:crypto'
import { VERIFIED_COLLECTIONS, type VerifiedCollection } from '../data/verifiedCollections.js'

// "Ergo Champions #1018" → "ergo champions"; "Ergoats #00064" → "ergoats";
// "Ergomixer Sloth - Ethugees #09" → "ethugees" (series named
// "<item> - <collection>").
export function baseName(name: string): string {
  let n = name.trim().replace(/\s*[#№]?\s*\d+\s*$/u, '').trim()
  const dash = n.lastIndexOf(' - ')
  if (dash > 0) n = n.slice(dash + 3)
  return n.trim().toLowerCase() || name.trim().toLowerCase()
}

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'nft'

export interface CollectionRef {
  id: string
  name: string
  verified: boolean
}

// Which collection an NFT belongs to, from its name and minter address.
export function collectionOf(name: string, minter: string | null, verified: VerifiedCollection[] = VERIFIED_COLLECTIONS): CollectionRef {
  const base = baseName(name)
  const v = minter ? verified.find((c) => c.minters.includes(minter) && (!c.names || c.names.some((re) => re.test(name)))) : undefined
  if (v) return { id: v.slug, name: v.name, verified: true }
  const display = name.trim().replace(/\s*[#№]?\s*\d+\s*$/u, '').trim()
  const shown = display.includes(' - ') ? display.slice(display.lastIndexOf(' - ') + 3) : display
  const hash = createHash('sha256').update(`${base}|${minter ?? ''}`).digest('hex').slice(0, 8)
  return { id: `${slugify(base)}-${hash}`, name: shown || name, verified: false }
}
