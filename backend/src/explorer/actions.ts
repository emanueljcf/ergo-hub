// What a transaction did, as an action a person would name ("took an NFT
// off sale", "bought it for 7 ERG"), and which of its addresses belong to
// one wallet. Pure, from the transaction alone, so it works for pending
// transactions too (the database knows only confirmed ones).
//
// Wallets: a UTXO wallet pays with whole coins and takes the change back,
// often at another of its addresses (Nautilus has a change address), so a
// transaction can look like "sent everything to someone" when nothing left
// the wallet at all. We group addresses that are the same wallet:
//  - every key-protected (P2PK) address among the inputs: the signer holds
//    all their keys (common-input ownership);
//  - for a recognized marketplace action, every P2PK output that isn't a
//    payment to someone else (payments carry the contract box's id in R4,
//    and an offer's NFT goes to the buyer's tree): that's change;
//  - otherwise, one P2PK output that took every kind of token the signer
//    gave up (at least two kinds): almost surely the wallet's change
//    address. Marked not `sure`.
import { addressToErgoTree, ergoTreeToAddress } from '../ergo/address.js'
import { NFT_OFFER_CONTRACT, NFT_SALE_CONTRACT } from '../nft/contractTrees.js'
import { SKYHARBOR_SALE_ADDRESS } from '../nft/skyharbor.js'
import { FEE_ADDRESS, type XBox, type XTx } from './model.js'

export type XActionKind = 'nft-buy' | 'nft-list' | 'nft-reprice' | 'nft-delist' | 'offer-make' | 'offer-change' | 'offer-withdraw' | 'offer-accept'

export interface XAction {
  kind: XActionKind
  venue: 'Ergo Hub' | 'SkyHarbor'
  nftId: string
  nftName: string | null
  price: string // nanoERG: the listing price or the bid
  oldPrice?: string // a repriced listing or changed bid
  actor: string | null // the wallet that did it (its main address)
  counterparty: string | null // the seller (a purchase) or the bidder (an accepted offer)
  text: string // without the actor: "Took Mage #1 off sale on Ergo Hub"
}

export interface XWallet {
  addresses: string[] // the main one first
  sure: boolean
}

const SKY_TREE = addressToErgoTree(SKYHARBOR_SALE_ADDRESS)
const isP2pk = (a: string) => /^9/.test(a) && a !== FEE_ADDRESS
const reg = (b: XBox, key: string) => b.registers.find((r) => r.key === key)
const regValue = (b: XBox, key: string) => reg(b, key)?.value ?? null
// A payment for a contract box carries that box's id as R4 (Coll[Byte]).
const paysFor = (o: XBox, boxId: string) => reg(o, 'R4')?.hex === `0e20${boxId}`
const ergText = (nano: string) => `${Number((Number(nano) / 1e9).toPrecision(6))} ERG`
const treeAddress = (hex: string | null) => {
  if (!hex) return null
  try {
    return /^0008cd[0-9a-f]{66}$/.test(hex) ? ergoTreeToAddress(hex, 1) : ergoTreeToAddress(hex)
  } catch {
    return null
  }
}

function nameIn(tx: XTx, tokenId: string): string | null {
  for (const b of [...tx.inputs, ...tx.outputs]) for (const a of b.assets) if (a.tokenId === tokenId && a.name) return a.name
  return null
}

