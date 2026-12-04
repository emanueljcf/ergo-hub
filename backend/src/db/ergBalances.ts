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
  `INSERT INTO erg_holder_snapshots (date, height, total_holders, gte_100, gte_1000, gte_10000, gte_100000, p2pk_total_nano, top10_nano, top100_nano)
   VALUES (@date, @height, @totalHolders, @gte100, @gte1000, @gte10000, @gte100000, @p2pkTotal, @top10, @top100)
   ON CONFLICT (date) DO UPDATE SET
     height = @height, total_holders = @totalHolders, gte_100 = @gte100,
     gte_1000 = @gte1000, gte_10000 = @gte10000, gte_100000 = @gte100000,
     p2pk_total_nano = @p2pkTotal, top10_nano = @top10, top100_nano = @top100`,
)

export function recordHolderSnapshot(date: string, height: number, counts: HolderThresholdCounts): void {
  const totals = getP2pkTotals()
  insertSnapshotStmt.run({
    date,
    height,
    totalHolders: counts.totalHolders,
    gte100: counts.gte100,
    gte1000: counts.gte1000,
    gte10000: counts.gte10000,
    gte100000: counts.gte100000,
    p2pkTotal: totals.totalNano,
    top10: totals.top10Nano,
    top100: totals.top100Nano,
  })
}

const p2pkTotalStmt = db.prepare<[], { s: number | null }>('SELECT SUM(balance) as s FROM erg_balances WHERE balance > 0')
const topNStmt = db.prepare<{ n: number }, { s: number | null }>(
  'SELECT SUM(balance) as s FROM (SELECT balance FROM erg_balances ORDER BY balance DESC LIMIT @n)',
)

// ERG held by all P2PK wallets, and by the largest 10 and 100 of them, in
// nanoERG. The top-N sums walk idx_erg_balances_balance, so they're cheap.
export function getP2pkTotals(): { totalNano: number; top10Nano: number; top100Nano: number } {
  return {
    totalNano: p2pkTotalStmt.get()?.s ?? 0,
    top10Nano: topNStmt.get({ n: 10 })?.s ?? 0,
    top100Nano: topNStmt.get({ n: 100 })?.s ?? 0,
  }
}

// Wallet counts and ERG held per size tier. Same thresholds as the
// frontend's wallet badges (lib/walletTiers.ts): Shrimp < 100 ERG, Crab,
// Fish ≥ 1k, Dolphin ≥ 10k, Shark ≥ 50k, Whale ≥ 200k.
export const TIER_MIN_ERG = [0, 100, 1_000, 10_000, 50_000, 200_000] as const

const tierStmt = db.prepare<{ lo: number; hi: number }, { c: number; s: number | null }>(
  'SELECT COUNT(*) as c, SUM(balance) as s FROM erg_balances WHERE balance > 0 AND balance >= @lo AND balance < @hi',
)

export function getTierDistribution(): { minErg: number; wallets: number; ergNano: number }[] {
  return TIER_MIN_ERG.map((minErg, i) => {
    const next = TIER_MIN_ERG[i + 1]
    const row = tierStmt.get({ lo: minErg * NANOERG_PER_ERG, hi: next != null ? next * NANOERG_PER_ERG : Number.MAX_SAFE_INTEGER })
    return { minErg, wallets: row?.c ?? 0, ergNano: row?.s ?? 0 }
  })
}

export interface ConcentrationRow {
  date: string
  height: number
  p2pk_total_nano: number
  top10_nano: number
  top100_nano: number
}

const concentrationStmt = db.prepare<[], ConcentrationRow>(
  `SELECT date, height, p2pk_total_nano, top10_nano, top100_nano FROM erg_holder_snapshots
   WHERE p2pk_total_nano IS NOT NULL ORDER BY date ASC`,
)

// Days the replay has snapshotted since these columns were added (see database.ts).
export function getConcentrationHistory(): ConcentrationRow[] {
  return concentrationStmt.all()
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
