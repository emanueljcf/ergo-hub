// What a transaction did, as an action a person would name ("took an NFT
// off sale", "minted Huberino #3 from the drop", "redeemed 100 SigUSD"),
// and which of its addresses belong to one wallet. Pure, from the
// transaction alone, so it works for pending transactions too (the
// database knows only confirmed ones).
//
// Recognized: Ergo Hub's own contracts (NFT sale and offers, collection
// drops and random-mint requests, token locks), SkyHarbor sales, the
// SigmaUSD bank, Rosen bridge-outs (given the lock address), and swaps
// against any AMM pool (ERG/token or token/token), read off the pool box.
//
// Wallets: a UTXO wallet pays with whole coins and takes the change back,
// often at another of its addresses (Nautilus has a change address), so a
// transaction can look like "sent everything to someone" when nothing left
// the wallet at all. We group addresses that are the same wallet:
//  - every key-protected (P2PK) address among the inputs: the signer holds
//    all their keys (common-input ownership), unless several of them each
//    take their own change back (several people paying in);
//  - for an action where nobody else is paid (a listing, cancel, edit,
//    closing a drop, a lock, a bridge-out...), every P2PK output not marked
//    as someone else's: that's change;
//  - the address the contract names as the owner (seller, bidder, drop
//    creator, lock beneficiary) when its key signed; and it becomes the
//    wallet's name, since it's the address the owner knows;
//  - otherwise, one P2PK output that took every kind of token the signer
//    gave up (at least two kinds): almost surely the wallet's change
//    address. Marked not `sure`.
import { createRequire } from 'node:module'
import { addressToErgoTree, ergoTreeToAddress } from '../ergo/address.js'
import { COLLECTION_DROP_CONTRACT, MINT_REQUEST_CONTRACT, NFT_OFFER_CONTRACT, NFT_SALE_CONTRACT, TOKEN_LOCK_CONTRACT } from '../nft/contractTrees.js'
import { SKYHARBOR_SALE_ADDRESS } from '../nft/skyharbor.js'
import { FEE_ADDRESS, type XBox, type XTx } from './model.js'

const require = createRequire(import.meta.url)
const { Constant } = require('ergo-lib-wasm-nodejs') as typeof import('ergo-lib-wasm-nodejs')

export type XActionKind =
  | 'nft-buy'
  | 'nft-list'
  | 'nft-reprice'
  | 'nft-delist'
  | 'offer-make'
  | 'offer-change'
  | 'offer-withdraw'
  | 'offer-accept'
  | 'drop-open'
  | 'drop-mint'
  | 'drop-random'
  | 'drop-close'
  | 'drop-request'
  | 'drop-refund'
  | 'lock-create'
  | 'lock-claim'
  | 'swap'
  | 'sigmausd-mint'
  | 'sigmausd-redeem'
  | 'rosen-out'

export interface XAction {
  kind: XActionKind
  venue: string // 'Ergo Hub', 'SkyHarbor', 'SigmaUSD', 'Rosen', 'DEX'
  tokenId: string | null // the NFT or token it's about
  tokenName: string | null
  price: string | null // nanoERG: a price, bid or ERG amount, when there is one
  oldPrice?: string // a repriced listing or changed bid
  actor: string | null // who did it (a wallet's main address)
  counterparty: string | null // the other side, when known
  text: string // without the actor: "Took Mage #1 off sale on Ergo Hub"
}

export interface XWallet {
  addresses: string[] // the main one first
  sure: boolean
}

// Extra knowledge from outside the transaction (configuration the source
// fetches): Rosen's lock address changes with their releases.
export interface ActionContext {
  rosenLockAddress?: string | null
}

const SKY_TREE = addressToErgoTree(SKYHARBOR_SALE_ADDRESS)
export const SIGMAUSD_BANK_NFT = '7d672d1def471720ca5782fd6473e47e796d9ac0c138d9911346f118b2f6d9d9'
const SIGUSD = '03faf2cb329f2e90d6d23b58d91bbb6c046aa143261cc21f52fbe2824bfcbf04'
const SIGRSV = '003bd19d0187117f130b62e1bcab0939929ff5c7709f843c5c4dd158949285d0'

