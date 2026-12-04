// Babel fee boxes (EIP-31): ERG locked by the standard babel contract,
// offered to anyone who pays their transaction fee in a token at the
// box's price. The contract is one template with the token id inside, so
// every babel box on chain, whatever its token, shares the template hash
// below (sha256 of the template, the tree after its constants).
import { createRequire } from 'node:module'
import { EXPLORER_URL } from '../ergo/explorerClient.js'

const require = createRequire(import.meta.url)
const w = require('ergo-lib-wasm-nodejs') as typeof import('ergo-lib-wasm-nodejs')

export const BABEL_TEMPLATE_HASH = '4e83fa68ef3ed9794bbab5d8799998a9e09fb10a0afe8d1bf928936dfd11c465'
const PREFIX = '100604000e20'
const CACHE_MS = 2 * 60_000

interface ExBox {
  boxId: string
  transactionId: string
  index: number
  ergoTree: string
  creationHeight: number
  value: number
  assets: { tokenId: string; amount: number; name?: string | null; decimals?: number | null }[]
  additionalRegisters: Record<string, { serializedValue: string } | undefined>
}

export interface BabelBox {
  boxId: string
  tokenId: string
  creatorPk: string
  priceNanoPerUnit: string
  value: string
  collected: string // babel tokens already in the box
  box: { boxId: string; transactionId: string; index: number; ergoTree: string; creationHeight: number; value: string; assets: { tokenId: string; amount: string }[]; additionalRegisters: Record<string, string> }
}

export function parseBabel(b: ExBox): BabelBox | null {
  if (!b.ergoTree.startsWith(PREFIX)) return null
  const tokenId = b.ergoTree.slice(PREFIX.length, PREFIX.length + 64)
  const r4 = b.additionalRegisters.R4?.serializedValue?.match(/^08cd(0[23][0-9a-f]{64})$/)?.[1]
  let price: unknown
  try {
    price = b.additionalRegisters.R5 ? w.Constant.decode_from_base16(b.additionalRegisters.R5.serializedValue).to_js() : undefined
  } catch {
    price = undefined
  }
  if (!r4 || typeof price !== 'string' || BigInt(price) <= 0n) return null
  return {
    boxId: b.boxId,
    tokenId,
    creatorPk: r4,
    priceNanoPerUnit: price,
    value: String(b.value),
    collected: String(b.assets.find((a) => a.tokenId === tokenId)?.amount ?? 0),
    box: {
      boxId: b.boxId,
      transactionId: b.transactionId,
      index: b.index,
      ergoTree: b.ergoTree,
      creationHeight: b.creationHeight,
      value: String(b.value),
      assets: b.assets.map((a) => ({ tokenId: a.tokenId, amount: String(a.amount) })),
      additionalRegisters: Object.fromEntries(Object.entries(b.additionalRegisters).map(([k, v]) => [k, v?.serializedValue ?? ''])),
    },
  }
}

let cache: { at: number; boxes: Promise<BabelBox[]> } | null = null

async function fetchAll(): Promise<BabelBox[]> {
  const out: BabelBox[] = []
  for (let offset = 0; offset < 5000; offset += 100) {
    const res = await fetch(`${EXPLORER_URL}/api/v1/boxes/unspent/byErgoTreeTemplateHash/${BABEL_TEMPLATE_HASH}?offset=${offset}&limit=100`, { signal: AbortSignal.timeout(60_000) })
    if (!res.ok) throw new Error(`explorer: HTTP ${res.status}`)
    const { items } = (await res.json()) as { items: ExBox[] }
    for (const b of items) {
      const p = parseBabel(b)
      if (p) out.push(p)
    }
    if (items.length < 100) break
  }
  return out
}

export function getBabelBoxes(): Promise<BabelBox[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.boxes
  const boxes = fetchAll()
  cache = { at: Date.now(), boxes }
  boxes.catch(() => (cache = null))
  return boxes
}
