// NFT marketplace transactions, built in the browser and signed by the
// visitor's wallet. Our contracts are backend/src/nft/contracts/*.es (their
// rules are what these outputs satisfy; contracts.test.ts proves them by
// signing); SkyHarbor's sale contract is V1.1 "edits and offers".

import type { NftTraits } from './traits.ts'
import { assembleTx, encodeBytes, encodeGroupElement, encodeLong, MIN_BOX, TX_FEE, type OutputSpec } from './ergoTx.ts'
import type { WalletBox } from './rosenBridge.ts'

export const SALE_BOX_VALUE = 2_000_000n // ERG kept in a listing; goes to the buyer with the NFT

export interface MarketConfig {
  sale: { address: string; ergoTree: string }
  offer: { address: string; ergoTree: string }
  skyharbor: { saleErgoTree: string; serviceErgoTree: string }
}

export interface Royalty {
  ergoTree: string
  address: string
  perMille: number
}

export interface FullMeta {
  tokenId: string
  name: string
  description: string | null
  image: string | null
  collection: string | null
  emission: string | number | null
  decimals: string | number | null
  royalties: Royalty[]
  issuerRegister: string | null
  issuerErgoTree: string | null
  issuerR4: number | null
  minter?: string | null
  minterIsContract?: boolean
  collectionRef?: { id: string; name: string; verified: boolean }
  traits?: NftTraits | null
  explicit?: boolean
  rarity?: { rank: number; of: number } | null
}

export interface Wallet {
  utxos: WalletBox[]
  changeErgoTree: string
  pk: string // the wallet key that signs cancels/edits (P2PK)
  height: number
}

const tagFor = (boxId: string) => ({ R4: encodeBytes(boxId) })

// Royalty outputs as our contracts require: each recipient gets
// amount × perMille / 1000 (integer division, as the contract), tagged with
// the contract box's id. A share below the box minimum is paid at the
// minimum (the contract only requires "at least").
function royaltyOutputs(amount: bigint, royalties: Royalty[], boxId: string): OutputSpec[] {
  return royalties
    .map((r) => ({ r, due: (amount * BigInt(r.perMille)) / 1000n }))
    .filter(({ due }) => due > 0n)
    .map(({ r, due }) => ({ value: due > MIN_BOX ? due : MIN_BOX, ergoTree: r.ergoTree, registers: tagFor(boxId) }))
}

export const royaltyTotal = (amount: bigint, royalties: Royalty[]) =>
  royalties.reduce((s, r) => s + (amount * BigInt(r.perMille)) / 1000n, 0n)

function saleRegisters(price: bigint, sellerTree: string, issuerRegister: string, sellerPk: string, reservedTree: string | null) {
  return {
    R4: encodeLong(price),
    R5: encodeBytes(sellerTree),
    R6: issuerRegister,
    R7: encodeGroupElement(sellerPk),
    R8: encodeBytes(reservedTree ?? ''),
  }
}

// ---- Selling ----

// List an NFT from the wallet (or, with reservedTree, make a counter-offer:
// a sale only that buyer can take). `replace` re-lists an existing listing
// of ours (edit price, or turn it into a counter-offer) in one transaction.
export function listTx(p: {
  cfg: MarketConfig
  wallet: Wallet
  nftId: string
  price: bigint
  meta: FullMeta
  reservedTree?: string | null
  replace?: WalletBox | null
}) {
  if (!p.meta.issuerRegister) throw new Error('This token’s issuer box couldn’t be read, so it can’t be listed safely.')
  return assembleTx({
    forcedInputs: p.replace ? [p.replace] : [],
    outputs: [
      {
        value: SALE_BOX_VALUE,
        ergoTree: p.cfg.sale.ergoTree,
        assets: [{ tokenId: p.nftId, amount: 1n }],
        registers: saleRegisters(p.price, p.wallet.changeErgoTree, p.meta.issuerRegister, p.wallet.pk, p.reservedTree ?? null),
      },
    ],
    utxos: p.wallet.utxos,
    changeErgoTree: p.wallet.changeErgoTree,
    height: p.wallet.height,
  })
}

// Take a listing of ours down: the NFT (and the box's ERG) come back as change.
export function cancelListingTx(p: { wallet: Wallet; saleBox: WalletBox }) {
  return assembleTx({ forcedInputs: [p.saleBox], outputs: [], utxos: p.wallet.utxos, changeErgoTree: p.wallet.changeErgoTree, height: p.wallet.height })
}

// ---- Buying ----

export function buyHubTx(p: { wallet: Wallet; saleBox: WalletBox; nftId: string; price: bigint; sellerTree: string; royalties: Royalty[] }) {
  const sellerGets = p.price - royaltyTotal(p.price, p.royalties)
  return assembleTx({
    forcedInputs: [p.saleBox],
    outputs: [
      { value: sellerGets > MIN_BOX ? sellerGets : MIN_BOX, ergoTree: p.sellerTree, registers: tagFor(p.saleBox.boxId) },
      ...royaltyOutputs(p.price, p.royalties, p.saleBox.boxId),
      { value: BigInt(p.saleBox.value), ergoTree: p.wallet.changeErgoTree, assets: [{ tokenId: p.nftId, amount: 1n }] },
    ],
    utxos: p.wallet.utxos,
    changeErgoTree: p.wallet.changeErgoTree,
    height: p.wallet.height,
  })
}

