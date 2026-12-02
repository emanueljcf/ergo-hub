// Real swap execution against LithosDex's own ERG/token ("n2t") pools —
// built entirely client-side, same model as spectrumSwap.ts (the user's
// wallet signs, we never see a private key). Replaces that Spectrum path
// as the site's only swap venue: Spectrum Finance announced winding down
// in Aug 2025 (see TokenDetail.tsx's "Swap" section) and is no longer a
// supported project, while LithosDex is both still maintained and
// structurally safer to build against — see the next paragraph.
//
// Unlike Spectrum, a LithosDex swap needs no off-chain order-matching bot:
// the trader's own transaction spends the pool box directly (as its first
// input, carrying a context variable naming the swap operation) and
// creates the pool's successor in the same transaction. What the trader
// receives is an explicit output of this file's own construction (see
// buildLithosSwapTx), not something inferred from "change" — easier to
// verify independently, and there is no separate order box that could be
// left unfilled.
//
// Ported from the LithosDex connector of github.com/YOLO-Sigmachain/gateway
// (branch feat/ergo, Apache-2.0) — a from-scratch, independently-written
// reimplementation of the LithosDex contracts' own rules (register codecs,
// fee/curve math, the deployment check, and a full re-evaluation of the
// swap-path contract guard), not Lithos's own source. The pinned contract
// templates/constants below are copied from that project's
// src/templates/connectors/ergodex.yml (n2t block only — this file does
// not support LithosDex's token/token "t2t" pools, matching the
// ERG-quoted-only scope spectrumSwap.ts already had).
import {
  BoxSelection,
  DefaultTxAssembler,
  Explorer,
  MinBoxValue,
  NativeAssetId,
  ergoTreeFromAddress,
  type ErgoBox,
  type ErgoBoxCandidate,
  type OverallAmount,
  type Registers,
  type UnsignedErgoTx,
} from '@ergolabs/ergo-sdk'
import { blake2bHex } from 'blakejs'
import { ensureRustModule, NautilusWallet, type SwapConfirmation } from './spectrumSwap.ts'

const EXPLORER_URI = 'https://api.ergoplatform.com'
const explorer = new Explorer(EXPLORER_URI, 30_000)
const txAssembler = new DefaultTxAssembler(true)

// --- Pinned contract constants, from ergodex.yml (gateway, 2026-11-25 node read) ---
// Copied by value rather than fetched, same reasoning as
// PINNED_SWAP_SELL_TEMPLATE/BUY_TEMPLATE in spectrumSwap.ts: pinning
// locally is what lets a mismatch (a future compromised dependency, or a
// genuine contract upgrade this file hasn't caught up with) be noticed by
// comparison rather than silently trusted.
const FEE_DENOMINATOR = 10_000n
const ACCUMULATOR_SCALE = 1_000_000_000_000_000_000_000_000_000n // 10^27
const LOCKED_LIQUIDITY = 9_223_372_036_854_775_807n // 2^63 - 1 (Long.MAX_VALUE)
const N2T_MIN_SUCCESSOR_VALUE = 10_000_000n // nanoERG
const SWAP_OPERATION = 0
const MAX_LONG = 2n ** 63n - 1n
const MIN_LONG = -(2n ** 63n)

const SENTINEL = {
  poolNft: '5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d',
  vaultNft: '5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e',
  provisionToken: '5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f',
  provisionLogicHash: '6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c',
  provisionGuardHash: '6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d',
} as const

const PROVISION_GUARD_TREE =
  '1b31010e206c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6c6cea02d193cbe4e3400e7300d40840'