function findAction(tx: XTx): { action: XAction; others: Set<string> } | null {
  const others = new Set<string>() // P2PK addresses that are someone else
  const signer = tx.inputs.find((i) => isP2pk(i.address))?.address ?? null
  const nft = (id: string) => nameIn(tx, id) ?? `${id.slice(0, 8)}…`
  const make = (a: Omit<XAction, 'nftName' | 'text'>, text: string): XAction => ({ ...a, nftName: nameIn(tx, a.nftId), text })

  for (const input of tx.inputs) {
    const tree = input.ergoTree || addressToErgoTree(input.address)
    if (tree === NFT_SALE_CONTRACT.ergoTree || (SKY_TREE && tree === SKY_TREE)) {
      const venue = tree === SKY_TREE ? 'SkyHarbor' : 'Ergo Hub'
      const nftId = input.assets[0]?.tokenId
      const price = regValue(input, 'R4')
      const sellerTree = regValue(input, 'R5')
      if (!nftId || !price || !sellerTree) continue
      const payments = tx.outputs.filter((o) => paysFor(o, input.boxId))
      const seller = treeAddress(sellerTree)
      const relisted = tx.outputs.find((o) => (o.ergoTree || addressToErgoTree(o.address)) === tree && o.assets.some((a) => a.tokenId === nftId))
      if (payments.some((o) => (o.ergoTree || addressToErgoTree(o.address)) === sellerTree)) {
        for (const o of payments) others.add(o.address)
        const buyer = tx.outputs.find((o) => !paysFor(o, input.boxId) && o.assets.some((a) => a.tokenId === nftId))?.address ?? signer
        return {
          action: make({ kind: 'nft-buy', venue, nftId, price, actor: buyer, counterparty: seller }, `Bought ${nft(nftId)} for ${ergText(price)} on ${venue}`),
          others,
        }
      }
      if (relisted) {
        const newPrice = regValue(relisted, 'R4') ?? price
        return {
          action: make({ kind: 'nft-reprice', venue, nftId, price: newPrice, oldPrice: price, actor: seller ?? signer, counterparty: null }, `Changed the price of ${nft(nftId)} to ${ergText(newPrice)} on ${venue}`),
          others,
        }
      }
      return { action: make({ kind: 'nft-delist', venue, nftId, price, actor: seller ?? signer, counterparty: null }, `Took ${nft(nftId)} off sale on ${venue}`), others }
    }
    if (tree === NFT_OFFER_CONTRACT.ergoTree) {
      const nftId = regValue(input, 'R4')
      const buyerTree = regValue(input, 'R5')
      const bidder = treeAddress(buyerTree)
      if (!nftId || !buyerTree) continue
      const delivered = tx.outputs.find((o) => (o.ergoTree || addressToErgoTree(o.address)) === buyerTree && o.assets.some((a) => a.tokenId === nftId))
      if (delivered) {
        for (const o of tx.outputs) if (paysFor(o, input.boxId)) others.add(o.address)
        others.add(delivered.address)
        return {
          action: make({ kind: 'offer-accept', venue: 'Ergo Hub', nftId, price: input.value, actor: signer, counterparty: delivered.address }, `Sold ${nft(nftId)} for ${ergText(input.value)} by accepting an offer on Ergo Hub`),
          others,
        }
      }
      const replaced = tx.outputs.find((o) => (o.ergoTree || addressToErgoTree(o.address)) === NFT_OFFER_CONTRACT.ergoTree && regValue(o, 'R4') === nftId)
      if (replaced)
        return {
          action: make({ kind: 'offer-change', venue: 'Ergo Hub', nftId, price: replaced.value, oldPrice: input.value, actor: bidder ?? signer, counterparty: null }, `Changed an offer for ${nft(nftId)} to ${ergText(replaced.value)} on Ergo Hub`),
          others,
        }
      return { action: make({ kind: 'offer-withdraw', venue: 'Ergo Hub', nftId, price: input.value, actor: bidder ?? signer, counterparty: null }, `Withdrew a ${ergText(input.value)} offer for ${nft(nftId)} on Ergo Hub`), others }
    }
  }

  // New boxes that didn't replace a spent one: a listing or an offer.
  for (const o of tx.outputs) {
    const tree = o.ergoTree || addressToErgoTree(o.address)
    if (tree === NFT_SALE_CONTRACT.ergoTree || (SKY_TREE && tree === SKY_TREE)) {
      const venue = tree === SKY_TREE ? 'SkyHarbor' : 'Ergo Hub'
      const nftId = o.assets[0]?.tokenId
      const price = regValue(o, 'R4')
      if (nftId && price) return { action: make({ kind: 'nft-list', venue, nftId, price, actor: signer, counterparty: null }, `Put ${nft(nftId)} up for sale at ${ergText(price)} on ${venue}`), others }
    }
    if (tree === NFT_OFFER_CONTRACT.ergoTree) {
      const nftId = regValue(o, 'R4')
      if (nftId) return { action: make({ kind: 'offer-make', venue: 'Ergo Hub', nftId, price: o.value, actor: signer, counterparty: null }, `Offered ${ergText(o.value)} for ${nft(nftId)} on Ergo Hub`), others }
    }
  }
  return null
}

// Net token changes of a set of addresses (inputs out, outputs in).
function tokenNet(tx: XTx, addrs: Set<string>): Map<string, bigint> {
  const m = new Map<string, bigint>()
  for (const b of tx.inputs) if (addrs.has(b.address)) for (const a of b.assets) m.set(a.tokenId, (m.get(a.tokenId) ?? 0n) - BigInt(a.amount))
  for (const b of tx.outputs) if (addrs.has(b.address)) for (const a of b.assets) m.set(a.tokenId, (m.get(a.tokenId) ?? 0n) + BigInt(a.amount))
  return m
}

