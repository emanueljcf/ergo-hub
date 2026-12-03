import { db } from './database.js'

export interface HolderRow {
  address: string
  amount_raw: number
  decimals: number
}

const upsertStmt = db.prepare(
  `INSERT INTO token_boxes (token_id, box_id, address, amount_raw, decimals, spent)
   VALUES (@tokenId, @boxId, @address, @amountRaw, @decimals, 0)
   ON CONFLICT (token_id, box_id) DO NOTHING`,
)

const markSpentStmt = db.prepare(
  `UPDATE token_boxes SET spent = 1 WHERE token_id = @tokenId AND box_id = @boxId`,
)

const existsStmt = db.prepare<{ tokenId: string; boxId: string }, { spent: number }>(
  `SELECT spent FROM token_boxes WHERE token_id = @tokenId AND box_id = @boxId`,
)

// TOTAL, not SUM: SUM raises "integer overflow" once one address's raw
// balance passes int64 (some tokens mint ~1e19+ raw units), and that one
// error used to fail getTokenStats for every token in the same refresh.
// TOTAL returns a float, which is what JS reads it as anyway.
const holderSummaryStmt = db.prepare<{ tokenId: string }, HolderRow>(
  `SELECT address, TOTAL(amount_raw) as amount_raw, MAX(decimals) as decimals FROM token_boxes
   WHERE token_id = @tokenId AND spent = 0
   GROUP BY address ORDER BY amount_raw DESC`,
)

const unspentBoxIdsStmt = db.prepare<{ tokenId: string }, { box_id: string }>(
  `SELECT box_id FROM token_boxes WHERE token_id = @tokenId AND spent = 0`,
)

const bootstrapMarkStmt = db.prepare(
  `INSERT INTO token_boxes_bootstrap (token_id, bootstrapped_at) VALUES (@tokenId, @now)
   ON CONFLICT (token_id) DO UPDATE SET bootstrapped_at = @now`,
)

const bootstrapCheckStmt = db.prepare<{ tokenId: string }, { bootstrapped_at: number }>(
  `SELECT bootstrapped_at FROM token_boxes_bootstrap WHERE token_id = @tokenId`,
)

export interface BoxInput {
  boxId: string
  address: string
  amountRaw: number
  decimals: number
}

// Insert-only, idempotent — safe to call with boxes we've already recorded
// (ON CONFLICT DO NOTHING), which is what makes incremental sync (see
// prices/balanceSync.ts) safe to re-run over overlapping windows.
export function upsertBoxes(tokenId: string, boxes: BoxInput[]): void {
  const insertMany = db.transaction((rows: BoxInput[]) => {
    for (const b of rows) {
      upsertStmt.run({ tokenId, boxId: b.boxId, address: b.address, amountRaw: b.amountRaw, decimals: b.decimals })
    }
  })
  insertMany(boxes)
}

export function markSpent(tokenId: string, boxIds: string[]): void {
  const updateMany = db.transaction((ids: string[]) => {
    for (const boxId of ids) markSpentStmt.run({ tokenId, boxId })
  })
  updateMany(boxIds)
}

// Whether we already know about this box, and if so whether we've already
// flagged it spent — lets the incremental sync skip work instead of
// re-inserting/re-marking on every poll.
export function getBoxStatus(tokenId: string, boxId: string): 'unknown' | 'unspent' | 'spent' {
  const row = existsStmt.get({ tokenId, boxId })
  if (!row) return 'unknown'
  return row.spent ? 'spent' : 'unspent'
}

// Every current holder, every address type, ranked by balance — contract
// addresses (AMM pools, bridge vaults, bank/staking reserves) are included
// here deliberately, same as any other holder. Distinguishing "real
// end-user balance" from "locked in a contract" for circulating-supply
// purposes is the caller's job (see tokenStats.ts, which filters by
// decodeErgoAddressType) — this stays a plain, honest holder list.
export function getHolderSummary(tokenId: string): HolderRow[] {
  return holderSummaryStmt.all({ tokenId })
}

// Every box we currently believe is unspent for this token — used by the
// periodic full reconciliation (see prices/balanceSync.ts's resyncTokenBoxes)
// to true-up against a fresh "actually unspent right now" fetch. The
// incremental sync (syncTokenBoxes) only ever looks at the ~100 most
// recently *created* boxes, so a box that was unspent at bootstrap and
// gets spent later — after 100+ newer boxes have since been created for
// the same token — falls outside that window forever and never gets
// marked spent by incremental sync alone. That's a real, confirmed bug:
// circulating supply silently and permanently inflates over time with no
// self-correction. This function is what the periodic reconciliation
// reads to find those stragglers.
export function getUnspentBoxIds(tokenId: string): Set<string> {
  return new Set(unspentBoxIdsStmt.all({ tokenId }).map((r) => r.box_id))
}

export function isBootstrapped(tokenId: string): boolean {
  return bootstrapCheckStmt.get({ tokenId }) != null
}

export function markBootstrapped(tokenId: string): void {
  bootstrapMarkStmt.run({ tokenId, now: Date.now() })
}
