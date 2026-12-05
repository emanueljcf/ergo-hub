// The games' own SQLite file (data/games.db): players (ranking and stats),
// games (live ones too, so a backend restart resumes them) and the free
// room's sessions. Apart from ergo-hub.db and chat.db.
import Database from 'better-sqlite3'
import { createHash, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { dataDir } from '../db/database.js'

const path = process.env.ERGO_HUB_GAMES_DB_PATH ?? (process.env.ERGO_HUB_DB_PATH === ':memory:' ? ':memory:' : join(dataDir, 'games.db'))
if (path !== ':memory:') mkdirSync(dataDir, { recursive: true })
const db = new Database(path)
db.pragma('journal_mode = WAL')

export const START_RATING = 1500

db.exec(`
  CREATE TABLE IF NOT EXISTS game_sessions (
    token_hash TEXT PRIMARY KEY,
    address TEXT NOT NULL,
    method TEXT NOT NULL,           -- nautilus | ergopay (connected, not signed)
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS chess_players (
    address TEXT PRIMARY KEY,
    rating INTEGER NOT NULL DEFAULT ${START_RATING},
    peak_rating INTEGER NOT NULL DEFAULT ${START_RATING},
    games INTEGER NOT NULL DEFAULT 0,          -- finished games (aborted ones don't count)
    rated_games INTEGER NOT NULL DEFAULT 0,
    wins INTEGER NOT NULL DEFAULT 0,
    losses INTEGER NOT NULL DEFAULT 0,
    draws INTEGER NOT NULL DEFAULT 0,
    wins_white INTEGER NOT NULL DEFAULT 0,
    wins_black INTEGER NOT NULL DEFAULT 0,
    checkmates INTEGER NOT NULL DEFAULT 0,     -- wins by checkmate
    resigned INTEGER NOT NULL DEFAULT 0,       -- losses by resigning
    timeouts INTEGER NOT NULL DEFAULT 0,       -- losses on time
    abandoned INTEGER NOT NULL DEFAULT 0,      -- losses by a lost connection
    aborted INTEGER NOT NULL DEFAULT 0,        -- games that never really started
    streak INTEGER NOT NULL DEFAULT 0,         -- >0 wins in a row, <0 losses in a row
    best_streak INTEGER NOT NULL DEFAULT 0,
    moves INTEGER NOT NULL DEFAULT 0,          -- own moves played
    time_played_ms INTEGER NOT NULL DEFAULT 0,
    first_game_at INTEGER,
    last_game_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS chess_games (
    id TEXT PRIMARY KEY,
    white TEXT NOT NULL,
    black TEXT NOT NULL,
    initial_ms INTEGER NOT NULL,
    increment_ms INTEGER NOT NULL,
    rated INTEGER NOT NULL,
    status TEXT NOT NULL,           -- playing | ended
    result TEXT,                    -- 1-0 | 0-1 | 1/2-1/2 | aborted
    reason TEXT,                    -- checkmate | resign | timeout | abandon | stalemate | repetition | fifty | material | agreement | timeout-material | aborted
    moves TEXT NOT NULL DEFAULT '', -- SAN, space-separated
    clock_white INTEGER NOT NULL,
    clock_black INTEGER NOT NULL,
    white_rating INTEGER NOT NULL,
    black_rating INTEGER NOT NULL,
    white_diff INTEGER,
    black_diff INTEGER,
    started_at INTEGER NOT NULL,
    ended_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS chess_games_white ON chess_games (white, started_at);
  CREATE INDEX IF NOT EXISTS chess_games_black ON chess_games (black, started_at);
  CREATE INDEX IF NOT EXISTS chess_games_status ON chess_games (status);
`)

// ---- sessions ----

const SESSION_MS = 30 * 24 * 3600_000
const hash = (t: string) => createHash('sha256').update(t).digest('hex')

export function createSession(address: string, method: string): string {
  const token = randomBytes(32).toString('base64url')
  const at = Date.now()
  db.prepare('INSERT INTO game_sessions VALUES (?, ?, ?, ?, ?)').run(hash(token), address, method, at, at + SESSION_MS)
  db.prepare('DELETE FROM game_sessions WHERE expires_at < ?').run(at)
  return token
}

export function getSession(token: string | undefined): { address: string; method: string } | null {
  if (!token || token.length > 100) return null
  const r = db.prepare('SELECT address, method, expires_at FROM game_sessions WHERE token_hash = ?').get(hash(token)) as
    | { address: string; method: string; expires_at: number }
    | undefined
  if (!r || r.expires_at < Date.now()) return null
  return { address: r.address, method: r.method }
}

export function deleteSession(token: string): void {
  db.prepare('DELETE FROM game_sessions WHERE token_hash = ?').run(hash(token))
}

// ---- players ----

export interface Player {
  address: string
  rating: number
  peakRating: number
  games: number
  ratedGames: number
  wins: number
  losses: number
  draws: number
  winsWhite: number
  winsBlack: number
  checkmates: number
  resigned: number
  timeouts: number
  abandoned: number
  aborted: number
  streak: number
  bestStreak: number
  moves: number
  timePlayedMs: number
  firstGameAt: number | null
  lastGameAt: number | null
}

interface PlayerRow {
  address: string
  rating: number
  peak_rating: number
  games: number
  rated_games: number
  wins: number
  losses: number
  draws: number
  wins_white: number
  wins_black: number
  checkmates: number
  resigned: number
  timeouts: number
  abandoned: number
  aborted: number
  streak: number
  best_streak: number
  moves: number
  time_played_ms: number
  first_game_at: number | null
  last_game_at: number | null
}

const playerRow = (r: PlayerRow): Player => ({
  address: r.address,
  rating: r.rating,
  peakRating: r.peak_rating,
  games: r.games,
  ratedGames: r.rated_games,
  wins: r.wins,
  losses: r.losses,
  draws: r.draws,
  winsWhite: r.wins_white,
  winsBlack: r.wins_black,
  checkmates: r.checkmates,
  resigned: r.resigned,
  timeouts: r.timeouts,
  abandoned: r.abandoned,
  aborted: r.aborted,
  streak: r.streak,
  bestStreak: r.best_streak,
  moves: r.moves,
  timePlayedMs: r.time_played_ms,
  firstGameAt: r.first_game_at,
  lastGameAt: r.last_game_at,
})

export function getPlayer(address: string): Player | null {
  const r = db.prepare('SELECT * FROM chess_players WHERE address = ?').get(address) as PlayerRow | undefined
  return r ? playerRow(r) : null
}

export function ratingOf(address: string): number {
  const r = db.prepare('SELECT rating FROM chess_players WHERE address = ?').get(address) as { rating: number } | undefined
  return r?.rating ?? START_RATING
}

export function ratingsOf(addresses: string[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const a of new Set(addresses)) out[a] = ratingOf(a)
  return out
}

export type LeaderboardSort = 'rating' | 'wins' | 'games' | 'streak'
const SORTS: Record<LeaderboardSort, string> = {
  rating: 'rating DESC, rated_games DESC',
  wins: 'wins DESC, rating DESC',
  games: 'games DESC, rating DESC',
  streak: 'best_streak DESC, rating DESC',
}

export function leaderboard(sort: LeaderboardSort, limit = 100): Player[] {
  const rows = db.prepare(`SELECT * FROM chess_players WHERE games > 0 ORDER BY ${SORTS[sort] ?? SORTS.rating} LIMIT ?`).all(limit) as PlayerRow[]
  return rows.map(playerRow)
}

export function playerCount(): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM chess_players WHERE games > 0').get() as { n: number }).n
}