// LD_LiquidityPool (terms: vault NFT, provision guard hash).
const N2T_POOL_TREE =
  '1bbe10650400040204020404040404000402040005feffffffffffffffff0105feffffffffffffffff010500050006043b9aca00040204000e206d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d6d0e205e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e04000400040004060580dac4090500050004040200050005000500050004a09c010402050004a09c0104040500020104020400050005000500050204020580989abc04050005000502050202020402040005020500050005020580897a0501020304020400040202000500040205000500040004020500050005000500050005000204040204020400040004040400040402000500040205000580897a050005000502050204020580989abc040502040004020500050005000100d831d601c5a7d602b2a5730000d603db63087202d604db6308a7d605b27203730100d606b27204730200d6078c720601d608b27203730300d609b27204730400d60a8c720901d60be4c6a70511d60cc17202d60de4c672020611d60eb2720d730500d60f99720c720ed6108c720502d611b2720d730600d6129972107211d613e4e30002d614c1a7d615e4c6a70611d616b27215730700d6179972147216d61899720f7217d61999720e7216d61a997308e4c672020405d61b997309e4c6a70405d61c99721a721bd61ddad9011d0eb0a4730ad9011f41639a8c721f01b0db63088c721f02730bd90121414d0ed802d6238c722102d6248c72210195938c722301721d9a72248c722302722401720ad61e8c720902d61f93721d721ed6208c720802d621730cd6229c9c722172217221d623e4c6a70706d624e4c672020706d625b27215730d00d6269972117225d627e4c6a70806d628e4c672020806d62999720c7214d62a8c720602d62b997210722ad62c99722a7225d62db2720b730e00d62e997212722cd62f730fd630ed93722472239372287227d6317310d1ed96830a0193c5b2a4731100720193c27202c2a793b27203731200b27204731300938c7205017207938c720801720a93b17203731493e4c672020511720b91720c7315ed91720f7316917212731793b1720d7318959372137319d804d6327e721906d6337e721b06d6347e722606d635ededededed93721c731a721f937220721e9372249a72239d9c7232722272339372289a72279d9c723472227233ec947229731b94722b731c95917218731dd801d6367e731e06ededed929c9c7e722c067e7218067e722d069c7ef0722e069a9c7e72170672367e9c7218722d069372329d9c7eb2720b731f00067e722906723693722673207235d801d6367e732106ededed929c9c7e7217067e722e067e722d069c7ef07218069a9c7e722c0672367e9c722e722d069372349d9c7eb2720b732200067e722b06723693721973237235959372137324d804d6327e721b06d633b2a5732500d634db63087233d635b27234732600968312017230721f9372197327937226732891721c7329907e721c06a19d9c7e72180672327e7217069d9c7e722e0672327e722c0693cbc27233722f938c723501720a938c723502732a93b17234732b92c17233732cefe6c67233080e93e4c672330406722393e4c672330506722793e4c67233060e720193e4c672330705721c93dad901360eb0a5732dd9013841639a8c723801b0db63088c723802732ed9013a414d0ed802d63c8c723a02d63d8c723a0195938c723c0172369a723d8c723c02723d017201732f93722099721e7330959372137331d805d632b2a4733200d633b2db63087232733300d6347e721b06d6357e721c06d6369a721e733496830b0172309372197335937226733693cbc27232722f938c723301720a938c7233027337ed929c7e72180672349c72357e721706929c7e722e0672349c72357e722c0692721a7338939c7339721ce4c67232070593721d7236937220723695937213733ad808d632b2a4733b00d633db63087232d634b27233733c00d635b2a5733d00d636db63087235d6378602830102733e733fd638b272367340017237d6398c723802968312017230721f937220721eec91721673419172257342938c723401723193b272367343007234937229f0721693722bf0722592c172359ac1723272169272399a8cb272337344017237027225ec938c7238017207937239734593e4c672350406722393e4c672350506722793720e7346937211734793721c7348937218734993722e734a95937213734bd811d632b2a5734c00d633e4c672320705d634b2a4734d00d635e4c672340705d636b2db63087234734e00d637db63087232d638b27237734f00d6397e723506d63a7e723306d63bb2a4735000d63cdb6308723bd63db2723c735100d63eb2a5735200d63fdb6308723ed640860283010273537354d641b2723f7355017240d6428c72410296831d0172309591721c7356d801d6437e721b06907e721c06a19d9c7e72180672437e7217069d9c7e722e0672437e722c06d802d6437e721b06d6447e721c06ed929c7e72180672439c72447e721706929c7e722e0672439c72447e722c0692721a735793721c997233723594721c7358917233735993cbc27234722f938c723601720a938c723602735a93cbc27232722f938c723801720a938c723802735b93b17237735c92c17232735defe6c67232080e93e4c67232060ee4c67234060e93721d9a721e735e937220721e93e4c6723204069972239d9c7239997223e4c672340406723a93e4c6723205069972279d9c7239997227e4c672340506723a938c723d01723193b2723f735f00723d92c1723e9ac1723b72169272429a8cb2723c7360017240027225ec938c7241017207937242736193e4c6723e0406722393e4c6723e0506722793720e736293721173637364'

// LD_FeeVault (terms: pool NFT, provision token).
const N2T_FEE_VAULT_TREE =
  '1b940520040006043b9aca000400040004000200050004020402020004020402040201010500050004000e205f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f5f0502040405000400058084af5f020103000200020004000e205d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d020302040100d810d601e4e30002d602e5e301047300d603e4c6a70406d604e4c6a70506d6057301d6069c9c720572057205d607b2a4730200d608b2a5db6508fe00d60993c27208c2a7d60adb63087208d60bdb6308a7d60c93b2720a730300b2720b730400d60d860283010273057306d60eb2720a730701720dd60fb2720b730801720dd6108c720e02959372017309d804d6119a7202730ad612b0dc0c1db4a4730b721101b4a5730c72118602730d8602730e730fd901123c3d593c6363d809d6148c721201d6158c721202d6168c721501d617b2db63087216731000d618e4c672160406d619e4c672160506d61a8c721502d61b8c721402d61c7ee4c672160705068602ed8c72140196830701938c7217017311938c721702731290721872039072197204ec8f721872038f7219720493e4c6721a0406720393e4c6721a0506720486029a8c721b017d9d9c721c99720372187206059a8c721b027d9d9c721c9972047219720605d613c17208d6148c721202d1eded9683050193c5a7c572077209720c90b1720a7313ec938c720e018c720f019372107314ed8c72120191720273159683050192721399c1a78c7214019272137316927210998c720f028c72140293e4c672080406720393e4c6720805067204959372017317d801d611e5dc650cfe027318731902731ad1ededed938cb2db63087207731b0001731cec937211731d937211731e7209720cd1731f'

