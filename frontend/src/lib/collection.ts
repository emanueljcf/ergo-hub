// Collection drops (backend/src/nft/contracts/drop.es and request.es):
// the item tree, the drop box's registers, and the transactions that open a
// drop, mint from it (buyer picks), ask for a random mint, fulfil that
// request, and close a drop. Everything here is plain data built in the
// browser (or by the backend's fulfiller); wallets sign.
import { blake2b } from 'blakejs'
import { assembleTx, encodeBytes, MIN_BOX, TX_FEE, type OutputSpec } from './ergoTx.ts'
import type { WalletBox } from './rosenBridge.ts'
import type { Wallet } from './nftMarket.ts'
import { encodeSocialsR6, type Socials } from './traits.ts'

export const DROP_DEPTH = 13
export const MAX_DROP_ITEMS = 2 ** DROP_DEPTH // 8192

// ---- bytes ----

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
const unhex = (h: string) => Uint8Array.from(h.match(/../g)?.map((x) => parseInt(x, 16)) ?? [])
const utf8 = (s: string) => new TextEncoder().encode(s)
const cat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let i = 0
  for (const p of parts) (out.set(p, i), (i += p.length))
  return out
}
export const blake = (b: Uint8Array) => blake2b(b, undefined, 32)

function vlq(n: bigint): string {
  const out: number[] = []
  do {
    let b = Number(n & 0x7fn)
    n >>= 7n
    if (n) b |= 0x80
    out.push(b)
  } while (n)
  return out.map((b) => b.toString(16).padStart(2, '0')).join('')
}
const zz = (n: bigint) => vlq(n >= 0n ? n << 1n : (-n << 1n) - 1n)
const collBytesValue = (h: string) => `${vlq(BigInt(h.length / 2))}${h}`

// Serialized constants (type + value), as registers and context variables.
export const encInt = (n: number) => `04${zz(BigInt(n))}`
export const encCollCollBytes = (items: string[]) => `1a${vlq(BigInt(items.length))}${items.map(collBytesValue).join('')}`
export const encMerkleProof = (levels: { sibling: string; siblingLeft: boolean }[]) =>
  `0c3c0e01${vlq(BigInt(levels.length))}${levels.map((l) => `${collBytesValue(l.sibling)}${l.siblingLeft ? '01' : '00'}`).join('')}`

// ---- items ----

export type ItemKind = 'image' | 'audio' | 'video'
const KIND_BYTES: Record<ItemKind, string> = { image: '0101', audio: '0102', video: '0103' }

export interface DropItem {
  name: string
  description: string
  kind: ItemKind
  sha256: string // hex, or '' if unknown
  url: string
}

// Exactly what the contract hashes: the NFT's register contents.
export const leafHex = (item: DropItem) => hex(itemLeaf(item))

export function itemLeaf(item: DropItem): Uint8Array {
  return blake(cat(new Uint8Array([0]), blake(utf8(item.name)), blake(utf8(item.description)), blake(unhex(KIND_BYTES[item.kind])), blake(unhex(item.sha256)), blake(utf8(item.url))))
}

export const EMPTY_LEAF = blake(new Uint8Array(0))