const isP2pk = (a: string) => /^9/.test(a) && a !== FEE_ADDRESS
const reg = (b: XBox, key: string) => b.registers.find((r) => r.key === key)
const regValue = (b: XBox, key: string) => reg(b, key)?.value ?? null
const decoded = (b: XBox, key: string): unknown => {
  const hex = reg(b, key)?.hex
  if (!hex) return undefined
  try {
    return Constant.decode_from_base16(hex).to_js()
  } catch {
    return undefined
  }
}
const hexOf = (v: unknown) => (v instanceof Uint8Array ? Buffer.from(v).toString('hex') : null)
const textOf = (v: unknown) => (v instanceof Uint8Array ? Buffer.from(v).toString('utf8') : null)
const treeOf = (b: XBox) => b.ergoTree || addressToErgoTree(b.address)
// A payment for a contract box carries that box's id as R4 (Coll[Byte]).
const paysFor = (o: XBox, boxId: string) => reg(o, 'R4')?.hex === `0e20${boxId}`
const ergText = (nano: string | bigint) => `${Number((Number(nano) / 1e9).toPrecision(6))} ERG`
const treeAddress = (hex: string | null) => {
  if (!hex) return null
  try {
    return /^0008cd[0-9a-f]{66}$/.test(hex) ? ergoTreeToAddress(hex, 1) : ergoTreeToAddress(hex)
  } catch {
    return null
  }
}
// A GroupElement register (07 + 33-byte key) or raw key bytes: its P2PK address.
const pkAddress = (pkHex: string | null) => (pkHex && /^0[23][0-9a-f]{64}$/.test(pkHex) ? ergoTreeToAddress(`0008cd${pkHex}`, 1) : null)
const groupElementAddress = (b: XBox, key: string) => {
  const hex = reg(b, key)?.hex
  return hex?.startsWith('07') ? pkAddress(hex.slice(2)) : null
}

function nameIn(tx: XTx, tokenId: string): string | null {
  for (const b of [...tx.inputs, ...tx.outputs]) for (const a of b.assets) if (a.tokenId === tokenId && a.name) return a.name
  // A token minted in this transaction has its name in R4 (EIP-4) only.
  for (const o of tx.outputs) if (o.assets.some((a) => a.tokenId === tokenId)) return reg(o, 'R4')?.text ?? null
  return null
}

function amountText(raw: bigint, decimals: number | null, name: string | null) {
  const n = Number(raw) / 10 ** (decimals ?? 0)
  return `${n >= 1000 ? Math.round(n).toLocaleString('en-US') : Number(n.toPrecision(6))} ${name ?? 'tokens'}`
}

// How the wallet is worked out for an action (see the header):
//  'signer-only' nobody else is paid: every other P2PK output is change;
//  'actor-only'  others are paid: only the actor joins the signer;
//  'none'        the signer may be a bot: group nothing beyond its inputs.
type Grouping = 'signer-only' | 'actor-only' | 'none'

interface Found {
  action: XAction
  others: Set<string> // P2PK addresses that are someone else
  grouping: Grouping
  owner: string | null // the address the contract names as the owner
}

type Make = (a: Omit<XAction, 'tokenName' | 'text'> & { tokenName?: string | null }, text: string) => XAction

// ---- Ergo Hub NFT sale and SkyHarbor ----

