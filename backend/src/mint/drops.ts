// Collection drops (nft/contracts/drop.es): item lists, and every open drop
// with its current state. Item lists are published on IPFS (our node, plus
// the Filebase copy) before a drop opens, and the drop records their link
// in R8, so anyone can rebuild its item tree. The order of the items left
// isn't on chain (only its Merkle root is): it's rebuilt by replaying the
// drop's mints in order, each NFT's registers telling which item it took.
import { createRequire } from 'node:module'
import { blake2b } from 'blakejs'
import { db } from '../db/database.js'
import { EXPLORER_URL } from '../ergo/explorerClient.js'
import { ergoTreeToAddress } from '../ergo/address.js'
import { COLLECTION_DROP_CONTRACT } from '../nft/contractTrees.js'
import { addFile, catLocal, ipfsOnline } from './ipfs.js'
import { replicateOne } from './replicate.js'
import { explicitFromR8, fromDescription, rarityRanks, type NftTraits } from '../nft/traits.js'

const require = createRequire(import.meta.url)
const w = require('ergo-lib-wasm-nodejs') as typeof import('ergo-lib-wasm-nodejs')

// The frontend's builders (lib/collection.ts), loaded at run time through a
// path variable so the backend's tsc doesn't pull frontend files in.
const libPath = new URL('../../../frontend/src/lib/collection.ts', import.meta.url).href
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let libPromise: Promise<any> | null = null
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const collectionLib = (): Promise<any> => (libPromise ??= import(libPath))

const MAX_ITEMS = 8192
const MAX_FIELD = 2000 // an item description, traits JSON included
const SYNC_MS = 60_000

db.exec(`
CREATE TABLE IF NOT EXISTS drop_items (
  cid TEXT PRIMARY KEY,
  items_json TEXT NOT NULL,
  root TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS drops (
  collection_id TEXT PRIMARY KEY,
  items_cid TEXT,
  last_box_id TEXT NOT NULL,
  minted_json TEXT NOT NULL,
  closed INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);`)

export interface DropItem {
  name: string
  description: string
  kind: 'image' | 'audio' | 'video'
  sha256: string
  url: string
}

export class DropError extends Error {}

function validItems(raw: unknown): DropItem[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_ITEMS) throw new DropError(`Between 1 and ${MAX_ITEMS} items`)
  const names = new Set<string>()
  return raw.map((r, i) => {
    const it = r as Partial<DropItem>
    const item: DropItem = {
      name: String(it.name ?? '').trim(),
      description: String(it.description ?? ''),
      kind: it.kind === 'audio' || it.kind === 'video' ? it.kind : 'image',
      sha256: String(it.sha256 ?? '').toLowerCase(),
      url: String(it.url ?? '').trim(),
    }
    if (!item.name || item.name.length > 100) throw new DropError(`Item ${i + 1}: a name of up to 100 characters`)
    if (item.description.length > MAX_FIELD) throw new DropError(`Item ${i + 1}: description too long`)
    if (!/^(ipfs:\/\/|https:\/\/)\S{3,300}$/.test(item.url)) throw new DropError(`Item ${i + 1}: the media link must be ipfs:// or https://`)
    if (item.sha256 && !/^[0-9a-f]{64}$/.test(item.sha256)) throw new DropError(`Item ${i + 1}: bad checksum`)
    // Leaves must be distinct, or a mint couldn't tell which one it took.
    if (names.has(item.name)) throw new DropError(`Two items are named “${item.name}”`)
    names.add(item.name)
    return item
  })
}

// Publishes an item list; returns its IPFS link and Merkle root.
export async function registerItems(raw: unknown): Promise<{ cid: string; uri: string; root: string; count: number }> {
  const items = validItems(raw)
  const lib = await collectionLib()
  const root = lib.DropTree.of(items).root as string
  if (!(await ipfsOnline())) throw new DropError('Publishing is offline right now; try again later')
  const json = Buffer.from(JSON.stringify({ standard: 'ergo-hub-drop-items/1', root, items }))
  const cid = await addFile(json, 'items.json')
  db.prepare('INSERT OR IGNORE INTO drop_items (cid, items_json, root, created_at) VALUES (?, ?, ?, ?)').run(cid, JSON.stringify(items), root, Date.now())
  void replicateOne(cid).catch(() => false)
  return { cid, uri: `ipfs://${cid}`, root, count: items.length }
}

