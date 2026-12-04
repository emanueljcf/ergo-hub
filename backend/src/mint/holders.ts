// A token's holders right now, for Create → Airdrop's "proportional to
// holders" mode: every unspent box holding the token, summed per address.
// Contract addresses (pools, sale contracts, locks…) are kept but marked,
// since airdropping to them usually strands the tokens. Cached briefly.
import { EXPLORER_URL } from '../ergo/explorerClient.js'
import { getHolderSummary, isBootstrapped } from '../db/tokenBoxes.js'

// The Explorer's boxes-by-token pages take ~20s each (2026-12-04), so
// tokens our own balance index covers (every tracked token) are read from
// it; for the rest, at most this many boxes from the Explorer.
const MAX_BOXES = 2_000
const CACHE_MS = 10 * 60_000

export interface Holder {
  address: string
  amount: string
  p2pk: boolean
}

const cache = new Map<string, { at: number; result: Promise<{ holders: Holder[]; complete: boolean }> }>()

const isP2pk = (address: string) => address.startsWith('9') && address.length === 51

async function fetchHolders(tokenId: string): Promise<{ holders: Holder[]; complete: boolean }> {
  if (isBootstrapped(tokenId)) {
    const holders = getHolderSummary(tokenId)
      .filter((h) => h.amount_raw > 0)
      .map((h) => ({ address: h.address, amount: BigInt(Math.round(h.amount_raw)).toString(), p2pk: isP2pk(h.address) }))
    return { holders, complete: true }
  }
  const sums = new Map<string, bigint>()
  let scanned = 0
  let complete = false
  for (let offset = 0; offset < MAX_BOXES; offset += 100) {
    const res = await fetch(`${EXPLORER_URL}/api/v1/boxes/unspent/byTokenId/${tokenId}?offset=${offset}&limit=100`, { signal: AbortSignal.timeout(60_000) })
    if (!res.ok) throw new Error(`explorer: HTTP ${res.status}`)
    const { items } = (await res.json()) as { items: { address: string; assets: { tokenId: string; amount: number | string }[] }[] }
    for (const b of items) {
      for (const a of b.assets) if (a.tokenId === tokenId) sums.set(b.address, (sums.get(b.address) ?? 0n) + BigInt(a.amount))
    }
    scanned += items.length
    if (items.length < 100) {
      complete = true
      break
    }
  }
  void scanned
  const holders = [...sums]
    .map(([address, amount]) => ({ address, amount: amount.toString(), p2pk: isP2pk(address) }))
    .sort((a, b) => (BigInt(b.amount) > BigInt(a.amount) ? 1 : -1))
  return { holders, complete }
}

export function getHolders(tokenId: string) {
  const hit = cache.get(tokenId)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.result
  if (cache.size > 100) cache.clear()
  const result = fetchHolders(tokenId)
  cache.set(tokenId, { at: Date.now(), result })
  result.catch(() => cache.delete(tokenId))
  return result
}