// LD_Provision as the guard hashes it: its expression with every constant
// written in place (terms: pool NFT, vault NFT).
const N2T_PROVISION_LOGIC_VALUE =
  'd809d601e4e30002d602e4c6a7060ed603aea4d9010363aedb63087203d901054d0e938c7205017202d604b2a5db6508fe00d605db6308a7d606e4c6a70705d607e4c6a70406d608e4c6a70506d6090e205d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d959372010200d1eded938cb2db6308b2a4040000040000010e205e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e72039683080193c27204c2a792c17204c1a793db63087204720593e4c67204060e720293e4c672040705720692e4c672040406720792e4c6720405067208efe6c67204080e959372010201d1eded7203938cb2db6308b2a4040000040000017209afa5d9010a63efaedb6308720ad9010c4d0e938c720c017202959372010202d1ed8f8cc7a70199a304c094409683090193c27204c2a792c17204c1a793db63087204720593e4c672040406720793e4c672040506720893e4c67204060e720293e4c6720407057206918cc772040199a304d00fefe6c67204080e959372010203d1eded7203938cb2db6308b2a40400000400000172099683050193c27204c2a792c17204c1a793db63087204720593e4c67204060e7202efe6c67204080ed10100'

// Two different hashes of the exact same template (N2T_POOL_TREE),
// because the Ergo node's own extraIndex and the public Explorer API
// hash a contract template differently — found the hard way: pool
// discovery through Explorer (the only box-search this browser-side file
// can reach; the node's own working route is backend-only, see
// nodeClient.ts's isolation note) returned zero results when this file
// first used the node's hash, even though the exact pool box this was
// tested against (the LIT/ERG pool) demonstrably exists and is indexed
// by Explorer (confirmed by looking it up directly by its own boxId).
// Re-derived both from N2T_POOL_TREE itself with ergo-lib-wasm-nodejs,
// confirmed against that same real box's live ergoTree, and cross-checked
// against this project's own on-chain Lithos price reader (which talks to
// the node, not Explorer, so it correctly uses the blake2b one):
//   node's /blockchain/box/unspent/byTemplateHash/      -> blake2b256(template_bytes)
//   Explorer's /boxes/unspent/byErgoTreeTemplateHash/   -> sha256(template_bytes)
export const NODE_N2T_POOL_TEMPLATE_HASH = '76fb608217788427bc0ee0c4f7319982b618d98857ba5c1c8753b2c12ee4c139'
export const N2T_POOL_TEMPLATE_HASH = '2de640e37a49cc9d95a08f2678da9f5e9aba56e08dfbc0662a64d225093156e3'

// Plain Uint8Array, not Node's Buffer — this file runs in the browser and
// the project has no @types/node; blakejs and the register codecs below
// only need byte-array/hex conversions, not anything Buffer-specific.
function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}
function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function blake2b256Hex(hex: string): string {
  return blake2bHex(hexToBytes(hex), undefined, 32)
}

// --- Template term matching/filling — ported from LithosDeployments'
// TemplateSlots (gateway), which exists because a naive single-sentinel
// string replace can match the wrong occurrence or the wrong hex nibble
// boundary when a template holds more than one term. Slots are sorted by
// byte position so fill()/match() walk the template left to right. ---
interface Slot {
  name: string
  at: number
}

class TemplateSlots {
  private readonly template: string
  private readonly slots: Slot[]

  constructor(template: string, terms: Array<[string, string]>) {
    this.template = template.toLowerCase()
    this.slots = terms
      .map(([name, sentinel]) => {
        const marker = '0e20' + sentinel
        const found: number[] = []
        for (let i = this.template.indexOf(marker); i >= 0; i = this.template.indexOf(marker, i + 1)) {
          if (i % 2 === 0) found.push(i + 4)
        }
        if (found.length !== 1) {
          throw new Error(`lithos template term ${name} must appear exactly once, found ${found.length}`)
        }
        return { name, at: found[0] }
      })
      .sort((a, b) => a.at - b.at)
  }

  fill(values: Record<string, string>): string {
    let out = ''
    let pos = 0
    for (const { name, at } of this.slots) {
      const v = values[name]
      if (!/^[0-9a-f]{64}$/.test(v)) throw new Error(`lithos template term ${name} must be 32 bytes of hex`)
      out += this.template.slice(pos, at) + v
      pos = at + 64
    }
    return out + this.template.slice(pos)
  }

  match(hex: string): Record<string, string> | null {
    const h = hex.toLowerCase()
    if (h.length !== this.template.length) return null
    const values: Record<string, string> = {}
    let pos = 0
    for (const { name, at } of this.slots) {
      if (h.slice(pos, at) !== this.template.slice(pos, at)) return null
      values[name] = h.slice(at, at + 64)
      pos = at + 64
    }
    return h.slice(pos) === this.template.slice(pos) ? values : null
  }
}

const GUARD_SLOTS = new TemplateSlots(PROVISION_GUARD_TREE, [['provisionLogicHash', SENTINEL.provisionLogicHash]])
const POOL_SLOTS = new TemplateSlots(N2T_POOL_TREE, [
  ['vaultNft', SENTINEL.vaultNft],
  ['provisionGuardHash', SENTINEL.provisionGuardHash],
])
const VAULT_SLOTS = new TemplateSlots(N2T_FEE_VAULT_TREE, [
  ['poolNft', SENTINEL.poolNft],
  ['provisionToken', SENTINEL.provisionToken],
])
const LOGIC_SLOTS = new TemplateSlots(N2T_PROVISION_LOGIC_VALUE, [
  ['poolNft', SENTINEL.poolNft],
  ['vaultNft', SENTINEL.vaultNft],
])