// ---- reading drop boxes ----

interface ExBox {
  boxId: string
  transactionId: string
  index: number
  ergoTree: string
  creationHeight: number
  value: number
  assets: { tokenId: string; amount: number; name?: string | null }[]
  additionalRegisters: Record<string, { serializedValue: string } | undefined>
  spentTransactionId?: string | null
}

const getJson = async <T>(path: string): Promise<T | null> => {
  const res = await fetch(`${EXPLORER_URL}${path}`, { signal: AbortSignal.timeout(60_000) }).catch(() => null)
  return res?.ok ? ((await res.json()) as T) : null
}
const decode = (hex: string | undefined): unknown => {
  try {
    return hex ? w.Constant.decode_from_base16(hex).to_js() : undefined
  } catch {
    return undefined
  }
}
const bytesHex = (v: unknown) => (v instanceof Uint8Array ? Buffer.from(v).toString('hex') : '')
const text = (v: unknown) => (v instanceof Uint8Array ? Buffer.from(v).toString('utf8') : '')
const reg = (b: ExBox, r: string) => b.additionalRegisters[r]?.serializedValue

export interface DropStateJson {
  root: string
  payoutTree: string
  creatorPk: string
  params: { price: string; mode: 'pick' | 'random'; left: number; start: number; end: number }
}

export function parseDropBox(b: ExBox): { collectionId: string; itemsUri: string | null; explicit: boolean; state: DropStateJson; royalties: { ergoTree: string; perMille: number }[] } | null {
  if (b.ergoTree !== COLLECTION_DROP_CONTRACT.ergoTree || b.assets.length !== 1) return null
  const r9 = decode(reg(b, 'R9')) as [Uint8Array, [Uint8Array, [Uint8Array, string[]]]] | undefined
  if (!Array.isArray(r9)) return null
  const [root, [payout, [pk, params]]] = r9
  const info = (decode(reg(b, 'R8')) as [Uint8Array, Uint8Array][] | undefined) ?? []
  const items = info.find(([k]) => text(k) === 'items')
  const royalties = ((decode(reg(b, 'R5')) as [Uint8Array, number][] | undefined) ?? []).map(([t, pm]) => ({ ergoTree: bytesHex(t), perMille: pm }))
  return {
    collectionId: b.assets[0].tokenId,
    itemsUri: items ? text(items[1]) : null,
    explicit: explicitFromR8(info),
    royalties,
    state: {
      root: bytesHex(root),
      payoutTree: bytesHex(payout),
      creatorPk: bytesHex(pk),
      params: { price: String(params[0]), mode: params[1] === '0' ? 'pick' : 'random', left: Number(params[2]), start: Number(params[3]), end: Number(params[4]) },
    },
  }
}

// The leaf of the item an NFT took, from the NFT box's registers.
const blake = (b: Uint8Array) => blake2b(b, undefined, 32)
function leafOfNft(nft: ExBox): string | null {
  const parts = ['R4', 'R5', 'R7', 'R8', 'R9'].map((r) => decode(reg(nft, r)))
  if (!parts.every((p) => p instanceof Uint8Array)) return null
  return Buffer.from(blake(Buffer.concat([Buffer.from([0]), ...parts.map((p) => Buffer.from(blake(p as Uint8Array)))]))).toString('hex')
}

export function toEip12(b: ExBox) {
  return {
    boxId: b.boxId,
    transactionId: b.transactionId,
    index: b.index,
    ergoTree: b.ergoTree,
    creationHeight: b.creationHeight,
    value: String(b.value),
    assets: b.assets.map((a) => ({ tokenId: a.tokenId, amount: String(a.amount) })),
    additionalRegisters: Object.fromEntries(Object.entries(b.additionalRegisters).map(([k, v]) => [k, v?.serializedValue ?? ''])),
  }
}