// SkyHarbor V1.1, outputs in the fixed order its contract checks: seller
// (tagged with the sale box id), their 2% service fee, the royalty if the
// issuer box's R4 is an Int in (0, 900), then the NFT to the buyer.
// Matches a real SkyHarbor purchase (seller 0.96, service 0.02, royalty
// 0.02 on a 1 ERG sale at 2%).
export function skyHarborCosts(price: bigint, issuerR4: number | null) {
  const service = price / 50n
  const royalty = issuerR4 != null ? (price * BigInt(issuerR4)) / 1000n : 0n
  const royaltyPaid = issuerR4 != null && royalty !== 0n && issuerR4 > 0 && issuerR4 < 900
  return { service, royalty, royaltyPaid, seller: price - service - royalty }
}

export function buySkyHarborTx(p: {
  cfg: MarketConfig
  wallet: Wallet
  saleBox: WalletBox
  nftId: string
  price: bigint
  sellerTree: string
  issuerR4: number | null
  issuerErgoTree: string | null
}) {
  const c = skyHarborCosts(p.price, p.issuerR4)
  const outputs: OutputSpec[] = [
    { value: c.seller > MIN_BOX ? c.seller : MIN_BOX, ergoTree: p.sellerTree, registers: tagFor(p.saleBox.boxId) },
    { value: c.service > MIN_BOX ? c.service : MIN_BOX, ergoTree: p.cfg.skyharbor.serviceErgoTree },
  ]
  if (c.royaltyPaid) {
    if (!p.issuerErgoTree) throw new Error('Couldn’t read this NFT’s royalty recipient.')
    outputs.push({ value: c.royalty > MIN_BOX ? c.royalty : MIN_BOX, ergoTree: p.issuerErgoTree })
  }
  outputs.push({ value: BigInt(p.saleBox.value), ergoTree: p.wallet.changeErgoTree, assets: [{ tokenId: p.nftId, amount: 1n }] })
  return assembleTx({ forcedInputs: [p.saleBox], outputs, utxos: p.wallet.utxos, changeErgoTree: p.wallet.changeErgoTree, height: p.wallet.height })
}

// ---- Offers ----

// A standing bid: the ERG waits in our offer contract until the NFT's
// holder accepts or the buyer cancels. `replace` changes an existing offer
// of ours (new amount) in one transaction.
export function makeOfferTx(p: { cfg: MarketConfig; wallet: Wallet; nftId: string; bid: bigint; meta: FullMeta; replace?: WalletBox | null }) {
  if (!p.meta.issuerRegister) throw new Error('This token’s issuer box couldn’t be read, so an offer can’t be made safely.')
  if (p.bid < MIN_BOX * 10n) throw new Error('Offer at least 0.01 ERG.')
  return assembleTx({
    forcedInputs: p.replace ? [p.replace] : [],
    outputs: [
      {
        value: p.bid,
        ergoTree: p.cfg.offer.ergoTree,
        registers: {
          R4: encodeBytes(p.nftId),
          R5: encodeBytes(p.wallet.changeErgoTree),
          R6: p.meta.issuerRegister,
          R7: encodeGroupElement(p.wallet.pk),
        },
      },
    ],
    utxos: p.wallet.utxos,
    changeErgoTree: p.wallet.changeErgoTree,
    height: p.wallet.height,
  })
}

export function cancelOfferTx(p: { wallet: Wallet; offerBox: WalletBox }) {
  return assembleTx({ forcedInputs: [p.offerBox], outputs: [], utxos: p.wallet.utxos, changeErgoTree: p.wallet.changeErgoTree, height: p.wallet.height })
}

// Accept an offer on an NFT you hold: deliver it to the buyer (tagged with
// the offer box id), pay the creator royalty out of the bid, keep the rest.
// If the NFT sits in one of your own listings, that listing is taken down
// in the same transaction.
export function acceptOfferTx(p: {
  wallet: Wallet
  offerBox: WalletBox
  nftId: string
  buyerTree: string
  royalties: Royalty[]
  listingBox?: WalletBox | null
}) {
  const bid = BigInt(p.offerBox.value)
  return assembleTx({
    forcedInputs: [p.offerBox, ...(p.listingBox ? [p.listingBox] : [])],
    outputs: [
      { value: MIN_BOX, ergoTree: p.buyerTree, assets: [{ tokenId: p.nftId, amount: 1n }], registers: tagFor(p.offerBox.boxId) },
      ...royaltyOutputs(bid, p.royalties, p.offerBox.boxId),
    ],
    utxos: p.wallet.utxos,
    changeErgoTree: p.wallet.changeErgoTree,
    height: p.wallet.height,
  })
}

export { TX_FEE }
