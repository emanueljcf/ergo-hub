import type { TokenBoxHistoryItem, ExplorerTx, ExplorerTxBox } from './explorerClient.js'

const BASE_URL = process.env.ERGO_NODE_URL ?? 'http://localhost:9053'
const REQUEST_TIMEOUT_MS = 10_000 // our own machine — should never need anywhere near this

// Reads directly from our own Ergo node's /blockchain/* routes, enabled by
// `extraIndex = true` in ~/ergo-node/ergo.conf (see project memory) and
// only usable once that one-time reindex finishes (GET
// /blockchain/indexedHeight == fullHeight). Same data the public Explorer
// API serves, same underlying box-index design, but local: no rate limits,
// no shared-infrastructure degradation (see explorerClient.ts's
// REQUEST_TIMEOUT_MS comment for the outage that motivated this), and one
// less dependency on a service we don't control. balanceSync.ts prefers
// this and falls back to ExplorerClient on any failure — the node being
// unreachable or its index somehow behind shouldn't take the whole
// holders/circulating-supply pipeline down with it.
function fetchWithTimeout(url: string): Promise<Response> {
  return fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
}

export class NodeClient {
  // Per-token decimals, fetched once and cached — the node's box endpoints
  // (unlike the public Explorer API's) don't include decimals on each
  // asset entry, only the raw amount, so this fills that gap without a
  // decimals lookup on every single box.
  private decimalsCache = new Map<string, number>()

  private async getDecimals(tokenId: string): Promise<number> {
    const cached = this.decimalsCache.get(tokenId)
    if (cached != null) return cached
    const res = await fetchWithTimeout(`${BASE_URL}/blockchain/token/byId/${tokenId}`)
    if (!res.ok) throw new Error(`Ergo node ${res.status}`)
    const info = (await res.json()) as { decimals: number }
    this.decimalsCache.set(tokenId, info.decimals)
    return info.decimals
  }

  // Every currently-unspent box holding this token — same contract as
  // ExplorerClient.getUnspentHoldersByTokenId. Unlike that endpoint, the
  // node's /blockchain/box/unspent/byTokenId returns a plain array with no
  // `total`, so pagination can't fan out a known page count up front —
  // instead it fetches BATCH_SIZE pages at a time and keeps going only if
  // every page in the batch came back full (a short page proves that's the
  // last one; a full page doesn't prove there's a next one, so the batch
  // after a full page can end up fetching one page past the real end —
  // harmless, just discarded). No rate-limit concern fetching our own
  // node, so this batch is sized for throughput, not politeness — measured
  // ~34s sequential for a token with ~7,000 unspent boxes (70 pages),
  // which is fine for a one-time bootstrap but slow enough to be worth
  // shortening for a token with far more holders.
  async getUnspentHoldersByTokenId(
    tokenId: string,
  ): Promise<{ boxId: string; address: string; amount: number; decimals: number }[]> {
    const limit = 100
    const BATCH_SIZE = 8
    const decimals = await this.getDecimals(tokenId)
    const results: { boxId: string; address: string; amount: number; decimals: number }[] = []

    const fetchPage = async (offset: number) => {
      const res = await fetchWithTimeout(
        `${BASE_URL}/blockchain/box/unspent/byTokenId/${tokenId}?offset=${offset}&limit=${limit}`,
      )
      if (!res.ok) throw new Error(`Ergo node ${res.status}`)
      return (await res.json()) as { boxId: string; address: string; assets: { tokenId: string; amount: number }[] }[]
    }

    for (let batchStart = 0; ; batchStart += BATCH_SIZE * limit) {
      const offsets = Array.from({ length: BATCH_SIZE }, (_, i) => batchStart + i * limit)
      const pages = await Promise.all(offsets.map(fetchPage))

      let hitShortPage = false
      for (const page of pages) {
        for (const box of page) {
          const asset = box.assets.find((a) => a.tokenId === tokenId)
          if (asset) results.push({ boxId: box.boxId, address: box.address, amount: asset.amount, decimals })
        }
        if (page.length < limit) hitShortPage = true
      }

      if (hitShortPage) break
    }

    return results
  }

  // Raw page at an arbitrary offset, oldest-first — same contract as
  // ExplorerClient.getTokenBoxHistoryPage, used by swaps.ts's genesis
  // backfill to walk arbitrarily far back through a token's full history.
  // Every asset entry gets tagged with *this* token's decimals, even other
  // tokens that happen to share the same box — fine because every caller
  // only ever looks up the entry matching `tokenId` itself and ignores the
  // rest, but worth knowing if this return value is ever read more
  // generally later.
  async getTokenBoxHistoryPage(
    tokenId: string,
    offset: number,
    limit = 100,
  ): Promise<{ items: TokenBoxHistoryItem[]; total: number }> {
    limit = Math.min(limit, 100)
    const decimals = await this.getDecimals(tokenId)
    const res = await fetchWithTimeout(`${BASE_URL}/blockchain/box/byTokenId/${tokenId}?offset=${offset}&limit=${limit}`)
    if (!res.ok) throw new Error(`Ergo node ${res.status}`)
    const page = (await res.json()) as {
      items: {
        boxId: string
        address: string
        transactionId: string
        spentTransactionId: string | null
        assets: { tokenId: string; amount: number }[]
      }[]
      total: number
    }
    return {
      total: page.total,
      items: page.items.map((item) => ({
        boxId: item.boxId,
        address: item.address,
        transactionId: item.transactionId,
        spentTransactionId: item.spentTransactionId,
        assets: item.assets.map((a) => ({ tokenId: a.tokenId, amount: a.amount, decimals })),
      })),
    }
  }

  // Full (spent + unspent) box history for a token, newest first — same
  // contract as ExplorerClient.getTokenBoxHistory: fetch page 1 to learn
  // total, jump to the end, reverse (the node's box index is the same
  // underlying design as Explorer's, and empirically returns oldest-first
  // the same way).
  async getTokenBoxHistory(tokenId: string, limit = 100): Promise<TokenBoxHistoryItem[]> {
    limit = Math.min(limit, 100)
    const first = await this.getTokenBoxHistoryPage(tokenId, 0, limit)
    if (first.total === 0) return []

    const offset = Math.max(first.total - limit, 0)
    const page = offset === 0 ? first : await this.getTokenBoxHistoryPage(tokenId, offset, limit)
    return page.items.reverse()
  }

  // Full transaction detail (inputs/outputs with per-box assets) — same
  // contract as ExplorerClient.getTransaction, used by swaps.ts to inspect
  // a candidate transaction's box deltas for real swap detection.
  async getTransaction(txId: string): Promise<ExplorerTx> {
    const res = await fetchWithTimeout(`${BASE_URL}/blockchain/transaction/byId/${txId}`)
    if (!res.ok) throw new Error(`Ergo node ${res.status}`)
    const tx = (await res.json()) as { id: string; timestamp: number; inputs: ExplorerTxBox[]; outputs: ExplorerTxBox[] }
    return { id: tx.id, timestamp: tx.timestamp, inputs: tx.inputs, outputs: tx.outputs }
  }
}
