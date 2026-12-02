import { fallbackErgoClient } from '../ergo/fallbackClient.js'
import type { ExplorerTx } from '../ergo/explorerClient.js'
import { getTrackedTokenIds } from '../db/trackedTokens.js'
import { ensureTrackedTokensSelected } from './tokenSelection.js'
import { recordTrades, getBackfillOffset, setBackfillOffset, getRecentTrades, getPriceErgAtOrBefore } from '../db/trades.js'
import { syncTokenBoxes } from './balanceSync.js'
// Pure detection logic lives in swapDetection.ts, deliberately separate —
// see that file's header comment for why (side-effect-free, safe to
// import from tests; this file's own module-level `void ...Loop()` calls
// below are the opposite: they start real background work on import).
import {
  parseSwap,
  findPoolLegCandidates,
  findTokenTokenSwapCandidate,
  type SwapTrade,
  type ParsedSwap,
} from './swapDetection.js'

export type { SwapTrade } from './swapDetection.js'

function isTrackedToken(tokenId: string): boolean {
  return Object.values(getTrackedTokenIds()).includes(tokenId)
}

const CACHE_TTL_MS = 60_000
const HISTORY_PAGE_SIZE = 100 // API-enforced max, same as getUnspentHoldersByTokenId
const MAX_TRADES = 25
// Higher than before (was 5) — safe to raise now that the common case is
// the local node (sub-10ms per call, no rate limit) rather than the public
// API; the per-call fallback means a node hiccup degrades to slower
// fetches, not a burst of 20 concurrent public-API calls.
const CONCURRENCY = 20

export interface PoolReserves {
  ergAmount: number
  tokenAmount: number
  asOfTimestamp: number
}

// Shared by the live/recent flow and the historical backfill: given a page
// of box-history items, find every real swap among their transactions.
// Real swaps can be a small minority of a token's overall on-chain activity
// (lending, transfers, bots reusing one address all mix into the same box
// history), so every candidate tx in the page gets checked, not just a
// leading slice — for a quiet pair the few genuine swaps can sit anywhere.
async function findSwapsInItems(
  tokenId: string,
  items: { transactionId: string; assets: { tokenId: string; decimals: number }[] }[],
  cap: number,
): Promise<ParsedSwap[]> {
  if (items.length === 0) return []
  const decimals = items[0].assets.find((a) => a.tokenId === tokenId)?.decimals ?? 0
  const candidateTxIds = [...new Set(items.map((i) => i.transactionId))]

  const parsed: ParsedSwap[] = []
  for (let i = 0; i < candidateTxIds.length && parsed.length < cap; i += CONCURRENCY) {
    const batch = candidateTxIds.slice(i, i + CONCURRENCY)
    const txs = await Promise.all(batch.map((txId) => fallbackErgoClient.getTransaction(txId)))
    for (const tx of txs) {
      if (!tx) continue
      const swap = parseSwap(tx, tokenId, decimals) ?? (await tryParseTokenTokenSwap(tx, tokenId, decimals))
      if (swap) parsed.push(swap)
    }
  }
  return parsed
}

// Token/token counterpart to parseSwap (swapDetection.ts) — tried only
// when the ERG-only path finds nothing, since every existing ERG trade
// must keep parsing exactly as before (see findPoolLegCandidates' widened
// bound only applying to this path's own call). Resolves the two pieces
// findTokenTokenSwapCandidate couldn't (it stays synchronous/pure, DB-
// and network-free): the quote token's own decimals, and its real ERG
// price as of (at or before) this trade's timestamp — triangulating
// amountErg = quoteAmount * quotePriceErg. Either missing means this
// quote token has no usable price history yet (not tracked, or not
// traded before this moment) — returns null rather than falling back to
// a current/live price for what may be an old, backfilled trade.
async function tryParseTokenTokenSwap(tx: ExplorerTx, tokenId: string, decimals: number): Promise<ParsedSwap | null> {
  const candidates = findPoolLegCandidates(tx, tokenId, 2, 3)
  for (const poolAddress of candidates) {
    const candidate = findTokenTokenSwapCandidate(tx, tokenId, poolAddress, candidates)
    if (!candidate) continue

    const quoteDecimals = await fallbackErgoClient.getDecimals(candidate.quoteTokenId).catch(() => null)
    if (quoteDecimals == null) continue
    const quotePriceErg = getPriceErgAtOrBefore(candidate.quoteTokenId, tx.timestamp)
    if (quotePriceErg == null) continue

    const amountToken = candidate.rawAmountToken / 10 ** decimals
    const amountErg = (candidate.rawAmountQuote / 10 ** quoteDecimals) * quotePriceErg
    if (!(amountToken > 0) || !(amountErg > 0)) continue

    return {
      trade: {
        txId: tx.id,
        timestamp: tx.timestamp,
        type: candidate.type,
        priceErg: amountErg / amountToken,
        amountToken,
        amountErg,
        wallet: candidate.wallet,
        quoteTokenId: candidate.quoteTokenId,
      },
      // Deliberately omitted — see ParsedSwap's own comment: this pool's
      // box.value isn't ERG liquidity for a token/token pair.
    }
  }
  return null
}

