import Database from 'better-sqlite3'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { mkdirSync } from 'node:fs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const dataDir = join(__dirname, '../../data')

// Overridable so tests never touch the real production database — see
// package.json's "test" script, which sets this to ":memory:" for every
// test run. Anything importing db/trackedTokens.ts (or any other module
// built on this file) is safe to test directly against a real (in-memory)
// SQLite instance instead of needing to mock the DB layer.
const dbPath = process.env.ERGO_HUB_DB_PATH ?? join(dataDir, 'ergo-hub.db')
if (dbPath !== ':memory:') mkdirSync(dataDir, { recursive: true })

export const db = new Database(dbPath)
db.pragma('journal_mode = WAL')

db.exec(`
  CREATE TABLE IF NOT EXISTS favorites (
    address TEXT NOT NULL,
    token_id TEXT NOT NULL,
    token_name TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY (address, token_id)
  )
`)

// Append-only ledger of real, on-chain-detected swaps (see swaps.ts) — the
// foundation for real period % change and real OHLC candles, instead of
// the fabricated numbers this replaced. Never updated, only inserted
// (OR IGNORE on the tx/token pair), so it's safe to re-run detection or
// backfill over the same window repeatedly.
db.exec(`
  CREATE TABLE IF NOT EXISTS trades (
    token_id TEXT NOT NULL,
    tx_id TEXT NOT NULL,
    timestamp INTEGER NOT NULL,
    type TEXT NOT NULL,
    price_erg REAL NOT NULL,
    amount_token REAL NOT NULL,
    amount_erg REAL NOT NULL,
    wallet TEXT NOT NULL,
    PRIMARY KEY (token_id, tx_id)
  );
  CREATE INDEX IF NOT EXISTS idx_trades_token_time ON trades (token_id, timestamp);
`)

// The tracked-token set itself — every Ergo token with a real, currently-
// active ERG-quoted market on Spectrum, synced from prices/tokenSelection.ts
// (re-synced every 30 min, so a newly-listed pool gets picked up without a
// restart). No code-level distinction between these and any earlier notion
// of "curated" or "top 20" tokens — every tracked token gets the same full
// treatment (swap detection, trade ledger, local balance index, metadata).
db.exec(`
  CREATE TABLE IF NOT EXISTS tracked_tokens (
    symbol TEXT PRIMARY KEY,
    token_id TEXT NOT NULL UNIQUE,
    rank INTEGER NOT NULL,
    added_at INTEGER NOT NULL
  )
`)

// How far back (box-history offset) the one-time historical backfill has
// already walked for each tracked token — this is a genesis-to-now crawl
// that can take hours to days per token (see swaps.ts backfillTrades), and
// the dev server restarts often; without resuming from here every restart
// would silently redo all the (expensive) work it already finished, not
// just the harmless part (trade inserts are OR IGNORE either way).
db.exec(`
  CREATE TABLE IF NOT EXISTS backfill_progress (
    token_id TEXT PRIMARY KEY,
    box_offset INTEGER NOT NULL
  )
`)

// Local mirror of "every box that currently holds this token" — the whole
// point is to stop re-asking the public Explorer API's unspent-boxes
// endpoint from scratch every 15 minutes (which is what made holders/
// market cap too slow to compute for more than a handful of tokens).
// Bootstrapped once per token from that same endpoint, then kept current
// incrementally (new boxes inserted, spent ones flagged) using the same
// box-history data already being fetched for the trade ledger — see
// prices/balanceSync.ts. Holders/circulating supply become a SUM/COUNT
// over this table instead of a live paginated fetch.
db.exec(`
  CREATE TABLE IF NOT EXISTS token_boxes (
    token_id TEXT NOT NULL,
    box_id TEXT NOT NULL,
    address TEXT NOT NULL,
    amount_raw INTEGER NOT NULL,
    decimals INTEGER NOT NULL,
    spent INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (token_id, box_id)
  );
  CREATE INDEX IF NOT EXISTS idx_token_boxes_token_spent ON token_boxes (token_id, spent);

  CREATE TABLE IF NOT EXISTS token_boxes_bootstrap (
    token_id TEXT PRIMARY KEY,
    bootstrapped_at INTEGER NOT NULL
  )
`)