export function rankOf(address: string): number | null {
  const p = getPlayer(address)
  if (!p || p.games === 0) return null
  const r = db.prepare('SELECT COUNT(*) AS n FROM chess_players WHERE games > 0 AND (rating > ? OR (rating = ? AND rated_games > ?))').get(p.rating, p.rating, p.ratedGames) as { n: number }
  return r.n + 1
}

// ---- games ----

export interface GameRecord {
  id: string
  white: string
  black: string
  initialMs: number
  incrementMs: number
  rated: boolean
  status: 'playing' | 'ended'
  result: string | null
  reason: string | null
  moves: string[]
  clockWhite: number
  clockBlack: number
  whiteRating: number
  blackRating: number
  whiteDiff: number | null
  blackDiff: number | null
  startedAt: number
  endedAt: number | null
}

interface GameRow {
  id: string
  white: string
  black: string
  initial_ms: number
  increment_ms: number
  rated: number
  status: 'playing' | 'ended'
  result: string | null
  reason: string | null
  moves: string
  clock_white: number
  clock_black: number
  white_rating: number
  black_rating: number
  white_diff: number | null
  black_diff: number | null
  started_at: number
  ended_at: number | null
}

const gameRow = (r: GameRow): GameRecord => ({
  id: r.id,
  white: r.white,
  black: r.black,
  initialMs: r.initial_ms,
  incrementMs: r.increment_ms,
  rated: r.rated === 1,
  status: r.status,
  result: r.result,
  reason: r.reason,
  moves: r.moves ? r.moves.split(' ') : [],
  clockWhite: r.clock_white,
  clockBlack: r.clock_black,
  whiteRating: r.white_rating,
  blackRating: r.black_rating,
  whiteDiff: r.white_diff,
  blackDiff: r.black_diff,
  startedAt: r.started_at,
  endedAt: r.ended_at,
})