interface SwapsResult {
  trades: SwapTrade[]
  reserves: PoolReserves | null
}

async function computeRecentSwaps(tokenId: string): Promise<SwapsResult> {
  const items = await fallbackErgoClient.getTokenBoxHistory(tokenId, HISTORY_PAGE_SIZE)
  if (items.length === 0) return { trades: [], reserves: null }

  const parsed = await findSwapsInItems(tokenId, items, MAX_TRADES)
  parsed.sort((a, b) => b.trade.timestamp - a.trade.timestamp)

  // The pool's current reserves are a byproduct of whichever swap we found
  // most recently — its post-trade box state is the pool's state right now
  // (until the next swap). No extra request needed. Specifically the
  // newest trade that actually HAS real ERG reserves attached, not just
  // parsed[0] — a token/token trade (tryParseTokenTokenSwap) never sets
  // poolErgAfter/poolTokenAfter (see ParsedSwap's own comment for why),
  // so if the single newest trade happened to be one of those, reserves
  // fall back to the next-newest ERG-observed trade instead of reporting
  // a pool's non-ERG box value as if it were ERG liquidity.
  const newestWithReserves = parsed.find((p) => p.poolErgAfter != null && p.poolTokenAfter != null)
  const reserves: PoolReserves | null = newestWithReserves
    ? {
        ergAmount: newestWithReserves.poolErgAfter! / 1_000_000_000,
        tokenAmount: newestWithReserves.poolTokenAfter!,
        asOfTimestamp: newestWithReserves.trade.timestamp,
      }
    : null

  return { trades: parsed.slice(0, MAX_TRADES).map((p) => p.trade), reserves }
}

// Walks back through a token's box history, running the exact same
// detection logic (findSwapsInItems) against older and older pages and
// persisting whatever real trades turn up — this is what gives tracked
// tokens a full-history chart/period-change baseline instead of only
// "whatever traded since this backend last restarted." Bounded to at most
// `maxPages` per call rather than running all the way to genesis in one
// go — with potentially 180+ tracked tokens now (see tokenSelection.ts),
// letting one token's backfill run to completion before another one even
// starts would starve whichever tokens sort later, and there's no reason
// to accept that now that page fetches are fast (local node, not the
// public API — see ergo/fallbackClient.ts). Returns whether genesis was
// reached this call, so the caller knows whether to keep scheduling it.
//
// Progress (the box-history offset reached) is persisted after every page,
// not just trades found — the dev server restarts often during active
// work, and without this a restart would silently redo everything already
// crawled instead of resuming.
async function backfillTrades(tokenId: string, maxPages: number): Promise<boolean> {
  const { total } = await fallbackErgoClient.getTokenBoxHistoryPage(tokenId, 0, 1)
  if (total === 0) return true // nothing to backfill — trivially "done"

  const resumeFrom = getBackfillOffset(tokenId)
  let offset = resumeFrom ?? Math.max(total - HISTORY_PAGE_SIZE, 0) // where the live/recent flow already covers

  for (let pagesWalked = 0; offset > 0 && pagesWalked < maxPages; pagesWalked++) {
    const nextOffset = Math.max(offset - HISTORY_PAGE_SIZE, 0)
    const { items } = await fallbackErgoClient.getTokenBoxHistoryPage(tokenId, nextOffset, offset - nextOffset)
    offset = nextOffset

    if (items.length > 0) {
      const parsed = await findSwapsInItems(tokenId, items, Infinity)
      if (parsed.length > 0) recordTrades(tokenId, parsed.map((p) => p.trade))
    }
    setBackfillOffset(tokenId, offset)
  }

  return offset === 0
}