/**
 * Confirms a candidate pool box's ErgoTree genuinely belongs to the real
 * LithosDex deployment, and isn't merely shaped like one (the template
 * hash discovery above only proves the shape). Rebuilds the pool/vault/
 * provision-logic contracts from the pool's own ids (its pool NFT, the
 * vault NFT read out of its own tree, its provision token) and confirms
 * a byte-for-byte match, then confirms a live on-chain box actually
 * carries that vault NFT at the rebuilt vault contract. Throws with the
 * reason on any mismatch — never returns a boolean a caller could ignore.
 */
async function verifyLithosDeployment(poolBox: ErgoBox, poolNft: string, provisionToken: string): Promise<string> {
  const match = POOL_SLOTS.match(poolBox.ergoTree)
  if (!match) throw new Error('Pool box ErgoTree does not have the shape of a LithosDex pool template')
  const vaultNft = match.vaultNft
  const logic = LOGIC_SLOTS.fill({ poolNft, vaultNft })
  const provisionGuardTree = GUARD_SLOTS.fill({ provisionLogicHash: blake2b256Hex(logic) })
  const expectedGuardHash = blake2b256Hex(provisionGuardTree)
  if (expectedGuardHash !== match.provisionGuardHash) {
    throw new Error('Pool box is not the real LithosDex pool contract rebuilt from its own ids — refusing to use it')
  }
  const feeVaultTree = VAULT_SLOTS.fill({ poolNft, provisionToken })
  const vaults = await explorer.getUnspentByTokenId(vaultNft, { offset: 0, limit: 2 })
  if (vaults.length !== 1) {
    throw new Error(`Expected exactly one unspent LithosDex vault box for this pool, found ${vaults.length}`)
  }
  if (vaults[0].ergoTree.toLowerCase() !== feeVaultTree) {
    throw new Error('LithosDex vault box is not at the fee-vault contract rebuilt from this pool — refusing to use it')
  }
  return vaultNft
}

// --- Register codecs — the pool box's R4-R8 hold Sigma-serialized
// Long/Coll[Long]/BigInt constants. Strict: a value must read as exactly
// that type with no trailing bytes, same as the contract itself reads it. ---
function vlqEncode(n: bigint): string {
  let v = n
  let out = ''
  do {
    let b = Number(v & 0x7fn)
    v >>= 7n
    if (v > 0n) b |= 0x80
    out += b.toString(16).padStart(2, '0')
  } while (v > 0n)
  return out
}
function zigzag(v: bigint): bigint {
  return v >= 0n ? v * 2n : -v * 2n - 1n
}
function unzigzag(z: bigint): bigint {
  return z % 2n === 0n ? z / 2n : -(z + 1n) / 2n
}

class ByteReader {
  private pos = 0
  constructor(private readonly bytes: Uint8Array) {}
  byte(): number {
    if (this.pos >= this.bytes.length) throw new Error('truncated register value')
    return this.bytes[this.pos++]
  }
  vlq(maxBytes: number): bigint {
    let result = 0n
    let shift = 0n
    for (let i = 0; i < maxBytes; i++) {
      const b = this.byte()
      result |= BigInt(b & 0x7f) << shift
      if ((b & 0x80) === 0) return result
      shift += 7n
    }
    throw new Error('VLQ too long')
  }
  take(n: number): Uint8Array {
    if (this.pos + n > this.bytes.length) throw new Error('truncated register value')
    const out = this.bytes.subarray(this.pos, this.pos + n)
    this.pos += n
    return out
  }
  done(): boolean {
    return this.pos === this.bytes.length
  }
}

function typedReader(hex: string | undefined, type: number): ByteReader | null {
  if (typeof hex !== 'string' || !/^([0-9a-fA-F]{2})+$/.test(hex)) return null
  const r = new ByteReader(hexToBytes(hex))
  try {
    if (r.byte() !== type) return null
  } catch {
    return null
  }
  return r
}

function readLong(r: ByteReader): bigint {
  const v = unzigzag(r.vlq(10))
  if (v > MAX_LONG || v < MIN_LONG) throw new Error('Long out of range')
  return v
}

function decodeLong(hex: string | undefined): bigint | null {
  const r = typedReader(hex, 0x05)
  if (!r) return null
  try {
    const v = readLong(r)
    return r.done() ? v : null
  } catch {
    return null
  }
}

function decodeCollLong(hex: string | undefined): bigint[] | null {
  const r = typedReader(hex, 0x11)
  if (!r) return null
  try {
    const n = Number(r.vlq(3))
    const out: bigint[] = []
    for (let i = 0; i < n; i++) out.push(readLong(r))
    return r.done() ? out : null
  } catch {
    return null
  }
}

function decodeBigInt(hex: string | undefined): bigint | null {
  const r = typedReader(hex, 0x06)
  if (!r) return null
  try {
    const n = Number(r.vlq(2))
    if (n < 1 || n > 32) return null
    const bytes = r.take(n)
    if (!r.done()) return null
    let v = BigInt('0x' + bytesToHex(bytes))
    if (bytes[0] & 0x80) v -= 1n << BigInt(8 * n)
    return v
  } catch {
    return null
  }
}

function encodeLong(v: bigint): string {
  if (v > MAX_LONG || v < MIN_LONG) throw new Error('Long out of range')
  return '05' + vlqEncode(zigzag(v))
}

function encodeCollLong(values: bigint[]): string {
  return (
    '11' +
    vlqEncode(BigInt(values.length)) +
    values
      .map((v) => {
        if (v > MAX_LONG || v < MIN_LONG) throw new Error('Long out of range')
        return vlqEncode(zigzag(v))
      })
      .join('')
  )
}

