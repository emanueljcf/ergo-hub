// Where the explorer's data comes from: our own node first (its extraIndex
// /blockchain/* routes, once nodeHealth says it's synced and indexed), the
// public Explorer API otherwise or when the node fails a request. Every
// answer is normalized into model.ts's shapes, so pages can't tell which
// source served them.
import { db } from '../db/database.js'
import { addressToErgoTree, decodeErgoAddressType } from '../ergo/address.js'
import { EXPLORER_URL } from '../ergo/explorerClient.js'
import { fallbackErgoClient, nodeFirst } from '../ergo/fallbackClient.js'
import { getAddressLabel } from '../ergo/labels.js'
import { NODE_URL } from '../ergo/nodeClient.js'
import { POOL_LABELS } from '../data/poolLabels.js'
import { NFT_OFFER_CONTRACT, NFT_SALE_CONTRACT, TOKEN_LOCK_CONTRACT, COLLECTION_DROP_CONTRACT, MINT_REQUEST_CONTRACT } from '../nft/contractTrees.js'
import { SKYHARBOR_SALE_ADDRESS } from '../nft/market.js'
import {
  blockFrom,
  blockSummaryFrom,
  boxFrom,
  type XAsset,
  FEE_ADDRESS,
  txFrom,
  type RawBox,
  type RawHeader,
  type RawTx,
  type XBlock,
  type XBlockSummary,
  type XTx,
} from './model.js'
import { type XTag, describeTx, EMISSION_ADDRESS, type TxFacts, type XSummary } from './describe.js'

const EXPLORER_API = `${EXPLORER_URL}/api`

export class NotFound extends Error {}

// The public Explorer has slow moments (timeouts, 5xx): one more try
// before giving up. Our own node isn't retried: on failure nodeFirst
// already moves on to the Explorer.
async function getJson<T>(url: string, timeoutMs = 25_000, retry = !url.startsWith(NODE_URL), postBody?: unknown): Promise<T> {
  try {
    const res = await fetch(
      url,
      postBody === undefined
        ? { signal: AbortSignal.timeout(timeoutMs) }
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(postBody), signal: AbortSignal.timeout(timeoutMs) },
    )
    if (res.status === 404) throw new NotFound(url)
    if (!res.ok) throw new Error(`${res.status} from ${url.startsWith(NODE_URL) ? 'node' : 'Explorer'}`)
    return (await res.json()) as T
  } catch (err) {
    if (!retry || err instanceof NotFound || (err instanceof Error && /^4\d\d /.test(err.message))) throw err
    await new Promise((r) => setTimeout(r, 1_000))
    return getJson<T>(url, timeoutMs, false, postBody)
  }
}

// Small TTL cache with in-flight dedupe; bounded so a crawler can't grow it.
function cached<T>(ttlMs: (v: T) => number, max = 500) {
  const store = new Map<string, { v: T; until: number }>()
  const inFlight = new Map<string, Promise<T>>()
  // fresh: skip a stored answer (the live feed, told something changed).
  return async (key: string, load: () => Promise<T>, fresh = false): Promise<T> => {
    const hit = store.get(key)
    if (!fresh && hit && hit.until > Date.now()) return hit.v
    const running = inFlight.get(key)
    if (running) return running
    const p = load()
      .then((v) => {
        if (store.size >= max) store.delete(store.keys().next().value!)
        store.set(key, { v, until: Date.now() + ttlMs(v) })
        return v
      })
      .finally(() => inFlight.delete(key))
    inFlight.set(key, p)
    return p
  }
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await fn(items[i])
      }
    }),
  )
  return out
}

// ---- labels ----

const poolNames = new Map(POOL_LABELS.map((p) => [p.address, p.name]))
export const minerName = (address: string) => poolNames.get(address) ?? null