export function actionsOf(tx: XTx): { action: XAction | null; wallets: XWallet[] } {
  if (tx.partial) return { action: null, wallets: [] }
  const found = findAction(tx)
  const signer = [...new Set(tx.inputs.map((i) => i.address).filter(isP2pk))]
  if (signer.length === 0) return { action: found?.action ?? null, wallets: [] }

  // Several input addresses each taking their own change back: several
  // people paying into one transaction (a group purchase, a mix), not one
  // wallet. Group nothing then.
  const selfReturning = signer.filter((a) => tx.outputs.some((o) => o.address === a))
  if (selfReturning.length > 1) return { action: found?.action ?? null, wallets: [] }

  const members = new Set(signer)
  let sure = true
  if (found) {
    const k = found.action.kind
    if (k === 'nft-buy') {
      // Others get paid here (seller, royalties, the venue's fee, not all
      // tagged): only the address that took the NFT is surely the buyer's.
      if (found.action.actor) members.add(found.action.actor)
    } else {
      // Nobody else is paid in a listing, edit or cancel, and an accepted
      // offer's payments are tagged: the other P2PK outputs are change.
      for (const o of tx.outputs) if (isP2pk(o.address) && !found.others.has(o.address)) members.add(o.address)
      // The seller (or bidder) key signed: that address is this wallet's too.
      if (k !== 'nft-list' && k !== 'offer-make' && k !== 'offer-accept' && found.action.actor) members.add(found.action.actor)
    }
  } else {
    const gave = [...tokenNet(tx, members)].filter(([, v]) => v < 0n).map(([id]) => id)
    if (gave.length >= 2) {
      const candidates = [...new Set(tx.outputs.map((o) => o.address).filter((a) => isP2pk(a) && !members.has(a)))]
      const takers = candidates.filter((a) => {
        const got = tokenNet(tx, new Set([a]))
        return gave.every((id) => (got.get(id) ?? 0n) > 0n)
      })
      if (takers.length === 1) {
        members.add(takers[0])
        sure = false
      }
    }
  }
  if (members.size < 2) return { action: found?.action ?? null, wallets: [] }
  // The main address: where the wallet's coins are now (most ERG received).
  const got = new Map<string, bigint>()
  for (const o of tx.outputs) if (members.has(o.address)) got.set(o.address, (got.get(o.address) ?? 0n) + BigInt(o.value))
  const main = [...got].sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0))[0]?.[0] ?? signer[0]
  const addresses = [main, ...[...members].filter((a) => a !== main)]
  const action = found ? { ...found.action, actor: found.action.actor && members.has(found.action.actor) ? main : found.action.actor } : null
  return { action, wallets: [{ addresses, sure }] }
}

// ---- pending DEX swaps (no database record yet) ----

// An AMM pool box is spent and re-created at the same contract address in
// one transaction, holding the same identity NFT, with ERG and one token
// moving in opposite directions. From the trader's side: pool ERG up means
// they paid ERG and bought the token.
export interface PoolSwap {
  tokenId: string
  name: string | null
  decimals: number | null
  type: 'buy' | 'sell'
  amountToken: bigint
  amountErg: bigint
}

export const SIGMAUSD_BANK_NFT = '7d672d1def471720ca5782fd6473e47e796d9ac0c138d9911346f118b2f6d9d9'

export function poolSwapsOf(tx: XTx): PoolSwap[] {
  const out: PoolSwap[] = []
  for (const input of tx.inputs) {
    if (isP2pk(input.address) || input.assets.length < 2 || input.assets.length > 3) continue
    if (input.assets.some((a) => a.tokenId === SIGMAUSD_BANK_NFT)) continue
    const nft = input.assets.find((a) => a.amount === '1')
    if (!nft) continue
    const next = tx.outputs.find((o) => o.address === input.address && o.assets.some((a) => a.tokenId === nft.tokenId))
    if (!next) continue
    const dErg = BigInt(next.value) - BigInt(input.value)
    // The traded token: the one whose amount moved against the ERG.
    for (const a of input.assets) {
      if (a.tokenId === nft.tokenId) continue
      const after = BigInt(next.assets.find((x) => x.tokenId === a.tokenId)?.amount ?? '0')
      const dTok = after - BigInt(a.amount)
      if (dErg === 0n || dTok === 0n || dErg > 0n === dTok > 0n) continue
      const meta = next.assets.find((x) => x.tokenId === a.tokenId) ?? a
      out.push({
        tokenId: a.tokenId,
        name: meta.name ?? a.name,
        decimals: meta.decimals ?? a.decimals,
        type: dErg > 0n ? 'buy' : 'sell',
        amountToken: dTok < 0n ? -dTok : dTok,
        amountErg: dErg < 0n ? -dErg : dErg,
      })
      break
    }
  }
  return out
}
