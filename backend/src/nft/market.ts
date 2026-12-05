// The NFT marketplace's current state, read from the chain every few
// minutes: unspent boxes at our sale and offer contracts (nft/contracts/),
// plus SkyHarbor's ERG sale contract (V1.1 "edits and offers", published at
// github.com/skyharbor-market/contracts), so its ~1,500 listings can be
// browsed and bought here too.
import { createRequire } from 'node:module'
import { EXPLORER_URL } from '../ergo/explorerClient.js'
import { ergoTreeToAddress } from '../ergo/address.js'
import { NFT_OFFER_CONTRACT, NFT_SALE_CONTRACT } from './contractTrees.js'
import { getCachedMeta, queueMeta } from './meta.js'
import { collectionRefOf } from './collections.js'
import { minterKeyOf } from './minter.js'
import { isFlagged } from './nsfw.js'
import { queueNsfwCheck } from './image.js'

const require = createRequire(import.meta.url)
const w = require('ergo-lib-wasm-nodejs') as typeof import('ergo-lib-wasm-nodejs')

export const SKYHARBOR_SALE_ADDRESS =
  '26tpZU6i6zeBRuzZVo7tr47zjArAxkHP8x7ijiRbbrvLhySvSU84bH8wNPGGG27EwhJfJLe7bvRPv6B1jQFQqrWUQqBX1XJpVGoiNgveance6JFZ4mKv1KkRE8nBSB3jKBGnVJjJF6wR1Z8YXRsUqrTff4bfmtbhaRRjibnDDtKhS71spfjjTBeU1AhhQpitCDg4NFxmTLyV1arE7G2riZKzDryjWnCiEJGzWNxYtVt8uDxd3qNSRE5sHECwcsb98x7rn4q4FyHMvvWrRMPFfVgAQd5wHCAHwhMEdqUrSFQVkmUMavju8CLAgCNcVFjUBKPX4ooEHLUw3QkxS9Jp6fAFAGmzJ6QVD71mAZYMYhoEQnFyUBx1txJjVJjCrcZsW43dimbt5su4ahATJ8qRtWgwat8vTViTVXAcBmUSnqbqhAqTCxcsS5EFS6ApJSfthPHYUyXwtcbTptfdnUx1e5hEiGcwxoQ8ivufNNiZE9xkxi4nsBBrBVBJ7pfSSoHvbodkzLrq91RHYrvuatyLuBSxgJxs198xUQhULqxmWwgthJLrG5VVfVYH'
// SkyHarbor's 2% service fee output: their contract compares propositionBytes
// with fromBase58("1sw5t6…"), i.e. this is the ErgoTree itself in base58,
// not an address. (It's the P2PK 9h9ssEYy… that received the 2% in a real
// purchase.)
export const SKYHARBOR_SERVICE_TREE_B58 = '1sw5t6iJRxzSjNGvSRw8kcaTADxEG52wGMVgSjdXPLMbhvUM'

const SYNC_MS = 3 * 60_000
const PAGE = 500

export interface Listing {
  source: 'hub' | 'skyharbor'
  boxId: string
  nftId: string
  priceNano: string
  seller: string // address
  sellerPk: string | null // GroupElement hex: who can cancel/edit
  reservedFor: string | null // address, for a counter-offer
  creationHeight: number
}

export interface Offer {
  boxId: string
  nftId: string
  bidNano: string
  buyer: string
  buyerPk: string | null
  creationHeight: number
}

interface ExplorerBox {
  boxId: string
  value: number
  creationHeight: number
  assets: { tokenId: string; amount: number }[]
  additionalRegisters: Record<string, { serializedValue: string } | undefined>
}

const decode = (hex: string | undefined): unknown => {
  if (!hex) return undefined
  try {
    return w.Constant.decode_from_base16(hex).to_js()
  } catch {
    return undefined
  }
}
const bytesHex = (v: unknown) => (v instanceof Uint8Array ? Buffer.from(v).toString('hex') : null)
const addressOf = (tree: string) => ergoTreeToAddress(tree, tree.startsWith('0008cd') ? 1 : 3)
// GroupElement registers serialize as 07 + 33 bytes.
const pkOf = (hex: string | undefined) => (hex && hex.startsWith('07') && hex.length === 68 ? hex.slice(2) : null)

async function unspentAt(address: string): Promise<ExplorerBox[]> {
  const all: ExplorerBox[] = []
  for (let offset = 0; ; offset += PAGE) {
    let page: { items: ExplorerBox[]; total: number } | null = null
    for (let attempt = 0; attempt < 3 && !page; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, 2000 * attempt))
      try {
        const res = await fetch(`${EXPLORER_URL}/api/v1/boxes/unspent/byAddress/${address}?offset=${offset}&limit=${PAGE}`, {
          signal: AbortSignal.timeout(120_000),
        })
        if (res.ok) page = (await res.json()) as { items: ExplorerBox[]; total: number }
      } catch {
        // retried
      }
    }
    if (!page) throw new Error('Explorer unavailable')
    all.push(...page.items)
    if (offset + PAGE >= page.total) return all
  }
}