const BABEL_HEAD = '100604000e20'
const BABEL_TAIL_START = '0400040005000500d803d601e30004'
const CONTRACTS = new Map<string, string>([
  [NFT_SALE_CONTRACT.address, 'Ergo Hub NFT sale'],
  [NFT_OFFER_CONTRACT.address, 'Ergo Hub NFT offer'],
  [TOKEN_LOCK_CONTRACT.address, 'Ergo Hub token lock'],
  [COLLECTION_DROP_CONTRACT.address, 'Ergo Hub collection drop'],
  [MINT_REQUEST_CONTRACT.address, 'Ergo Hub mint request'],
  [SKYHARBOR_SALE_ADDRESS, 'SkyHarbor NFT sale'],
  [FEE_ADDRESS, 'Miner fee'],
  [EMISSION_ADDRESS, 'Emission contract'],
])
const labelCache = new Map<string, string | null>()

export function labelOf(address: string): string | null {
  const known = CONTRACTS.get(address) ?? poolNames.get(address)
  if (known) return poolNames.has(address) ? `${known} (mining pool)` : known
  const l = getAddressLabel(address)
  if (l) return `${l.org}: ${l.label}`
  // Babel fee boxes (EIP-31) share one template; P2PK addresses can't match.
  if (decodeErgoAddressType(address) !== 3) return null
  if (labelCache.has(address)) return labelCache.get(address)!
  const tree = addressToErgoTree(address)
  const label = tree && tree.startsWith(BABEL_HEAD) && tree.slice(BABEL_HEAD.length + 64).startsWith(BABEL_TAIL_START) ? 'Babel fee box (EIP-31)' : null
  if (labelCache.size > 20_000) labelCache.clear()
  labelCache.set(address, label)
  return label
}

// ---- database facts about a transaction ----

const swapStmt = db.prepare<[string], { token_id: string; type: 'buy' | 'sell'; amount_token: number; amount_erg: number; symbol: string | null }>(
  `SELECT t.token_id, t.type, t.amount_token, t.amount_erg, tt.symbol
     FROM trades t LEFT JOIN tracked_tokens tt ON tt.token_id = t.token_id
    WHERE t.tx_id = ?`,
)
const bankStmt = db.prepare<[string], { n: number }>('SELECT 1 AS n FROM sigmausd_bank_txs WHERE tx_id = ?')
const rosenStmt = db.prepare<[string], { to_chain: string }>(`SELECT to_chain FROM rosen_events WHERE from_chain = 'ergo' AND source_tx_id = ?`)

function factsOf(txId: string): TxFacts {
  const r = rosenStmt.get(txId)
  return {
    swaps: swapStmt.all(txId).map((s) => ({ tokenId: s.token_id, type: s.type, amountToken: s.amount_token, amountErg: s.amount_erg, symbol: s.symbol })),
    sigmausd: !!bankStmt.get(txId),
    rosen: r ? { toChain: r.to_chain } : null,
  }
}

export type XBoxView = XTx['inputs'][number] & { label: string | null }
export type XTxView = Omit<XTx, 'inputs' | 'outputs' | 'dataInputs'> & XSummary & { inputs: XBoxView[]; outputs: XBoxView[]; dataInputs: XBoxView[] }

// Rosen's lock address (it changes with their releases): read from the
// bridge config, refreshed every 10 minutes, so bridge-outs get named.
let rosenLockAddress: string | null = null
async function loadRosenLock() {
  try {
    const { getBridgeConfig } = await import('../prices/rosen.js')
    rosenLockAddress = (await getBridgeConfig())?.lockAddress ?? rosenLockAddress
  } catch {
    // keep the last one
  }
}
if (process.env.ERGO_HUB_DB_PATH !== ':memory:') {
  void loadRosenLock()
  setInterval(() => void loadRosenLock(), 10 * 60_000).unref()
}

export function view(tx: XTx): XTxView {
  const named = (boxes: XTx['inputs']) => boxes.map((b) => ({ ...b, label: b.address ? labelOf(b.address) : null }))
  return { ...tx, ...describeTx(tx, factsOf(tx.id), { labelOf, rosenLockAddress }), inputs: named(tx.inputs), outputs: named(tx.outputs), dataInputs: named(tx.dataInputs) }
}

