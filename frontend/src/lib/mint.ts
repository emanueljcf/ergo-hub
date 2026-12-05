// Minting tokens and NFTs (EIP-4) in the visitor's wallet, plus where an
// NFT's media goes: the creator's own link (free), Arweave's free tier
// (uploaded straight from this browser), or hosted on Ergo Hub's IPFS node
// for a flat fee per NFT paid inside the mint transaction itself.
import { assembleTx, encodeBytes, MIN_BOX, TX_FEE, type OutputSpec } from './ergoTx.ts'
import type { WalletBox } from './rosenBridge.ts'
import type { Wallet } from './nftMarket.ts'
import { addressToErgoTree } from './rosenBridge.ts'
import { lockRegisters, validateSchedule, type LockSchedule } from './tokenLock.ts'
import { encodeInfoR8, encodeTraitsR6, EXPLICIT_ENTRY, hasTraits, type NftTraits } from './traits.ts'

const utf8Hex = (s: string) => [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, '0')).join('')
const vlqHex = (n: number) => {
  const out: number[] = []
  do {
    let b = n & 0x7f
    n = Math.floor(n / 128)
    if (n) b |= 0x80
    out.push(b)
  } while (n)
  return out.map((b) => b.toString(16).padStart(2, '0')).join('')
}
const encodeText = (s: string) => encodeBytes(utf8Hex(s))
// (Coll[Byte], Coll[Byte]): an audio NFT's (audio link, cover image link).
const encodeTextPair = (a: string, b: string) => {
  const ha = utf8Hex(a)
  const hb = utf8Hex(b)
  return `3c0e0e${vlqHex(ha.length / 2)}${ha}${vlqHex(hb.length / 2)}${hb}`
}

export type NftKind = 'image' | 'audio' | 'video'
// EIP-4 artwork types (R7).
const ARTWORK_TYPE: Record<NftKind, string> = { image: '0101', audio: '0102', video: '0103' }

export interface NftMedia {
  kind: NftKind
  url: string // ipfs://…, https://arweave.net/…, or any https link
  sha256: string | null // hex of the media file, when known
  coverUrl?: string // audio only: a picture shown with it
}

export interface HostingFee {
  address: string
  nano: bigint
  batchId: string
}

// Part of a new token's supply that doesn't go to the creator's wallet:
// sent to another address, or locked under a schedule (lib/tokenLock.ts).
export type Allocation = { kind: 'send'; ergoTree: string; amount: bigint } | { kind: 'lock'; lockErgoTree: string; schedule: LockSchedule }

export interface MintParams {
  wallet: Wallet
  name: string
  description: string
  decimals: number
  amount: bigint // smallest units (supply × 10^decimals)
  nft?: NftMedia
  hosting?: HostingFee
  allocations?: Allocation[] // the creator keeps whatever these don't take
}

// A new token's id is its transaction's first input's box id, known only
// once the inputs are chosen: the minted output is filled in after.
// The mint's outputs, and how much of the new token each one gets (filled
// in once the token id is known).
function mintOutputs(p: MintParams): { outputs: OutputSpec[]; minted: bigint[] } {
  const registers: Record<string, string> = {
    R4: encodeText(p.name),
    R5: encodeText(p.description),
    R6: encodeText(String(p.decimals)),
  }
  if (p.nft) {
    registers.R7 = encodeBytes(ARTWORK_TYPE[p.nft.kind])
    registers.R8 = encodeBytes(p.nft.sha256 ?? '')
    registers.R9 = p.nft.kind === 'audio' && p.nft.coverUrl ? encodeTextPair(p.nft.url, p.nft.coverUrl) : encodeText(p.nft.url)
  }
  const minted: bigint[] = []
  const outputs: OutputSpec[] = []
  const allocations = p.allocations ?? []
  const allocated = allocations.reduce((sum, a) => sum + (a.kind === 'send' ? a.amount : a.schedule.total), 0n)
  // The creator's box comes first and always holds some of the token:
  // explorers and wallets read a token's name and decimals (EIP-4) from the
  // first output that received it, and a lock box's registers mean
  // something else.
  if (allocated >= p.amount) throw new Error('Keep at least part of the supply in your own wallet')
  outputs.push({ value: MIN_BOX, ergoTree: p.wallet.changeErgoTree, registers })
  minted.push(p.amount - allocated)
  for (const a of allocations) {
    if (a.kind === 'send') {
      outputs.push({ value: MIN_BOX, ergoTree: a.ergoTree })
      minted.push(a.amount)
    } else {
      const problem = validateSchedule(a.schedule)
      if (problem) throw new Error(problem)
      outputs.push({ value: MIN_BOX, ergoTree: a.lockErgoTree, registers: lockRegisters(a.schedule) })
      minted.push(a.schedule.total)
    }
  }
  if (p.hosting) {
    const tree = addressToErgoTree(p.hosting.address)
    outputs.push({ value: p.hosting.nano, ergoTree: tree, registers: { R4: encodeBytes(p.hosting.batchId) } })
  }
  return { outputs, minted }
}

