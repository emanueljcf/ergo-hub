import { db } from './database.js'
import type { SwapTrade } from '../prices/swaps.js'

interface TradeRow {
  tx_id: string
  timestamp: number
  type: string
  price_erg: number
  amount_token: number
  amount_erg: number
  wallet: string
  quote_token_id: string | null
}

const insertStmt = db.prepare(
  `INSERT OR IGNORE INTO trades (token_id, tx_id, timestamp, type, price_erg, amount_token, amount_erg, wallet, quote_token_id)
   VALUES (@tokenId, @txId, @timestamp, @type, @priceErg, @amountToken, @amountErg, @wallet, @quoteTokenId)`,
)

const sinceStmt = db.prepare<{ tokenId: string; since: number }, TradeRow>(
  `SELECT tx_id, timestamp, type, price_erg, amount_token, amount_erg, wallet, quote_token_id FROM trades
   WHERE token_id = @tokenId AND timestamp >= @since ORDER BY timestamp ASC`,
)

const recentStmt = db.prepare<{ tokenId: string; limit: number }, TradeRow>(
  `SELECT tx_id, timestamp, type, price_erg, amount_token, amount_erg, wallet, quote_token_id FROM trades
   WHERE token_id = @tokenId ORDER BY timestamp DESC LIMIT @limit`,
)

// Bumped on every write for a token, so derived per-token data (see
// prices/history.ts's loadCleanedTrades) can be cached until it changes.
// recordTrades is the only writer of this table.
const tradeRevisions = new Map<string, number>()

export function getTradeRevision(tokenId: string): number {
  return tradeRevisions.get(tokenId) ?? 0
}

export function recordTrades(tokenId: string, trades: SwapTrade[]): void {
  const insertMany = db.transaction((rows: SwapTrade[]) => {
    for (const t of rows) {
      insertStmt.run({
        tokenId,
        txId: t.txId,
        timestamp: t.timestamp,
        type: t.type,
        priceErg: t.priceErg,
        amountToken: t.amountToken,
        amountErg: t.amountErg,
        wallet: t.wallet,
        quoteTokenId: t.quoteTokenId ?? null,
      })
    }
  })
  insertMany(trades)
  if (trades.length > 0) tradeRevisions.set(tokenId, getTradeRevision(tokenId) + 1)
}

export function getTradesSince(tokenId: string, sinceMs: number): TradeRow[] {
  return sinceStmt.all({ tokenId, since: sinceMs })
}

const priceAtOrBeforeStmt = db.prepare<{ tokenId: string; atOrBefore: number }, { price_erg: number }>(
  `SELECT price_erg FROM trades
   WHERE token_id = @tokenId AND timestamp <= @atOrBefore ORDER BY timestamp DESC LIMIT 1`,
)

// A tracked token's own real ERG price at (or, failing that, just before)
// a given moment — not its current price. Powers token/token swap
// triangulation (see swapDetection.ts's findTokenTokenSwapCandidate and
// swaps.ts's tryParseTokenTokenSwap): a trade's quote-side token needs
// the price IT traded at historically, not today's, or a backfilled
// candle for an old trade would silently use a price from the wrong
// time. Null, never a guess, when this token has no trade at or before
// that moment yet (not tracked, or its own history hasn't reached that
// far back) — served by the same (token_id, timestamp) index as
// getRecentTrades/getTradesSince.
export function getPriceErgAtOrBefore(tokenId: string, atOrBeforeMs: number): number | null {
  const row = priceAtOrBeforeStmt.get({ tokenId, atOrBefore: atOrBeforeMs })
  return row ? row.price_erg : null
}

// Most recent trades straight from the ledger — the real fix for a bug
// found live on LIT (2026-12-02): computeRecentSwaps() (swaps.ts) only
// scans the newest ~100 box-history entries for the traded token, which
// works for a quiet token but goes silently empty for one with heavy
// unrelated on-chain traffic (LIT alone had 134k+ box appearances; its
// one real trade from ~50 minutes earlier was already outside that
// window). The full backfill (backfillTrades) already walks this token's
// entire history into this same table regardless, so for any tracked
// token the ledger itself is both complete and current — no reason for
// "recent trades" to depend on that narrow live scan at all.
export function getRecentTrades(tokenId: string, limit: number): SwapTrade[] {
  return recentStmt.all({ tokenId, limit }).map((r) => ({
    txId: r.tx_id,
    timestamp: r.timestamp,
    type: r.type as SwapTrade['type'],
    priceErg: r.price_erg,
    amountToken: r.amount_token,
    amountErg: r.amount_erg,
    wallet: r.wallet,
    quoteTokenId: r.quote_token_id ?? undefined,
  }))
}

export interface WalletTrade {
  txId: string
  tokenId: string
  symbol: string
  timestamp: number
  type: 'buy' | 'sell'
  priceErg: number
  amountToken: number
  amountErg: number
  quoteTokenId?: string
}

interface WalletTradeRow {
  tx_id: string
  token_id: string
  symbol: string
  timestamp: number
  type: string
  price_erg: number
  amount_token: number
  amount_erg: number
  quote_token_id: string | null
}