// ---- token names for node answers (the node's boxes carry none) ----

// A token's name and decimals never change once minted.
const tokenNames = new Map<string, { name: string | null; decimals: number }>()

async function fillTokenMeta(txs: XTx[]): Promise<void> {
  const missing = new Set<string>()
  for (const tx of txs) for (const b of [...tx.inputs, ...tx.outputs, ...tx.dataInputs]) for (const a of b.assets) if (a.name == null) missing.add(a.tokenId)
  const info = new Map<string, { name: string | null; decimals: number }>()
  for (const id of missing) {
    const known = tokenNames.get(id)
    if (known) {
      info.set(id, known)
      missing.delete(id)
    }
  }
  await mapLimit([...missing].slice(0, 200), 8, async (id) => {
    try {
      const t = await fallbackErgoClient.getTokenInfo(id)
      info.set(id, { name: t.name, decimals: t.decimals })
      if (tokenNames.size > 20_000) tokenNames.clear()
      tokenNames.set(id, { name: t.name, decimals: t.decimals })
    } catch {
      // unknown: left without a name
    }
  })
  for (const tx of txs)
    for (const b of [...tx.inputs, ...tx.outputs, ...tx.dataInputs])
      for (const a of b.assets) {
        const i = info.get(a.tokenId)
        if (i && a.name == null) {
          a.name = i.name
          a.decimals = i.decimals
        }
      }
}

// ---- chain tip ----

const tipCache = cached<number>(() => 5_000, 1)
export function tipHeight(): Promise<number> {
  return tipCache('tip', () =>
    nodeFirst(
      async () => (await getJson<{ fullHeight: number }>(`${NODE_URL}/info`, 5_000)).fullHeight,
      async () => (await getJson<{ height: number }>(`${EXPLORER_API}/v1/info`)).height,
    ),
  )
}

// ---- transactions ----

interface NodeTxRaw extends RawTx {
  blockId: string
}

async function nodeTx(id: string): Promise<XTx> {
  const raw = await getJson<NodeTxRaw>(`${NODE_URL}/blockchain/transaction/byId/${id}`)
  const tx = txFrom(raw)
  await fillTokenMeta([tx])
  return tx
}

// A pending transaction's inputs come as bare box ids (node) or without
// their tokens (Explorer v0): look each box up.
async function resolveInputs(boxIds: string[], node: boolean): Promise<RawBox[]> {
  return mapLimit(boxIds.slice(0, 60), node ? 8 : 4, async (id) => {
    try {
      return node
        ? await getJson<RawBox>(`${NODE_URL}/blockchain/box/byId/${id}`)
        : await getJson<RawBox>(`${EXPLORER_API}/v1/boxes/${id}`)
    } catch {
      return { boxId: id, value: 0, assets: [] }
    }
  })
}

async function nodePendingTx(id: string): Promise<XTx> {
  const raw = await getJson<RawTx & { inputs: { boxId: string }[] }>(`${NODE_URL}/transactions/unconfirmed/byTransactionId/${id}`)
  const inputs = await resolveInputs(raw.inputs.map((i) => i.boxId ?? ""), true)
  const tx = txFrom({ ...raw, inputs }, true)
  await fillTokenMeta([tx])
  return tx
}

async function explorerPendingTx(id: string): Promise<XTx> {
  const raw = await getJson<RawTx>(`${EXPLORER_API}/v0/transactions/unconfirmed/${id}`)
  const inputs = await resolveInputs(raw.inputs.map((i) => i.id ?? i.boxId ?? ''), false)
  return txFrom({ ...raw, inputs }, true)
}

const txCache = cached<XTxView>((t) => (t.pending ? 5_000 : t.confirmations < 10 ? 30_000 : 10 * 60_000))

