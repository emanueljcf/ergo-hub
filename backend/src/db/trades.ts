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

const tradeCountsStmt = db.prepare<[], { token_id: string; count: number }>(
  'SELECT token_id, COUNT(*) as count FROM trades GROUP BY token_id',
)

// Lifetime trade count per token — real, from the ledger, not a volume
// estimate. Powers the frontend's "50+ Trades" filter tab (a spam/rug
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
