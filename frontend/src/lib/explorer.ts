// Our own explorer (/explorer, /tx/:id, /block/:id, address pages, Chain
// Metrics → Live). Data from /api/explorer (backend/src/explorer): our node
// first, the public Explorer API as fallback. If our backend can't answer
// at all, pages send the visitor to the official explorer's same page.
import { formatRawAmount } from './spectrumSwap.ts'

export const OFFICIAL_EXPLORER = 'https://explorer.ergoplatform.com/en'

export const officialUrl = {
  tx: (id: string) => `${OFFICIAL_EXPLORER}/transactions/${id}`,
  block: (id: string) => `${OFFICIAL_EXPLORER}/blocks/${id}`,
  address: (a: string) => `${OFFICIAL_EXPLORER}/addresses/${a}`,
  token: (id: string) => `${OFFICIAL_EXPLORER}/token/${id}`,
}

export interface XAsset {
  tokenId: string
  amount: string
  name: string | null
  decimals: number | null
}

export interface XRegister {
  key: string
  hex: string
  type: string | null
  value: string | null
  text: string | null
}

export interface XBox {
  boxId: string
  address: string
  ergoTree?: string
  value: string
  assets: XAsset[]
  registers: XRegister[]
  creationHeight: number | null
  createdTxId: string | null
  spentTxId: string | null
  index: number | null
  label?: string | null
}

export type XTagKind = 'reward' | 'fees' | 'swap' | 'mint' | 'burn' | 'sigmausd' | 'rosen' | 'nft' | 'contract'

export interface XTag {
  kind: XTagKind
  text: string
  tokenId?: string
}

export interface XDelta {
  address: string
  label: string | null
  erg: string
  tokens: XAsset[]
}

export interface XTx {
  id: string
  blockId: string | null
  height: number | null
  timestamp: number | null
  confirmations: number
  size: number | null
  pending: boolean
  partial: boolean
  inputs: XBox[]
  dataInputs: XBox[]
  outputs: XBox[]
  fee: string
  tags: XTag[]
  deltas: XDelta[]
  // A recognized marketplace action, and addresses that are one wallet
  // (backend explorer/actions.ts). Absent from older cached answers.
  action?: XAction | null
  wallets?: XWallet[]
}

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
  venue: string
  tokenId: string | null
  tokenName: string | null
  price: string | null
  oldPrice?: string
  actor: string | null
  counterparty: string | null
  text: string
}

export interface XWallet {
  addresses: string[] // the main one first
  sure: boolean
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
  confirmations: number
  txs: XTx[]
}

export interface XTxLite {
  id: string
  timestamp: number | null
  size: number | null
  fee: string
  feePerByte: number | null
  inputs: number
  outputs: number
  value: string
  tags: XTag[]
}

export interface LiveData {
  tip: number | null
  blocks: XBlockSummary[]
  mempool: { count: number; totalFee: string; totalSize: number; txs: XTxLite[] }
}

export interface SearchHit {
  kind: 'tx' | 'block' | 'token' | 'address' | 'box'
  id: string
}

// Thrown by explorerFetch: `status` 404 = not on chain (yet), anything else
// = our backend couldn't answer (the page falls back to the official one).
export class ExplorerError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

export async function explorerFetch<T>(path: string): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api/explorer${path}`)
  } catch {
    throw new ExplorerError('Couldn’t reach Ergo Hub', 0)
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new ExplorerError(body?.error ?? `HTTP ${res.status}`, res.status)
  }
  return (await res.json()) as T
}

export const ergOf = (nano: string | bigint, digits = 4) => formatRawAmount(BigInt(nano), 9, digits)

export function signedErg(nano: string): string {
  const n = BigInt(nano)
  return `${n > 0n ? '+' : n < 0n ? '−' : ''}${ergOf(n < 0n ? -n : n)}`
}

export function assetAmount(a: XAsset, signed = false, digits = 4): string {
  const n = BigInt(a.amount)
  const abs = n < 0n ? -n : n
  const s = formatRawAmount(abs, a.decimals ?? 0, digits)
  return signed ? `${n > 0n ? '+' : n < 0n ? '−' : ''}${s}` : s
}

export const shortId = (id: string, n = 8) => (id.length > 2 * n + 1 ? `${id.slice(0, n)}…${id.slice(-n)}` : id)

export function timeAgo(ms: number | null): string {
  if (ms == null) return ''
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`
  return `${Math.floor(s / 86_400)} d ago`
}

export const fullDate = (ms: number | null) => (ms == null ? '' : new Date(ms).toLocaleString())

export function bytes(n: number | null): string {
  if (n == null) return '—'
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(2)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`
}

export interface XAddressSummary {
  address: string
  type: 'P2PK' | 'P2SH' | 'P2S'
  label: string | null
  ergoTree: string
  balance: { nanoErg: string; tokens: XAsset[] }
  pending: { nanoErg: string } | null
  txCount: number
  first: { txId: string; height: number | null; timestamp: number | null; fundedBy: { address: string; label: string | null } | null } | null
  last: { txId: string; height: number | null; timestamp: number | null } | null
}

export interface XScript {
  size: number
  version: number
  constantSegregation: boolean
  hasSize: boolean
  kind: 'P2PK' | 'P2SH' | 'P2S' | 'Miner fee'
  templateHash: string | null
  constants: XRegister[]
}

export const isFeeAddress = (a: string) => a.startsWith('2iHkR7CWvD1R4j1yZg5bkeDRQavjAaVPeTDFGGLZduHyfWMuY')