export function getTx(id: string): Promise<XTxView> {
  return txCache(id, async () => {
    const tx = await nodeFirst(
      () => nodeTx(id).catch((e) => (e instanceof NotFound ? nodePendingTx(id) : Promise.reject(e))),
      () =>
        getJson<RawTx>(`${EXPLORER_API}/v1/transactions/${id}`)
          .then((r) => txFrom(r))
          .catch((e) => (e instanceof NotFound ? explorerPendingTx(id) : Promise.reject(e))),
    )
    return view(tx)
  })
}

// ---- blocks ----

const blocksCache = cached<XBlockSummary[]>(() => 10_000, 50)

interface ExplorerBlockItem {
  id: string
  height: number
  timestamp: number
  transactionsCount: number
  size: number
  difficulty: number
}

// The Explorer's block list has no miner key; our own block_miners table
// (Chain Metrics' pools) has it for recent heights.
const minerStmt = db.prepare<[number], { address: string }>('SELECT address FROM block_miners WHERE height = ?')

export function getBlocks(offset: number, limit: number, fresh = false): Promise<XBlockSummary[]> {
  return blocksCache(`${offset}:${limit}`, () =>
    nodeFirst(
      async () => {
        const tip = await tipHeight()
        const to = tip - offset
        const from = Math.max(1, to - limit + 1)
        if (to < 1) return []
        const headers = await getJson<RawHeader[]>(`${NODE_URL}/blocks/chainSlice?fromHeight=${from - 1}&toHeight=${to}`)
        const inRange = headers.filter((h) => h.height >= from && h.height <= to).sort((a, b) => b.height - a.height)
        const counts = await mapLimit(inRange, 8, async (h) => {
          const b = await getJson<{ transactions: unknown[] }>(`${NODE_URL}/blocks/${h.id}/transactions`).catch(() => null)
          return b ? b.transactions.length : null
        })
        return inRange.map((h, i) => blockSummaryFrom(h, counts[i], minerName))
      },
      async () => {
        const page = await getJson<{ items: ExplorerBlockItem[] }>(
          `${EXPLORER_API}/v1/blocks?offset=${offset}&limit=${limit}&sortBy=height&sortDirection=desc`,
        )
        return page.items.map((b) => {
          const minerAddress = minerStmt.get(b.height)?.address ?? null
          return {
            id: b.id,
            height: b.height,
            timestamp: b.timestamp,
            txCount: b.transactionsCount,
            size: b.size,
            minerAddress,
            minerName: minerAddress ? minerName(minerAddress) : null,
            difficulty: String(b.difficulty),
          }
        })
      },
    ),
    fresh,
  )
}

export interface XBlockView extends Omit<XBlock, 'txs'> {
  confirmations: number
  txs: XTxView[]
}

const blockCache = cached<XBlockView>((b) => (b.confirmations < 10 ? 20_000 : 10 * 60_000), 100)

async function blockIdAt(height: number): Promise<string> {
  const ids = await nodeFirst(
    () => getJson<string[]>(`${NODE_URL}/blocks/at/${height}`),
    () => getJson<string[]>(`${EXPLORER_API}/v0/blocks/at/${height}`),
  )
  if (!ids[0]) throw new NotFound(`height ${height}`)
  return ids[0]
}

