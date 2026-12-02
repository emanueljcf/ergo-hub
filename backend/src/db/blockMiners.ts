import { db } from './database.js'

const insertStmt = db.prepare(
  `INSERT OR REPLACE INTO block_miners (height, address, timestamp) VALUES (@height, @address, @timestamp)`,
)

export function recordBlockMiner(height: number, address: string, timestamp: number): void {
  insertStmt.run({ height, address, timestamp })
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
