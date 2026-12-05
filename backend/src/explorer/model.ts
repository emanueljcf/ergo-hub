// Our explorer's own shapes, and converters from the three sources that
// feed it: the node's /blockchain/* index, the public Explorer API (v1 for
// confirmed data, v0 for its mempool), and the node's own mempool. Pure: no
// network, no database, safe to import from tests.
import { createRequire } from 'node:module'
import { blake2b } from 'blakejs'
import { ergoTreeToAddress } from '../ergo/address.js'

const require = createRequire(import.meta.url)
const { Constant, ErgoTree } = require('ergo-lib-wasm-nodejs') as typeof import('ergo-lib-wasm-nodejs')

// The miner-fee contract: a transaction's fee is the ERG it pays into this.
export const FEE_ERGO_TREE =
  '1005040004000e36100204a00b08cd0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798ea02d192a39a8cc7a701730073011001020402d19683030193a38cc7b2a57300000193c2b2a57301007473027303830108cdeeac93b1a57304'
export const FEE_ADDRESS = ergoTreeToAddress(FEE_ERGO_TREE)

export interface XAsset {
  tokenId: string
  // Strings: token amounts can pass 2^53. (The sources send JSON numbers,
  // so a huge amount may already have lost precision before it got here.)
  amount: string
  name: string | null
  decimals: number | null
}

export interface XRegister {
  key: string
  hex: string
  type: string | null
  value: string | null
  text: string | null // a Coll[Byte] that reads as plain text
}

export interface XBox {
  boxId: string
  address: string
  ergoTree: string
  value: string
  assets: XAsset[]
  registers: XRegister[]
  creationHeight: number | null
  createdTxId: string | null
  spentTxId: string | null
  index: number | null
}

export interface XTx {
  id: string
  blockId: string | null
  height: number | null
  timestamp: number | null
  confirmations: number
  size: number | null
  pending: boolean
  // Inputs came without their tokens (or values): per-address balances and
  // burns can't be worked out from this answer.
  partial: boolean
  inputs: XBox[]
  dataInputs: XBox[]
  outputs: XBox[]
  fee: string
}

export interface XBlockSummary {
  id: string
  height: number
  timestamp: number
  txCount: number | null
  size: number | null
  minerAddress: string | null
  minerName: string | null
  difficulty: string | null
}

export interface XBlock extends XBlockSummary {
  parentId: string | null
  version: number | null
  stateRoot: string | null
  transactionsRoot: string | null
  votes: string | null
  nextId: string | null
  txs: XTx[]
}

// ---- registers ----

