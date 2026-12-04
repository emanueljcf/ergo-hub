// Markets for tracked tokens whose pools can't be listed right now. Lithos
// and Crux pools are only discoverable through the local node's
// by-template index (defi/onchainPool.ts); while that index lags the chain
// (a resync) those tokens would vanish from the site even though they
// trade (LIT, Lithos's own token, did on 2026-12-04). Each one's pool is
// recovered from its latest trade in our own ledger: the swap detector
// already identified that transaction's pool output, and since every such
// pool has its own address, the pool's current box is the one unspent box
// at that address (read from the public Explorer).
import { db } from '../db/database.js'
import { EXPLORER_URL } from '../ergo/explorerClient.js'

const NANO = 1e9
const RECENT_MS = 30 * 86_400_000
const CONCURRENCY = 5

const latestTradeStmt = db.prepare<[string, number], { tx_id: string }>(
  'SELECT tx_id FROM trades WHERE token_id = ? AND timestamp > ? ORDER BY timestamp DESC LIMIT 1',
)

interface ExBox {
  boxId: string
  address: string
  value: number
  assets: { tokenId: string; amount: number; decimals?: number | null; name?: string | null }[]
}

const get = async <T>(path: string): Promise<T | null> => {
  const res = await fetch(`${EXPLORER_URL}${path}`, { signal: AbortSignal.timeout(30_000) }).catch(() => null)
  return res?.ok ? ((await res.json()) as T) : null
}

// An ERG/token pool box: a pool NFT first, then reserves including the token.
const isPoolFor = (b: ExBox, tokenId: string) => b.assets.length === 3 && b.assets[0].amount === 1 && b.assets.slice(1).some((a) => a.tokenId === tokenId)

export interface LedgerMarket {
  tokenId: string
  symbol: string
  priceErg: number
  liquidityErg: number
}

async function recover(tokenId: string, symbol: string): Promise<LedgerMarket | null> {
  const trade = latestTradeStmt.get(tokenId, Date.now() - RECENT_MS)
  if (!trade) return null
  const tx = await get<{ outputs: ExBox[] }>(`/api/v1/transactions/${trade.tx_id}`)
  const poolOut = tx?.outputs.find((o) => isPoolFor(o, tokenId))
  if (!poolOut) return null
  const nft = poolOut.assets[0].tokenId
  const unspent = await get<{ items: ExBox[] }>(`/api/v1/boxes/unspent/byAddress/${poolOut.address}?limit=10`)
  const pool = unspent?.items.find((b) => isPoolFor(b, tokenId) && b.assets[0].tokenId === nft)
  if (!pool) return null
  const reserve = pool.assets.find((a) => a.tokenId === tokenId)!
  const decimals = reserve.decimals ?? 0
  const erg = pool.value / NANO
  const tokens = reserve.amount / 10 ** decimals
  if (erg <= 0 || tokens <= 0) return null
  return { tokenId, symbol, priceErg: erg / tokens, liquidityErg: erg }
}

async function recoverAll(tokens: { tokenId: string; symbol: string }[]): Promise<LedgerMarket[]> {
  const out: LedgerMarket[] = []
  for (let i = 0; i < tokens.length; i += CONCURRENCY) {
    const batch = await Promise.all(tokens.slice(i, i + CONCURRENCY).map((t) => recover(t.tokenId, t.symbol).catch(() => null)))
    for (const m of batch) if (m) out.push(m)
  }
  return out
}

// Cached per set of tokens asked for, for 2 minutes.
let cache: { key: string; at: number; result: Promise<LedgerMarket[]> } | null = null

export function marketsFromLedger(tokens: { tokenId: string; symbol: string }[]): Promise<LedgerMarket[]> {
  const key = tokens.map((t) => t.tokenId).sort().join(',')
  if (cache && cache.key === key && Date.now() - cache.at < 120_000) return cache.result
  const result = recoverAll(tokens)
  cache = { key, at: Date.now(), result }
  return result
}
