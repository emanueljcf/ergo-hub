// Primary: the official public Explorer. Fallback: the Mew Finance chain
// gateway (Explorer-API compatible, what ergexplorer.com uses). The gateway
// was tried as primary on 2026-12-04: faster on heavy reads, but it
// answered a steady share of our requests with 403 Forbidden, so it only
// covers the official API's outages (it has had 503s and 30s stalls).
export const EXPLORER_URL = process.env.ERGO_EXPLORER_URL ?? 'https://api.ergoplatform.com'
export const EXPLORER_FALLBACK_URL = process.env.ERGO_EXPLORER_FALLBACK_URL ?? 'https://chain.mewfinance.com/explorer'

// Every Explorer read in the backend builds its URL from EXPLORER_URL
// (about 30 places, plus Rosen's fee library). Rather than thread a client
// through all of them, fetch() itself retries a failed primary request on
// the fallback: on a network error, a timeout, or any error status but 400. The primary
// gets at most PRIMARY_TIMEOUT_MS so the fallback still has time; after
// BREAKER_FAILURES failures in a row it is skipped for BREAKER_MS.
const PRIMARY_TIMEOUT_MS = 30_000
const BREAKER_FAILURES = 5
const BREAKER_MS = 2 * 60_000
// Paths sent straight to the fallback (none while the official API is
// primary).
const NOT_ON_PRIMARY: RegExp[] = []
let primaryFailures = 0
let primarySkippedUntil = 0
let lastFailure = ''

if (EXPLORER_URL !== EXPLORER_FALLBACK_URL && !(globalThis as { __explorerFallback?: boolean }).__explorerFallback) {
  ;(globalThis as { __explorerFallback?: boolean }).__explorerFallback = true
  const plainFetch = globalThis.fetch.bind(globalThis)
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (!url.startsWith(EXPLORER_URL) || (init?.method && init.method !== 'GET')) return plainFetch(input, init)
    const fallbackUrl = EXPLORER_FALLBACK_URL + url.slice(EXPLORER_URL.length)
    const callerSignal = init?.signal ?? undefined
    const path = url.slice(EXPLORER_URL.length)
    // The gateway refuses some requests from this server outright (403 to
    // Node's fetch, seen 2026-12-05), so a fallback error is retried once on
    // the official API: its outages are mostly seconds-long 503/520s.
    const viaFallback = async (): Promise<Response> => {
      try {
        const res = await plainFetch(fallbackUrl, { ...init, signal: AbortSignal.timeout(30_000) })
        if (res.ok || res.status === 400) return res
        void res.body?.cancel()
      } catch (err) {
        if (callerSignal?.aborted) throw err
      }
      await new Promise((r) => setTimeout(r, 500))
      return plainFetch(url, { ...init, signal: AbortSignal.timeout(30_000) })
    }
    if (Date.now() < primarySkippedUntil || NOT_ON_PRIMARY.some((r) => r.test(path))) return viaFallback()
    try {
      const signal = callerSignal ? AbortSignal.any([callerSignal, AbortSignal.timeout(PRIMARY_TIMEOUT_MS)]) : AbortSignal.timeout(PRIMARY_TIMEOUT_MS)
      const res = await plainFetch(url, { ...init, signal })
      // Only a malformed request (400) is final; any other refusal (403 is
      // the gateway's answer to some address reads, 2026-12-04), "not
      // found", rate limit or server error is retried on the fallback.
      if (res.ok || res.status === 400) {
        primaryFailures = 0
        return res
      }
      lastFailure = `HTTP ${res.status} on ${url.slice(EXPLORER_URL.length, EXPLORER_URL.length + 60)}`
      void res.body?.cancel()
    } catch (err) {
      if (callerSignal?.aborted) throw err
      lastFailure = `${(err as Error).name}: ${(err as Error).message.slice(0, 80)} on ${url.slice(EXPLORER_URL.length, EXPLORER_URL.length + 60)}`
    }
    // A 404 may just mean "not found" (or not served there): retried on the
    // fallback, but it doesn't count against the gateway.
    if (!lastFailure.startsWith('HTTP 404') && ++primaryFailures >= BREAKER_FAILURES) {
      primarySkippedUntil = Date.now() + BREAKER_MS
      primaryFailures = 0
      console.warn(`[explorer] ${EXPLORER_URL} failing (last: ${lastFailure}); using ${EXPLORER_FALLBACK_URL} for ${BREAKER_MS / 60_000} min`)
    }
    // The caller's own timeout may be nearly spent by now; give the
    // fallback a fresh 30s unless the caller cancelled outright.
    return viaFallback()
  }
}
const REQUEST_TIMEOUT_MS = 30_000