// ---- following each drop ----

interface DropRow {
  collection_id: string
  items_cid: string | null
  last_box_id: string
  minted_json: string
  closed: number
}
const getRow = db.prepare<[string], DropRow>('SELECT * FROM drops WHERE collection_id = ?')
const putRow = db.prepare(
  `INSERT INTO drops (collection_id, items_cid, last_box_id, minted_json, closed, updated_at) VALUES (@collection_id, @items_cid, @last_box_id, @minted_json, @closed, @updated_at)
   ON CONFLICT (collection_id) DO UPDATE SET items_cid = @items_cid, last_box_id = @last_box_id, minted_json = @minted_json, closed = @closed, updated_at = @updated_at`,
)

// The first drop box: an output of the transaction that spent the
// collection's issuer box (whose id is the collection token id).
async function firstDropBox(collectionId: string): Promise<ExBox | null> {
  const issuer = await getJson<ExBox>(`/api/v1/boxes/${collectionId}`)
  if (!issuer?.spentTransactionId) return null
  const tx = await getJson<{ outputs: ExBox[] }>(`/api/v1/transactions/${issuer.spentTransactionId}`)
  return tx?.outputs.find((o) => o.ergoTree === COLLECTION_DROP_CONTRACT.ergoTree && o.assets[0]?.tokenId === collectionId) ?? null
}

// Walks the drop box chain from where we stopped to `currentBoxId`,
// collecting each mint's leaf in order.
async function replay(row: DropRow, currentBoxId: string): Promise<{ lastBoxId: string; minted: string[] } | null> {
  const minted = JSON.parse(row.minted_json) as string[]
  let boxId = row.last_box_id
  for (let steps = 0; boxId !== currentBoxId && steps < 10_000; steps++) {
    const box = await getJson<ExBox>(`/api/v1/boxes/${boxId}`)
    if (!box?.spentTransactionId) return null
    const tx = await getJson<{ outputs: ExBox[] }>(`/api/v1/transactions/${box.spentTransactionId}`)
    if (!tx) return null
    const next = tx.outputs[0]
    if (next?.ergoTree !== COLLECTION_DROP_CONTRACT.ergoTree) return { lastBoxId: boxId, minted } // closed
    const leaf = tx.outputs[1] ? leafOfNft(tx.outputs[1]) : null
    if (leaf) minted.push(leaf)
    boxId = next.boxId
  }
  return { lastBoxId: boxId, minted }
}

export interface OpenDrop {
  box: ExBox
  collectionId: string
  name: string | null
  itemsUri: string | null
  explicit: boolean
  royalties: { ergoTree: string; perMille: number }[]
  state: DropStateJson
}

let openDrops: OpenDrop[] = []

const names = new Map<string, string | null>()
async function tokenName(id: string): Promise<string | null> {
  if (!names.has(id)) names.set(id, (await getJson<{ name: string | null }>(`/api/v1/tokens/${id}`))?.name ?? null)
  return names.get(id) ?? null
}

// A random-mint request: waiting, fulfilled (with the NFT it got), or
// refundable (or refunded).
export async function requestStatus(boxId: string): Promise<{ status: 'pending' | 'fulfilled' | 'refunded' | 'unknown'; nftId?: string; txId?: string; refundableAt?: number }> {
  const box = await getJson<ExBox>(`/api/v1/boxes/${boxId}`)
  if (!box) return { status: 'unknown' }
  if (!box.spentTransactionId) return { status: 'pending', refundableAt: box.creationHeight + 31 }
  const tx = await getJson<{ inputs: { boxId: string }[]; outputs: ExBox[] }>(`/api/v1/transactions/${box.spentTransactionId}`)
  const nft = tx && tx.inputs[1]?.boxId === boxId ? tx.outputs[1]?.assets[0]?.tokenId : undefined
  return nft ? { status: 'fulfilled', nftId: nft, txId: box.spentTransactionId } : { status: 'refunded', txId: box.spentTransactionId }
}