// A token's id is its transaction's first input's box id, known only
// once the inputs are chosen: the minted outputs are filled in after.
export function mintTx(p: MintParams) {
  const { outputs, minted } = mintOutputs(p)
  const tx = assembleTx({ forcedInputs: [], outputs, utxos: p.wallet.utxos, changeErgoTree: p.wallet.changeErgoTree, height: p.wallet.height })
  const tokenId = tx.inputs[0].boxId
  minted.forEach((amount, i) => (tx.outputs[i].assets = [{ tokenId, amount: amount.toString() }]))
  return { tx, tokenId }
}

// ---- Royalties (EIP-24) ----
// Royalties live in the issuer box: the box the minting transaction spends
// first (its id becomes the token id). Marketplaces read them from it, so
// they can't be added or changed after the mint. Minting with royalties
// is therefore two transactions: one makes the issuer box (holding exactly
// what the mint needs), the next spends it alone to mint.
//
// One recipient that is the minter's own address: EIP-24 v1, R4 = Int per
// mille, paid to the issuer box's own address; the form SkyHarbor honours.
// Anything else: v2, R4 = 2, R5 = Coll[(ErgoTree bytes, per mille)].
export interface RoyaltyShare {
  ergoTree: string
  perMille: number // 1‰ = 0.1%
}

export const MAX_ROYALTY_PER_MILLE = 500 // 50% in total