export function insertGame(g: GameRecord): void {
  db.prepare(
    `INSERT INTO chess_games (id, white, black, initial_ms, increment_ms, rated, status, result, reason, moves, clock_white, clock_black, white_rating, black_rating, white_diff, black_diff, started_at, ended_at)
     VALUES (@id, @white, @black, @initialMs, @incrementMs, @rated, @status, @result, @reason, @moves, @clockWhite, @clockBlack, @whiteRating, @blackRating, @whiteDiff, @blackDiff, @startedAt, @endedAt)`,
  ).run({ ...g, rated: g.rated ? 1 : 0, moves: g.moves.join(' ') })
}

export function saveProgress(id: string, moves: string[], clockWhite: number, clockBlack: number): void {
  db.prepare('UPDATE chess_games SET moves = ?, clock_white = ?, clock_black = ? WHERE id = ?').run(moves.join(' '), clockWhite, clockBlack, id)
}

export function getGame(id: string): GameRecord | null {
  const r = db.prepare('SELECT * FROM chess_games WHERE id = ?').get(id) as GameRow | undefined
  return r ? gameRow(r) : null
}

export function playingGames(): GameRecord[] {
  return (db.prepare("SELECT * FROM chess_games WHERE status = 'playing'").all() as GameRow[]).map(gameRow)
}

export function gamesOf(address: string, limit = 30): GameRecord[] {
  return (
    db
      .prepare(
        `SELECT * FROM chess_games WHERE status = 'ended' AND result != 'aborted' AND (white = ? OR black = ?) ORDER BY ended_at DESC LIMIT ?`,
      )
      .all(address, address, limit) as GameRow[]
  ).map(gameRow)
}

export function recentGames(limit = 20): GameRecord[] {
  return (db.prepare(`SELECT * FROM chess_games WHERE status = 'ended' AND result != 'aborted' ORDER BY ended_at DESC LIMIT ?`).all(limit) as GameRow[]).map(gameRow)
}

// ---- finishing a game: the game row and both players' stats, in one transaction ----

export interface Finish {
  result: '1-0' | '0-1' | '1/2-1/2' | 'aborted'
  reason: string
  whiteDiff: number | null
  blackDiff: number | null
  endedAt: number
}

function ensurePlayer(address: string) {
  db.prepare('INSERT OR IGNORE INTO chess_players (address) VALUES (?)').run(address)
}

export const finishGame = db.transaction((g: GameRecord, f: Finish) => {
  db.prepare(
    "UPDATE chess_games SET status = 'ended', result = ?, reason = ?, moves = ?, clock_white = ?, clock_black = ?, white_diff = ?, black_diff = ?, ended_at = ? WHERE id = ?",
  ).run(f.result, f.reason, g.moves.join(' '), g.clockWhite, g.clockBlack, f.whiteDiff, f.blackDiff, f.endedAt, g.id)

  for (const side of ['white', 'black'] as const) {
    const address = g[side]
    ensurePlayer(address)
    if (f.result === 'aborted') {
      db.prepare('UPDATE chess_players SET aborted = aborted + 1 WHERE address = ?').run(address)
      continue
    }
    const p = getPlayer(address)!
    const won = (f.result === '1-0' && side === 'white') || (f.result === '0-1' && side === 'black')
    const draw = f.result === '1/2-1/2'
    const lost = !won && !draw
    const diff = side === 'white' ? f.whiteDiff : f.blackDiff
    const rating = p.rating + (diff ?? 0)
    const streak = won ? Math.max(p.streak, 0) + 1 : lost ? Math.min(p.streak, 0) - 1 : 0
    const ownMoves = Math.ceil((g.moves.length - (side === 'white' ? 0 : 1)) / 2)
    db.prepare(
      `UPDATE chess_players SET
         rating = ?, peak_rating = MAX(peak_rating, ?),
         games = games + 1, rated_games = rated_games + ?,
         wins = wins + ?, losses = losses + ?, draws = draws + ?,
         wins_white = wins_white + ?, wins_black = wins_black + ?,
         checkmates = checkmates + ?, resigned = resigned + ?, timeouts = timeouts + ?, abandoned = abandoned + ?,
         streak = ?, best_streak = MAX(best_streak, ?),
         moves = moves + ?, time_played_ms = time_played_ms + ?,
         first_game_at = COALESCE(first_game_at, ?), last_game_at = ?
       WHERE address = ?`,
    ).run(
      rating,
      rating,
      g.rated ? 1 : 0,
      won ? 1 : 0,
      lost ? 1 : 0,
      draw ? 1 : 0,
      won && side === 'white' ? 1 : 0,
      won && side === 'black' ? 1 : 0,
      won && f.reason === 'checkmate' ? 1 : 0,
      lost && f.reason === 'resign' ? 1 : 0,
      lost && f.reason === 'timeout' ? 1 : 0,
      lost && f.reason === 'abandon' ? 1 : 0,
      streak,
      Math.max(streak, 0),
      Math.max(ownMoves, 0),
      Math.max(f.endedAt - g.startedAt, 0),
      g.startedAt,
      f.endedAt,
      address,
    )
  }
})