async function syncOnce(): Promise<void> {
  const found: OpenDrop[] = []
  for (let offset = 0; offset < 5000; offset += 100) {
    const page = await getJson<{ items: ExBox[] }>(`/api/v1/boxes/unspent/byErgoTree/${COLLECTION_DROP_CONTRACT.ergoTree}?offset=${offset}&limit=100`)
    if (!page) return
    for (const b of page.items) {
      const p = parseDropBox(b)
      if (p) found.push({ box: b, name: await tokenName(p.collectionId), ...p })
    }
    if (page.items.length < 100) break
  }
  for (const d of found) {
    let row = getRow.get(d.collectionId)
    if (!row) {
      const first = await firstDropBox(d.collectionId)
      if (!first) continue
      row = { collection_id: d.collectionId, items_cid: null, last_box_id: first.boxId, minted_json: '[]', closed: 0 }
    }
    const cid = d.itemsUri?.startsWith('ipfs://') ? d.itemsUri.slice(7) : null
    const r = row.last_box_id === d.box.boxId ? { lastBoxId: row.last_box_id, minted: JSON.parse(row.minted_json) as string[] } : await replay(row, d.box.boxId)
    if (!r) continue
    putRow.run({ collection_id: d.collectionId, items_cid: cid, last_box_id: r.lastBoxId, minted_json: JSON.stringify(r.minted), closed: 0, updated_at: Date.now() })
  }
  openDrops = found
}

export async function dropsLoop(): Promise<void> {
  for (;;) {
    try {
      await syncOnce()
    } catch (err) {
      console.error('drops sync failed, retrying next cycle', err)
    }
    await new Promise((resolve) => setTimeout(resolve, SYNC_MS))
  }
}

// ---- what the pages read ----

const itemsStmt = db.prepare<[string], { items_json: string; root: string }>('SELECT items_json, root FROM drop_items WHERE cid = ?')

// A drop's item list: from our table, else read from IPFS by its link (a
// list we don't have, e.g. after a database reset). Either way the caller
// checks it against the drop's on-chain root before using it.
export async function itemsOf(cid: string | null): Promise<DropItem[] | null> {
  if (!cid || !/^b[a-z2-7]{50,}$|^Qm[1-9A-HJ-NP-Za-km-z]{44}$/.test(cid)) return null
  const row = itemsStmt.get(cid)
  if (row) return JSON.parse(row.items_json) as DropItem[]
  const body = (await catLocal(cid, 8 * 1024 * 1024)) ?? (await fetch(`https://ipfs.filebase.io/ipfs/${cid}`, { signal: AbortSignal.timeout(30_000) }).then((r) => (r.ok ? r.arrayBuffer().then((b) => Buffer.from(b)) : null)).catch(() => null))
  if (!body) return null
  try {
    const items = validItems((JSON.parse(body.toString('utf8')) as { items?: unknown }).items)
    const root = (await collectionLib()).DropTree.of(items).root as string
    db.prepare('INSERT OR IGNORE INTO drop_items (cid, items_json, root, created_at) VALUES (?, ?, ?, ?)').run(cid, JSON.stringify(items), root, Date.now())
    return items
  } catch {
    return null
  }
}

// Which item sits at each position, after replaying the mints; checked
// against the drop's on-chain root.
export async function currentOrder(items: DropItem[], minted: string[], root: string): Promise<number[] | null> {
  const lib = await collectionLib()
  const leaves: string[] = items.map((it) => lib.leafHex(it))
  const order = items.map((_, i) => i)
  const posOfLeaf = new Map(leaves.map((l, i) => [l, i]))
  for (const leaf of minted) {
    const j = posOfLeaf.get(leaf)
    if (j == null) return null
    const last = order.length - 1
    const moved = order[last]
    order[j] = moved
    posOfLeaf.set(leaves[moved], j)
    posOfLeaf.delete(leaf)
    order.pop()
  }
  const tree = new lib.DropTree(order.map((i) => lib.itemLeaf(items[i])))
  return tree.root === root ? order : null
}