function saleAction(tx: XTx, signer: string | null, make: Make, nft: (id: string) => string): Found | null {
  for (const input of tx.inputs) {
    const tree = treeOf(input)
    if (tree !== NFT_SALE_CONTRACT.ergoTree && !(SKY_TREE && tree === SKY_TREE)) continue
    const venue = tree === SKY_TREE ? 'SkyHarbor' : 'Ergo Hub'
    const nftId = input.assets[0]?.tokenId
    const price = regValue(input, 'R4')
    const sellerTree = regValue(input, 'R5')
    if (!nftId || !price || !sellerTree) continue
    const seller = treeAddress(sellerTree)
    const payments = tx.outputs.filter((o) => paysFor(o, input.boxId))
    const others = new Set<string>()
    if (payments.some((o) => treeOf(o) === sellerTree)) {
      for (const o of payments) others.add(o.address)
      const buyer = tx.outputs.find((o) => !paysFor(o, input.boxId) && o.assets.some((a) => a.tokenId === nftId))?.address ?? signer
      return {
        action: make({ kind: 'nft-buy', venue, tokenId: nftId, price, actor: buyer, counterparty: seller }, `Bought ${nft(nftId)} for ${ergText(price)} on ${venue}`),
        others,
        grouping: 'actor-only',
        owner: buyer,
      }
    }
    const relisted = tx.outputs.find((o) => treeOf(o) === tree && o.assets.some((a) => a.tokenId === nftId))
    if (relisted) {
      const newPrice = regValue(relisted, 'R4') ?? price
      return {
        action: make({ kind: 'nft-reprice', venue, tokenId: nftId, price: newPrice, oldPrice: price, actor: seller ?? signer, counterparty: null }, `Changed the price of ${nft(nftId)} to ${ergText(newPrice)} on ${venue}`),
        others,
        grouping: 'signer-only',
        owner: seller,
      }
    }
    return {
      action: make({ kind: 'nft-delist', venue, tokenId: nftId, price, actor: seller ?? signer, counterparty: null }, `Took ${nft(nftId)} off sale on ${venue}`),
      others,
      grouping: 'signer-only',
      owner: seller,
    }
  }
  for (const o of tx.outputs) {
    const tree = treeOf(o)
    if (tree !== NFT_SALE_CONTRACT.ergoTree && !(SKY_TREE && tree === SKY_TREE)) continue
    const venue = tree === SKY_TREE ? 'SkyHarbor' : 'Ergo Hub'
    const nftId = o.assets[0]?.tokenId
    const price = regValue(o, 'R4')
    const seller = treeAddress(regValue(o, 'R5'))
    if (nftId && price)
      return {
        action: make({ kind: 'nft-list', venue, tokenId: nftId, price, actor: seller ?? signer, counterparty: null }, `Put ${nft(nftId)} up for sale at ${ergText(price)} on ${venue}`),
        others: new Set(),
        grouping: 'signer-only',
        owner: seller,
      }
  }
  return null
}

// ---- Ergo Hub NFT offers ----

function offerAction(tx: XTx, signer: string | null, make: Make, nft: (id: string) => string): Found | null {
  for (const input of tx.inputs) {
    if (treeOf(input) !== NFT_OFFER_CONTRACT.ergoTree) continue
    const nftId = regValue(input, 'R4')
    const buyerTree = regValue(input, 'R5')
    if (!nftId || !buyerTree) continue
    const bidder = treeAddress(buyerTree)
    const others = new Set<string>()
    const delivered = tx.outputs.find((o) => treeOf(o) === buyerTree && o.assets.some((a) => a.tokenId === nftId))
    if (delivered) {
      for (const o of tx.outputs) if (paysFor(o, input.boxId)) others.add(o.address)
      others.add(delivered.address)
      return {
        action: make({ kind: 'offer-accept', venue: 'Ergo Hub', tokenId: nftId, price: input.value, actor: signer, counterparty: delivered.address }, `Sold ${nft(nftId)} for ${ergText(input.value)} by accepting an offer on Ergo Hub`),
        others,
        grouping: 'signer-only',
        owner: null,
      }
    }
    const replaced = tx.outputs.find((o) => treeOf(o) === NFT_OFFER_CONTRACT.ergoTree && regValue(o, 'R4') === nftId)
    if (replaced)
      return {
        action: make({ kind: 'offer-change', venue: 'Ergo Hub', tokenId: nftId, price: replaced.value, oldPrice: input.value, actor: bidder ?? signer, counterparty: null }, `Changed an offer for ${nft(nftId)} to ${ergText(replaced.value)} on Ergo Hub`),
        others,
        grouping: 'signer-only',
        owner: bidder,
      }
    return {
      action: make({ kind: 'offer-withdraw', venue: 'Ergo Hub', tokenId: nftId, price: input.value, actor: bidder ?? signer, counterparty: null }, `Withdrew a ${ergText(input.value)} offer for ${nft(nftId)} on Ergo Hub`),
      others,
      grouping: 'signer-only',
      owner: bidder,
    }
  }
  for (const o of tx.outputs) {
    if (treeOf(o) !== NFT_OFFER_CONTRACT.ergoTree) continue
    const nftId = regValue(o, 'R4')
    const bidder = treeAddress(regValue(o, 'R5'))
    if (nftId)
      return {
        action: make({ kind: 'offer-make', venue: 'Ergo Hub', tokenId: nftId, price: o.value, actor: bidder ?? signer, counterparty: null }, `Offered ${ergText(o.value)} for ${nft(nftId)} on Ergo Hub`),
        others: new Set(),
        grouping: 'signer-only',
        owner: bidder,
      }
  }
  return null
}