/** The shortest two's complement form, as the node writes a BigInt. */
function encodeBigInt(v: bigint): string {
  let n = 1
  while (!(v >= -(1n << BigInt(8 * n - 1)) && v < 1n << BigInt(8 * n - 1))) n++
  if (n > 32) throw new Error('BigInt above 256 bits')
  const twos = v < 0n ? (1n << BigInt(8 * n)) + v : v
  return '06' + vlqEncode(BigInt(n)) + twos.toString(16).padStart(2 * n, '0')
}

// --- Fee/curve math — exactly as LD_LiquidityPool.ergo enforces it on the
// swap path (operation 0). D = fee denominator, dex = R5(0), side fee =
// R5(1) selling ERG or R5(2) selling the token. ---
interface DirectionFees {
  dex: bigint
  side: bigint
}

/** The side fee the contract demands on a gross input (n2t: rounded down). */
function sideFee(gross: bigint, fees: DirectionFees): bigint {
  return (fees.side * gross) / FEE_DENOMINATOR
}

/** The contract's curve inequality on reserves before the swap. */
function curveAllows(rIn: bigint, rOut: bigint, traded: bigint, out: bigint, fees: DirectionFees): boolean {
  return rOut * traded * fees.dex >= out * (rIn * FEE_DENOMINATOR + traded * fees.dex)
}

interface ExactInQuote {
  sideFee: bigint
  traded: bigint
  out: bigint
}

/** Exact input: the largest output the contract allows for a gross input. */
function quoteExactIn(rIn: bigint, rOut: bigint, gross: bigint, fees: DirectionFees): ExactInQuote {
  const f = sideFee(gross, fees)
  const traded = gross - f
  if (traded <= 0n) return { sideFee: f, traded, out: 0n }
  const out = (rOut * traded * fees.dex) / (rIn * FEE_DENOMINATOR + traded * fees.dex)
  return { sideFee: f, traded, out }
}

/** The fee accumulator advance for a side fee: f * SCALE / supply. */
function accumulatorAdvance(fee: bigint, supply: bigint): bigint {
  return (fee * ACCUMULATOR_SCALE) / supply
}

// --- Pool parsing ---

export type LithosSide = 'erg' | 'token'

export interface LithosPool {
  box: ErgoBox
  poolId: string
  vaultNft: string
  provisionToken: { tokenId: string; amount: bigint }
  tokenId: string
  ergHeld: bigint
  tokenHeld: bigint
  ergReserve: bigint
  tokenReserve: bigint
  liquidity: bigint
  supply: bigint
  feeParams: [dex: bigint, feeErg: bigint, feeToken: bigint]
  pending: { erg: bigint; token: bigint }
  acc: { erg: bigint; token: bigint }
  tokenDecimals: number
}

/**
 * Parses a box already found under N2T_POOL_TEMPLATE_HASH into a
 * LithosPool, or null when its shape (token count/positions, register
 * types/ranges) doesn't match a genuine pool box — same box-shape
 * paranoia as this project's other on-chain readers (see
 * backend/src/defi/onchainPool.ts), because the template hash only
 * proves the box's script has the right shape, not that its contents do.
 * Does NOT run the deployment check (see verifyLithosDeployment) — a
 * caller must run that before ever trusting the parsed reserves.
 */
export function parseLithosPool(box: ErgoBox): LithosPool | null {
  const tokens = box.assets
  if (tokens.length !== 3 || tokens[0].amount !== 1n) return null
  if (new Set(tokens.map((t) => t.tokenId.toLowerCase())).size !== 3) return null
  if (tokens.some((t) => t.amount <= 0n)) return null
  const r = box.additionalRegisters
  const liquidity = decodeLong(r.R4)
  const feeParams = decodeCollLong(r.R5)
  const pending = decodeCollLong(r.R6)
  const accErg = decodeBigInt(r.R7)
  const accToken = decodeBigInt(r.R8)
  if (liquidity === null || !feeParams || !pending || accErg === null || accToken === null) return null
  if (feeParams.length < 3 || pending.length !== 2) return null
  if (pending[0] < 0n || pending[1] < 0n) return null
  const supply = LOCKED_LIQUIDITY - liquidity
  if (supply <= 0n || supply > MAX_LONG) return null
  const [dexFee, feeErg, feeToken] = feeParams
  if (!(dexFee > 0n && dexFee <= FEE_DENOMINATOR && feeErg >= 0n && feeErg < FEE_DENOMINATOR && feeToken >= 0n && feeToken < FEE_DENOMINATOR)) {
    return null
  }
  const ergHeld = box.value
  const tokenHeld = tokens[1].amount
  const ergReserve = ergHeld - pending[0]
  const tokenReserve = tokenHeld - pending[1]
  if (ergReserve <= 0n || tokenReserve <= 0n || ergReserve > MAX_LONG || tokenReserve > MAX_LONG) return null
  return {
    box,
    poolId: tokens[0].tokenId.toLowerCase(),
    vaultNft: '', // filled in by findLithosPool once the deployment check recovers it
    provisionToken: { tokenId: tokens[2].tokenId.toLowerCase(), amount: tokens[2].amount },
    tokenId: tokens[1].tokenId.toLowerCase(),
    ergHeld,
    tokenHeld,
    ergReserve,
    tokenReserve,
    liquidity,
    supply,
    feeParams: [dexFee, feeErg, feeToken],
    pending: { erg: pending[0], token: pending[1] },
    acc: { erg: accErg, token: accToken },
    tokenDecimals: 0, // filled in by findLithosPool, which has network access to look it up
  }
}

