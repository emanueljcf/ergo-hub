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

// Closest trade at or before a target timestamp — used as the baseline for
// period % change (e.g. "price 24h ago"). Real data or nothing: if no
// trade exists before that point, there's no baseline and the caller
// should show "—", not extrapolate.
const priceBeforeStmt = db.prepare<{ tokenId: string; before: number }, { price_erg: number }>(
  `SELECT price_erg FROM trades WHERE token_id = @tokenId AND timestamp <= @before
   ORDER BY timestamp DESC LIMIT 1`,
)

const latestStmt = db.prepare<{ tokenId: string }, { price_erg: number; timestamp: number }>(
  `SELECT price_erg, timestamp FROM trades WHERE token_id = @tokenId ORDER BY timestamp DESC LIMIT 1`,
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

export function getLatestTrade(tokenId: string): { priceErg: number; timestamp: number } | null {
  const row = latestStmt.get({ tokenId })
  return row ? { priceErg: row.price_erg, timestamp: row.timestamp } : null
}

export function getPriceBefore(tokenId: string, beforeMs: number): number | null {
  const row = priceBeforeStmt.get({ tokenId, before: beforeMs })
  return row ? row.price_erg : null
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