export async function getBlock(idOrHeight: string): Promise<XBlockView> {
  const id = /^\d+$/.test(idOrHeight) ? await blockIdAt(Number(idOrHeight)) : idOrHeight
  return blockCache(id, async () => {
    const block = await nodeFirst(
      async () => {
        const header = await getJson<RawHeader>(`${NODE_URL}/blocks/${id}/header`)
        const { transactions } = await getJson<{ transactions: { id: string }[] }>(`${NODE_URL}/blocks/${id}/transactions`)
        const txs = await mapLimit(transactions, 8, (t) => getJson<NodeTxRaw>(`${NODE_URL}/blockchain/transaction/byId/${t.id}`).then((r) => txFrom(r)))
        await fillTokenMeta(txs)
        const next = await getJson<string[]>(`${NODE_URL}/blocks/at/${header.height + 1}`).catch(() => [])
        return blockFrom(header, txs, next[0] ?? null, minerName)
      },
      async () => {
        const raw = await getJson<{ block: { header: RawHeader; blockTransactions: RawTx[] }; references: { nextId?: string | null } }>(
          `${EXPLORER_API}/v1/blocks/${id}`,
        )
        // This endpoint's inputs carry no tokens (partial): the block page
        // lists each tx's tags and outputs; the tx page has the full detail.
        const txs = raw.block.blockTransactions.map((t) => txFrom(t))
        return blockFrom(raw.block.header, txs, raw.references?.nextId ?? null, minerName)
      },
    )
    const tip = await tipHeight().catch(() => block.height)
    return { ...block, confirmations: Math.max(1, tip - block.height + 1), txs: block.txs.map(view) }
  })
}

// ---- addresses ----

const addrCache = cached<{ total: number; items: XTxView[] }>(() => 20_000, 300)

export function getAddressTxs(address: string, offset: number, limit: number): Promise<{ total: number; items: XTxView[] }> {
  return addrCache(`${address}:${offset}:${limit}`, async () => {
    const page = await nodeFirst(
      async () => {
        const p = await getJson<{ items: NodeTxRaw[]; total: number }>(
          `${NODE_URL}/blockchain/transaction/byAddress/${address}?offset=${offset}&limit=${limit}`,
        )
        const items = p.items.map((t) => txFrom(t))
        await fillTokenMeta(items)
        return { total: p.total, items }
      },
      async () => {
        const p = await getJson<{ items: RawTx[]; total: number }>(`${EXPLORER_API}/v1/addresses/${address}/transactions?offset=${offset}&limit=${limit}`, 30_000)
        return { total: p.total, items: p.items.map((t) => txFrom(t)) }
      },
    )
    return { total: page.total, items: page.items.map(view) }
  })
}

// An address at a glance: balance, tokens, how many transactions, the
// first one (and who funded it) and the latest.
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

interface RawBalance {
  confirmed?: { nanoErgs: number; tokens: { tokenId: string; amount: number; decimals?: number; name?: string | null }[] }
  unconfirmed?: { nanoErgs: number } | null
}

const summaryCache = cached<XAddressSummary>(() => 20_000, 300)

export function getAddressSummary(address: string): Promise<XAddressSummary> {
  return summaryCache(address, async () => {
    const balP = nodeFirst(
      async () => {
        const res = await fetch(`${NODE_URL}/blockchain/balance`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(address), signal: AbortSignal.timeout(15_000) })
        if (!res.ok) throw new Error(`node ${res.status}`)
        return (await res.json()) as RawBalance
      },
      () => getJson<RawBalance>(`${EXPLORER_API}/v1/addresses/${address}/balance/total`, 30_000),
    )
    const [bal, head] = await Promise.all([balP, getAddressTxs(address, 0, 1)])
    let first: XAddressSummary['first'] = null
    let last: XAddressSummary['last'] = null
    if (head.total > 0) {
      const tail = head.total > 1 ? await getAddressTxs(address, head.total - 1, 1) : head
      // Sources list newest first or oldest first: the lower height is the first.
      const ends = [head.items[0], tail.items[0]].filter(Boolean).sort((a, b) => (a.height ?? Infinity) - (b.height ?? Infinity))
      const f = ends[0]
      const l = ends[ends.length - 1]
      if (f) {
        const funder =
          f.deltas.filter((d) => d.address !== address && BigInt(d.erg) < 0n).sort((a, b) => (BigInt(a.erg) < BigInt(b.erg) ? -1 : 1))[0]?.address ??
          f.inputs.find((i) => i.address && i.address !== address)?.address ??
          null
        first = { txId: f.id, height: f.height, timestamp: f.timestamp, fundedBy: funder ? { address: funder, label: labelOf(funder) } : null }
      }
      if (l) last = { txId: l.id, height: l.height, timestamp: l.timestamp }
    }
    const tokens: XAsset[] = (bal.confirmed?.tokens ?? []).map((t) => ({ tokenId: t.tokenId, amount: String(t.amount), name: t.name ?? null, decimals: t.decimals ?? null }))
    const type = decodeErgoAddressType(address)
    return {
      address,
      type: type === 1 ? 'P2PK' : type === 2 ? 'P2SH' : 'P2S',
      label: labelOf(address),
      ergoTree: addressToErgoTree(address) ?? '',
      balance: { nanoErg: String(bal.confirmed?.nanoErgs ?? 0), tokens },
      pending: bal.unconfirmed && bal.unconfirmed.nanoErgs ? { nanoErg: String(bal.unconfirmed.nanoErgs) } : null,
      txCount: head.total,
      first,
      last,
    }
  })
}

