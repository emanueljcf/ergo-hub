// A wallet's recent NFT purchases and sales (My NFTs → Activity), read from
// its own transactions: any transaction that spent a sale box (ours or
// SkyHarbor's) or one of our offer boxes is a marketplace trade, and the
// side the wallet was on follows from where the NFT and the payment went.
// Nothing is stored; it's the chain, filtered.
import { createRequire } from 'node:module'
import { EXPLORER_URL } from '../ergo/explorerClient.js'
import { addressToErgoTree } from '../ergo/address.js'
import { NFT_OFFER_CONTRACT, NFT_SALE_CONTRACT } from './contractTrees.js'
import { SKYHARBOR_SALE_ADDRESS } from './market.js'
import { getCachedMeta, queueMeta } from './meta.js'

const require = createRequire(import.meta.url)
const w = require('ergo-lib-wasm-nodejs') as typeof import('ergo-lib-wasm-nodejs')

const SKY_TREE = addressToErgoTree(SKYHARBOR_SALE_ADDRESS)!

interface TxBox {
  boxId?: string
  address: string
  ergoTree?: string
  value: number
  assets: { tokenId: string; amount: number }[]
  additionalRegisters?: Record<string, { serializedValue: string } | undefined>
}

interface Tx {
  id: string
  timestamp: number
  inclusionHeight: number
  inputs: TxBox[]
  outputs: TxBox[]
}

export type TradeRole =
  | 'bought'
  | 'sold'
  | 'listed'
  | 'repriced'
  | 'delisted'
  | 'offered'
  | 'offer-changed'
  | 'offer-withdrawn'
  | 'minted'

export interface NftTrade {
  txId: string
  timestamp: number
  nftId: string
  name: string | null
  priceNano: string
  role: TradeRole
  venue: 'hub' | 'skyharbor'
}

const decode = (hex: string | undefined): unknown => {
  try {
    return hex ? w.Constant.decode_from_base16(hex).to_js() : undefined
  } catch {
    return undefined
  }
}
const hexOf = (v: unknown) => (v instanceof Uint8Array ? Buffer.from(v).toString('hex') : null)

function treeOf(b: TxBox): string | null {
  return b.ergoTree ?? addressToErgoTree(b.address)
}