// Joined with tracked_tokens for the symbol, not left to the caller to
// resolve per row — this is what lets a wallet's trade history show "0.05
// ERG -> LIT" with a working token link, same detail level TokenDetail's
// own trade feed already has, instead of a bare txId.
const byWalletStmt = db.prepare<{ wallet: string; limit: number }, WalletTradeRow>(
  `SELECT t.tx_id, t.token_id, tt.symbol, t.timestamp, t.type, t.price_erg, t.amount_token, t.amount_erg, t.quote_token_id
   FROM trades t JOIN tracked_tokens tt ON tt.token_id = t.token_id
   WHERE t.wallet = @wallet ORDER BY t.timestamp DESC LIMIT @limit`,
)

export function getTradesByWallet(wallet: string, limit: number): WalletTrade[] {
  return byWalletStmt.all({ wallet, limit }).map((r) => ({
    txId: r.tx_id,
    tokenId: r.token_id,
    symbol: r.symbol,
    timestamp: r.timestamp,
    type: r.type as WalletTrade['type'],
    priceErg: r.price_erg,
    amountToken: r.amount_token,
    amountErg: r.amount_erg,
    quoteTokenId: r.quote_token_id ?? undefined,
  }))
}

const tradeCountsStmt = db.prepare<[], { token_id: string; count: number; volume_erg: number }>(
  'SELECT token_id, COUNT(*) as count, COALESCE(SUM(amount_erg), 0) as volume_erg FROM trades GROUP BY token_id',
)

// Lifetime trade count and ERG volume per token: real values from the
// ledger, across every DEX pool we detect swaps on. Counts power the
// frontend's "Spam off" filter tab (a spam/rug token can still show real
// ERG volume from a handful of large trades; counting actual trades is a
// different, complementary signal). Volumes back the market-cap
// liquidity gate in routes/prices.ts. Spectrum's own cumulative volume
// only covers its own pool, so it misses tokens that trade elsewhere.
export function getTradeStats(): { counts: Record<string, number>; volumesErg: Record<string, number> } {
  const counts: Record<string, number> = {}
  const volumesErg: Record<string, number> = {}
  for (const row of tradeCountsStmt.all()) {
    counts[row.token_id] = row.count
    volumesErg[row.token_id] = row.volume_erg
  }
  return { counts, volumesErg }
}

// DEX-wide figures count ERG-paired swaps only. A token/token swap is
// stored once per side (so twice when both tokens are tracked), and its
// ERG amount is derived through each token's price, which went wildly
// wrong on some old trades: one ADA swap derived as 1.9M ERG, a
// kushti/Erdoge swap as 1.07M ERG on both sides. An ERG-paired swap's
// ERG amount is the real amount that moved.
const dexDailyStmt = db.prepare<[], { date: string; volume_erg: number; trades: number; traders: number }>(
  `SELECT date(timestamp / 1000, 'unixepoch') AS date, SUM(amount_erg) AS volume_erg,
          COUNT(*) AS trades, COUNT(DISTINCT wallet) AS traders
   FROM trades WHERE quote_token_id IS NULL GROUP BY date ORDER BY date ASC`,
)

export function getDexDaily(): { date: string; volume_erg: number; trades: number; traders: number }[] {
  return dexDailyStmt.all()
}

const dexSinceStmt = db.prepare<{ since: number }, { volume_erg: number | null; trades: number; traders: number }>(
  `SELECT SUM(amount_erg) AS volume_erg, COUNT(*) AS trades, COUNT(DISTINCT wallet) AS traders
   FROM trades WHERE quote_token_id IS NULL AND timestamp >= @since`,
)

export function getDexTotalsSince(sinceMs: number): { volumeErg: number; trades: number; traders: number } {
  const row = dexSinceStmt.get({ since: sinceMs })
  return { volumeErg: row?.volume_erg ?? 0, trades: row?.trades ?? 0, traders: row?.traders ?? 0 }
}

const dexTopTokensStmt = db.prepare<
  { since: number; limit: number },
  { token_id: string; symbol: string; volume_erg: number; trades: number; traders: number }
>(
  `SELECT t.token_id, tt.symbol, SUM(t.amount_erg) AS volume_erg, COUNT(*) AS trades, COUNT(DISTINCT t.wallet) AS traders
   FROM trades t JOIN tracked_tokens tt ON tt.token_id = t.token_id
   WHERE t.quote_token_id IS NULL AND t.timestamp >= @since
   GROUP BY t.token_id ORDER BY volume_erg DESC LIMIT @limit`,
)

export function getDexTopTokens(sinceMs: number, limit: number) {
  return dexTopTokensStmt.all({ since: sinceMs, limit })
}

const getBackfillOffsetStmt = db.prepare<{ tokenId: string }, { box_offset: number }>(
  'SELECT box_offset FROM backfill_progress WHERE token_id = @tokenId',
)
const setBackfillOffsetStmt = db.prepare(
  `INSERT INTO backfill_progress (token_id, box_offset) VALUES (@tokenId, @offset)
   ON CONFLICT (token_id) DO UPDATE SET box_offset = @offset`,
)

export function getBackfillOffset(tokenId: string): number | null {
  const row = getBackfillOffsetStmt.get({ tokenId })
  return row ? row.box_offset : null
}

export function setBackfillOffset(tokenId: string, offset: number): void {
  setBackfillOffsetStmt.run({ tokenId, offset })
}