// The items left, as a full binary tree of depth DROP_DEPTH. Position i < left
// holds an item; the rest are EMPTY.
export class DropTree {
  levels: Uint8Array[][]
  constructor(leaves: Uint8Array[]) {
    if (leaves.length > MAX_DROP_ITEMS) throw new Error(`At most ${MAX_DROP_ITEMS} items`)
    const base = Array.from({ length: MAX_DROP_ITEMS }, (_, i) => leaves[i] ?? EMPTY_LEAF)
    this.levels = [base]
    for (let d = 0; d < DROP_DEPTH; d++) {
      const prev = this.levels[d]
      const next: Uint8Array[] = []
      for (let i = 0; i < prev.length; i += 2) next.push(blake(cat(new Uint8Array([1]), prev[i], prev[i + 1])))
      this.levels.push(next)
    }
  }
  static of(items: DropItem[]) {
    return new DropTree(items.map(itemLeaf))
  }
  get root() {
    return hex(this.levels[DROP_DEPTH][0])
  }
  leaf(pos: number) {
    return this.levels[0][pos]
  }
  siblings(pos: number): string[] {
    const out: string[] = []
    for (let d = 0; d < DROP_DEPTH; d++) out.push(hex(this.levels[d][(pos >> d) ^ 1]))
    return out
  }
  set(pos: number, leaf: Uint8Array) {
    this.levels[0][pos] = leaf
    let i = pos
    for (let d = 0; d < DROP_DEPTH; d++) {
      i >>= 1
      this.levels[d + 1][i] = blake(cat(new Uint8Array([1]), this.levels[d][2 * i], this.levels[d][2 * i + 1]))
    }
  }
  // The contract's move: position j takes the last item; the last becomes
  // EMPTY. Returns the context variables the mint needs, taken before and
  // during the move.
  take(j: number, left: number) {
    const last = left - 1
    const p1 = this.siblings(j)
    const leafLast = this.leaf(last)
    this.set(j, leafLast)
    const p2 = j === last ? p1 : this.siblings(last)
    this.set(last, EMPTY_LEAF)
    return { p1, p2, leafLast: hex(leafLast) }
  }
}

// ---- the drop box ----

export interface DropParams {
  price: bigint
  mode: 'pick' | 'random'
  left: number
  start: number // height
  end: number // height, or -1
}

export interface DropState {
  root: string
  payoutTree: string
  creatorPk: string // 33-byte key, hex
  params: DropParams
}

const R6_EMPTY_TRAITS = '3c0c3c0e0e3c0c3c0e580c3c0e58000000'
const R8_EMPTY_INFO = '0c3c0e0e00'

export function encodeDropState(s: DropState): string {
  const p = s.params
  const longs = [p.price, p.mode === 'pick' ? 0n : 1n, BigInt(p.left), BigInt(p.start), BigInt(p.end)]
  return `3c0e3c0e3c0e11${collBytesValue(s.root)}${collBytesValue(s.payoutTree)}${collBytesValue(s.creatorPk)}${vlq(BigInt(longs.length))}${longs.map(zz).join('')}`
}

export function encodeRoyaltiesV2(shares: { ergoTree: string; perMille: number }[]): string {
  return `0c3c0e04${vlq(BigInt(shares.length))}${shares.map((s) => `${collBytesValue(s.ergoTree)}${zz(BigInt(s.perMille))}`).join('')}`
}

// R8 (EIP-24 additional info) of a drop: where its item list is published,
// so anyone can rebuild the item tree, and "explicit" = 01 when the items
// are explicit (EIP-24; every NFT of the drop has this box as issuer, so
// marketplaces read it for each). Fixed for the drop's whole life.
export function encodeDropInfo(itemsUri: string | null, explicit = false): string {
  const entries = [...(itemsUri ? [['items', hex(utf8(itemsUri))]] : []), ...(explicit ? [['explicit', '01']] : [])]
  if (!entries.length) return R8_EMPTY_INFO
  return `0c3c0e0e${vlq(BigInt(entries.length))}${entries.map(([k, v]) => `${collBytesValue(hex(utf8(k)))}${collBytesValue(v)}`).join('')}`
}

export function dropRegisters(collectionId: string, royalties: { ergoTree: string; perMille: number }[], state: DropState, itemsUri: string | null = null, explicit = false): Record<string, string> {
  return {
    R4: encInt(2),
    R5: encodeRoyaltiesV2(royalties),
    R6: R6_EMPTY_TRAITS,
    R7: encodeBytes(collectionId),
    R8: encodeDropInfo(itemsUri, explicit),
    R9: encodeDropState(state),
  }
}

// ---- opening a drop (creator): two transactions ----
// 1) the collection's issuer box (EIP-34), funding step 2;
// 2) the collection token, minted twice: one to the creator (its first
//    output carries the EIP-4 name, so wallets and explorers show it), one
//    into the new drop box with all the items.

export interface CollectionInfo {
  name: string
  description: string
  logoUrl: string
  bannerUrl: string
  category: string
  socials?: Socials
}

const encText = (s: string) => encodeBytes(hex(utf8(s)))
export const DROP_BOX_VALUE = 2_000_000n