function feesFor(pool: LithosPool, side: LithosSide): DirectionFees {
  return { dex: pool.feeParams[0], side: side === 'erg' ? pool.feeParams[1] : pool.feeParams[2] }
}

/**
 * Finds a real, validated LithosDex ERG/token pool for `tokenId`, or
 * undefined if none exists. `expectedPriceErg` (optional, e.g. this
 * project's own trade-ledger price) is a plausibility cross-check
 * against the pool's live reserve-implied price — same role as the
 * equivalent parameter in spectrumSwap.ts's findPool: catches a
 * compromised/MITM'd Explorer response before it can produce a
 * legitimate-looking but bad minOutput.
 */
export async function findLithosPool(tokenId: string, expectedPriceErg?: number | null): Promise<LithosPool | undefined> {
  const [boxes] = await explorer.getUnspentByErgoTreeTemplateHash(N2T_POOL_TEMPLATE_HASH, { offset: 0, limit: 500 })
  for (const box of boxes) {
    if (!box.assets[1] || box.assets[1].tokenId.toLowerCase() !== tokenId.toLowerCase()) continue
    const pool = parseLithosPool(box as unknown as ErgoBox)
    if (!pool) continue
    const vaultNft = await verifyLithosDeployment(box as unknown as ErgoBox, pool.poolId, pool.provisionToken.tokenId)
    pool.vaultNft = vaultNft
    const tokenInfo = await explorer.getFullTokenInfo(tokenId)
    pool.tokenDecimals = tokenInfo?.decimals ?? 0
    if (expectedPriceErg != null && expectedPriceErg > 0) {
      const impliedPriceErg = Number(pool.ergReserve) / 1e9 / (Number(pool.tokenReserve) / 10 ** pool.tokenDecimals)
      const maxDeviationMultiple = 5
      const ratio = impliedPriceErg / expectedPriceErg
      if (!Number.isFinite(ratio) || ratio > maxDeviationMultiple || ratio < 1 / maxDeviationMultiple) {
        throw new Error(
          `Pool price (${impliedPriceErg.toFixed(8)} ERG) is implausibly far from the known market price (${expectedPriceErg.toFixed(8)} ERG) — refusing to use it.`,
        )
      }
    }
    return pool
  }
  return undefined
}

export interface LithosSwapPreview {
  pool: LithosPool
  inputSide: LithosSide
  inputAmount: bigint
  outputAmount: bigint
  minOutputAmount: bigint
  priceImpactPercent: number
}

export function previewLithosSwap(
  pool: LithosPool,
  inputSide: LithosSide,
  inputAmountRaw: bigint,
  maxSlippagePercent: number,
): LithosSwapPreview | undefined {
  if (inputAmountRaw <= 0n) return undefined
  const rIn = inputSide === 'erg' ? pool.ergReserve : pool.tokenReserve
  const rOut = inputSide === 'erg' ? pool.tokenReserve : pool.ergReserve
  const quote = quoteExactIn(rIn, rOut, inputAmountRaw, feesFor(pool, inputSide))
  const minOutputAmount = quote.out - (quote.out * BigInt(Math.round(maxSlippagePercent * 100))) / 10_000n
  const priceImpactPercent =
    quote.out > 0n
      ? Number(((quoteExactIn(rIn, rOut, inputAmountRaw, { dex: feesFor(pool, inputSide).dex, side: 0n }).out - quote.out) * 10_000n) / quote.out) / 100
      : 0
  return {
    pool,
    inputSide,
    inputAmount: inputAmountRaw,
    outputAmount: quote.out,
    minOutputAmount: minOutputAmount < 0n ? 0n : minOutputAmount,
    priceImpactPercent: priceImpactPercent < 0 ? 0 : priceImpactPercent,
  }
}

/** The pool's successor box for this swap — throws when the contract would refuse it. */
function computeSuccessor(
  pool: LithosPool,
  inputSide: LithosSide,
  amountIn: bigint,
  amountOut: bigint,
  creationHeight: number,
): ErgoBoxCandidate {
  if (amountIn <= 0n || amountOut <= 0n) throw new Error('a swap must move both sides')
  const outputSide: LithosSide = inputSide === 'erg' ? 'token' : 'erg'
  const f = sideFee(amountIn, feesFor(pool, inputSide))
  const held = { erg: pool.ergHeld, token: pool.tokenHeld }
  held[inputSide] += amountIn
  held[outputSide] -= amountOut
  const pending = { ...pool.pending }
  pending[inputSide] += f
  if (held[inputSide] > MAX_LONG) throw new Error('the pool would hold more than a Long can count')
  if (held.erg - pending.erg <= 0n || held.token - pending.token <= 0n) {
    throw new Error('the swap would empty one side of the pool')
  }
  const value = held.erg
  if (value <= N2T_MIN_SUCCESSOR_VALUE) {
    throw new Error(`the pool would keep ${value}, not above its storage floor ${N2T_MIN_SUCCESSOR_VALUE}`)
  }
  const [nft] = pool.box.assets
  const registers: Registers = { ...pool.box.additionalRegisters }
  registers.R6 = encodeCollLong([pending.erg, pending.token])
  const accKey = inputSide === 'erg' ? 'R7' : 'R8'
  registers[accKey] = encodeBigInt(pool.acc[inputSide] + accumulatorAdvance(f, pool.supply))
  return {
    ergoTree: pool.box.ergoTree,
    value,
    creationHeight,
    assets: [nft, { tokenId: pool.tokenId, amount: held.token }, { tokenId: pool.provisionToken.tokenId, amount: pool.provisionToken.amount }],
    additionalRegisters: registers,
  }
}

