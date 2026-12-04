// NFT collections for the marketplace. Ergo NFTs rarely carry a reliable
// collection field (Ergoats' "collection" differs on every token), so a
// collection here is: the NFT's base name (its name minus the numbering)
// plus the address that minted it (the owner of its issuer box). The
// minter keeps a copycat with the same name apart; verified collections
// (data/verifiedCollections.ts) can span several minters.
import { createHash } from 'node:crypto'
import { VERIFIED_COLLECTIONS, type VerifiedCollection } from '../data/verifiedCollections.js'
import { getCachedMeta, queueMeta, type NftMeta } from './meta.js'
import { minterKeyOf } from './minter.js'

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

export interface NftIdentity {
  tokenId: string
  name: string
  minter: string | null // minter key (nft/minter.ts)
  issuerTokens: string[] // tokens in the issuer box (EIP-34)
  collectionName?: string | null // name of its EIP-34 collection token, if known
}

const matches = (c: VerifiedCollection, n: NftIdentity) =>
  !!c.collectionTokens?.some((t) => n.issuerTokens.includes(t)) ||
  !!c.tokenIds?.has(n.tokenId) ||
  (!!n.minter && !!c.minters?.includes(n.minter) && (!c.names || c.names.some((re) => re.test(n.name))))

// Which collection an NFT belongs to: a verified one if it qualifies; else
// its EIP-34 collection when its issuer box holds exactly one token (the
// collection token); else base name + minter.
export function collectionOf(n: NftIdentity, verified: VerifiedCollection[] = VERIFIED_COLLECTIONS): CollectionRef {
  const v = verified.find((c) => matches(c, n))
  if (v) return { id: v.slug, name: v.name, verified: true }
  if (n.issuerTokens.length === 1) {
    const token = n.issuerTokens[0]
    return { id: `c-${token.slice(0, 16)}`, name: n.collectionName || displayName(n.name), verified: false }
  }
  const base = baseName(n.name)
  const hash = createHash('sha256').update(`${base}|${n.minter ?? ''}`).digest('hex').slice(0, 8)
  return { id: `${slugify(base)}-${hash}`, name: displayName(n.name), verified: false }
}

function displayName(name: string): string {
  const d = name.trim().replace(/\s*[#№]?\s*\d+\s*$/u, '').trim()
  return (d.includes(' - ') ? d.slice(d.lastIndexOf(' - ') + 3) : d) || name
}

// The collection of a cached NFT. An EIP-34 collection token's own name
// comes from its metadata, fetched in the background the first time.
export function collectionRefOf(m: NftMeta): CollectionRef {
  const token = m.issuerTokens.length === 1 ? m.issuerTokens[0] : null
  let collectionName: string | null = null
  if (token) {
    const tm = getCachedMeta(token)
    if (tm) collectionName = tm.name
    else queueMeta([token])
  }
  return collectionOf({
    tokenId: m.tokenId,
    name: m.name,
    minter: m.issuerErgoTree ? minterKeyOf(m.issuerErgoTree) : null,
    issuerTokens: m.issuerTokens,
    collectionName,
  })
}