// ---- Ergo Hub collection drops and random-mint requests ----

interface DropState {
  payout: string | null
  creator: string | null
  price: string
  random: boolean
  left: number
  royalties: string[] // recipients' addresses
}

function dropState(b: XBox): DropState | null {
  const r9 = decoded(b, 'R9') as [Uint8Array, [Uint8Array, [Uint8Array, (string | number | bigint)[]]]] | undefined
  if (!Array.isArray(r9)) return null
  const [, [payout, [pk, params]]] = r9
  const royalties = ((decoded(b, 'R5') as [Uint8Array, number][] | undefined) ?? []).map(([t]) => treeAddress(hexOf(t))).filter((a): a is string => a != null)
  return {
    payout: treeAddress(hexOf(payout)),
    creator: pkAddress(hexOf(pk)),
    price: String(params[0]),
    random: String(params[1]) === '1',
    left: Number(params[2]),
    royalties,
  }
}

function dropAction(tx: XTx, signer: string | null, make: Make): Found | null {
  const dropTree = COLLECTION_DROP_CONTRACT.ergoTree
  const requestTree = MINT_REQUEST_CONTRACT.ergoTree
  const drop = tx.inputs.find((i) => treeOf(i) === dropTree && i.assets.length > 0)
  if (drop) {
    const collection = drop.assets[0]
    const coll = collection.name ?? 'collection'
    const state = dropState(drop)
    const next = tx.outputs.find((o) => treeOf(o) === dropTree && o.assets.some((a) => a.tokenId === collection.tokenId))
    if (next) {
      // A mint: the new NFT's id is the drop box's id.
      const nftOut = tx.outputs.find((o) => o.assets.some((a) => a.tokenId === drop.boxId))
      const nftName = nameIn(tx, drop.boxId) ?? 'an NFT'
      const buyer = nftOut?.address ?? null
      const others = new Set<string>([...(state?.royalties ?? []), ...(state?.payout ? [state.payout] : [])].filter((a) => a !== buyer))
      if (tx.inputs.some((i) => treeOf(i) === requestTree))
        return {
          action: make({ kind: 'drop-random', venue: 'Ergo Hub', tokenId: drop.boxId, tokenName: nftName, price: state?.price ?? null, actor: buyer, counterparty: null }, `Got ${nftName} from the ${coll} drop (drawn at random)`),
          others: new Set([...others, ...(buyer ? [buyer] : [])]),
          grouping: 'none', // the signer is whoever fulfilled the request
          owner: null,
        }
      return {
        action: make({ kind: 'drop-mint', venue: 'Ergo Hub', tokenId: drop.boxId, tokenName: nftName, price: state?.price ?? null, actor: buyer, counterparty: state?.creator ?? null }, `Minted ${nftName} from the ${coll} drop${state ? ` for ${ergText(state.price)}` : ''}`),
        others,
        grouping: 'actor-only',
        owner: buyer,
      }
    }
    const creator = state?.creator ?? null
    return {
      action: make({ kind: 'drop-close', venue: 'Ergo Hub', tokenId: collection.tokenId, price: null, actor: creator ?? signer, counterparty: null }, `Closed the ${coll} drop${state && state.left > 0 ? ` with ${state.left} NFT${state.left === 1 ? '' : 's'} left unminted` : ''}`),
      others: new Set(),
      grouping: 'signer-only',
      owner: creator,
    }
  }
  const opened = tx.outputs.find((o) => treeOf(o) === dropTree && o.assets.length > 0)
  if (opened) {
    const state = dropState(opened)
    const coll = opened.assets[0].name ?? nameIn(tx, opened.assets[0].tokenId) ?? 'a collection'
    return {
      action: make(
        { kind: 'drop-open', venue: 'Ergo Hub', tokenId: opened.assets[0].tokenId, price: state?.price ?? null, actor: state?.creator ?? signer, counterparty: null },
        state ? `Opened the ${coll} drop: ${state.left} NFT${state.left === 1 ? '' : 's'} at ${ergText(state.price)}, ${state.random ? 'drawn at random' : 'buyer picks'}` : `Opened the ${coll} drop`,
      ),
      others: new Set(),
      grouping: 'signer-only',
      owner: state?.creator ?? null,
    }
  }
  const refunded = tx.inputs.find((i) => treeOf(i) === requestTree)
  if (refunded) {
    const buyer = treeAddress(regValue(refunded, 'R4'))
    return {
      action: make({ kind: 'drop-refund', venue: 'Ergo Hub', tokenId: regValue(refunded, 'R5'), price: refunded.value, actor: buyer, counterparty: null }, `Got ${ergText(refunded.value)} back from a random-NFT request that wasn't fulfilled`),
      others: new Set(),
      grouping: 'none',
      owner: null,
    }
  }
  const request = tx.outputs.find((o) => treeOf(o) === requestTree)
  if (request) {
    const buyer = treeAddress(regValue(request, 'R4'))
    const collId = regValue(request, 'R5')
    const coll = collId ? nameIn(tx, collId) : null
    return {
      action: make({ kind: 'drop-request', venue: 'Ergo Hub', tokenId: collId, price: request.value, actor: buyer ?? signer, counterparty: null }, `Paid ${ergText(request.value)} for a random NFT from ${coll ? `the ${coll} drop` : 'a collection drop'}`),
      others: new Set(),
      grouping: 'signer-only',
      owner: buyer,
    }
  }
  return null
}

