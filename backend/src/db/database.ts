import Database from 'better-sqlite3'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { mkdirSync } from 'node:fs'

const __dirname = dirname(fileURLToPath(import.meta.url))
export const dataDir = join(__dirname, '../../data')

// Overridable so tests never touch the real production database — see
// package.json's "test" script, which sets this to ":memory:" for every
// test run. Anything importing db/trackedTokens.ts (or any other module
// built on this file) is safe to test directly against a real (in-memory)
// SQLite instance instead of needing to mock the DB layer.
export const dbPath = process.env.ERGO_HUB_DB_PATH ?? join(dataDir, 'ergo-hub.db')
if (dbPath !== ':memory:') mkdirSync(dataDir, { recursive: true })

// Never the real database under a test runner: tests are free to wipe
// tables (db/trackedTokens.test.ts does), and on 2026-12-04 running them
// with vitest instead of `npm test` (which sets :memory:) emptied the live
// tracked_tokens table.
if ((process.env.NODE_TEST_CONTEXT || process.env.VITEST || process.env.JEST_WORKER_ID) && dbPath !== ':memory:') {
  throw new Error('Refusing to open the real database from a test run: set ERGO_HUB_DB_PATH=:memory: (npm test does)')
}

export const db = new Database(dbPath)
db.pragma('journal_mode = WAL')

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
  CREATE INDEX IF NOT EXISTS idx_trades_wallet ON trades (wallet, timestamp);
