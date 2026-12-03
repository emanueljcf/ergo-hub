import { ExplorerClient, type TokenBoxHistoryItem, type ExplorerTx, type TokenRegistrationInfo } from './explorerClient.js'
import { NodeClient, NODE_URL } from './nodeClient.js'

// Shared node-first, public-Explorer-API-fallback client — found via code
// review: swaps.ts and balanceSync.ts each independently defined their own
// private try-Node/catch-Explorer wrapper functions with identical bodies
// (getBoxHistory duplicated verbatim across both files; getUnspentHolders/
// getBoxHistoryPage/getTx each re-typed once). A fix to the fallback
// strategy itself (retry, logging, circuit-breaking) had to be manually
// applied in up to 5 places. One implementation now, reused everywhere.
//
// Exported as a single shared instance rather than a class each caller
// `new`s up — NodeClient caches per-token decimals internally, and two
// separate NodeClient instances (one per file, as it used to be) each
// paid for that lookup independently instead of genuinely sharing the
// cache.

// The node's /blockchain/* routes answer from its extraIndex, which can lag
// far behind the chain — found 2026-10-28: after a node upgrade it was
// reindexing ~240K blocks behind, and every "unspent"/"newest" answer was
// a year-old state served as current, with no error. A lagging index is
// treated exactly like the node being down.
export const MAX_INDEX_LAG_BLOCKS = 5
const INDEX_HEALTH_TTL_MS = 30_000

export function isIndexCaughtUp(h: { indexedHeight: number; fullHeight: number }): boolean {
  return h.fullHeight > 0 && h.fullHeight - h.indexedHeight <= MAX_INDEX_LAG_BLOCKS
}

let indexHealth: { ok: boolean; checkedAt: number } | null = null
// Shared by every concurrent caller: hundreds of node reads can be in
// flight at once, and without this each one ran its own check the moment
// the cached result expired.
let healthCheck: Promise<boolean> | null = null

// The index can also be "caught up" with a node whose own chain has
// stopped — found 2026-12-03: a LevelDB checksum error made the node mark
// one block invalid and stop applying full blocks for ~9h while headers
// kept syncing. indexedHeight == fullHeight the whole time, so every read
// above passed and the site served 9h-old data as current. Comparing
// fullHeight to the headers/peer height catches that.
export const MAX_CHAIN_STALL_BLOCKS = 5

export function isChainCurrent(info: { fullHeight: number | null; headersHeight: number | null; maxPeerHeight?: number | null }): boolean {
  if (info.fullHeight == null || info.headersHeight == null) return false
  const best = Math.max(info.headersHeight, info.maxPeerHeight ?? 0)
  return best - info.fullHeight <= MAX_CHAIN_STALL_BLOCKS
}

async function checkIndexHealth(): Promise<boolean> {
  let ok = false
  try {
    const [idxRes, infoRes] = await Promise.all([
      fetch(`${NODE_URL}/blockchain/indexedHeight`, { signal: AbortSignal.timeout(5_000) }),
      fetch(`${NODE_URL}/info`, { signal: AbortSignal.timeout(5_000) }),
    ])
    if (idxRes.ok && infoRes.ok) {
      ok =
        isIndexCaughtUp((await idxRes.json()) as { indexedHeight: number; fullHeight: number }) &&
        isChainCurrent((await infoRes.json()) as { fullHeight: number | null; headersHeight: number | null; maxPeerHeight?: number | null })
    }
  } catch {
    // unreachable node — same outcome as a lagging one
  }
  if (indexHealth && indexHealth.ok !== ok) {
    console.warn(`[node] ${ok ? 'caught up — back to node-first' : 'index or chain lagging — using public Explorer'}`)
  }
  indexHealth = { ok, checkedAt: Date.now() }
  return ok
}

// Exported for the block-level readers (poolHashrate, nodeStats) that
// talk to the node's /blocks and /info routes directly rather than
// through this client.
export function nodeIndexHealthy(): Promise<boolean> {
  if (indexHealth && Date.now() - indexHealth.checkedAt < INDEX_HEALTH_TTL_MS) return Promise.resolve(indexHealth.ok)
  healthCheck ??= checkIndexHealth().finally(() => (healthCheck = null))
  return healthCheck
}

