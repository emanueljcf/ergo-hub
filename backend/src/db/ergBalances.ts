import { db } from './database.js'

// Backing store for the from-scratch ERG balance/holder-count replay (see
// prices/ergHolders.ts) — kept in its own file matching this project's
// convention of one file per DB concern (trades.ts, tokenBoxes.ts, …).

const creditStmt = db.prepare(
  `INSERT INTO erg_balances (address, balance) VALUES (@address, @delta)
   ON CONFLICT (address) DO UPDATE SET balance = balance + @delta`,
)

const insertOpenBoxStmt = db.prepare(
  `INSERT INTO erg_open_boxes (box_id, address, value) VALUES (@boxId, @address, @value)
   ON CONFLICT (box_id) DO NOTHING`,
)

// RETURNING (SQLite 3.35+, bundled by better-sqlite3) so a spent box's
// owner/value come back in the same round trip that removes it — no
// separate SELECT needed before the DELETE.
const deleteOpenBoxStmt = db.prepare<{ boxId: string }, { address: string; value: number }>(
  `DELETE FROM erg_open_boxes WHERE box_id = @boxId RETURNING address, value`,
)

export interface BoxEvent {
  boxId: string
  address: string
  value: number
}

// One SQLite transaction per block (or small batch of blocks) — applying
// every credit/debit for a chunk of chain history as a single commit is
// what makes a genesis-to-now replay remotely tractable; one auto-commit
// per row would be the actual bottleneck, not the HTTP calls to the node.
export const applyBlockBoxEvents = db.transaction((created: BoxEvent[], spent: string[]) => {
  for (const box of created) {
    insertOpenBoxStmt.run({ boxId: box.boxId, address: box.address, value: box.value })
    creditStmt.run({ address: box.address, delta: box.value })
  }
  for (const boxId of spent) {
    const row = deleteOpenBoxStmt.get({ boxId })
    if (row) creditStmt.run({ address: row.address, delta: -row.value })
  }
})

const NANOERG_PER_ERG = 1_000_000_000

export interface HolderThresholdCounts {
  totalHolders: number
  gte100: number
  gte1000: number
  gte10000: number
  gte100000: number
}

const countStmt = db.prepare<[], { c: number }>(`SELECT COUNT(*) as c FROM erg_balances WHERE balance > 0`)
const countAtLeastStmt = db.prepare<{ minNanoErg: number }, { c: number }>(
  `SELECT COUNT(*) as c FROM erg_balances WHERE balance >= @minNanoErg`,
)

// Real, current distribution — computed directly from erg_balances,
// which the replay keeps up to date as it processes each block. Same
// numbers whether called mid-backfill (as of whatever height's been
// reached so far) or once the backfill is fully caught up to the chain
// tip.
export function getCurrentHolderCounts(): HolderThresholdCounts {
  return {
    totalHolders: countStmt.get()!.c,
    gte100: countAtLeastStmt.get({ minNanoErg: 100 * NANOERG_PER_ERG })!.c,
    gte1000: countAtLeastStmt.get({ minNanoErg: 1_000 * NANOERG_PER_ERG })!.c,
    gte10000: countAtLeastStmt.get({ minNanoErg: 10_000 * NANOERG_PER_ERG })!.c,
    gte100000: countAtLeastStmt.get({ minNanoErg: 100_000 * NANOERG_PER_ERG })!.c,
  }
}

const insertSnapshotStmt = db.prepare(
  `INSERT INTO erg_holder_snapshots (date, height, total_holders, gte_100, gte_1000, gte_10000, gte_100000)
   VALUES (@date, @height, @totalHolders, @gte100, @gte1000, @gte10000, @gte100000)
   ON CONFLICT (date) DO UPDATE SET
     height = @height, total_holders = @totalHolders, gte_100 = @gte100,
     gte_1000 = @gte1000, gte_10000 = @gte10000, gte_100000 = @gte100000`,
)

export function recordHolderSnapshot(date: string, height: number, counts: HolderThresholdCounts): void {
  insertSnapshotStmt.run({
    date,
    height,
    totalHolders: counts.totalHolders,
    gte100: counts.gte100,
    gte1000: counts.gte1000,
    gte10000: counts.gte10000,
    gte100000: counts.gte100000,
  })
}

export interface HolderSnapshotRow {
  date: string
  height: number
  total_holders: number
  gte_100: number
  gte_1000: number
  gte_10000: number
  gte_100000: number
}

const allSnapshotsStmt = db.prepare<[], HolderSnapshotRow>(
  `SELECT date, height, total_holders, gte_100, gte_1000, gte_10000, gte_100000
   FROM erg_holder_snapshots ORDER BY date ASC`,
)

export function getAllHolderSnapshots(): HolderSnapshotRow[] {
  return allSnapshotsStmt.all()
}

const getProgressStmt = db.prepare<[], { last_processed_height: number; last_snapshot_date: string | null }>(
  `SELECT last_processed_height, last_snapshot_date FROM erg_holder_backfill_progress WHERE id = 1`,
)
const setProgressStmt = db.prepare(
  `INSERT INTO erg_holder_backfill_progress (id, last_processed_height, last_snapshot_date)
   VALUES (1, @height, @date)
   ON CONFLICT (id) DO UPDATE SET last_processed_height = @height, last_snapshot_date = @date`,
)

export function getBackfillProgress(): { lastProcessedHeight: number; lastSnapshotDate: string | null } {
  const row = getProgressStmt.get()
  return row
    ? { lastProcessedHeight: row.last_processed_height, lastSnapshotDate: row.last_snapshot_date }
    : { lastProcessedHeight: -1, lastSnapshotDate: null }
}

export function setBackfillProgress(height: number, date: string | null): void {
  setProgressStmt.run({ height, date })
}
