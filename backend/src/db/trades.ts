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
}

const insertStmt = db.prepare(
  `INSERT OR IGNORE INTO trades (token_id, tx_id, timestamp, type, price_erg, amount_token, amount_erg, wallet)
   VALUES (@tokenId, @txId, @timestamp, @type, @priceErg, @amountToken, @amountErg, @wallet)`,
)

const sinceStmt = db.prepare<{ tokenId: string; since: number }, TradeRow>(
  `SELECT tx_id, timestamp, type, price_erg, amount_token, amount_erg, wallet FROM trades
   WHERE token_id = @tokenId AND timestamp >= @since ORDER BY timestamp ASC`,
)

const recentStmt = db.prepare<{ tokenId: string; limit: number }, TradeRow>(
  `SELECT tx_id, timestamp, type, price_erg, amount_token, amount_erg, wallet FROM trades
   WHERE token_id = @tokenId ORDER BY timestamp DESC LIMIT @limit`,
)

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
      })
    }
  })
  insertMany(trades)
}

export function getTradesSince(tokenId: string, sinceMs: number): TradeRow[] {
  return sinceStmt.all({ tokenId, since: sinceMs })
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
}

// Joined with tracked_tokens for the symbol, not left to the caller to
// resolve per row — this is what lets a wallet's trade history show "0.05
// ERG -> LIT" with a working token link, same detail level TokenDetail's
// own trade feed already has, instead of a bare txId.
const byWalletStmt = db.prepare<{ wallet: string; limit: number }, WalletTradeRow>(
  `SELECT t.tx_id, t.token_id, tt.symbol, t.timestamp, t.type, t.price_erg, t.amount_token, t.amount_erg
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
  }))
}

const tradeCountsStmt = db.prepare<[], { token_id: string; count: number }>(
  'SELECT token_id, COUNT(*) as count FROM trades GROUP BY token_id',
)

// Lifetime trade count per token — real, from the ledger, not a volume
// estimate. Powers the frontend's "Spam off" filter tab (a spam/rug
// token can still show real ERG volume from a handful of large trades;
// counting actual trades is a different, complementary signal).
export function getTradeCounts(): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const row of tradeCountsStmt.all()) counts[row.token_id] = row.count
  return counts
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