// ---- Ergo Hub token locks ----

function lockAction(tx: XTx, signer: string | null, make: Make): Found | null {
  const tree = TOKEN_LOCK_CONTRACT.ergoTree
  const lock = tx.inputs.find((i) => treeOf(i) === tree && i.assets.length > 0)
  if (lock) {
    const t = lock.assets[0]
    const rest = tx.outputs.find((o) => treeOf(o) === tree && o.assets.some((a) => a.tokenId === t.tokenId))
    const left = BigInt(rest?.assets.find((a) => a.tokenId === t.tokenId)?.amount ?? '0')
    const claimed = BigInt(t.amount) - left
    const who = groupElementAddress(lock, 'R4')
    return {
      action: make({ kind: 'lock-claim', venue: 'Ergo Hub', tokenId: t.tokenId, price: null, actor: who ?? signer, counterparty: null }, `Claimed ${amountText(claimed, t.decimals, t.name)} from a lock${left > 0n ? `; ${amountText(left, t.decimals, t.name)} stay locked` : ''}`),
      others: new Set(),
      grouping: 'signer-only',
      owner: who,
    }
  }
  const made = tx.outputs.find((o) => treeOf(o) === tree && o.assets.length > 0)
  if (made) {
    const t = made.assets[0]
    const start = Number(regValue(made, 'R5'))
    const step = BigInt(regValue(made, 'R7') ?? t.amount)
    const total = BigInt(regValue(made, 'R8') ?? t.amount)
    const who = groupElementAddress(made, 'R4')
    const forOther = who && who !== signer && !tx.inputs.some((i) => i.address === who)
    const what = amountText(BigInt(t.amount), t.decimals, t.name ?? nameIn(tx, t.tokenId))
    const when = step >= total ? `until block ${start.toLocaleString('en-US')}` : `vesting from block ${start.toLocaleString('en-US')}`
    return {
      action: make({ kind: 'lock-create', venue: 'Ergo Hub', tokenId: t.tokenId, price: null, actor: signer, counterparty: forOther ? who : null }, `Locked ${what} ${when}${forOther ? ` for ${who.slice(0, 7)}…` : ''}`),
      others: new Set(),
      grouping: 'signer-only',
      owner: forOther ? null : who,
    }
  }
  return null
}