`)

// Added 2026-12-02 for token/token swap support (see swapDetection.ts's
// findTokenTokenSwapCandidate) — the first column ever added to an
// existing table in this project, so no CREATE-TABLE-time default to rely
// on. NULL (SQLite's default for an added column, and what every row
// inserted before this column existed gets) means exactly what it should
// here: that trade was observed directly against ERG, not triangulated
// through a second token's own price. A set value names which token this
// trade's amountErg/priceErg were triangulated through.
const tradeColumns = db.prepare('PRAGMA table_info(trades)').all() as { name: string }[]
if (!tradeColumns.some((c) => c.name === 'quote_token_id')) {
  db.exec('ALTER TABLE trades ADD COLUMN quote_token_id TEXT')
}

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

// "Chain Metrics" — the first one being real ERG holder counts/history
// (see prices/ergHolders.ts). Reconstructed by replaying every block from
// genesis: erg_balances is the live running balance per P2PK address
// (real wallets only — contract-held ERG, pools/vaults/bank reserves,
// is deliberately never tracked here, same "P2PK-only counts as a real
// holder" rule already used for token circulating supply elsewhere);
// erg_open_boxes is our own from-scratch UTXO index (boxId -> owning
// P2PK address + value) needed only because a spent input in raw block
// data carries just a boxId, not the address/value that created it — we
// have to remember that ourselves as we replay forward. Both are
// intermediate/working state, not the point of the feature — the actual
// product is erg_holder_snapshots, one row per UTC day the backfill has
// reached.
db.exec(`
  CREATE TABLE IF NOT EXISTS erg_balances (
    address TEXT PRIMARY KEY,
    balance INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_erg_balances_balance ON erg_balances (balance);

  CREATE TABLE IF NOT EXISTS erg_open_boxes (
    box_id TEXT PRIMARY KEY,
    address TEXT NOT NULL,
    value INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS erg_holder_snapshots (
    date TEXT PRIMARY KEY,
    height INTEGER NOT NULL,
    total_holders INTEGER NOT NULL,
    gte_100 INTEGER NOT NULL,
    gte_1000 INTEGER NOT NULL,
    gte_10000 INTEGER NOT NULL,
    gte_100000 INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS erg_holder_backfill_progress (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    last_processed_height INTEGER NOT NULL,
    last_snapshot_date TEXT
  )
`)

// Version of the ERG holder replay's data. Bumping it wipes the replay's
// tables once, at startup, so it rebuilds from genesis.
// v2 (2026-12-04): v1 skipped blocks whose fetch failed, leaving spent
// boxes counted as unspent (wallets summed to 269.8M ERG). See
// prices/ergHolders.ts's processFrom.
const ERG_HOLDER_REPLAY_VERSION = 2
db.exec(`CREATE TABLE IF NOT EXISTS erg_holder_replay_version (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL
)`)
{
  const row = db.prepare('SELECT version FROM erg_holder_replay_version WHERE id = 1').get() as { version: number } | undefined
  if ((row?.version ?? 1) < ERG_HOLDER_REPLAY_VERSION) {
    db.transaction(() => {
      db.exec(`DELETE FROM erg_balances; DELETE FROM erg_open_boxes; DELETE FROM erg_holder_snapshots;
               DELETE FROM erg_holder_backfill_progress;`)
      db.prepare(
        `INSERT INTO erg_holder_replay_version (id, version) VALUES (1, ?)
         ON CONFLICT (id) DO UPDATE SET version = excluded.version`,
      ).run(ERG_HOLDER_REPLAY_VERSION)
    })()
  }
}

// Added 2026-12-04: how much ERG sits in P2PK wallets, and in the top 10
// and top 100 of them, on each snapshot day. Lets the Supply and Holders
// tabs chart "wallets vs contracts" and concentration over time. Filled
// in for every day by the genesis replay (prices/ergHolders.ts), which was
// restarted the same day (see ERG_HOLDER_REPLAY_VERSION).
const holderSnapshotColumns = db.prepare('PRAGMA table_info(erg_holder_snapshots)').all() as { name: string }[]
for (const col of ['p2pk_total_nano', 'top10_nano', 'top100_nano']) {
  if (!holderSnapshotColumns.some((c) => c.name === col)) db.exec(`ALTER TABLE erg_holder_snapshots ADD COLUMN ${col} INTEGER`)
}

// nft_meta gained issuer_tree/issuer_r4 (rows dropped and re-fetched), then
// issuer_tokens (EIP-34 collection tokens; rows backfilled in place), the
// day it was created.
{
  const cols = db.prepare('PRAGMA table_info(nft_meta)').all() as { name: string }[]
  if (cols.length && !cols.some((c) => c.name === 'issuer_tree')) {
    db.exec('ALTER TABLE nft_meta ADD COLUMN issuer_tree TEXT; ALTER TABLE nft_meta ADD COLUMN issuer_r4 INTEGER; DELETE FROM nft_meta;')
  }
  if (cols.length && !cols.some((c) => c.name === 'issuer_tokens')) {
    // Filled in per row by nft/meta.ts (one issuer-box read each), not dropped.
    db.exec('ALTER TABLE nft_meta ADD COLUMN issuer_tokens TEXT')
  }
  if (cols.length && !cols.some((c) => c.name === 'traits')) {
    // EIP-24 traits + explicit flag (nft/traits.ts): NULL = not read yet,
    // backfilled per row by nft/meta.ts like issuer_tokens.
    db.exec('ALTER TABLE nft_meta ADD COLUMN traits TEXT; ALTER TABLE nft_meta ADD COLUMN explicit INTEGER')
  }
}

// Chain Metrics' Network and Activity tabs (prices/chainNetwork.ts,
// prices/chainActivity.ts): one row per UTC day, built by walking the
// chain once from genesis and then following the tip.
//
// chain_daily_network comes from block headers only, which the node has
// in full even while it's still syncing blocks. Rows are accumulated
// (blocks += …) in the same transaction that advances the progress
// height, so a restart never double-counts.
//
// chain_daily_activity needs full blocks. Its distinct-address count
// can't be accumulated across restarts, so a day's row is only written
// once the day is complete, and the walker resumes from the start of the
// day it was in.
db.exec(`
  CREATE TABLE IF NOT EXISTS chain_daily_network (
    date TEXT PRIMARY KEY,
    first_height INTEGER NOT NULL,
    last_height INTEGER NOT NULL,
    blocks INTEGER NOT NULL,
    difficulty_sum REAL NOT NULL,
    first_ts INTEGER NOT NULL,
    last_ts INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS chain_daily_activity (
    date TEXT PRIMARY KEY,
    first_height INTEGER NOT NULL,
    last_height INTEGER NOT NULL,
    blocks INTEGER NOT NULL,
    txs INTEGER NOT NULL,
    fees_nano INTEGER NOT NULL,
    active_addresses INTEGER NOT NULL
  );

  -- Transactions that went through the SigmaUSD bank (mint/redeem), seen by
  -- the activity walker. Swap detection records them as SigUSD/SigRSV trades
  -- (a real price). Site-wide volume counts them, but also reports the
  -- bank's share on its own, since it isn't a DEX (prices/dexVolume.ts).
  CREATE TABLE IF NOT EXISTS sigmausd_bank_txs (
    tx_id TEXT PRIMARY KEY
  );

  -- Rosen Bridge events, one per bridge transfer in any direction, read
  -- from the trigger boxes Rosen's watchers create on Ergo (prices/rosen.ts).
  -- Amounts and fees are raw integers in the source chain token's units,
  -- kept as text since some exceed 2^53.
  CREATE TABLE IF NOT EXISTS rosen_events (
    from_chain TEXT NOT NULL,
    source_tx_id TEXT NOT NULL,
    box_id TEXT NOT NULL,
    height INTEGER NOT NULL,
    to_chain TEXT NOT NULL,
    from_address TEXT NOT NULL,
    to_address TEXT NOT NULL,
    amount TEXT NOT NULL,
    bridge_fee TEXT NOT NULL,
    network_fee TEXT NOT NULL,
    source_token TEXT NOT NULL,
    target_token TEXT NOT NULL,
    PRIMARY KEY (from_chain, source_tx_id)
  );
  CREATE INDEX IF NOT EXISTS idx_rosen_events_height ON rosen_events (height);

  -- How many trigger boxes each trigger address had at the last sync, so an
  -- unchanged address costs one request.
  CREATE TABLE IF NOT EXISTS rosen_trigger_counts (
    address TEXT PRIMARY KEY,
    boxes INTEGER NOT NULL
  );

  -- NFT metadata for the marketplace (nft/meta.ts), fetched once per token
  -- and kept: a token's issuance data never changes. royalties is JSON;
  -- issuer_register is the issuer box as a serialized Box constant, ready to
  -- go into a sale/offer box's R6.
  CREATE TABLE IF NOT EXISTS nft_meta (
    token_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    image TEXT,
    collection TEXT,
    emission INTEGER,
    decimals INTEGER,
    royalties TEXT NOT NULL,
    issuer_register TEXT,
    issuer_tree TEXT,
    issuer_r4 INTEGER,
    issuer_tokens TEXT,
    traits TEXT,
    explicit INTEGER,
    fetched_at INTEGER NOT NULL
  );

  -- Every token minted on chain (name, supply, decimals), recorded by the
  -- activity walker as it reads each block: the NFT market's "Find NFT"
  -- searches this instead of the public Explorer (~10s per search, and
  -- prefix-only).
  CREATE TABLE IF NOT EXISTS token_index (
    token_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_lower TEXT NOT NULL,
    emission INTEGER NOT NULL,
    decimals INTEGER NOT NULL,
    height INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS chain_metric_progress (
    key TEXT PRIMARY KEY,
    height INTEGER NOT NULL
  )
`)

// Which address mined each recent block (the header's own powSolutions.pk,
// not parsed from any transaction) — see prices/poolHashrate.ts. Only a
// rolling window is kept (pruned back to it after every sync), not the
// whole chain's history the way erg_balances/erg_open_boxes are: "current
// hashrate per pool" only needs a recent sample, not genesis-to-now.
db.exec(`
  CREATE TABLE IF NOT EXISTS block_miners (
    height INTEGER PRIMARY KEY,
    address TEXT NOT NULL,
    timestamp INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_block_miners_address ON block_miners (address);
`)

// Added 2026-12-03 so a pool's on-chain-estimated hashrate (blockShare ×
// network hashrate) can use the network hashrate actually realized over
// this same window (Σ difficulty ÷ elapsed seconds) instead of the
// instantaneous tip-difficulty figure — the two disagree by however far
// off target the chain's pace has been since the last retarget (up to
// ~15%, worse right at a retarget boundary), which inflates or deflates
// every on-chain pool estimate in lockstep. NULL on rows written before
// this column existed; those age out of the window within a day anyway.
const blockMinerColumns = db.prepare('PRAGMA table_info(block_miners)').all() as { name: string }[]
if (!blockMinerColumns.some((c) => c.name === 'difficulty')) {
  db.exec('ALTER TABLE block_miners ADD COLUMN difficulty INTEGER')
}

// Every address block_miners has ever seen mine a block, with when it was
// first and last seen — kept forever (unlike block_miners itself, which
// is pruned to a rolling window), so "is this a brand-new address, or one
// we've watched for months without ever identifying" can still be
// answered after its blocks have aged out of the window. See
// prices/poolHashrate.ts's unidentified-pool surfacing.
db.exec(`
  CREATE TABLE IF NOT EXISTS miner_addresses (
    address TEXT PRIMARY KEY,
    first_seen_height INTEGER NOT NULL,
    last_seen_height INTEGER NOT NULL
  )
`)
