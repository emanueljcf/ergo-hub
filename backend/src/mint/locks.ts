// Every live token lock (contracts/lock.es), read from the chain: for a
// token's "Locked supply" section and for a wallet's own locks to claim.
// Unspent lock boxes are fetched by ErgoTree from the Explorer and cached
// briefly; nothing is stored.
import { createRequire } from 'node:module'
import { EXPLORER_URL } from '../ergo/explorerClient.js'
import { TOKEN_LOCK_CONTRACT } from '../nft/contractTrees.js'

const require = createRequire(import.meta.url)
const w = require('ergo-lib-wasm-nodejs') as typeof import('ergo-lib-wasm-nodejs')

const CACHE_MS = 2 * 60_000

export interface TokenLock {
  boxId: string
  transactionId: string
  index: number
  ergoTree: string
  creationHeight: number
  value: string
  assets: { tokenId: string; amount: string }[]
  additionalRegisters: Record<string, string>
  schedule: { beneficiaryPk: string; start: number; period: number; step: string; total: string }
  beneficiaryAddress: string
}

interface ExplorerBox {
  boxId: string
  transactionId: string
  index: number
  ergoTree: string
  creationHeight: number
  value: number
  assets: { tokenId: string; amount: number }[]
  additionalRegisters: Record<string, { serializedValue: string } | undefined>
}

const decode = (hex: string | undefined): unknown => {
  try {
    return hex ? w.Constant.decode_from_base16(hex).to_js() : undefined
  } catch {
    return undefined
  }
}

// Pure, for tests: a lock box's schedule, or null if it isn't a well-formed lock.
export function parseLock(b: ExplorerBox): TokenLock | null {
  const r = (k: string) => b.additionalRegisters[k]?.serializedValue
  const pk = r('R4')?.match(/^07(0[23][0-9a-f]{64})$/)?.[1]
  const start = decode(r('R5'))
  const period = decode(r('R6'))
  const step = decode(r('R7'))
  const total = decode(r('R8'))
  if (!pk || typeof start !== 'number' || typeof period !== 'number' || period < 1) return null
  if (typeof step !== 'string' || typeof total !== 'string' || BigInt(step) <= 0n || BigInt(total) <= 0n) return null
  if (b.assets.length !== 1) return null
  return {
    boxId: b.boxId,
    transactionId: b.transactionId,
    index: b.index,
    ergoTree: b.ergoTree,
    creationHeight: b.creationHeight,
    value: String(b.value),
    assets: b.assets.map((a) => ({ tokenId: a.tokenId, amount: String(a.amount) })),
    additionalRegisters: Object.fromEntries(Object.entries(b.additionalRegisters).map(([k, v]) => [k, v?.serializedValue ?? ''])),
    schedule: { beneficiaryPk: pk, start, period, step, total },
    beneficiaryAddress: w.Address.from_public_key(Buffer.from(pk, 'hex')).to_base58(w.NetworkPrefix.Mainnet),
  }
}

let cache: { at: number; locks: Promise<TokenLock[]> } | null = null

async function fetchAll(): Promise<TokenLock[]> {
  const out: TokenLock[] = []
  for (let offset = 0; offset < 20_000; offset += 100) {
    const res = await fetch(`${EXPLORER_URL}/api/v1/boxes/unspent/byErgoTree/${TOKEN_LOCK_CONTRACT.ergoTree}?offset=${offset}&limit=100`, { signal: AbortSignal.timeout(60_000) })
    if (!res.ok) throw new Error(`explorer: HTTP ${res.status}`)
    const { items } = (await res.json()) as { items: ExplorerBox[] }
    for (const b of items) {
      const lock = parseLock(b)
      if (lock) out.push(lock)
    }
    if (items.length < 100) break
  }
  return out
}

export function getLocks(): Promise<TokenLock[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.locks
  const locks = fetchAll()
  cache = { at: Date.now(), locks }
  locks.catch(() => (cache = null))
  return locks
}