function intHex(n: number): string {
  let z = n >= 0 ? n * 2 : -n * 2 - 1
  const out: number[] = []
  do {
    let b = z & 0x7f
    z = Math.floor(z / 128)
    if (z) b |= 0x80
    out.push(b)
  } while (z)
  return out.map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function royaltyRegisters(shares: RoyaltyShare[], minterTree: string): Record<string, string> {
  const live = shares.filter((s) => s.perMille > 0)
  const total = live.reduce((t, s) => t + s.perMille, 0)
  if (live.some((s) => !Number.isInteger(s.perMille)) || total > MAX_ROYALTY_PER_MILLE) throw new Error('Royalties add up to more than 50%')
  if (live.length === 1 && live[0].ergoTree === minterTree) return { R4: `04${intHex(live[0].perMille)}` }
  const items = live.map((s) => `${vlqHex(s.ergoTree.length / 2)}${s.ergoTree}${intHex(s.perMille)}`).join('')
  return { R4: `04${intHex(2)}`, R5: `0c3c0e04${vlqHex(live.length)}${items}` }
}

// The issuer box's registers: royalties, then, when there are any, traits
// (R6) and the explicit flag (R8). Registers can't skip a number, so R5 and
// R7 get empty values when they'd otherwise be missing; a v1 royalty stays v1
// (R4 alone decides it), which is what SkyHarbor pays.
export interface IssuerExtras {
  traits?: NftTraits | null
  explicit?: boolean
}

export const needsIssuer = (royalties: RoyaltyShare[], extras: IssuerExtras) => royalties.some((r) => r.perMille > 0) || hasTraits(extras.traits) || !!extras.explicit

export function issuerRegisters(royalties: RoyaltyShare[], minterTree: string, extras: IssuerExtras = {}): Record<string, string> {
  const regs = royalties.some((r) => r.perMille > 0) ? royaltyRegisters(royalties, minterTree) : { R4: `04${intHex(2)}`, R5: '0c3c0e0400' }
  if (!hasTraits(extras.traits) && !extras.explicit) return regs
  return {
    ...regs,
    R5: regs.R5 ?? '0c3c0e0400',
    R6: encodeTraitsR6(extras.traits ?? { properties: [], levels: [], stats: [] }),
    R7: '0e00',
    R8: encodeInfoR8(extras.explicit ? [EXPLICIT_ENTRY] : []),
  }
}

// Step 1: the issuer box, at the minter's address, funding the whole mint.
export function issuerTx(p: MintParams & { royalties: RoyaltyShare[] } & IssuerExtras) {
  const { outputs } = mintOutputs(p)
  const value = outputs.reduce((sum, o) => sum + o.value, 0n) + TX_FEE
  const issuer: OutputSpec = { value, ergoTree: p.wallet.changeErgoTree, registers: issuerRegisters(p.royalties, p.wallet.changeErgoTree, p) }
  return assembleTx({ forcedInputs: [], outputs: [issuer], utxos: p.wallet.utxos, changeErgoTree: p.wallet.changeErgoTree, height: p.wallet.height })
}

// Step 2: the mint, spending only the issuer box (output 0 of step 1).
export function mintFromIssuerTx(p: MintParams, issuerBox: WalletBox) {
  const { outputs, minted } = mintOutputs(p)
  const tx = assembleTx({ forcedInputs: [issuerBox], outputs, utxos: [], changeErgoTree: p.wallet.changeErgoTree, height: p.wallet.height })
  const tokenId = issuerBox.boxId
  minted.forEach((amount, i) => (tx.outputs[i].assets = [{ tokenId, amount: amount.toString() }]))
  return { tx, tokenId }
}

export async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function kindOfFile(f: File): NftKind | null {
  if (f.type.startsWith('image/')) return 'image'
  if (f.type.startsWith('audio/')) return 'audio'
  if (f.type.startsWith('video/')) return 'video'
  return null
}

// ---- Ergo Hub hosting ----

export interface MintConfig {
  hosting: { enabled: boolean; feeAddress: string | null; feePerNftNano: string; maxBytes: number }
  lock: { ergoTree: string; address: string }
  drop: { ergoTree: string }
  request: { ergoTree: string }
}

export async function newHostingBatch(): Promise<{ batchId: string; feeAddress: string }> {
  const res = await fetch('/api/mint/batch', { method: 'POST' })
  const out = await res.json()
  if (!res.ok) throw new Error(out.error ?? 'Hosting is not available right now')
  return out
}

export async function hostFile(batchId: string, file: File, role: 'media' | 'cover'): Promise<{ uri: string; sha256: string }> {
  const res = await fetch(`/api/mint/upload/${batchId}?role=${role}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: file,
  })
  const out = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(out.error ?? 'Upload failed, try again')
  return out
}

// ---- Arweave, free tier (lib/arweave.ts) ----
// Turbo's free limit (107,520 bytes) counts the whole signed item, whose
// header with an RSA key and a Content-Type tag is ~1.1 KB.
export const ARWEAVE_FREE_BYTES = 105_000

export async function uploadArweaveFree(file: File): Promise<{ url: string }> {
  if (file.size > ARWEAVE_FREE_BYTES) throw new Error('Arweave’s free tier takes files up to 105 KB')
  const { uploadToTurboFree } = await import('./arweave.ts')
  return uploadToTurboFree(new Uint8Array(await file.arrayBuffer()), file.type || 'application/octet-stream')
}
