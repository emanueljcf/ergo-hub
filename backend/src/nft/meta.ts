// NFT metadata for the marketplace, fetched once per token and cached in
// nft_meta (a token's issuance never changes):
// - name, description, image and collection: EIP-4 (the issuance box's R9
//   holds the image link) or, failing that, JSON in the description (the
//   same parser the portfolio's NFT modal uses);
// - royalties: EIP-24, read from the issuer box (the box whose id is the
//   token id): v1 = R4 Int thousandths to the issuer's own ErgoTree,
//   v2 = R4 == 2 with recipients in R5;
// - the issuer box as a serialized Box constant: what a sale or offer box
//   carries in R6 so its contract can check royalties on-chain.
import { createRequire } from 'node:module'
import { db } from '../db/database.js'
import { EXPLORER_URL } from '../ergo/explorerClient.js'
import { ergoTreeToAddress } from '../ergo/address.js'
import { parseNftMetadata } from './parseMetadata.js'
import { explicitFromR8, fromDescription, mergeTraits, traitsFromR6, type NftTraits } from './traits.js'

const require = createRequire(import.meta.url)
const w = require('ergo-lib-wasm-nodejs') as typeof import('ergo-lib-wasm-nodejs')

export interface Royalty {
  ergoTree: string
  address: string
  perMille: number
}

export interface NftMeta {
  tokenId: string
  name: string
  description: string | null
  image: string | null
  collection: string | null
  emission: number | null
  decimals: number | null
  royalties: Royalty[]
  issuerRegister: string | null
  // The issuer box's own ErgoTree and raw R4 Int: SkyHarbor's contract pays
  // price × R4 / 1000 to that ErgoTree whenever R4 is an Int, EIP-24 v2 or
  // not, so buying a SkyHarbor listing needs exactly these.
  issuerErgoTree: string | null
  issuerR4: number | null
  // Tokens in the issuer box: under EIP-34, an NFT belongs to a collection
  // when that collection's token is here (only its holder could mint it).
  issuerTokens: string[]
  // EIP-24 traits (issuer R6, else JSON in the description) and the R8
  // explicit flag; see traits.ts.
  traits: NftTraits | null
  explicit: boolean
}

interface Row {
  token_id: string
  name: string
  description: string | null
  image: string | null
  collection: string | null
  emission: number | null
  decimals: number | null
  royalties: string
  issuer_register: string | null
  issuer_tree: string | null
  issuer_r4: number | null
  issuer_tokens: string | null
  traits: string | null
  explicit: number | null
}

const getStmt = db.prepare<{ id: string }, Row>('SELECT * FROM nft_meta WHERE token_id = @id')
const putStmt = db.prepare(
  `INSERT OR REPLACE INTO nft_meta (token_id, name, description, image, collection, emission, decimals, royalties, issuer_register, issuer_tree, issuer_r4, issuer_tokens, traits, explicit, fetched_at)
   VALUES (@tokenId, @name, @description, @image, @collection, @emission, @decimals, @royalties, @issuerRegister, @issuerErgoTree, @issuerR4, @issuerTokensJson, @traitsJson, @explicitInt, @fetchedAt)`,
)

const fromRow = (r: Row): NftMeta => ({
  tokenId: r.token_id,
  name: r.name,
  description: r.description,
  image: r.image,
  collection: r.collection,
  emission: r.emission,
  decimals: r.decimals,
  royalties: JSON.parse(r.royalties) as Royalty[],
  issuerRegister: r.issuer_register,
  issuerErgoTree: r.issuer_tree,
  issuerR4: r.issuer_r4,
  issuerTokens: r.issuer_tokens ? (JSON.parse(r.issuer_tokens) as string[]) : [],
  traits: r.traits ? (JSON.parse(r.traits) as NftTraits | null) : null,
  explicit: r.explicit === 1,
})

export function getCachedMeta(tokenId: string): NftMeta | null {
  const r = getStmt.get({ id: tokenId })
  if (r && r.issuer_tokens == null) queueIssuerTokens(tokenId)
  if (r && r.traits == null) queueTraits(tokenId)
  return r ? fromRow(r) : null
}

// Rows cached before issuer_tokens existed get it from one issuer-box read,
// in the background.
const setIssuerTokensStmt = db.prepare('UPDATE nft_meta SET issuer_tokens = @tokens WHERE token_id = @id')
const issuerQueue = new Set<string>()
let issuerDraining = false
function queueIssuerTokens(tokenId: string): void {
  issuerQueue.add(tokenId)
  if (issuerDraining) return
  issuerDraining = true
  void (async () => {
    try {
      while (issuerQueue.size) {
        const id = issuerQueue.values().next().value as string
        issuerQueue.delete(id)
        const issuer = await explorer<ExplorerBox>(`/api/v1/boxes/${id}`).catch(() => null)
        setIssuerTokensStmt.run({ id, tokens: JSON.stringify(issuer ? issuer.assets.map((a) => a.tokenId) : []) })
      }
    } finally {
      issuerDraining = false
    }
  })()
}