// ---- SigmaUSD bank ----

function sigmaUsdAction(tx: XTx, signer: string | null, make: Make): Found | null {
  const bankIn = tx.inputs.find((i) => i.assets.some((a) => a.tokenId === SIGMAUSD_BANK_NFT))
  const bankOut = tx.outputs.find((o) => o.assets.some((a) => a.tokenId === SIGMAUSD_BANK_NFT))
  if (!bankIn || !bankOut) return null
  const amt = (b: XBox, id: string) => BigInt(b.assets.find((a) => a.tokenId === id)?.amount ?? '0')
  const dErg = BigInt(bankOut.value) - BigInt(bankIn.value)
  const erg = dErg < 0n ? -dErg : dErg
  for (const [id, name, decimals] of [
    [SIGUSD, 'SigUSD', 2],
    [SIGRSV, 'SigRSV', 0],
  ] as const) {
    const d = amt(bankOut, id) - amt(bankIn, id)
    if (d === 0n) continue
    const n = amountText(d < 0n ? -d : d, decimals, name)
    // The bank gave tokens out: someone minted them.
    return d < 0n
      ? { action: make({ kind: 'sigmausd-mint', venue: 'SigmaUSD', tokenId: id, tokenName: name, price: String(erg), actor: signer, counterparty: null }, `Minted ${n} for ${ergText(erg)} at the SigmaUSD bank`), others: new Set(), grouping: 'actor-only', owner: null }
      : { action: make({ kind: 'sigmausd-redeem', venue: 'SigmaUSD', tokenId: id, tokenName: name, price: String(erg), actor: signer, counterparty: null }, `Redeemed ${n} for ${ergText(erg)} at the SigmaUSD bank`), others: new Set(), grouping: 'actor-only', owner: null }
  }
  return null
}

// ---- Rosen bridge (out of Ergo) ----

function rosenAction(tx: XTx, signer: string | null, make: Make, lockAddress: string | null | undefined): Found | null {
  if (!lockAddress) return null
  const lock = tx.outputs.find((o) => o.address === lockAddress)
  if (!lock || tx.inputs.some((i) => i.address === lockAddress)) return null
  // R4: [to chain, to address, network fee, bridge fee, from address].
  const r4 = decoded(lock, 'R4') as Uint8Array[] | undefined
  const toChain = Array.isArray(r4) ? textOf(r4[0]) : null
  const toAddress = Array.isArray(r4) ? textOf(r4[1]) : null
  const t = lock.assets[0]
  const what = t ? amountText(BigInt(t.amount), t.decimals, t.name ?? nameIn(tx, t.tokenId)) : ergText(lock.value)
  const chain = toChain ? toChain.charAt(0).toUpperCase() + toChain.slice(1) : 'another chain'
  return {
    action: make({ kind: 'rosen-out', venue: 'Rosen', tokenId: t?.tokenId ?? null, price: t ? null : lock.value, actor: signer, counterparty: null }, `Bridged ${what} to ${chain}${toAddress ? ` (${toAddress.slice(0, 10)}…)` : ''}`),
    others: new Set(),
    grouping: 'signer-only',
    owner: null,
  }
}

// ---- AMM pool swaps ----