export function collectionIssuerTx(p: { wallet: Wallet; info: CollectionInfo; hosting?: { ergoTree: string; nano: bigint; batchId: string } }) {
  const r5 = encCollCollBytes([p.info.logoUrl, p.info.logoUrl, p.info.bannerUrl, p.info.category].map((s) => hex(utf8(s))))
  const value = MIN_BOX + DROP_BOX_VALUE + TX_FEE
  const issuer: OutputSpec = {
    value,
    ergoTree: p.wallet.changeErgoTree,
    registers: { R4: encInt(1), R5: r5, R6: encodeSocialsR6(p.info.socials ?? {}), R7: '05' + zz(-1n), R8: R8_EMPTY_INFO },
  }
  // Ergo Hub hosting of the item media, paid here (lib/mint.ts explains).
  const fee: OutputSpec[] = p.hosting ? [{ value: p.hosting.nano, ergoTree: p.hosting.ergoTree, registers: { R4: encodeBytes(p.hosting.batchId) } }] : []
  return assembleTx({ forcedInputs: [], outputs: [issuer, ...fee], utxos: p.wallet.utxos, changeErgoTree: p.wallet.changeErgoTree, height: p.wallet.height })
}

export function openDropTx(p: {
  wallet: Wallet
  issuerBox: WalletBox
  info: CollectionInfo
  dropErgoTree: string
  royalties: { ergoTree: string; perMille: number }[]
  state: Omit<DropState, 'root'>
  items: DropItem[]
  itemsUri: string | null
  explicit?: boolean
}) {
  const collectionId = p.issuerBox.boxId
  const tree = DropTree.of(p.items)
  const state: DropState = { ...p.state, root: tree.root, params: { ...p.state.params, left: p.items.length } }
  const outputs: OutputSpec[] = [
    { value: MIN_BOX, ergoTree: p.wallet.changeErgoTree, assets: [{ tokenId: collectionId, amount: 1n }], registers: { R4: encText(p.info.name), R5: encText(p.info.description), R6: encText('0') } },
    { value: DROP_BOX_VALUE, ergoTree: p.dropErgoTree, assets: [{ tokenId: collectionId, amount: 1n }], registers: dropRegisters(collectionId, p.royalties, state, p.itemsUri, p.explicit) },
  ]
  // Minted tokens aren't in the inputs: build without, then add them.
  const tx = assembleTx({ forcedInputs: [p.issuerBox], outputs: outputs.map((o) => ({ ...o, assets: [] })), utxos: [], changeErgoTree: p.wallet.changeErgoTree, height: p.wallet.height })
  tx.outputs[0].assets = [{ tokenId: collectionId, amount: '1' }]
  tx.outputs[1].assets = [{ tokenId: collectionId, amount: '1' }]
  return { tx, collectionId, root: tree.root }
}

// ---- minting from a drop ----

export interface DropBox extends WalletBox {
  state: DropState
}

function nftRegisters(item: DropItem): Record<string, string> {
  return {
    R4: encText(item.name),
    R5: encText(item.description),
    R6: encText('0'),
    R7: encodeBytes(KIND_BYTES[item.kind]),
    R8: encodeBytes(item.sha256),
    R9: encText(item.url),
  }
}

// The successor box, the NFT and the payment (outputs 0, 1, 2), and the
// drop input's context variables.
function mintParts(drop: DropBox, tree: DropTree, j: number, item: DropItem, nftTree: string) {
  const s = drop.state
  if (hex(tree.leaf(j)) !== hex(itemLeaf(item))) throw new Error('That item isn’t at this position any more')
  const moved = tree.take(j, s.params.left)
  const next: DropState = { ...s, root: tree.root, params: { ...s.params, left: s.params.left - 1 } }
  const regs = { ...drop.additionalRegisters, R9: encodeDropState(next) }
  const outputs: OutputSpec[] = [
    { value: BigInt(drop.value), ergoTree: drop.ergoTree, assets: drop.assets.map((a) => ({ tokenId: a.tokenId, amount: BigInt(a.amount) })), registers: regs },
    { value: MIN_BOX, ergoTree: nftTree, registers: nftRegisters(item) },
    { value: s.params.price, ergoTree: s.payoutTree },
  ]
  const extension: Record<string, string> = { '0': encCollCollBytes(moved.p1), '1': encCollCollBytes(moved.p2), '2': encodeBytes(moved.leafLast) }
  return { outputs, extension }
}