// Pure, for tests: what one transaction did, from `mine`'s side.
export function tradesIn(tx: Tx, mine: Set<string>): NftTrade[] {
  const myTrees = new Set([...mine].map((a) => addressToErgoTree(a)).filter((t): t is string => t != null))
  const out: NftTrade[] = []
  const push = (nftId: string, priceNano: string, role: TradeRole, venue: NftTrade['venue']) =>
    out.push({ txId: tx.id, timestamp: tx.timestamp, nftId, name: null, priceNano, role, venue })
  const reg = (b: TxBox, r: string) => decode(b.additionalRegisters?.[r]?.serializedValue)
  const nftToMe = (id: string) => tx.outputs.some((o) => myTrees.has(treeOf(o) ?? '') && o.assets.some((a) => a.tokenId === id))
  const handled = new Set<string>()

  // Spent contract boxes: purchases, sales, edits, cancels, accepted offers.
  for (const input of tx.inputs) {
    const tree = treeOf(input)
    if (tree === NFT_SALE_CONTRACT.ergoTree || tree === SKY_TREE) {
      const venue = tree === SKY_TREE ? 'skyharbor' : 'hub'
      const nftId = input.assets[0]?.tokenId
      const price = reg(input, 'R4')
      const seller = hexOf(reg(input, 'R5'))
      if (!nftId || typeof price !== 'string' || !seller) continue
      handled.add(nftId)
      const paid = tx.outputs.some((o) => treeOf(o) === seller && o.additionalRegisters?.R4 != null && !o.assets.some((a) => a.tokenId === nftId))
      const relisted = tx.outputs.find((o) => treeOf(o) === tree && o.assets.some((a) => a.tokenId === nftId))
      if (paid) {
        if (myTrees.has(seller)) push(nftId, price, 'sold', venue)
        else if (nftToMe(nftId)) push(nftId, price, 'bought', venue)
      } else if (myTrees.has(seller)) {
        const newPrice = relisted ? reg(relisted, 'R4') : null
        push(nftId, typeof newPrice === 'string' ? newPrice : price, relisted ? 'repriced' : 'delisted', venue)
      }
    } else if (tree === NFT_OFFER_CONTRACT.ergoTree) {
      const nftId = hexOf(reg(input, 'R4'))
      const buyer = hexOf(reg(input, 'R5'))
      if (!nftId || !buyer) continue
      handled.add(`offer:${nftId}`)
      const delivered = tx.outputs.some((o) => treeOf(o) === buyer && o.assets.some((a) => a.tokenId === nftId))
      const replaced = tx.outputs.find((o) => treeOf(o) === NFT_OFFER_CONTRACT.ergoTree && hexOf(reg(o, 'R4')) === nftId)
      if (delivered) {
        if (myTrees.has(buyer)) push(nftId, String(input.value), 'bought', 'hub')
        else if (tx.inputs.some((i) => myTrees.has(treeOf(i) ?? '') && i.assets.some((a) => a.tokenId === nftId))) push(nftId, String(input.value), 'sold', 'hub')
      } else if (myTrees.has(buyer)) {
        push(nftId, String(replaced ? replaced.value : input.value), replaced ? 'offer-changed' : 'offer-withdrawn', 'hub')
      }
    }
  }

  // Tokens and NFTs this transaction created for the wallet: a new token's
  // id is the transaction's first input's box id.
  const newId = tx.inputs[0]?.boxId
  if (newId && !handled.has(newId)) {
    const amount = tx.outputs.filter((o) => myTrees.has(treeOf(o) ?? '')).reduce((sum, o) => sum + (o.assets.find((a) => a.tokenId === newId)?.amount ?? 0), 0)
    if (amount > 0) push(newId, '0', 'minted', 'hub')
  }

  // New contract boxes that didn't replace a spent one: listings and offers.
  for (const o of tx.outputs) {
    const tree = treeOf(o)
    if (tree === NFT_SALE_CONTRACT.ergoTree) {
      const nftId = o.assets[0]?.tokenId
      const seller = hexOf(reg(o, 'R5'))
      const price = reg(o, 'R4')
      if (nftId && seller && myTrees.has(seller) && typeof price === 'string' && !handled.has(nftId)) push(nftId, price, 'listed', 'hub')
    } else if (tree === NFT_OFFER_CONTRACT.ergoTree) {
      const nftId = hexOf(reg(o, 'R4'))
      const buyer = hexOf(reg(o, 'R5'))
      if (nftId && buyer && myTrees.has(buyer) && !handled.has(`offer:${nftId}`)) push(nftId, String(o.value), 'offered', 'hub')
    }
  }
  return out
}

export async function getNftActivity(addresses: string[]): Promise<NftTrade[]> {
  const mine = new Set(addresses)
  const seen = new Set<string>()
  const trades: NftTrade[] = []
  for (const address of addresses) {
    const res = await fetch(`${EXPLORER_URL}/api/v1/addresses/${address}/transactions?offset=0&limit=100`, { signal: AbortSignal.timeout(60_000) })
    if (!res.ok) continue
    const { items } = (await res.json()) as { items: Tx[] }
    for (const tx of items) {
      if (seen.has(tx.id)) continue
      seen.add(tx.id)
      trades.push(...tradesIn(tx, mine))
    }
  }
  queueMeta([...new Set(trades.map((t) => t.nftId))], true)
  return trades
    .map((t) => ({ ...t, name: getCachedMeta(t.nftId)?.name ?? null }))
    .sort((a, b) => b.timestamp - a.timestamp)
}
