// "Find NFT": any NFT on chain by name or token id, not just listed ones,
// each with its collection (nft/collections.ts). Names are searched in the
// local token index (prices/tokenIndex.ts) once it has caught up with the
// chain, else through the Explorer's token search (case-sensitive, matches
// the start of a name).
import { EXPLORER_URL } from '../ergo/explorerClient.js'
import { VERIFIED_COLLECTIONS } from '../data/verifiedCollections.js'
import { collectionRefOf, type CollectionRef } from './collections.js'
import { getMeta } from './meta.js'
import { isFlagged } from './nsfw.js'
import { db } from '../db/database.js'
import { tokenIndexReady } from '../prices/tokenIndex.js'

const searchStmt = db.prepare<{ like: string; prefix: string }, { token_id: string; name: string }>(
  `SELECT token_id, name FROM token_index
   WHERE name_lower LIKE @like ESCAPE '\\' AND decimals = 0 AND emission <= 10000
   ORDER BY (name_lower LIKE @prefix ESCAPE '\\') DESC, height ASC LIMIT 12`,
)
// NFTs this site has already seen (listings, wallets, earlier searches),
// matched in any casing: covers names the Explorer's case-sensitive search
// misses ("cyberegg" → "CyberEgg #184") until the token index is ready.
const seenStmt = db.prepare<{ like: string }, { token_id: string; name: string }>(
  `SELECT token_id, name FROM nft_meta WHERE lower(name) LIKE @like ESCAPE '\\' AND decimals = 0 LIMIT 12`,
)
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`)

export interface FoundNft {
  tokenId: string
  name: string
  hasImage: boolean
  sensitive: boolean
  collection: CollectionRef | null
}

const withTimeout = <T>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))])

async function describe(tokenId: string, fallbackName: string): Promise<FoundNft> {
  // Don't hold the answer for slow metadata: what isn't cached yet shows
  // without its collection, and is cached for the next search.
  const m = await withTimeout(getMeta(tokenId), 3000)
  return {
    tokenId,
    name: m?.name ?? fallbackName,
    hasImage: m ? !!m.image : true,
    sensitive: isFlagged(tokenId) === true || !!m?.explicit,
    collection: m ? collectionRefOf(m) : null,
  }
}

async function explorerSearch(query: string) {
  const res = await fetch(`${EXPLORER_URL}/api/v1/tokens/search?query=${encodeURIComponent(query)}&limit=40`, { signal: AbortSignal.timeout(15_000) }).catch(() => null)
  if (!res?.ok) return []
  return ((await res.json().catch(() => ({ items: [] }))) as { items: { id: string; name: string | null; emissionAmount: number; decimals: number }[] }).items
}

// Answers for a couple of minutes, so typing back and forth is instant.
const cache = new Map<string, { at: number; result: Promise<FindResult> }>()
const CACHE_MS = 2 * 60_000
type FindResult = { collections: { id: string; name: string; verified: boolean }[]; nfts: FoundNft[] }

export function findNfts(q: string): Promise<FindResult> {
  const key = q.trim().toLowerCase()
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.result
  if (cache.size > 500) cache.clear()
  const result = search(q)
  cache.set(key, { at: Date.now(), result })
  result.catch(() => cache.delete(key))
  return result
}

async function search(q: string): Promise<FindResult> {
  const query = q.trim()
  if (/^[0-9a-f]{64}$/i.test(query)) {
    const nft = await describe(query.toLowerCase(), `${query.slice(0, 8)}…`)
    return { collections: [], nfts: [nft] }
  }
  const lower = query.toLowerCase()
  const collections = VERIFIED_COLLECTIONS.filter((c) => c.name.toLowerCase().includes(lower)).map((c) => ({ id: c.slug, name: c.name, verified: true }))
  let candidates: { id: string; name: string }[]
  if (tokenIndexReady()) {
    // Local index: any part of the name; names starting with the query first.
    candidates = searchStmt.all({ like: `%${escapeLike(lower)}%`, prefix: `${escapeLike(lower)}%` }).map((r) => ({ id: r.token_id, name: r.name }))
  } else {
    // Until the index has caught up with the chain: the public Explorer
    // (names starting with the query only).
    // It's case-sensitive, so "silver vip" also tries "Silver Vip", "SILVER
    // VIP"... and "Silver VIP" only matches as typed: common casings.
    const titled = lower.replace(/\b\p{L}/gu, (c) => c.toUpperCase())
    const casings = [...new Set([query, titled, titled.replace(/\b(\p{L}{2,3})\b/gu, (w) => w.toUpperCase()), lower, query.toUpperCase()])]
    const lists = await Promise.all(casings.map(explorerSearch))
    const seen = new Set<string>()
    const local = seenStmt.all({ like: `%${escapeLike(lower)}%` }).map((r) => ({ id: r.token_id, name: r.name, decimals: 0, emissionAmount: 1 }))
    // NFTs and small editions (serums, emotes), not fungible tokens.
    candidates = [...lists.flat(), ...local]
      .filter((t) => t.decimals === 0 && t.emissionAmount <= 10_000 && !seen.has(t.id) && seen.add(t.id))
      .slice(0, 12)
      .map((t) => ({ id: t.id, name: t.name ?? 'Unnamed' }))
  }
  const nfts = await Promise.all(candidates.map((t) => describe(t.id, t.name)))
  // Verified first: a copy with the same name sorts below the real one.
  nfts.sort((a, b) => Number(!!b.collection?.verified) - Number(!!a.collection?.verified))
  return { collections, nfts }
}