// Each item's traits (from its description) and its rarity rank within the
// drop's whole item list, cached per item list.
const traitsCache = new Map<string, { traits: (NftTraits | null)[]; rarity: ({ rank: number; score: number } | null)[]; byName: Map<string, number> }>()
function itemTraits(cid: string, items: DropItem[]) {
  let t = traitsCache.get(cid)
  if (!t) {
    const traits = items.map((it) => fromDescription(it.description).traits)
    t = { traits, rarity: rarityRanks(traits), byName: new Map(items.map((it, i) => [it.name, i])) }
    traitsCache.set(cid, t)
  }
  return t
}

// An NFT's rarity within its drop, by its name (unique within a drop).
export async function rarityOf(collectionId: string, name: string): Promise<{ rank: number; of: number } | null> {
  const row = getRow.get(collectionId)
  if (!row?.items_cid) return null
  const items = await itemsOf(row.items_cid)
  if (!items) return null
  const t = itemTraits(row.items_cid, items)
  const i = t.byName.get(name)
  const r = i == null ? null : t.rarity[i]
  return r ? { rank: r.rank, of: t.rarity.filter((x) => x != null).length } : null
}

// EIP-34 extras on the collection's issuer box: banner (R5's third entry)
// and socials (R6, (name, link) pairs). Fixed once minted, so cached.
const extrasCache = new Map<string, { banner: string | null; socials: { name: string; url: string }[] }>()
async function collectionExtras(collectionId: string) {
  const hit = extrasCache.get(collectionId)
  if (hit) return hit
  const issuer = await getJson<ExBox>(`/api/v1/boxes/${collectionId}`)
  if (!issuer) return { banner: null, socials: [] }
  const r5 = decode(reg(issuer, 'R5'))
  const r6 = decode(reg(issuer, 'R6'))
  const link = (s: string) => (/^(https:\/\/|ipfs:\/\/)\S+$/i.test(s) ? s : null)
  const out = {
    // Older drops wrote the logo in the banner slot too: no banner then.
    banner: Array.isArray(r5) && text(r5[2]).trim() !== text(r5[0]).trim() ? link(text(r5[2]).trim()) : null,
    socials: Array.isArray(r6)
      ? (r6 as unknown[])
          .filter((e): e is [Uint8Array, Uint8Array] => Array.isArray(e) && e.length === 2)
          .map(([k, v]) => ({ name: text(k).slice(0, 30), url: text(v).trim() }))
          .filter((x) => x.name && /^https:\/\/\S+$/i.test(x.url))
          .slice(0, 10)
      : [],
  }
  extrasCache.set(collectionId, out)
  return out
}

export function listDrops() {
  return openDrops
}

export async function dropDetail(collectionId: string) {
  const d = openDrops.find((x) => x.collectionId === collectionId)
  if (!d) return null
  const row = getRow.get(collectionId)
  const items = await itemsOf(row?.items_cid ?? null)
  const order = items && row ? await currentOrder(items, JSON.parse(row.minted_json) as string[], d.state.root) : null
  const [token, extras] = await Promise.all([getJson<{ name: string | null; description: string | null }>(`/api/v1/tokens/${collectionId}`), collectionExtras(collectionId)])
  const t = items && row?.items_cid ? itemTraits(row.items_cid, items) : null
  return {
    collectionId,
    name: token?.name ?? null,
    description: token?.description ?? null,
    itemsUri: d.itemsUri,
    royalties: d.royalties.map((r) => ({ ...r, address: ergoTreeToAddress(r.ergoTree, r.ergoTree.startsWith('0008cd') ? 1 : 3) })),
    state: d.state,
    payoutAddress: ergoTreeToAddress(d.state.payoutTree, d.state.payoutTree.startsWith('0008cd') ? 1 : 3),
    box: toEip12(d.box),
    items,
    // order[position] = index into items; null when the list couldn't be
    // matched to the chain (then the drop can't be minted from here).
    order,
    total: items?.length ?? null,
    explicit: d.explicit,
    banner: extras.banner,
    socials: extras.socials,
    // Per item (same index as items): traits from its description, and its
    // rarity rank among all items (null without traits).
    itemTraits: t?.traits ?? null,
    rarity: t?.rarity ?? null,
  }
}