// An address's unspent boxes, as they sit on chain.
const boxesCache = cached<{ total: number; items: XBoxView[] }>(() => 20_000, 200)
export function getAddressBoxes(address: string, offset: number, limit: number): Promise<{ total: number; items: XBoxView[] }> {
  return boxesCache(`${address}:${offset}:${limit}`, async () => {
    const page = await nodeFirst(
      async () => {
        const items = await getJson<RawBox[]>(`${NODE_URL}/blockchain/box/unspent/byAddress/${address}?offset=${offset}&limit=${limit}&sortDirection=desc`)
        const boxes = items.map((b) => boxFrom(b, 'output'))
        const fake = { inputs: [], outputs: boxes, dataInputs: [] } as unknown as XTx
        await fillTokenMeta([fake])
        return { total: offset + items.length + (items.length === limit ? 1 : 0), items: boxes }
      },
      async () => {
        const p = await getJson<{ items: RawBox[]; total: number }>(`${EXPLORER_API}/v1/boxes/unspent/byAddress/${address}?offset=${offset}&limit=${limit}`, 30_000)
        return { total: p.total, items: p.items.map((b) => boxFrom(b, 'output')) }
      },
    )
    return { total: page.total, items: page.items.map((b) => ({ ...b, label: labelOf(b.address) })) }
  })
}

// Pending transactions touching an address (Explorer only: the node has no
// by-address mempool index).
export async function getAddressPending(address: string): Promise<XTxView[]> {
  try {
    const p = await getJson<{ items: RawTx[] }>(`${EXPLORER_API}/v0/transactions/unconfirmed/byAddress/${address}?limit=20`, 10_000)
    return p.items.map((t) => view(txFrom(t, true)))
  } catch {
    return []
  }
}

// ---- mempool ----

// What the Live tab needs per pending tx (the full tx is on its page).
export interface XTxLite {
  id: string
  timestamp: number | null
  size: number | null
  fee: string
  feePerByte: number | null
  inputs: number
  outputs: number
  value: string // ERG sent to outputs, fee excluded
  tags: XSummary['tags']
}

export interface MempoolView {
  count: number
  totalFee: string
  totalSize: number
  txs: XTxLite[]
}

const mempoolCache = cached<MempoolView>(() => 4_000, 1)

// The node's mempool lists inputs by id only. A box never changes, so each
// is looked up once (one request for all new ones) and kept.
const boxStore = new Map<string, RawBox>()
async function storeMempoolInputs(ids: string[]): Promise<void> {
  const missing = [...new Set(ids)].filter((id) => id && !boxStore.has(id))
  for (let i = 0; i < missing.length; i += 100) {
    const found = await getJson<RawBox[]>(`${NODE_URL}/utxo/withPool/byIds`, 10_000, false, missing.slice(i, i + 100)).catch(() => [] as RawBox[])
    if (boxStore.size > 20_000) boxStore.clear()
    for (const b of found) if (b.boxId) boxStore.set(b.boxId, b)
  }
}