// Plain fetch() has no timeout — a stuck/degraded connection to the public
// API hangs the caller forever instead of failing fast and letting normal
// retry logic (per-token try/catch loops throughout prices/) take over.
// Found the hard way: tokenSelection.ts's holder-count fan-out against
// /boxes/unspent/byTokenId stalled indefinitely when that endpoint started
// timing out under load, with no way to recover short of a process
// restart.
function fetchWithTimeout(url: string): Promise<Response> {
  return fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
}

export interface ExplorerToken {
  tokenId: string
  amount: number
  decimals: number
  name: string | null
  tokenType?: string
}

export interface AddressBalance {
  nanoErgs: number
  tokens: ExplorerToken[]
}

// EIP-004 token registration data, set once at mint time and immutable
// afterward — the box that issued the token, its declared total supply
// (raw units), and the name/description/decimals its minter registered.
export interface TokenRegistrationInfo {
  id: string
  boxId: string
  emissionAmount: number
  name: string | null
  description: string | null
  type: string | null
  decimals: number
}

export interface ExplorerTxBox {
  address: string
  value: number
  assets: { tokenId: string; amount: number }[]
}

export interface ExplorerTx {
  id: string
  timestamp: number
  inputs: ExplorerTxBox[]
  outputs: ExplorerTxBox[]
}

export interface TokenBoxHistoryItem {
  boxId: string
  address: string
  transactionId: string
  spentTransactionId: string | null
  assets: { tokenId: string; amount: number; decimals: number }[]
}

export interface AddressTxSummary {
  id: string
  timestamp: number
  numConfirmations: number
}

export class ExplorerClient {
  async getAddressBalance(address: string): Promise<AddressBalance> {
    const res = await fetchWithTimeout(`${EXPLORER_URL}/api/v1/addresses/${address}/balance/confirmed`)
    if (!res.ok) throw new Error(`Explorer API ${res.status}`)
    return res.json() as Promise<AddressBalance>
  }

  // Raw page at an arbitrary offset, oldest-first exactly as the API
  // returns it (see note below on why that's the only order available).
  // `total` is returned alongside so callers can walk further back
  // (backfill) without an extra round trip to re-learn it.
  async getTokenBoxHistoryPage(
    tokenId: string,
    offset: number,
    limit = 100,
  ): Promise<{ items: TokenBoxHistoryItem[]; total: number }> {
    limit = Math.min(limit, 100) // API-enforced max
    const res = await fetchWithTimeout(`${EXPLORER_URL}/api/v1/boxes/byTokenId/${tokenId}?limit=${limit}&offset=${offset}`)
    if (!res.ok) throw new Error(`Explorer API ${res.status}`)
    return res.json() as Promise<{ items: TokenBoxHistoryItem[]; total: number }>
  }

  // Full (spent + unspent) box history for a token, newest first — used to
  // gather candidate transaction ids that might be AMM swaps.
  //
  // This endpoint silently ignores sortBy/sortDirection (confirmed
  // empirically — passing them returns the exact same order as passing
  // nothing) and always returns oldest-first by insertion order. The only
  // way to reach the newest items is to page to the end: fetch page 1 to
  // learn `total`, then re-fetch at offset = total - limit and reverse.
  async getTokenBoxHistory(tokenId: string, limit = 100): Promise<TokenBoxHistoryItem[]> {
    limit = Math.min(limit, 100) // API-enforced max
    const { total } = await this.getTokenBoxHistoryPage(tokenId, 0, 1)
    if (total === 0) return []

    const offset = Math.max(total - limit, 0)
    const page = await this.getTokenBoxHistoryPage(tokenId, offset, limit)
    return page.items.reverse()
  }

  async getTransaction(txId: string): Promise<ExplorerTx> {
    const res = await fetchWithTimeout(`${EXPLORER_URL}/api/v1/transactions/${txId}`)
    if (!res.ok) throw new Error(`Explorer API ${res.status}`)
    return res.json() as Promise<ExplorerTx>
  }