// Global cap on concurrent node reads. Each caller bounds itself locally
// (swaps.ts fetches 20 txs at a time per token, zmqFeed refreshes 10 tokens
// at a time, the /api/prices loop can start every token's recompute at
// once), but nothing bounded the sum: measured 2026-10-28 at >1,000 open
// connections to the node, its accept queue overflowing and /info taking up
// to 30s — which made the node dashboard report the node as offline. The
// node serves a few ms per request when it isn't flooded, so a small cap
// costs little throughput.
const MAX_NODE_IN_FLIGHT = 16
let nodeInFlight = 0
const nodeQueue: (() => void)[] = []

async function withNodeSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (nodeInFlight < MAX_NODE_IN_FLIGHT) nodeInFlight++
  else await new Promise<void>((resolve) => nodeQueue.push(resolve)) // slot handed over by a finishing call
  try {
    return await fn()
  } finally {
    const next = nodeQueue.shift()
    if (next) next()
    else nodeInFlight--
  }
}

async function nodeFirst<T>(fromNode: () => Promise<T>, fromExplorer: () => Promise<T>): Promise<T> {
  if (await nodeIndexHealthy()) {
    try {
      return await withNodeSlot(fromNode)
    } catch {
      // fall through
    }
  }
  return fromExplorer()
}

class FallbackErgoClient {
  private explorer = new ExplorerClient()
  private node = new NodeClient()

  getUnspentHoldersByTokenId(
    tokenId: string,
  ): Promise<{ boxId: string; address: string; amount: number; decimals: number }[]> {
    return nodeFirst(
      () => this.node.getUnspentHoldersByTokenId(tokenId),
      () => this.explorer.getUnspentHoldersByTokenId(tokenId),
    )
  }

  getTokenBoxHistory(tokenId: string, limit: number): Promise<TokenBoxHistoryItem[]> {
    return nodeFirst(
      () => this.node.getTokenBoxHistory(tokenId, limit),
      () => this.explorer.getTokenBoxHistory(tokenId, limit),
    )
  }

  getTokenBoxHistoryPage(tokenId: string, offset: number, limit: number): Promise<{ items: TokenBoxHistoryItem[]; total: number }> {
    return nodeFirst(
      () => this.node.getTokenBoxHistoryPage(tokenId, offset, limit),
      () => this.explorer.getTokenBoxHistoryPage(tokenId, offset, limit),
    )
  }

  getTransaction(txId: string): Promise<ExplorerTx | null> {
    return nodeFirst(
      () => this.node.getTransaction(txId),
      () => this.explorer.getTransaction(txId).catch(() => null),
    )
  }

  // Needed for a token/token swap's counterparty (quote) side, which
  // TokenBoxHistoryItem's own `assets[].decimals` can't supply — see that
  // field's own comment in nodeClient.ts: it's tagged with the *scanned*
  // token's decimals on every asset in the box, not each asset's real
  // own, so it's meaningless for any token other than the one a given
  // scan is already for.
  getDecimals(tokenId: string): Promise<number> {
    return nodeFirst(
      () => this.node.getTokenInfo(tokenId).then((info) => info.decimals),
      () => this.explorer.getTokenInfo(tokenId).then((info) => info.decimals),
    )
  }

  // Full registration info (name/description/type/decimals) — used by
  // routes/tokens.ts's NFT metadata endpoint, which needs `description`
  // specifically (decimals alone, what getDecimals above gives, isn't
  // enough there).
  getTokenInfo(tokenId: string): Promise<TokenRegistrationInfo> {
    return nodeFirst(
      () => this.node.getTokenInfo(tokenId),
      () => this.explorer.getTokenInfo(tokenId),
    )
  }

  // Node-first matters more here than almost anywhere else in this file:
  // a heavily-used address's transaction history is exactly the case
  // where the public Explorer API has been observed to time out (503,
  // "Response timed out") — confirmed live against a busy address while
  // building this — while our own node answers the same two-request
  // lookup instantly.
  getOldestAddressTx(address: string): Promise<{ id: string; timestamp: number } | null> {
    return nodeFirst(
      () => this.node.getOldestAddressTx(address),
      () => this.explorer.getOldestAddressTx(address),
    )
  }
}

export const fallbackErgoClient = new FallbackErgoClient()
