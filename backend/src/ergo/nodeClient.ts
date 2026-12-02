import type { TokenBoxHistoryItem, ExplorerTx, ExplorerTxBox, TokenRegistrationInfo } from './explorerClient.js'

export const NODE_URL = process.env.ERGO_NODE_URL ?? 'http://localhost:9053'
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

export interface NodeBoxAsset {
  tokenId: string
  amount: number
}

export interface NodeBox {
  boxId: string
  value: number
  assets: NodeBoxAsset[]
}

export class NodeClient {
  // Per-token registration info, fetched once and cached — the node's box
  // endpoints (unlike the public Explorer API's) don't include decimals on
  // each asset entry, only the raw amount, so this fills that gap without a
  // lookup on every single box. Also backs defi/onchainPool.ts's pool
  // readers, which need a token's declared name (the node knows it
  // directly, no DEX API involved), and routes/tokens.ts's NFT metadata
  // endpoint, which needs `description` too.
  private tokenInfoCache = new Map<string, TokenRegistrationInfo>()

  async getTokenInfo(tokenId: string): Promise<TokenRegistrationInfo> {
    const cached = this.tokenInfoCache.get(tokenId)
    if (cached) return cached
    const res = await fetchWithTimeout(`${NODE_URL}/blockchain/token/byId/${tokenId}`)
    if (!res.ok) throw new Error(`Ergo node ${res.status}`)
    // The node's raw response has id/boxId/emissionAmount/name/decimals/
    // description but, unlike Explorer's equivalent, no `type` field at
    // all — confirmed directly against a known EIP-004 token. Filled in
    // as null rather than guessed.
    const raw = (await res.json()) as Omit<TokenRegistrationInfo, 'type'>
    const info: TokenRegistrationInfo = { ...raw, type: null }
    this.tokenInfoCache.set(tokenId, info)
    return info
  }

  private async getDecimals(tokenId: string): Promise<number> {
    return (await this.getTokenInfo(tokenId)).decimals
  }

  // Every currently-unspent box whose ErgoTree matches this template hash
  // (the contract's "shape" — e.g. every Lithos or Crux ERG/token pool box,
  // whatever pair it trades) — see defi/onchainPool.ts for why this is how
  // we see DEXs with no public price API. Paginates sequentially; pool
  // counts per DEX are small (single/double digits as of 2026-12), so
  // there's no need for the parallel-batch fetching
  // getUnspentHoldersByTokenId uses for much larger per-token box counts.
  async getUnspentBoxesByTemplateHash(templateHash: string, limit = 500): Promise<NodeBox[]> {
    const boxes: NodeBox[] = []
    const pageSize = 100
    for (let offset = 0; boxes.length < limit; offset += pageSize) {
      const res = await fetchWithTimeout(
        `${NODE_URL}/blockchain/box/unspent/byTemplateHash/${templateHash}?offset=${offset}&limit=${pageSize}`,
      )
      if (!res.ok) throw new Error(`Ergo node ${res.status}`)
      const page = (await res.json()) as NodeBox[]
      if (page.length === 0) break
      boxes.push(...page)
      if (page.length < pageSize) break
    }
    return boxes.slice(0, limit)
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
        `${NODE_URL}/blockchain/box/unspent/byTokenId/${tokenId}?offset=${offset}&limit=${limit}`,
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

  // Raw page at an arbitrary offset. NOT oldest-first, despite this
  // function's own contract previously claiming parity with
  // ExplorerClient.getTokenBoxHistoryPage (which genuinely is oldest-
  // first, confirmed directly) — a real bug found investigating several
  // tracked tokens (SigUSD, RSN, and others) going stale for days with no
  // fresh 24h volume detected. Verified directly against the raw node API
  // for two different tokens: offset=0 always lands at the current chain
  // tip (inclusionHeight matching the node's live fullHeight), and
  // offset=total-N lands hundreds of thousands of blocks in the past.
  // The node's default order is newest-first (descending) — the *opposite*
  // of Explorer's. getTokenBoxHistory() below is written around this.
  //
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
    const res = await fetchWithTimeout(`${NODE_URL}/blockchain/box/byTokenId/${tokenId}?offset=${offset}&limit=${limit}`)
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

  // Full (spent + unspent) box history for a token, newest first. Used to
  // be written like ExplorerClient.getTokenBoxHistory below (fetch page 1
  // to learn total, jump to offset=total-limit, reverse) on the assumption
  // the node's ordering matched Explorer's oldest-first default — it
  // doesn't. The node already returns newest-first at offset=0 (see
  // getTokenBoxHistoryPage's comment above for how this was confirmed),
  // so that's just... the answer, directly, no jump or reverse needed.
  // The old code's `offset=total-limit` used to fetch the *oldest* items
  // in the entire history instead — real impact: computeRecentSwaps()
  // (swaps.ts) calls this for every tracked token's "live" 24h volume/
  // price-change/reserves, and got genesis-era data back every time. Some
  // tokens still looked current only because a real trade landed via the
  // ZMQ new-block feed (zmqFeed.ts) more recently than their last correct
  // poll — any token that went quiet for a while lost its 24h volume
  // entirely until this fix.
  async getTokenBoxHistory(tokenId: string, limit = 100): Promise<TokenBoxHistoryItem[]> {
    limit = Math.min(limit, 100)
    const { items } = await this.getTokenBoxHistoryPage(tokenId, 0, limit)
    return items
  }

  // Full transaction detail (inputs/outputs with per-box assets) — same
  // contract as ExplorerClient.getTransaction, used by swaps.ts to inspect
  // a candidate transaction's box deltas for real swap detection.
  async getTransaction(txId: string): Promise<ExplorerTx> {
    const res = await fetchWithTimeout(`${NODE_URL}/blockchain/transaction/byId/${txId}`)
    if (!res.ok) throw new Error(`Ergo node ${res.status}`)
    const tx = (await res.json()) as { id: string; timestamp: number; inputs: ExplorerTxBox[]; outputs: ExplorerTxBox[] }
    return { id: tx.id, timestamp: tx.timestamp, inputs: tx.inputs, outputs: tx.outputs }
  }

  // This address's very first on-chain transaction — same contract as
  // ExplorerClient.getOldestAddressTx, and confirmed live the same way
  // getTokenBoxHistoryPage's own comment above describes: the node's
  // /blockchain/transaction/byAddress is newest-first at offset=0 (just
  // like the token box endpoint), with a `total` alongside, so the oldest
  // tx is the one item at offset = total - 1. Checked directly against a
  // real heavily-used address: offset=0 landed within a day of "now",
  // offset=total-1 landed at height 279706 (mid-2020, plausible early
  // mainnet activity).
  async getOldestAddressTx(address: string): Promise<{ id: string; timestamp: number } | null> {
    const first = await fetchWithTimeout(`${NODE_URL}/blockchain/transaction/byAddress/${address}?offset=0&limit=1`)
    if (!first.ok) throw new Error(`Ergo node ${first.status}`)
    const { total } = (await first.json()) as { total: number }
    if (total === 0) return null

    const last = await fetchWithTimeout(
      `${NODE_URL}/blockchain/transaction/byAddress/${address}?offset=${total - 1}&limit=1`,
    )
    if (!last.ok) throw new Error(`Ergo node ${last.status}`)
    const { items } = (await last.json()) as { items: { id: string; timestamp: number }[] }
    return items[0] ?? null
  }
}
