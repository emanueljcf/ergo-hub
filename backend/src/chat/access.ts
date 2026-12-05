// Who may use the chat: an address holding an NFT. For now any NFT (the
// user's choice, 2026-12-05); later one collection (premium) — set
// CHAT_NFT_IDS to a comma-separated list of the allowed NFT token ids and
// only those count. An NFT listed for sale on our marketplace or
// SkyHarbor still counts for its seller (also the user's choice).
//
// "NFT" = a holding of exactly 1 unit of a 0-decimal token, the same
// heuristic as the portfolio (routes/portfolio.ts).
import { nodeFirst } from '../ergo/fallbackClient.js'
import { NODE_URL } from '../ergo/nodeClient.js'
import { EXPLORER_URL } from '../ergo/explorerClient.js'
import { getMarket } from '../nft/market.js'

const ALLOWED = new Set(
  (process.env.CHAT_NFT_IDS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^[0-9a-f]{64}$/.test(s)),
)

export const ACCESS_RULE = ALLOWED.size > 0 ? 'an NFT from the members collection' : 'any NFT'

interface RawBalance {
  confirmed?: { tokens?: { tokenId: string; amount: number; decimals?: number | null }[] }
  tokens?: { tokenId: string; amount: number; decimals?: number | null }[]
}

async function balanceTokens(address: string) {
  const bal = await nodeFirst(
    async () => {
      const res = await fetch(`${NODE_URL}/blockchain/balance`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(address),
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) throw new Error(`node ${res.status}`)
      return (await res.json()) as RawBalance
    },
    async () => {
      const res = await fetch(`${EXPLORER_URL}/api/v1/addresses/${address}/balance/confirmed`, { signal: AbortSignal.timeout(30_000) })
      if (!res.ok) throw new Error(`Explorer ${res.status}`)
      return (await res.json()) as RawBalance
    },
  )
  return bal.confirmed?.tokens ?? bal.tokens ?? []
}

// Token decimals the node's balance may leave out.
const decimalsCache = new Map<string, number>()
async function decimalsOf(tokenId: string): Promise<number | null> {
  const hit = decimalsCache.get(tokenId)
  if (hit != null) return hit
  try {
    const res = await nodeFirst(
      () => fetch(`${NODE_URL}/blockchain/token/byId/${tokenId}`, { signal: AbortSignal.timeout(10_000) }),
      () => fetch(`${EXPLORER_URL}/api/v1/tokens/${tokenId}`, { signal: AbortSignal.timeout(20_000) }),
    )
    if (!res.ok) return null
    const d = ((await res.json()) as { decimals?: number }).decimals ?? 0
    if (decimalsCache.size > 50_000) decimalsCache.clear()
    decimalsCache.set(tokenId, d)
    return d
  } catch {
    return null
  }
}

async function holdsNft(address: string): Promise<boolean> {
  const listed = getMarket()?.listings.some((l) => l.seller === address && (ALLOWED.size === 0 || ALLOWED.has(l.nftId)))
  if (listed) return true
  for (const t of await balanceTokens(address)) {
    if (Number(t.amount) !== 1) continue
    if (ALLOWED.size > 0) {
      if (ALLOWED.has(t.tokenId)) return true
      continue
    }
    const d = t.decimals ?? (await decimalsOf(t.tokenId))
    if (d === 0) return true
  }
  return false
}

// Cached 10 minutes per address: a sold NFT loses access within that.
const TTL_MS = 10 * 60_000
const cache = new Map<string, { at: number; ok: Promise<boolean> }>()

export function hasAccess(address: string, fresh = false): Promise<boolean> {
  const hit = cache.get(address)
  if (!fresh && hit && Date.now() - hit.at < TTL_MS) return hit.ok
  const ok = holdsNft(address).catch((err) => {
    cache.delete(address) // don't remember a lookup failure
    throw err
  })
  if (cache.size > 20_000) cache.clear()
  cache.set(address, { at: Date.now(), ok })
  return ok
}

// Any of a session's proven addresses.
export async function anyHasAccess(addresses: string[], fresh = false): Promise<boolean> {
  for (const a of addresses) if (await hasAccess(a, fresh)) return true
  return false
}