// A pool box is spent and re-created at the same contract address with the
// same identity NFT, and two of its assets (ERG and a token, or two tokens)
// move in opposite directions. From the trader's side: what the pool
// gained, they gave.
export interface PoolSwap {
  pool: string
  gaveTokenId: string | null // null: ERG
  gave: bigint
  gotTokenId: string | null
  got: bigint
  gaveName: string | null
  gotName: string | null
  gaveDecimals: number | null
  gotDecimals: number | null
  // ERG pools, for the tags: 'buy' = paid ERG for the token.
  tokenId: string
  name: string | null
  decimals: number | null
  type: 'buy' | 'sell'
  amountToken: bigint
  amountErg: bigint
}

const HUGE = 10n ** 15n // LP tokens are minted near 2^63 and held by the pool

export function poolSwapsOf(tx: XTx): PoolSwap[] {
  const out: PoolSwap[] = []
  for (const input of tx.inputs) {
    if (isP2pk(input.address) || input.assets.length < 2 || input.assets.length > 4) continue
    if (input.assets.some((a) => a.tokenId === SIGMAUSD_BANK_NFT)) continue
    const nft = input.assets.find((a) => a.amount === '1')
    if (!nft) continue
    const next = tx.outputs.find((o) => o.address === input.address && o.assets.some((a) => a.tokenId === nft.tokenId))
    if (!next) continue
    const meta = (id: string) => next.assets.find((x) => x.tokenId === id) ?? input.assets.find((x) => x.tokenId === id)
    const moves: { id: string | null; d: bigint }[] = []
    const dErg = BigInt(next.value) - BigInt(input.value)
    if (dErg !== 0n) moves.push({ id: null, d: dErg })
    const ids = new Set([...input.assets, ...next.assets].map((a) => a.tokenId))
    for (const id of ids) {
      if (id === nft.tokenId) continue
      const before = BigInt(input.assets.find((x) => x.tokenId === id)?.amount ?? '0')
      const after = BigInt(next.assets.find((x) => x.tokenId === id)?.amount ?? '0')
      if (before > HUGE || after > HUGE) continue // the LP token
      if (after !== before) moves.push({ id, d: after - before })
    }
    // Token/token pools: their ERG only shifts by storage dust, ignore it.
    const tokenMoves = moves.filter((m) => m.id !== null)
    const sides = tokenMoves.some((m) => m.d > 0n) && tokenMoves.some((m) => m.d < 0n) ? tokenMoves : moves
    const gained = sides.filter((m) => m.d > 0n)
    const lost = sides.filter((m) => m.d < 0n)
    // Exactly one side in, one side out: a swap (a deposit or withdrawal
    // moves both sides the same way).
    if (gained.length !== 1 || lost.length !== 1) continue
    const [g, l] = [gained[0], lost[0]]
    const gm = g.id ? meta(g.id) : null
    const lm = l.id ? meta(l.id) : null
    const tokenSide = g.id ?? l.id!
    const tm = meta(tokenSide)
    out.push({
      pool: input.address,
      gaveTokenId: g.id,
      gave: g.d,
      gotTokenId: l.id,
      got: -l.d,
      gaveName: g.id ? (gm?.name ?? null) : 'ERG',
      gotName: l.id ? (lm?.name ?? null) : 'ERG',
      gaveDecimals: g.id ? (gm?.decimals ?? null) : 9,
      gotDecimals: l.id ? (lm?.decimals ?? null) : 9,
      tokenId: tokenSide,
      name: tm?.name ?? null,
      decimals: tm?.decimals ?? null,
      type: g.id === null ? 'buy' : 'sell',
      amountToken: g.id === null ? -l.d : g.d,
      amountErg: g.id === null ? g.d : l.id === null ? -l.d : 0n,
    })
  }
  return out
}