/**
 * Independent re-implementation of the pool contract's own swap-path
 * guard, evaluated in bigint against the actual built candidate — the
 * same role as assertSafeSwapTx in spectrumSwap.ts, except this also
 * proves the successor the contract would ACTUALLY accept, not just that
 * our own code produced self-consistent numbers. Throws on any mismatch.
 */
function assertContractAccepts(pool: LithosPool, candidate: ErgoBoxCandidate, allInputs: ErgoBox[]): void {
  const fail = (m: string): never => {
    throw new Error(`LithosDex contract check failed: ${m}`)
  }
  const longOk = (...vs: bigint[]) => vs.every((v) => v <= MAX_LONG && v >= MIN_LONG)
  if (allInputs[0]?.boxId !== pool.box.boxId) fail('the pool must be input 0')
  const provIn = allInputs
    .flatMap((b) => b.assets)
    .filter((a) => a.tokenId.toLowerCase() === pool.provisionToken.tokenId)
    .reduce((n, a) => n + a.amount, 0n)
  if (provIn !== pool.provisionToken.amount) fail('provision token moves by more than the pool itself')
  if (candidate.ergoTree.toLowerCase() !== pool.box.ergoTree.toLowerCase()) fail('successor tree differs from the pool')
  const t1 = candidate.assets
  const t0 = pool.box.assets
  if (t1.length !== 3) fail('successor token count differs')
  if (t1[0].tokenId.toLowerCase() !== t0[0].tokenId.toLowerCase() || t1[0].amount !== t0[0].amount) fail('pool NFT differs')
  for (let i = 1; i < 3; i++) if (t1[i].tokenId.toLowerCase() !== t0[i].tokenId.toLowerCase()) fail(`successor token ${i} differs`)
  const regs = candidate.additionalRegisters
  const liquidity1 = decodeLong(regs.R4)
  const feeParams1 = decodeCollLong(regs.R5)
  const pending1 = decodeCollLong(regs.R6)
  const accErg1 = decodeBigInt(regs.R7)
  const accToken1 = decodeBigInt(regs.R8)
  // Thrown directly (not via fail()) so TypeScript's control-flow
  // narrowing recognizes these as the point past which the four decoded
  // values are no longer nullable — a plain `throw` statement narrows
  // reliably where a call to a same-shaped `never`-returning local
  // function does not.
  if (liquidity1 === null) throw new Error('LithosDex contract check failed: successor R4 does not decode')
  if (!feeParams1) throw new Error('LithosDex contract check failed: successor R5 does not decode')
  if (!pending1) throw new Error('LithosDex contract check failed: successor R6 does not decode')
  if (accErg1 === null) throw new Error('LithosDex contract check failed: successor R7 does not decode')
  if (accToken1 === null) throw new Error('LithosDex contract check failed: successor R8 does not decode')
  if (feeParams1.length !== pool.feeParams.length || feeParams1.some((v, i) => v !== pool.feeParams[i])) fail('fee params changed')
  if (pending1.length !== 2) fail('pending fees shape changed')
  const value1 = candidate.value
  if (!(value1 > N2T_MIN_SUCCESSOR_VALUE)) fail('successor value at or below the storage floor')
  const held1 = { erg: value1, token: t1[1].amount }
  const r0 = { erg: pool.ergReserve, token: pool.tokenReserve }
  const r1 = { erg: held1.erg - pending1[0], token: held1.token - pending1[1] }
  const supply1 = LOCKED_LIQUIDITY - liquidity1
  if (!longOk(pool.supply, supply1, supply1 - pool.supply, r0.erg, r0.token, r1.erg, r1.token)) fail('a Long-range value overflows')
  if (!(r1.erg > 0n && r1.token > 0n)) fail('reserves not held positive')
  if (liquidity1 !== pool.liquidity) fail('LP supply changed on a swap')
  if (t1[2].amount !== pool.provisionToken.amount) fail('provision token amount changed')
  const dPending = { erg: pending1[0] - pool.pending.erg, token: pending1[1] - pool.pending.token }
  if (!longOk(dPending.erg, dPending.token)) fail('pending fee delta overflows')
  if (accErg1 !== pool.acc.erg + (dPending.erg * ACCUMULATOR_SCALE) / pool.supply) fail('ERG fee accumulator mismatch')
  if (accToken1 !== pool.acc.token + (dPending.token * ACCUMULATOR_SCALE) / pool.supply) fail('token fee accumulator mismatch')
  const total = { erg: held1.erg - pool.ergHeld, token: held1.token - pool.tokenHeld }
  if (!longOk(total.erg, total.token)) fail('total box-value delta overflows')
  if (total.erg === 0n && total.token === 0n) fail('successor is identical to the pool')
  const dR = { erg: r1.erg - r0.erg, token: r1.token - r0.token }
  if (!longOk(dR.erg, dR.token)) fail('reserve delta overflows')
  const input: LithosSide = dR.erg > 0n ? 'erg' : 'token'
  const out = input === 'erg' ? 'token' : 'erg'
  const f = feesFor(pool, input)
  if (!longOk(-dR[out], dR[input] * f.dex)) fail('traded-amount overflow')
  if (!curveAllows(r0[input], r0[out], dR[input], -dR[out], f)) fail('the curve inequality does not hold')
  if (total[input] < 0n) fail('the paying side of the box fell')
  if (dPending[input] !== sideFee(total[input], f)) fail('side fee does not match the contract formula')
  if (dPending[out] !== 0n) fail('the receiving side owes a new pending fee')
}