  async getAddressTransactions(address: string, limit = 15): Promise<AddressTxSummary[]> {
    const res = await fetchWithTimeout(`${EXPLORER_URL}/api/v1/addresses/${address}/transactions?limit=${limit}`)
    if (!res.ok) throw new Error(`Explorer API ${res.status}`)
    // Explorer's real response items are full transactions (every
    // input/output, scripts included) — the `as` cast below used to claim
    // this already matched AddressTxSummary's 3 fields, which was never
    // true; it silently forwarded the whole raw transaction all the way
    // out through routes/portfolio.ts's response. Found while adding real
    // trade detail there (2026-12-02) and seeing a multi-KB payload where
    // a few bytes were expected. Trimmed explicitly now.
    const data = (await res.json()) as { items: AddressTxSummary[] }
    return data.items.map((item) => ({ id: item.id, timestamp: item.timestamp, numConfirmations: item.numConfirmations }))
  }

  // This address's very first on-chain transaction — "wallet age", not
  // affected by later UTXO consolidation the way "oldest unspent box"
  // would be (a consolidation just spends old boxes into a new one dated
  // today; it can't erase that this address transacted back on day one).
  // Same trick as getTokenBoxHistory below: this endpoint returns newest-
  // first with no way to ask for the opposite order directly, so page 1
  // (limit=1) is fetched only to learn `total`, then the real answer is
  // the single item at the far end, offset = total - 1.
  async getOldestAddressTx(address: string): Promise<{ id: string; timestamp: number } | null> {
    const first = await fetchWithTimeout(`${EXPLORER_URL}/api/v1/addresses/${address}/transactions?limit=1&offset=0`)
    if (!first.ok) throw new Error(`Explorer API ${first.status}`)
    const { total } = (await first.json()) as { total: number }
    if (total === 0) return null

    const last = await fetchWithTimeout(
      `${EXPLORER_URL}/api/v1/addresses/${address}/transactions?limit=1&offset=${total - 1}`,
    )
    if (!last.ok) throw new Error(`Explorer API ${last.status}`)
    const { items } = (await last.json()) as { items: { id: string; timestamp: number }[] }
    return items[0] ?? null
  }

  async getTokenInfo(tokenId: string): Promise<TokenRegistrationInfo> {
    const res = await fetchWithTimeout(`${EXPLORER_URL}/api/v1/tokens/${tokenId}`)
    if (!res.ok) throw new Error(`Explorer API ${res.status}`)
    return res.json() as Promise<TokenRegistrationInfo>
  }

  // Every currently-unspent box holding this token. Paginated — used to
  // bootstrap the local token_boxes index (see db/tokenBoxes.ts and
  // prices/balanceSync.ts), which is what actually answers "circulating
  // supply"/"holders" afterward, so this only needs to run once per token
  // rather than on every stats refresh.
  async getUnspentHoldersByTokenId(
    tokenId: string,
  ): Promise<{ boxId: string; address: string; amount: number; decimals: number }[]> {
    const limit = 100 // API-enforced max
    const CONCURRENCY = 3

    type Page = {
      items: { boxId: string; address: string; assets: { tokenId: string; amount: number; decimals: number }[] }[]
      total: number
    }
    const fetchPage = async (offset: number): Promise<Page> => {
      const res = await fetchWithTimeout(`${EXPLORER_URL}/api/v1/boxes/unspent/byTokenId/${tokenId}?limit=${limit}&offset=${offset}`)
      if (!res.ok) throw new Error(`Explorer API ${res.status}`)
      return res.json() as Promise<Page>
    }

    // Public API has noticeable per-request latency (~2-3s) — for a token
    // with thousands of holder boxes, paging sequentially can take the
    // better part of a minute. Fetch the first page to learn the total,
    // then fan the rest out a few at a time.
    const first = await fetchPage(0)
    const pageCount = Math.ceil(first.total / limit)
    const offsets = Array.from({ length: Math.max(pageCount - 1, 0) }, (_, i) => (i + 1) * limit)

    const pages: Page[] = [first]
    for (let i = 0; i < offsets.length; i += CONCURRENCY) {
      const batch = await Promise.all(offsets.slice(i, i + CONCURRENCY).map(fetchPage))
      pages.push(...batch)
    }

    const results: { boxId: string; address: string; amount: number; decimals: number }[] = []
    for (const page of pages) {
      for (const box of page.items) {
        const asset = box.assets.find((a) => a.tokenId === tokenId)
        if (asset) results.push({ boxId: box.boxId, address: box.address, amount: asset.amount, decimals: asset.decimals })
      }
    }

    return results
  }
}
