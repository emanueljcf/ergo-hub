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