function parseSale(b: ExplorerBox, source: Listing['source']): Listing | null {
  const nft = b.assets[0]
  const price = decode(b.additionalRegisters.R4?.serializedValue)
  const sellerTree = bytesHex(decode(b.additionalRegisters.R5?.serializedValue))
  if (!nft || nft.amount !== 1 || typeof price !== 'string' || !sellerTree) return null
  const reserved = source === 'hub' ? bytesHex(decode(b.additionalRegisters.R8?.serializedValue)) : null
  return {
    source,
    boxId: b.boxId,
    nftId: nft.tokenId,
    priceNano: price,
    seller: addressOf(sellerTree),
    sellerPk: pkOf(b.additionalRegisters.R7?.serializedValue),
    reservedFor: reserved ? addressOf(reserved) : null,
    creationHeight: b.creationHeight,
  }
}

function parseOffer(b: ExplorerBox): Offer | null {
  const nftId = bytesHex(decode(b.additionalRegisters.R4?.serializedValue))
  const buyerTree = bytesHex(decode(b.additionalRegisters.R5?.serializedValue))
  if (!nftId || !buyerTree) return null
  return {
    boxId: b.boxId,
    nftId,
    bidNano: String(b.value),
    buyer: addressOf(buyerTree),
    buyerPk: pkOf(b.additionalRegisters.R7?.serializedValue),
    creationHeight: b.creationHeight,
  }
}

let state: { listings: Listing[]; offers: Offer[]; syncedAt: number } | null = null

async function syncOnce(): Promise<void> {
  const [hubSales, hubOffers, sky] = await Promise.all([
    unspentAt(NFT_SALE_CONTRACT.address),
    unspentAt(NFT_OFFER_CONTRACT.address),
    unspentAt(SKYHARBOR_SALE_ADDRESS).catch(() => null),
  ])
  const listings = [
    ...hubSales.map((b) => parseSale(b, 'hub')),
    // Keep SkyHarbor's previous listings if the Explorer failed on them only.
    ...(sky ? sky.map((b) => parseSale(b, 'skyharbor')) : (state?.listings.filter((l) => l.source === 'skyharbor') ?? [])),
  ].filter((l): l is Listing => l != null)
  const offers = hubOffers.map(parseOffer).filter((o): o is Offer => o != null)
  state = { listings, offers, syncedAt: Date.now() }
  const ids = [...new Set([...listings.map((l) => l.nftId), ...offers.map((o) => o.nftId)])]
  queueMeta(ids)
  queueNsfwCheck(ids.filter((id) => getCachedMeta(id)?.image))
}

export async function nftMarketSyncLoop(): Promise<void> {
  for (;;) {
    try {
      await syncOnce()
    } catch (err) {
      console.error('nft market sync failed, retrying next cycle', err)
    }
    await new Promise((resolve) => setTimeout(resolve, SYNC_MS))
  }
}

// The market with whatever metadata is cached so far (the rest fills in
// over the next minutes, see nft/meta.ts).
export function getMarket() {
  if (!state) return null
  const metaOf = (id: string) => {
    const m = getCachedMeta(id)
    if (!m) return null
    const c = collectionRefOf(m)
    return {
      name: m.name,
      collection: c.name,
      collectionId: c.id,
      verified: c.verified,
      // The nudity check, or the creator's own EIP-24 explicit flag.
      sensitive: isFlagged(id) === true || m.explicit,
      hasImage: !!m.image,
      royaltyPerMille: m.royalties.reduce((s, r) => s + r.perMille, 0),
    }
  }
  return {
    syncedAt: state.syncedAt,
    listings: state.listings.map((l) => ({ ...l, meta: metaOf(l.nftId) })),
    offers: state.offers.map((o) => ({ ...o, meta: metaOf(o.nftId) })),
  }
}

// One row per collection that has NFTs listed right now: cover, floor
// price, how many are listed. Verified first, then busiest.
export function getCollections() {
  const market = getMarket()
  if (!market) return null
  const groups = new Map<string, { id: string; name: string; verified: boolean; listed: number; floorNano: bigint; coverNftId: string | null; coverHasImage: boolean }>()
  for (const l of market.listings) {
    if (!l.meta || l.reservedFor) continue
    let g = groups.get(l.meta.collectionId)
    if (!g) {
      g = { id: l.meta.collectionId, name: l.meta.collection, verified: l.meta.verified, listed: 0, floorNano: BigInt(l.priceNano), coverNftId: null, coverHasImage: false }
      groups.set(g.id, g)
    }
    g.listed++
    if (BigInt(l.priceNano) < g.floorNano) g.floorNano = BigInt(l.priceNano)
    if (!g.coverHasImage && l.meta.hasImage) {
      g.coverNftId = l.nftId
      g.coverHasImage = true
    } else if (!g.coverNftId) g.coverNftId = l.nftId
  }
  return [...groups.values()]
    .map((g) => ({ ...g, floorNano: g.floorNano.toString() }))
    .sort((a, b) => Number(b.verified) - Number(a.verified) || b.listed - a.listed || a.name.localeCompare(b.name))
}