interface ExplorerBox {
  boxId: string
  transactionId: string
  index: number
  value: number
  ergoTree: string
  creationHeight: number
  assets: { tokenId: string; amount: number }[]
  additionalRegisters: Record<string, { serializedValue: string } | undefined>
}

// Rows cached before traits were read: one issuer-box + token read each.
const setTraitsStmt = db.prepare('UPDATE nft_meta SET traits = @traits, explicit = @explicit, description = COALESCE(description, @text) WHERE token_id = @id')
const traitsQueue = new Set<string>()
let traitsDraining = false
function queueTraits(tokenId: string): void {
  traitsQueue.add(tokenId)
  if (traitsDraining) return
  traitsDraining = true
  void (async () => {
    try {
      while (traitsQueue.size) {
        const id = traitsQueue.values().next().value as string
        traitsQueue.delete(id)
        const [issuer, info] = await Promise.all([
          explorer<ExplorerBox>(`/api/v1/boxes/${id}`).catch(() => null),
          explorer<{ description: string | null }>(`/api/v1/tokens/${id}`).catch(() => null),
        ])
        if (!issuer && !info) continue // try again on a later read
        const t = traitsOf(issuer, info?.description ?? null)
        setTraitsStmt.run({ id, traits: JSON.stringify(t.traits), explicit: t.explicit ? 1 : 0, text: t.text })
      }
    } finally {
      traitsDraining = false
    }
  })()
}

function traitsOf(issuer: ExplorerBox | null, rawDescription: string | null): { traits: NftTraits | null; explicit: boolean; text: string | null } {
  const d = fromDescription(rawDescription)
  const r6 = issuer ? traitsFromR6(decode(issuer.additionalRegisters.R6?.serializedValue)) : null
  return { traits: mergeTraits(r6, d.traits), explicit: issuer ? explicitFromR8(decode(issuer.additionalRegisters.R8?.serializedValue)) : false, text: d.text }
}

async function explorer<T>(path: string): Promise<T> {
  let last: unknown
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 1500 * attempt))
    try {
      const res = await fetch(`${EXPLORER_URL}${path}`, { signal: AbortSignal.timeout(60_000) })
      if (res.status === 404) throw Object.assign(new Error('not found'), { notFound: true })
      if (!res.ok) throw new Error(`Explorer ${res.status}`)
      return (await res.json()) as T
    } catch (err) {
      if ((err as { notFound?: boolean }).notFound) throw err
      last = err
    }
  }
  throw last
}

const decode = (hex: string | undefined): unknown => {
  if (!hex) return undefined
  try {
    return w.Constant.decode_from_base16(hex).to_js()
  } catch {
    return undefined
  }
}

const toHex = (v: unknown): string | null =>
  v instanceof Uint8Array ? Buffer.from(v).toString('hex') : Array.isArray(v) ? Buffer.from(v as number[]).toString('hex') : null

const addressOf = (tree: string) => ergoTreeToAddress(tree, tree.startsWith('0008cd') ? 1 : 3)

// EIP-24 royalties, as the marketplace contracts read them.
export function royaltiesFromIssuer(issuer: ExplorerBox): Royalty[] {
  const r4 = decode(issuer.additionalRegisters.R4?.serializedValue)
  if (typeof r4 !== 'number' || r4 <= 0) return []
  if (r4 === 2) {
    const r5 = decode(issuer.additionalRegisters.R5?.serializedValue)
    if (!Array.isArray(r5)) return []
    return r5
      .map((pair) => {
        const [treeBytes, pm] = pair as [unknown, unknown]
        const tree = toHex(treeBytes)
        return tree && typeof pm === 'number' && pm > 0 ? { ergoTree: tree, address: addressOf(tree), perMille: pm } : null
      })
      .filter((r): r is Royalty => r != null)
  }
  return [{ ergoTree: issuer.ergoTree, address: addressOf(issuer.ergoTree), perMille: r4 }]
}

function issuerRegisterHex(issuer: ExplorerBox): string | null {
  try {
    const regs: Record<string, string> = {}
    for (const [k, v] of Object.entries(issuer.additionalRegisters)) if (v) regs[k] = v.serializedValue
    const box = w.ErgoBox.from_json(
      JSON.stringify({
        boxId: issuer.boxId,
        value: issuer.value,
        ergoTree: issuer.ergoTree,
        assets: issuer.assets.map((a) => ({ tokenId: a.tokenId, amount: a.amount })),
        additionalRegisters: regs,
        creationHeight: issuer.creationHeight,
        transactionId: issuer.transactionId,
        index: issuer.index,
      }),
    )
    // The rebuilt box must hash back to the same id, or the contract's
    // issuer.id == tokenId check would fail on every sale.
    if (box.box_id().to_str() !== issuer.boxId) return null
    return w.Constant.from_ergo_box(box).encode_to_base16()
  } catch {
    return null
  }
}