export interface BuildLithosSwapOptions {
  pool: LithosPool
  inputSide: LithosSide
  inputAmountRaw: bigint
  maxSlippagePercent: number
}

export async function buildLithosSwapTx(
  opts: BuildLithosSwapOptions,
): Promise<{ tx: UnsignedErgoTx; wallet: NautilusWallet; confirmation: SwapConfirmation }> {
  // ergoTreeFromAddress and the ErgoBox/tx-assembly helpers below are
  // backed by ergo-lib-wasm-browser (RustModule.SigmaRust) — found the
  // hard way (a real "Cannot read properties of undefined (reading
  // 'Address')" from a live 1 ERG -> LIT attempt) that this file, unlike
  // spectrumSwap.ts, never loaded it before using them.
  await ensureRustModule()
  const { pool, inputSide, inputAmountRaw, maxSlippagePercent } = opts
  const preview = previewLithosSwap(pool, inputSide, inputAmountRaw, maxSlippagePercent)
  if (!preview) throw new Error('Invalid input amount')
  const outputSide: LithosSide = inputSide === 'erg' ? 'token' : 'erg'
  const minerFeeNErg = 1_100_000n // standard Ergo network min fee

  const wallet = new NautilusWallet()
  const changeAddress = await wallet.getChangeAddress()

  // What the WALLET's own inputs (beyond the pool box itself) must cover.
  // Paying ERG in: the gross amount plus the miner fee plus enough to give
  // the trader's own output box its minimum value (it holds the received
  // token, not ERG, so nothing but dust is needed). Paying the token in:
  // just the miner fee and the token amount — the ERG the trader receives
  // comes out of the pool box itself, into that same explicit output.
  const target: OverallAmount =
    inputSide === 'erg'
      ? { nErgs: inputAmountRaw + minerFeeNErg + MinBoxValue, assets: [] }
      : { nErgs: minerFeeNErg, assets: [{ tokenId: pool.tokenId, amount: inputAmountRaw }] }
  const walletSelection = await wallet.select(target)
  if (!('inputs' in walletSelection)) throw new Error(`Not enough funds in wallet: ${walletSelection.message}`)

  if (outputSide === 'erg' && preview.minOutputAmount < MinBoxValue) {
    throw new Error(`This trade's output (${preview.minOutputAmount} nanoERG) is below Ergo's minimum box value — try a larger amount.`)
  }

  const networkContext = await explorer.getNetworkContext()
  const successor = computeSuccessor(pool, inputSide, inputAmountRaw, preview.minOutputAmount, networkContext.height)
  const receivedOutput: ErgoBoxCandidate =
    outputSide === 'erg'
      ? {
          ergoTree: ergoTreeFromAddress(changeAddress),
          value: preview.minOutputAmount,
          creationHeight: networkContext.height,
          assets: [],
          additionalRegisters: {},
        }
      : {
          ergoTree: ergoTreeFromAddress(changeAddress),
          value: MinBoxValue,
          creationHeight: networkContext.height,
          assets: [{ tokenId: pool.tokenId, amount: preview.minOutputAmount }],
          additionalRegisters: {},
        }

  const fullSelection = BoxSelection.safe(pool.box, walletSelection.inputs, walletSelection.change)
  const tx = txAssembler.assemble(
    {
      inputs: fullSelection,
      dataInputs: [],
      outputs: [successor, receivedOutput],
      changeAddress,
      feeNErgs: minerFeeNErg,
    },
    networkContext,
  )

  // Context variable 0 names the swap operation — only the fixed-position
  // pool input (always index 0, per BoxSelection.safe above) carries it.
  const swapExtension = { '0': '02' + SWAP_OPERATION.toString(16).padStart(2, '0') }
  const inputsWithExtension = tx.inputs.map((input, i) => (i === 0 ? { ...input, extension: swapExtension } : input))
  const builtTx: UnsignedErgoTx = { ...tx, inputs: inputsWithExtension }

  assertContractAccepts(pool, successor, fullSelection.inputs)
  if (builtTx.outputs[0] !== successor) throw new Error('Refusing to sign: successor is not output 0')
  const ownOutput = builtTx.outputs[1]
  if (ownOutput?.ergoTree !== ergoTreeFromAddress(changeAddress)) {
    throw new Error('Refusing to sign: swap proceeds are not addressed back to your own wallet')
  }

  const confirmation: SwapConfirmation = {
    poolId: pool.poolId,
    inputAssetId: inputSide === 'erg' ? NativeAssetId : pool.tokenId,
    inputAmountRaw,
    minOutputAssetId: outputSide === 'erg' ? NativeAssetId : pool.tokenId,
    minOutputAmountRaw: preview.minOutputAmount,
    recipientAddress: changeAddress,
  }

  return { tx: builtTx, wallet, confirmation }
}