// ergo-lib's debug type ("SColl(STuple([SColl(SByte), SInt]))") in
// ErgoScript's own notation ("Coll[(Coll[Byte], Int)]").
export function prettyType(t: string): string {
  const s = t.replace(/\bS([A-Z]\w*)/g, '$1')
  let out = ''
  const stack: ('tuple' | 'gen')[] = []
  for (let i = 0; i < s.length; i++) {
    if (s.startsWith('Tuple([', i)) {
      out += '('
      stack.push('tuple')
      i += 6
      continue
    }
    const m = /^(Coll|Option)\(/.exec(s.slice(i, i + 8))
    if (m) {
      out += `${m[1]}[`
      stack.push('gen')
      i += m[0].length - 1
      continue
    }
    if (s[i] === ']' && s[i + 1] === ')' && stack.at(-1) === 'tuple') {
      out += ')'
      stack.pop()
      i++
      continue
    }
    if (s[i] === ')' && stack.at(-1) === 'gen') {
      out += ']'
      stack.pop()
      continue
    }
    out += s[i]
  }
  return out
}

function bytesToText(bytes: Uint8Array): string | null {
  if (bytes.length === 0) return null
  try {
    const s = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    // Printable text only: no control characters but tab/newline.
    return /^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+$/.test(s) ? s : null
  } catch {
    return null
  }
}

// to_js output as text: byte arrays as quoted text when readable, else hex;
// collections and tuples as [a, b].
function formatJs(v: unknown): string {
  if (v instanceof Uint8Array) {
    const t = bytesToText(v)
    return t != null && /^[\x20-\x7e]+$/.test(t) ? JSON.stringify(t) : Buffer.from(v).toString('hex')
  }
  if (Array.isArray(v)) return `[${v.map(formatJs).join(', ')}]`
  if (typeof v === 'bigint') return v.toString()
  if (v != null && typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

// A register's type and a readable value, decoded with ergo-lib. Anything
// it can't decode is shown as raw hex only.
export function renderRegister(key: string, hex: string): XRegister {
  const reg: XRegister = { key, hex, type: null, value: null, text: null }
  let c: InstanceType<typeof Constant> | null = null
  try {
    c = Constant.decode_from_base16(hex)
    const tpe = c.dbg_tpe()
    reg.type = prettyType(tpe)
    if (tpe === 'SColl(SByte)') {
      const bytes = c.to_byte_array()
      reg.value = Buffer.from(bytes).toString('hex')
      reg.text = bytesToText(bytes)
    } else if (tpe === 'SSigmaProp' && /^08cd0[23][0-9a-f]{64}$/.test(hex)) {
      reg.value = ergoTreeToAddress('0008cd' + hex.slice(4), 1)
    } else {
      let shown: string
      try {
        shown = formatJs(c.to_js())
      } catch {
        // to_js can't convert everything (group elements, sigma props in
        // collections…): ergo-lib's debug text, minus its type annotations.
        shown = c.dbg_inner().replace(/BoundedVec \{ inner: (\[.*?\]) \}/g, '$1').replace(/: S[A-Z][\w([\], ]*\)*/g, '').replace(/\\?"/g, '')
      }
      reg.value = shown.slice(0, 4000)
    }
  } catch {
    // undecodable: hex only
  } finally {
    c?.free()
  }
  return reg
}

// ---- boxes ----

type RawRegisters = Record<string, string | { serializedValue: string } | undefined> | undefined

function registersOf(raw: RawRegisters): XRegister[] {
  if (!raw) return []
  return Object.entries(raw)
    .map(([k, v]) => [k, typeof v === 'string' ? v : v?.serializedValue] as const)
    .filter((e): e is readonly [string, string] => typeof e[1] === 'string' && /^[0-9a-f]*$/i.test(e[1]))
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, hex]) => renderRegister(k, hex))
}

// Fields every source may use for a box; each one names them a little
// differently (id/boxId, outputTransactionId/transactionId…).
export interface RawBox {
  id?: string
  boxId?: string
  address?: string
  ergoTree?: string
  value?: number | string
  assets?: { tokenId: string; amount: number | string; name?: string | null; decimals?: number | null }[]
  additionalRegisters?: RawRegisters
  creationHeight?: number
  transactionId?: string
  outputTransactionId?: string
  txId?: string
  spentTransactionId?: string | null
  index?: number
  outputIndex?: number
}

export function boxFrom(raw: RawBox, role: 'input' | 'output'): XBox {
  const tree = raw.ergoTree
  const address = raw.address ?? (tree ? (/^0008cd0[23][0-9a-f]{64}$/.test(tree) ? ergoTreeToAddress(tree, 1) : ergoTreeToAddress(tree)) : '')
  return {
    boxId: raw.boxId ?? raw.id ?? '',
    address,
    ergoTree: tree ?? '',
    value: String(raw.value ?? 0),
    assets: (raw.assets ?? []).map((a) => ({
      tokenId: a.tokenId,
      amount: String(a.amount),
      name: a.name ?? null,
      decimals: a.decimals ?? null,
    })),
    registers: registersOf(raw.additionalRegisters),
    creationHeight: raw.creationHeight ?? null,
    // An Explorer input's `transactionId` is the spending tx; the box was
    // created by `outputTransactionId`.
    createdTxId: role === 'input' ? (raw.outputTransactionId ?? null) : (raw.transactionId ?? raw.txId ?? null),
    spentTxId: role === 'input' ? (raw.transactionId ?? raw.spentTransactionId ?? null) : (raw.spentTransactionId ?? null),
    index: role === 'input' ? (raw.outputIndex ?? raw.index ?? null) : (raw.index ?? null),
  }
}

export function feeOf(outputs: XBox[]): string {
  return String(outputs.filter((o) => o.address === FEE_ADDRESS).reduce((t, o) => t + BigInt(o.value), 0n))
}

// ---- transactions ----

export interface RawTx {
  id: string
  blockId?: string
  headerId?: string
  inclusionHeight?: number
  timestamp?: number
  creationTimestamp?: number
  numConfirmations?: number
  confirmationsCount?: number
  size?: number
  inputs: RawBox[]
  dataInputs?: RawBox[]
  outputs: RawBox[]
}

// Confirmed (Explorer v1, node /blockchain) or pending (Explorer v0
// mempool, node mempool once its inputs are resolved).
export function txFrom(raw: RawTx, pending = false): XTx {
  const outputs = raw.outputs.map((o) => boxFrom(o, 'output'))
  return {
    id: raw.id,
    blockId: pending ? null : (raw.blockId ?? raw.headerId ?? null),
    height: pending ? null : (raw.inclusionHeight ?? null),
    timestamp: raw.timestamp ?? raw.creationTimestamp ?? null,
    confirmations: pending ? 0 : (raw.numConfirmations ?? raw.confirmationsCount ?? 0),
    size: raw.size ?? null,
    pending,
    partial: raw.inputs.some((i) => i.assets === undefined || i.value === undefined),
    inputs: raw.inputs.map((i) => boxFrom(i, 'input')),
    dataInputs: (raw.dataInputs ?? []).map((d) => boxFrom(d, 'input')),
    outputs,
    fee: feeOf(outputs),
  }
}

// ---- blocks ----

export interface RawHeader {
  id: string
  parentId?: string
  height: number
  timestamp: number
  size?: number
  difficulty?: number | string
  version?: number
  stateRoot?: string
  transactionsRoot?: string
  votes?: string | number[]
  powSolutions?: { pk?: string }
}

export function minerAddressOf(h: RawHeader): string | null {
  const pk = h.powSolutions?.pk
  return pk && /^0[23][0-9a-f]{64}$/.test(pk) ? ergoTreeToAddress('0008cd' + pk, 1) : null
}

function votesHex(v: RawHeader['votes']): string | null {
  if (v == null) return null
  return typeof v === 'string' ? v : v.map((b) => (b & 0xff).toString(16).padStart(2, '0')).join('')
}

export function blockSummaryFrom(h: RawHeader, txCount: number | null, minerName: (a: string) => string | null): XBlockSummary {
  const minerAddress = minerAddressOf(h)
  return {
    id: h.id,
    height: h.height,
    timestamp: h.timestamp,
    txCount,
    size: h.size ?? null,
    minerAddress,
    minerName: minerAddress ? minerName(minerAddress) : null,
    difficulty: h.difficulty != null ? String(h.difficulty) : null,
  }
}

export function blockFrom(h: RawHeader, txs: XTx[], nextId: string | null, minerName: (a: string) => string | null): XBlock {
  return {
    ...blockSummaryFrom(h, txs.length, minerName),
    parentId: h.parentId ?? null,
    version: h.version ?? null,
    stateRoot: h.stateRoot ?? null,
    transactionsRoot: h.transactionsRoot ?? null,
    votes: votesHex(h.votes),
    nextId,
    txs,
  }
}

// ---- scripts ----

// What can be read from an ErgoTree without a decompiler: its header, its
// constants (decoded like registers), and the hash of its template (the
// tree with constants taken out), which is the same for every box locked by
// the same contract code with different parameters.
export interface XScript {
  size: number
  version: number
  constantSegregation: boolean
  hasSize: boolean
  kind: 'P2PK' | 'P2SH' | 'P2S' | 'Miner fee'
  templateHash: string | null
  constants: XRegister[]
}

export function scriptInfo(treeHex: string): XScript {
  const header = parseInt(treeHex.slice(0, 2), 16)
  const kind = treeHex === FEE_ERGO_TREE ? 'Miner fee' : /^0008cd0[23][0-9a-f]{64}$/.test(treeHex) ? 'P2PK' : /^00ea02d193b4cbe4e3010e040004300e18[0-9a-f]{48}d40801$/.test(treeHex) ? 'P2SH' : 'P2S'
  const out: XScript = { size: treeHex.length / 2, version: header & 0x07, constantSegregation: (header & 0x10) !== 0, hasSize: (header & 0x08) !== 0, kind, templateHash: null, constants: [] }
  try {
    const tree = ErgoTree.from_base16_bytes(treeHex)
    const tpl = tree.template_bytes()
    out.templateHash = Buffer.from(blake2b(tpl, undefined, 32)).toString('hex')
    const n = Math.min(tree.constants_len(), 200)
    for (let i = 0; i < n; i++) {
      const c = tree.get_constant(i)
      if (c) out.constants.push(renderRegister(`#${i}`, c.encode_to_base16()))
    }
  } catch {
    // not parseable by this ergo-lib: header facts only
  }
  return out
}
