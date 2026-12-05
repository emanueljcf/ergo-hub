import { ExplorerClient, type TokenBoxHistoryItem, type ExplorerTx, type TokenRegistrationInfo } from './explorerClient.js'
import { NodeClient } from './nodeClient.js'
import { getNodeHealth, MAX_LAG_BLOCKS } from './nodeHealth.js'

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
// a year-old state served as current, with no error. A lagging index, a
// syncing or stalled chain and an unreachable node are all treated the
// same: read from the public Explorer instead. The state itself is decided
// in nodeHealth.ts (which also backs /api/status).
export const MAX_INDEX_LAG_BLOCKS = MAX_LAG_BLOCKS

export function isIndexCaughtUp(h: { indexedHeight: number; fullHeight: number }): boolean {
  return h.fullHeight > 0 && h.fullHeight - h.indexedHeight <= MAX_INDEX_LAG_BLOCKS
}

let lastHealthy: boolean | null = null

// Exported for the block-level readers (poolHashrate, nodeStats) that
// talk to the node's /blocks and /info routes directly rather than
// through this client.
export async function nodeIndexHealthy(): Promise<boolean> {
  const ok = (await getNodeHealth()).state === 'ok'
  if (lastHealthy !== null && lastHealthy !== ok) {
    console.warn(`[node] ${ok ? 'caught up — back to node-first' : 'not usable — using public Explorer'}`)
  }
  lastHealthy = ok
  return ok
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

export async function nodeFirst<T>(fromNode: () => Promise<T>, fromExplorer: () => Promise<T>): Promise<T> {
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
