import { db } from './database.js'

const insertStmt = db.prepare(
  `INSERT OR REPLACE INTO block_miners (height, address, timestamp, difficulty)
   VALUES (@height, @address, @timestamp, @difficulty)`,
)

export function recordBlockMiner(height: number, address: string, timestamp: number, difficulty: number): void {
  insertStmt.run({ height, address, timestamp, difficulty })
}

const maxHeightStmt = db.prepare<[], { height: number }>('SELECT MAX(height) as height FROM block_miners')

export function getMaxMinerHeight(): number | null {
  const row = maxHeightStmt.get()
  return row?.height ?? null
}

const pruneStmt = db.prepare('DELETE FROM block_miners WHERE height < @minHeight')

export function pruneBlockMinersBefore(minHeight: number): void {
  pruneStmt.run({ minHeight })
}

const countsStmt = db.prepare<[], { address: string; count: number }>(
  'SELECT address, COUNT(*) as count FROM block_miners GROUP BY address',
)

// One row per address that mined at least one block still inside the
// retained window (old rows are pruned, so this needs no explicit
// "since" cutoff of its own).
export function getBlockMinerCounts(): { address: string; count: number }[] {
  return countsStmt.all()
}

const touchMinerAddressStmt = db.prepare(`
  INSERT INTO miner_addresses (address, first_seen_height, last_seen_height)
  VALUES (@address, @height, @height)
  ON CONFLICT (address) DO UPDATE SET last_seen_height = excluded.last_seen_height
`)

// Called for every block recorded, so an address's first_seen_height
// survives long after its actual blocks have aged out of block_miners.
export function touchMinerAddress(address: string, height: number): void {
  touchMinerAddressStmt.run({ address, height })
}

const firstSeenStmt = db.prepare<[], { address: string; first_seen_height: number }>(
  'SELECT address, first_seen_height FROM miner_addresses',
)

export function getMinerFirstSeenHeights(): Map<string, number> {
  return new Map(firstSeenStmt.all().map((r) => [r.address, r.first_seen_height]))
}

const recentHeightsStmt = db.prepare<{ address: string; limit: number }, { height: number }>(
  'SELECT height FROM block_miners WHERE address = @address ORDER BY height DESC LIMIT @limit',
)

// For investigating an unidentified address: exactly the heights needed
// to cross-check against a pool's own publicly reported block list, the
// same way every entry in data/poolLabels.ts was confirmed.
export function getRecentHeightsForAddress(address: string, limit = 5): number[] {
  return recentHeightsStmt.all({ address, limit }).map((r) => r.height)
}

const missingDifficultyStmt = db.prepare<[], { height: number }>(
  'SELECT height FROM block_miners WHERE difficulty IS NULL',
)

// Only ever non-empty right after the difficulty column's migration —
// rows written before it have no difficulty, and new rows always get
// one, so this backfills once and then stays empty for good.
export function getHeightsMissingDifficulty(): number[] {
  return missingDifficultyStmt.all().map((r) => r.height)
}

const windowWorkStmt = db.prepare<[], { difficultySum: number | null; minTs: number | null; maxTs: number | null }>(
  `SELECT TOTAL(difficulty) as difficultySum, MIN(timestamp) as minTs, MAX(timestamp) as maxTs
   FROM block_miners WHERE difficulty IS NOT NULL`,
)

// The network hashrate actually realized over the retained window — see
// the migration comment on block_miners' difficulty column for why this
// is used instead of the instantaneous tip-difficulty figure when
// converting a pool's blockShare (itself windowed) into a hashrate.
export function getWindowNetworkHashrateHs(): number | null {
  const row = windowWorkStmt.get()
  if (!row || row.difficultySum == null || row.minTs == null || row.maxTs == null) return null
  const elapsedSeconds = (row.maxTs - row.minTs) / 1000
  return elapsedSeconds > 0 ? row.difficultySum / elapsedSeconds : null
}