// A pending tx's tags; one touching a contract we can't name says so
// rather than passing for a plain transfer.
function liteTags(t: XTx): XTag[] {
  const tags = view(t).tags.filter((g) => g.text !== 'Miner fee')
  if (tags.length === 0 && [...t.inputs, ...t.outputs].some((b) => b.address && !/^9/.test(b.address) && b.address !== FEE_ADDRESS)) tags.push({ kind: 'contract', text: 'Smart contract' })
  return tags
}

export function getMempool(fresh = false): Promise<MempoolView> {
  return mempoolCache('mempool', async () => {
    const { total, txs } = await nodeFirst(
      async () => {
        const raw = await getJson<(RawTx & { inputs: { boxId: string }[] })[]>(`${NODE_URL}/transactions/unconfirmed?offset=0&limit=100`)
        await storeMempoolInputs(raw.flatMap((t) => t.inputs.map((i) => i.boxId ?? '')))
        // An input not found stays as its id: that tx is shown without tags.
        return { total: raw.length, txs: raw.map((t) => txFrom({ ...t, inputs: t.inputs.map((i) => boxStore.get(i.boxId ?? '') ?? { boxId: i.boxId }) }, true)) }
      },
      async () => {
        const p = await getJson<{ items: RawTx[]; total: number }>(`${EXPLORER_API}/v0/transactions/unconfirmed?offset=0&limit=100`)
        // v0 inputs carry no tokens or registers: fetch each box once (a
        // few dozen new ones per refresh at most) so tags can be read.
        const ids = [...new Set(p.items.flatMap((t) => t.inputs.map((i) => i.id ?? i.boxId ?? '')))].filter((id) => id && !boxStore.has(id)).slice(0, 40)
        await mapLimit(ids, 4, async (id) => {
          const b = await getJson<RawBox>(`${EXPLORER_API}/v1/boxes/${id}`, 10_000, false).catch(() => null)
          if (b) {
            if (boxStore.size > 20_000) boxStore.clear()
            boxStore.set(id, b)
          }
        })
        return { total: p.total, txs: p.items.map((t) => txFrom({ ...t, inputs: t.inputs.map((i) => boxStore.get(i.id ?? i.boxId ?? '') ?? i) }, true)) }
      },
    )
    await fillTokenMeta(txs).catch(() => {})
    txs.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))
    return {
      count: total,
      totalFee: String(txs.reduce((t, x) => t + BigInt(x.fee), 0n)),
      totalSize: txs.reduce((t, x) => t + (x.size ?? 0), 0),
      txs: txs.map((t) => ({
        id: t.id,
        timestamp: t.timestamp,
        size: t.size,
        fee: t.fee,
        feePerByte: t.size ? Number(t.fee) / t.size : null,
        inputs: t.inputs.length,
        outputs: t.outputs.length,
        value: String(t.outputs.filter((o) => o.address !== FEE_ADDRESS).reduce((s, o) => s + BigInt(o.value), 0n)),
        tags: liteTags(t),
      })),
    }
  }, fresh)
}

// ---- search ----

export type SearchHit = { kind: 'tx' | 'block' | 'token' | 'address' | 'box'; id: string; label?: string }

async function exists(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) })
    void res.body?.cancel()
    return res.ok
  } catch {
    return false
  }
}