async function fetchMeta(tokenId: string): Promise<NftMeta> {
  const info = await explorer<{ name: string | null; description: string | null; boxId: string; emissionAmount: number; decimals: number }>(
    `/api/v1/tokens/${tokenId}`,
  )
  const parsed = parseNftMetadata(tokenId, info.name ?? 'Unnamed', info.description)
  let image = parsed.image
  // EIP-4: the issuance box (the mint transaction's output) holds the
  // content link in R9.
  const issuance = await explorer<ExplorerBox>(`/api/v1/boxes/${info.boxId}`).catch(() => null)
  if (!image) {
    const r9 = decode(issuance?.additionalRegisters.R9?.serializedValue)
    const link = toHex(r9)
    if (link) image = Buffer.from(link, 'hex').toString('utf8')
  }
  // The Explorer's emissionAmount counts only the first output holding the
  // new token. A token minted into several outputs (a collection token:
  // one to the creator, one to the drop contract) is not an NFT though
  // each output holds 1, so the whole mint transaction is summed.
  let emission: number | null = info.emissionAmount ?? null
  if (issuance && emission === 1) {
    const mintTx = await explorer<{ outputs: { assets: { tokenId: string; amount: number }[] }[] }>(`/api/v1/transactions/${issuance.transactionId}`).catch(() => null)
    if (mintTx) emission = mintTx.outputs.flatMap((o) => o.assets).filter((a) => a.tokenId === tokenId).reduce((t, a) => t + a.amount, 0)
  }
  // The issuer box: the mint transaction's first input, whose id is the
  // token id.
  const issuer = await explorer<ExplorerBox>(`/api/v1/boxes/${tokenId}`).catch(() => null)
  const t = traitsOf(issuer, info.description)
  const meta: NftMeta = {
    tokenId,
    name: parsed.name,
    // A JSON description's own "description" text, when it has one.
    description: parsed.description && parsed.description !== info.description ? parsed.description : (t.text ?? parsed.description),
    image,
    collection: parsed.collection,
    emission,
    decimals: info.decimals ?? null,
    royalties: issuer ? royaltiesFromIssuer(issuer) : [],
    issuerRegister: issuer ? issuerRegisterHex(issuer) : null,
    issuerErgoTree: issuer?.ergoTree ?? null,
    issuerR4: (() => {
      const r4 = issuer ? decode(issuer.additionalRegisters.R4?.serializedValue) : undefined
      return typeof r4 === 'number' ? r4 : null
    })(),
    issuerTokens: issuer ? issuer.assets.map((a) => a.tokenId) : [],
    traits: t.traits,
    explicit: t.explicit,
  }
  putStmt.run({
    ...meta,
    royalties: JSON.stringify(meta.royalties),
    issuerTokensJson: JSON.stringify(meta.issuerTokens),
    traitsJson: JSON.stringify(meta.traits),
    explicitInt: meta.explicit ? 1 : 0,
    fetchedAt: Date.now(),
  })
  return meta
}

const inFlight = new Map<string, Promise<NftMeta | null>>()

export function getMeta(tokenId: string): Promise<NftMeta | null> {
  const cached = getCachedMeta(tokenId)
  if (cached) return Promise.resolve(cached)
  let p = inFlight.get(tokenId)
  if (!p) {
    p = fetchMeta(tokenId)
      .catch(() => null)
      .finally(() => inFlight.delete(tokenId))
    inFlight.set(tokenId, p)
  }
  return p
}

// Background fill for every NFT the market shows, two at a time so the
// public Explorer isn't hammered.
const queue: string[] = []
const queued = new Set<string>()
let draining = false

// `first`: what a visitor is looking at right now jumps the queue.
export function queueMeta(tokenIds: string[], first = false): void {
  const fresh: string[] = []
  for (const id of tokenIds) {
    if (getCachedMeta(id)) continue
    if (queued.has(id)) {
      if (first) {
        const i = queue.indexOf(id)
        if (i > 0) queue.splice(i, 1), fresh.push(id)
      }
      continue
    }
    queued.add(id)
    fresh.push(id)
  }
  if (first) queue.unshift(...fresh)
  else queue.push(...fresh)
  if (!draining) void drain()
}

async function drain(): Promise<void> {
  draining = true
  try {
    while (queue.length) {
      const batch = queue.splice(0, 2)
      await Promise.all(batch.map((id) => getMeta(id)))
      for (const id of batch) queued.delete(id)
    }
  } finally {
    draining = false
  }
}
