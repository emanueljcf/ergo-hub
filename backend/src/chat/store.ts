// The chat's own SQLite file (data/chat.db), apart from ergo-hub.db: small,
// personal (who said what), and not part of the 2 GB analytics database
// or its backups.
import Database from 'better-sqlite3'
import { createHash, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { dataDir } from '../db/database.js'

const path = process.env.ERGO_HUB_CHAT_DB_PATH ?? (process.env.ERGO_HUB_DB_PATH === ':memory:' ? ':memory:' : join(dataDir, 'chat.db'))
if (path !== ':memory:') mkdirSync(dataDir, { recursive: true })
const db = new Database(path)
db.pragma('journal_mode = WAL')

db.exec(`
  CREATE TABLE IF NOT EXISTS chat_sessions (
    token_hash TEXT PRIMARY KEY,
    address TEXT NOT NULL,          -- the address that signed: the name shown
    addresses TEXT NOT NULL,        -- JSON: every address proven in that sign-in
    method TEXT NOT NULL,           -- nautilus | ledger | ergoauth
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS chat_threads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    author TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_at INTEGER NOT NULL,
    replies INTEGER NOT NULL DEFAULT 0,
    deleted INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    thread_id INTEGER,              -- NULL = General
    author TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS chat_messages_thread ON chat_messages (thread_id, id);
  CREATE TABLE IF NOT EXISTS chat_bans (
    address TEXT PRIMARY KEY,
    banned_at INTEGER NOT NULL,
    banned_by TEXT NOT NULL
  );
`)

const SESSION_MS = 24 * 3600_000
const hash = (t: string) => createHash('sha256').update(t).digest('hex')

export interface Session {
  address: string
  addresses: string[]
  method: string
  expiresAt: number
}

export function createSession(address: string, addresses: string[], method: string): string {
  const token = randomBytes(32).toString('base64url')
  const at = Date.now()
  db.prepare('INSERT INTO chat_sessions VALUES (?, ?, ?, ?, ?, ?)').run(hash(token), address, JSON.stringify(addresses), method, at, at + SESSION_MS)
  db.prepare('DELETE FROM chat_sessions WHERE expires_at < ?').run(at)
  return token
}

export function getSession(token: string | undefined): Session | null {
  if (!token || token.length > 100) return null
  const r = db.prepare('SELECT address, addresses, method, expires_at FROM chat_sessions WHERE token_hash = ?').get(hash(token)) as
    | { address: string; addresses: string; method: string; expires_at: number }
    | undefined
  if (!r || r.expires_at < Date.now()) return null
  return { address: r.address, addresses: JSON.parse(r.addresses) as string[], method: r.method, expiresAt: r.expires_at }
}

export function deleteSession(token: string): void {
  db.prepare('DELETE FROM chat_sessions WHERE token_hash = ?').run(hash(token))
}

export interface Message {
  id: number
  threadId: number | null
  author: string
  body: string
  createdAt: number
}

export interface Thread {
  id: number
  title: string
  author: string
  createdAt: number
  lastAt: number
  replies: number
}

const msgRow = (r: { id: number; thread_id: number | null; author: string; body: string; created_at: number }): Message => ({
  id: r.id,
  threadId: r.thread_id,
  author: r.author,
  body: r.body,
  createdAt: r.created_at,
})
const threadRow = (r: { id: number; title: string; author: string; created_at: number; last_at: number; replies: number }): Thread => ({
  id: r.id,
  title: r.title,
  author: r.author,
  createdAt: r.created_at,
  lastAt: r.last_at,
  replies: r.replies,
})

// Newest `limit` messages before `before` (an id), oldest first.
export function listMessages(threadId: number | null, before: number | null, limit: number): Message[] {
  const rows = db
    .prepare(
      `SELECT * FROM chat_messages WHERE deleted = 0 AND thread_id IS ? AND id < ? ORDER BY id DESC LIMIT ?`,
    )
    .all(threadId, before ?? Number.MAX_SAFE_INTEGER, limit) as Parameters<typeof msgRow>[0][]
  return rows.map(msgRow).reverse()
}

export function addMessage(threadId: number | null, author: string, body: string): Message {
  const at = Date.now()
  const r = db.prepare('INSERT INTO chat_messages (thread_id, author, body, created_at) VALUES (?, ?, ?, ?)').run(threadId, author, body, at)
  if (threadId != null) db.prepare('UPDATE chat_threads SET last_at = ?, replies = replies + 1 WHERE id = ?').run(at, threadId)
  return { id: Number(r.lastInsertRowid), threadId, author, body, createdAt: at }
}

export function getMessage(id: number): Message | null {
  const r = db.prepare('SELECT * FROM chat_messages WHERE id = ? AND deleted = 0').get(id) as Parameters<typeof msgRow>[0] | undefined
  return r ? msgRow(r) : null
}

export function deleteMessage(id: number): void {
  const m = getMessage(id)
  if (!m) return
  db.prepare('UPDATE chat_messages SET deleted = 1 WHERE id = ?').run(id)
  if (m.threadId != null) db.prepare('UPDATE chat_threads SET replies = MAX(replies - 1, 0) WHERE id = ?').run(m.threadId)
}

export function listThreads(limit = 200): Thread[] {
  return (db.prepare('SELECT * FROM chat_threads WHERE deleted = 0 ORDER BY last_at DESC LIMIT ?').all(limit) as Parameters<typeof threadRow>[0][]).map(threadRow)
}

export function getThread(id: number): Thread | null {
  const r = db.prepare('SELECT * FROM chat_threads WHERE id = ? AND deleted = 0').get(id) as Parameters<typeof threadRow>[0] | undefined
  return r ? threadRow(r) : null
}

export function addThread(title: string, author: string): Thread {
  const at = Date.now()
  const r = db.prepare('INSERT INTO chat_threads (title, author, created_at, last_at) VALUES (?, ?, ?, ?)').run(title, author, at, at)
  return { id: Number(r.lastInsertRowid), title, author, createdAt: at, lastAt: at, replies: 0 }
}

export function deleteThread(id: number): void {
  db.prepare('UPDATE chat_threads SET deleted = 1 WHERE id = ?').run(id)
}

export function threadsCreatedSince(author: string, since: number): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM chat_threads WHERE author = ? AND created_at > ?').get(author, since) as { n: number }).n
}

export function isBanned(address: string): boolean {
  return db.prepare('SELECT 1 FROM chat_bans WHERE address = ?').get(address) != null
}

export function ban(address: string, by: string): void {
  db.prepare('INSERT OR REPLACE INTO chat_bans VALUES (?, ?, ?)').run(address, Date.now(), by)
  db.prepare('DELETE FROM chat_sessions WHERE address = ?').run(address)
}

export function unban(address: string): void {
  db.prepare('DELETE FROM chat_bans WHERE address = ?').run(address)
}

export function listBans(): { address: string; bannedAt: number }[] {
  return (db.prepare('SELECT address, banned_at FROM chat_bans ORDER BY banned_at DESC').all() as { address: string; banned_at: number }[]).map((r) => ({
    address: r.address,
    bannedAt: r.banned_at,
  }))
}