export async function search(q: string): Promise<SearchHit[]> {
  q = q.trim()
  if (/^\d{1,9}$/.test(q)) {
    const tip = await tipHeight().catch(() => Infinity)
    return Number(q) >= 1 && Number(q) <= tip ? [{ kind: 'block', id: q, label: `Block ${q}` }] : []
  }
  if (/^[0-9a-fA-F]{64}$/.test(q)) {
    const id = q.toLowerCase()
    // One 64-hex id can be a tx, a block, a token or a box: ask in parallel.
    const healthy = await nodeFirst(async () => true, async () => false)
    const checks: [SearchHit['kind'], string][] = healthy
      ? [
          ['tx', `${NODE_URL}/blockchain/transaction/byId/${id}`],
          ['block', `${NODE_URL}/blocks/${id}/header`],
          ['token', `${NODE_URL}/blockchain/token/byId/${id}`],
          ['box', `${NODE_URL}/blockchain/box/byId/${id}`],
          ['tx', `${NODE_URL}/transactions/unconfirmed/byTransactionId/${id}`],
        ]
      : [
          ['tx', `${EXPLORER_API}/v1/transactions/${id}`],
          ['block', `${EXPLORER_API}/v1/blocks/${id}`],
          ['token', `${EXPLORER_API}/v1/tokens/${id}`],
          ['box', `${EXPLORER_API}/v1/boxes/${id}`],
          ['tx', `${EXPLORER_API}/v0/transactions/unconfirmed/${id}`],
        ]
    const found = await Promise.all(checks.map(([, url]) => exists(url)))
    const hits = checks.filter((_, i) => found[i]).map(([kind]) => ({ kind, id }))
    return hits.filter((h, i) => hits.findIndex((x) => x.kind === h.kind) === i)
  }
  if (q.length >= 40 && /^[1-9A-HJ-NP-Za-km-z]+$/.test(q) && decodeErgoAddressType(q) != null) return [{ kind: 'address', id: q }]
  return []
}

// A box: which transaction made it, and which spent it.
export async function getBox(id: string): Promise<{ createdTxId: string | null; spentTxId: string | null }> {
  const raw = await nodeFirst(
    () => getJson<RawBox>(`${NODE_URL}/blockchain/box/byId/${id}`),
    () => getJson<RawBox>(`${EXPLORER_API}/v1/boxes/${id}`),
  )
  return { createdTxId: raw.transactionId ?? null, spentTxId: raw.spentTransactionId ?? null }
}

// ---- tokens ----

export interface XToken {
  id: string
  name: string | null
  description: string | null
  decimals: number
  emissionAmount: string
  type: string | null
  boxId: string
  mintTxId: string | null
  mintHeight: number | null
}

const tokenCache = cached<XToken>(() => 10 * 60_000, 300)

export function getToken(id: string): Promise<XToken> {
  return tokenCache(id, async () => {
    type RawToken = { id: string; boxId: string; emissionAmount: number; name: string | null; description: string | null; type?: string | null; decimals: number }
    const raw = await nodeFirst(
      () => getJson<RawToken>(`${NODE_URL}/blockchain/token/byId/${id}`),
      () => getJson<RawToken>(`${EXPLORER_API}/v1/tokens/${id}`),
    )
    const box = await nodeFirst(
      () => getJson<RawBox & { inclusionHeight?: number; settlementHeight?: number }>(`${NODE_URL}/blockchain/box/byId/${raw.boxId}`),
      () => getJson<RawBox & { inclusionHeight?: number; settlementHeight?: number }>(`${EXPLORER_API}/v1/boxes/${raw.boxId}`),
    ).catch(() => null)
    // As in nft/meta.ts: the Explorer counts only the first output holding
    // the new token; sum every output of the mint transaction.
    let emission = String(raw.emissionAmount)
    if (box?.transactionId) {
      const mint = await nodeFirst(
        () => getJson<RawTx>(`${NODE_URL}/blockchain/transaction/byId/${box.transactionId}`),
        () => getJson<RawTx>(`${EXPLORER_API}/v1/transactions/${box.transactionId}`),
      ).catch(() => null)
      if (mint) emission = String(mint.outputs.flatMap((o) => o.assets ?? []).filter((a) => a.tokenId === id).reduce((t, a) => t + BigInt(a.amount), 0n))
    }
    return {
      id: raw.id,
      name: raw.name,
      description: raw.description,
      decimals: raw.decimals,
      emissionAmount: emission,
      type: raw.type ?? null,
      boxId: raw.boxId,
      mintTxId: box?.transactionId ?? null,
      mintHeight: box?.inclusionHeight ?? box?.settlementHeight ?? null,
    }
  })
}