// Deepens every tracked token's real trade history, one bounded chunk per
// token per cycle (round-robin, not one token to completion before the
// next) — with 180+ tokens now instead of 5, this is what keeps every
// token's chart progressively filling in together instead of the first
// few in iteration order finishing while later ones never even start.
// Tokens already fully backfilled are skipped with a cheap local DB read
// (no network round trip), so a cycle's cost scales with tokens still in
// progress, not the full growing tracked-token count.
//
// A token whose backfillTrades() throws (a transient network blip) used to
// just sit at whatever offset it had reached until the next full process
// restart, silently, with no retry — found the hard way (3 of 5 tokens
// stalled mid-crawl once). This loops forever instead: short retry delay
// while any token still has work left, a longer idle delay once everything
// is caught up (just rechecking for newly-tracked tokens — the set is
// re-read at the top of every cycle, see db/trackedTokens.ts, so a token
// added later gets picked up here without a restart).
const PAGES_PER_TOKEN_PER_CYCLE = 2000
const BACKFILL_RETRY_DELAY_MS = 10 * 60 * 1000
const BACKFILL_IDLE_RECHECK_DELAY_MS = 30 * 60 * 1000

async function backfillTrackedTokensLoop(): Promise<void> {
  await ensureTrackedTokensSelected()
  for (;;) {
    const trackedIds = Object.values(getTrackedTokenIds())
    let anyStillWorking = false

    for (const tokenId of trackedIds) {
      if (getBackfillOffset(tokenId) === 0) continue // already reached genesis
      try {
        const reachedGenesis = await backfillTrades(tokenId, PAGES_PER_TOKEN_PER_CYCLE)
        if (!reachedGenesis) anyStillWorking = true
      } catch {
        anyStillWorking = true // transient failure — retry next cycle
      }
    }

    await new Promise((resolve) =>
      setTimeout(resolve, anyStillWorking ? BACKFILL_RETRY_DELAY_MS : BACKFILL_IDLE_RECHECK_DELAY_MS),
    )
  }
}

void backfillTrackedTokensLoop()

// Same non-blocking, per-token cache pattern as tokenStats.ts: a fresh feed
// means fetching up to one page's worth of full transactions from a public
// API with multi-second latency, so callers get whatever's cached (possibly
// empty on the very first request for a token) while a refresh runs in the
// background.
const cache = new Map<string, { data: SwapsResult; ts: number }>()
const inFlight = new Map<string, Promise<SwapsResult>>()

function startComputing(tokenId: string): Promise<SwapsResult> {
  let promise = inFlight.get(tokenId)
  if (!promise) {
    promise = computeRecentSwaps(tokenId).finally(() => inFlight.delete(tokenId))
    inFlight.set(tokenId, promise)
    promise
      .then((data) => {
        cache.set(tokenId, { data, ts: Date.now() })
        // Only tracked tokens get persisted — this feed is polled for any
        // token a visitor looks at, and we don't want an unbounded ledger
        // of every one of Spectrum's ~179 markets, only the ones we
        // actually compute period-change/OHLC from.
        if (isTrackedToken(tokenId)) {
          if (data.trades.length > 0) recordTrades(tokenId, data.trades)
          // Fallback path for when the ZMQ feed (zmqFeed.ts) isn't running
          // — same incremental balance sync, just triggered by the regular
          // poll instead of a block-arrival push.
          syncTokenBoxes(tokenId).catch(() => {})
        }
      })
      .catch(() => {})
  }
  return promise
}

export function getRecentSwaps(tokenId: string): SwapTrade[] {
  const cached = cache.get(tokenId)
  if (!cached || Date.now() - cached.ts >= CACHE_TTL_MS) startComputing(tokenId)
  // Tracked tokens have their full history backfilled into the ledger
  // regardless (see backfillTrackedTokensLoop) — read that directly rather
  // than the live scan's own cache, which only covers whatever real trade
  // happened to land inside the newest ~100 box-history entries. See
  // db/trades.ts's getRecentTrades for why that window isn't reliable.
  if (isTrackedToken(tokenId)) return getRecentTrades(tokenId, MAX_TRADES)
  return cached?.data.trades ?? []
}

export function getPoolReserves(tokenId: string): PoolReserves | null {
  const cached = cache.get(tokenId)
  if (!cached || Date.now() - cached.ts >= CACHE_TTL_MS) startComputing(tokenId)
  return cached?.data.reserves ?? null
}

// Forces a recompute now instead of waiting out CACHE_TTL_MS — used by the
// ZMQ feed (zmqFeed.ts) to react to a new confirmed block immediately
// rather than on the next poll.
export function refreshSwaps(tokenId: string): Promise<SwapsResult> {
  return startComputing(tokenId)
}