function swapAction(tx: XTx, signer: string | null, make: Make): Found | null {
  const [s] = poolSwapsOf(tx)
  if (!s) return null
  // The trader: whoever took what the pool gave out.
  const trader = tx.outputs.find((o) => o.address !== s.pool && o.address !== FEE_ADDRESS && (s.gotTokenId ? o.assets.some((a) => a.tokenId === s.gotTokenId) : isP2pk(o.address)))?.address ?? signer
  const gave = amountText(s.gave, s.gaveDecimals, s.gaveName)
  const got = amountText(s.got, s.gotDecimals, s.gotName)
  return {
    action: make({ kind: 'swap', venue: 'DEX', tokenId: s.gotTokenId ?? s.gaveTokenId, tokenName: s.gotTokenId ? s.gotName : s.gaveName, price: s.amountErg ? String(s.amountErg) : null, actor: trader, counterparty: s.pool }, `Swapped ${gave} for ${got} on a DEX`),
    others: new Set(),
    grouping: 'actor-only',
    owner: trader && isP2pk(trader) ? trader : null,
  }
}

function findAction(tx: XTx, ctx: ActionContext): Found | null {
  const signer = tx.inputs.find((i) => isP2pk(i.address))?.address ?? null
  const nft = (id: string) => nameIn(tx, id) ?? `${id.slice(0, 8)}…`
  const make: Make = (a, text) => ({ ...a, tokenName: a.tokenName ?? (a.tokenId ? nameIn(tx, a.tokenId) : null), text })
  return (
    saleAction(tx, signer, make, nft) ??
    offerAction(tx, signer, make, nft) ??
    dropAction(tx, signer, make) ??
    lockAction(tx, signer, make) ??
    sigmaUsdAction(tx, signer, make) ??
    rosenAction(tx, signer, make, ctx.rosenLockAddress) ??
    swapAction(tx, signer, make)
  )
}

// Net token changes of a set of addresses (inputs out, outputs in).
function tokenNet(tx: XTx, addrs: Set<string>): Map<string, bigint> {
  const m = new Map<string, bigint>()
  for (const b of tx.inputs) if (addrs.has(b.address)) for (const a of b.assets) m.set(a.tokenId, (m.get(a.tokenId) ?? 0n) - BigInt(a.amount))
  for (const b of tx.outputs) if (addrs.has(b.address)) for (const a of b.assets) m.set(a.tokenId, (m.get(a.tokenId) ?? 0n) + BigInt(a.amount))
  return m
}

export function actionsOf(tx: XTx, ctx: ActionContext = {}): { action: XAction | null; wallets: XWallet[] } {
  if (tx.partial) return { action: null, wallets: [] }
  const found = findAction(tx, ctx)
  const action = found?.action ?? null
  const signer = [...new Set(tx.inputs.map((i) => i.address).filter(isP2pk))]
  if (signer.length === 0) return { action, wallets: [] }

  // Several input addresses each taking their own change back: several
  // people paying into one transaction (a group purchase, a mix), not one
  // wallet. Group nothing then.
  const selfReturning = signer.filter((a) => tx.outputs.some((o) => o.address === a))
  if (selfReturning.length > 1) return { action, wallets: [] }

  const members = new Set(signer)
  let sure = true
  if (found) {
    const { grouping, others, owner } = found
    const actor = found.action.actor
    if (grouping === 'signer-only') {
      for (const o of tx.outputs) if (isP2pk(o.address) && !others.has(o.address)) members.add(o.address)
      // The owner's key signed (a cancel, an edit, a close, a claim).
      if (owner && !others.has(owner)) members.add(owner)
      if (actor && isP2pk(actor) && !others.has(actor)) members.add(actor)
    } else if (grouping === 'actor-only') {
      if (actor && isP2pk(actor) && !others.has(actor)) members.add(actor)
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
  if (members.size < 2) return { action, wallets: [] }
  // The main address: the one the contract names as the owner (the address
  // its owner knows), else where the wallet's coins are now.
  const got = new Map<string, bigint>()
  for (const o of tx.outputs) if (members.has(o.address)) got.set(o.address, (got.get(o.address) ?? 0n) + BigInt(o.value))
  const owner = found?.owner && members.has(found.owner) ? found.owner : null
  const main = owner ?? [...got].sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0))[0]?.[0] ?? signer[0]
  const addresses = [main, ...[...members].filter((a) => a !== main)]
  const named = action ? { ...action, actor: action.actor && members.has(action.actor) ? main : action.actor } : null
  return { action: named, wallets: [{ addresses, sure }] }
}
