import { db } from './database.js'

// Storage for the Network and Activity tabs' daily rows. See the table
// comments in database.ts.

const getProgressStmt = db.prepare<{ key: string }, { height: number }>(
  'SELECT height FROM chain_metric_progress WHERE key = @key',
)
const setProgressStmt = db.prepare(
  `INSERT INTO chain_metric_progress (key, height) VALUES (@key, @height)
   ON CONFLICT (key) DO UPDATE SET height = @height`,
)

// Last height fully processed by a walker, or 0 when it hasn't started.
export function getMetricProgress(key: 'network' | 'activity' | 'tokens'): number {
  return getProgressStmt.get({ key })?.height ?? 0
}

// ---- Network (headers) ----

export interface HeaderSample {
  height: number
  timestamp: number
  difficulty: number
}

const accumulateNetworkStmt = db.prepare(
  `INSERT INTO chain_daily_network (date, first_height, last_height, blocks, difficulty_sum, first_ts, last_ts)
   VALUES (@date, @height, @height, 1, @difficulty, @ts, @ts)
   ON CONFLICT (date) DO UPDATE SET
     first_height = MIN(first_height, @height),
     last_height = MAX(last_height, @height),
     blocks = blocks + 1,
     difficulty_sum = difficulty_sum + @difficulty,
     first_ts = MIN(first_ts, @ts),
     last_ts = MAX(last_ts, @ts)`,
)

// One transaction: the day rows and the progress height move together, so
// a crash between them can't count a header twice.
export const applyHeaders = db.transaction((headers: HeaderSample[], lastHeight: number) => {
  for (const h of headers) {
    accumulateNetworkStmt.run({
      date: dayKey(h.timestamp),
      height: h.height,
      difficulty: h.difficulty,
      ts: h.timestamp,
    })
  }
  setProgressStmt.run({ key: 'network', height: lastHeight })
})

export interface NetworkDayRow {
  date: string
  first_height: number
  last_height: number
  blocks: number
  difficulty_sum: number
  first_ts: number
  last_ts: number
}

const allNetworkStmt = db.prepare<[], NetworkDayRow>('SELECT * FROM chain_daily_network ORDER BY date ASC')

export function getNetworkDays(): NetworkDayRow[] {
  return allNetworkStmt.all()
}

// ---- Activity (full blocks) ----

export interface ActivityDay {
  date: string
  firstHeight: number
  lastHeight: number
  blocks: number
  txs: number
  feesNano: number
  activeAddresses: number
}

const upsertActivityStmt = db.prepare(
  `INSERT OR REPLACE INTO chain_daily_activity (date, first_height, last_height, blocks, txs, fees_nano, active_addresses)
   VALUES (@date, @firstHeight, @lastHeight, @blocks, @txs, @feesNano, @activeAddresses)`,
)

// A completed day, written whole, with progress moved to its last height.
export const recordActivityDay = db.transaction((day: ActivityDay) => {
  upsertActivityStmt.run(day)
  setProgressStmt.run({ key: 'activity', height: day.lastHeight })
})

export interface ActivityDayRow {
  date: string
  blocks: number
  txs: number
  fees_nano: number
  active_addresses: number
}

const allActivityStmt = db.prepare<[], ActivityDayRow>(
  'SELECT date, blocks, txs, fees_nano, active_addresses FROM chain_daily_activity ORDER BY date ASC',
)

export function getActivityDays(): ActivityDayRow[] {
  return allActivityStmt.all()
}

const insertBankTxStmt = db.prepare('INSERT OR IGNORE INTO sigmausd_bank_txs (tx_id) VALUES (?)')

export const recordBankTxs = db.transaction((txIds: string[]) => {
  for (const id of txIds) insertBankTxStmt.run(id)
})

const insertTokenStmt = db.prepare(
  `INSERT OR IGNORE INTO token_index (token_id, name, name_lower, emission, decimals, height)
   VALUES (@tokenId, @name, @nameLower, @emission, @decimals, @height)`,
)

export interface MintedToken {
  tokenId: string
  name: string
  emission: number
  decimals: number
  height: number
}

// A batch's minted tokens and the walker's progress, in one transaction.
export const recordMintedTokens = db.transaction((tokens: MintedToken[], lastHeight: number) => {
  for (const t of tokens) insertTokenStmt.run({ ...t, nameLower: t.name.toLowerCase() })
  setProgressStmt.run({ key: 'tokens', height: lastHeight })
})

export function dayKey(timestampMs: number): string {
  return new Date(timestampMs).toISOString().slice(0, 10)
}