const withNft = (tx: ReturnType<typeof assembleTx>, dropBoxId: string) => {
  tx.outputs[1].assets = [{ tokenId: dropBoxId, amount: '1' }]
  return tx
}

// Buyer-picks mode: one transaction, signed by the buyer.
export function mintPickTx(p: { wallet: Wallet; drop: DropBox; tree: DropTree; position: number; item: DropItem }) {
  if (p.drop.state.params.mode !== 'pick') throw new Error('This drop mints at random')
  const { outputs, extension } = mintParts(p.drop, p.tree, p.position, p.item, p.wallet.changeErgoTree)
  extension['3'] = encInt(p.position)
  const tx = assembleTx({ forcedInputs: [p.drop], outputs, utxos: p.wallet.utxos, changeErgoTree: p.wallet.changeErgoTree, height: p.wallet.height })
  tx.inputs[0].extension = extension
  return { tx: withNft(tx, p.drop.boxId), tokenId: p.drop.boxId }
}

// Random mode, step 1 (buyer): the request, paying the price, the NFT box
// and the fulfilment fee up front.
export const requestValue = (price: bigint) => price + MIN_BOX + TX_FEE

export function requestTx(p: { wallet: Wallet; requestErgoTree: string; dropErgoTree: string; collectionId: string; price: bigint }) {
  const out: OutputSpec = {
    value: requestValue(p.price),
    ergoTree: p.requestErgoTree,
    registers: { R4: encodeBytes(p.wallet.changeErgoTree), R5: encodeBytes(p.collectionId), R6: encodeBytes(hex(blake(unhex(p.dropErgoTree)))) },
  }
  return assembleTx({ forcedInputs: [], outputs: [out], utxos: p.wallet.utxos, changeErgoTree: p.wallet.changeErgoTree, height: p.wallet.height })
}

// The draw, as the contract makes it.
export function drawPosition(nextHeaderId: string, requestBoxId: string, left: number): number {
  const seed = blake(cat(unhex(nextHeaderId), unhex(requestBoxId)))
  let n = 0n
  for (const b of seed.slice(0, 7)) n = (n << 8n) | BigInt(b)
  return Number(n % BigInt(left))
}

// Random mode, step 2 (anyone): spends the drop and the request; needs no
// signature. `headerIndex` is the inclusion block's index in the headers the
// transaction will be checked against (newest first), `txProof` the request
// transaction's Merkle proof in that block.
export function fulfilTx(p: {
  drop: DropBox
  tree: DropTree
  request: WalletBox
  buyerTree: string
  nextHeaderId: string
  headerIndex: number
  txProof: { sibling: string; siblingLeft: boolean }[]
  itemAt: (position: number) => DropItem
  height: number
}) {
  const j = drawPosition(p.nextHeaderId, p.request.boxId, p.drop.state.params.left)
  const { outputs, extension } = mintParts(p.drop, p.tree, j, p.itemAt(j), p.buyerTree)
  extension['4'] = encInt(p.headerIndex)
  extension['5'] = encMerkleProof(p.txProof)
  const tx = assembleTx({ forcedInputs: [p.drop, p.request], outputs, utxos: [], changeErgoTree: p.buyerTree, height: p.height })
  tx.inputs[0].extension = extension
  return { tx: withNft(tx, p.drop.boxId), tokenId: p.drop.boxId, position: j }
}

// Creator: close the drop and take the collection token back.
export function closeDropTx(p: { wallet: Wallet; drop: DropBox }) {
  const out: OutputSpec = { value: BigInt(p.drop.value), ergoTree: p.wallet.changeErgoTree, assets: p.drop.assets.map((a) => ({ tokenId: a.tokenId, amount: BigInt(a.amount) })) }
  return assembleTx({ forcedInputs: [p.drop], outputs: [out], utxos: p.wallet.utxos, changeErgoTree: p.wallet.changeErgoTree, height: p.wallet.height })
}
