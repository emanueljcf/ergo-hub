import { createReadStream, createWriteStream } from 'node:fs'
import { readdir, rename, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createGzip } from 'node:zlib'
import Database from 'better-sqlite3'
import { db, dbPath } from './database.js'

// Rebuilding this database means multi-day genesis replays (trades, ERG
// holders), so it gets a daily, consistent online snapshot on a different
// physical disk. Unset ERGO_HUB_BACKUP_DIR disables backups entirely.
const BACKUP_DIR = process.env.ERGO_HUB_BACKUP_DIR
const KEEP = 7
const INTERVAL_MS = 24 * 60 * 60 * 1000
const RETRY_MS = 60 * 60 * 1000
const FILE_RE = /^ergo-hub-\d{4}-\d{2}-\d{2}\.db\.gz$/

export interface BackupResult {
  file: string
  bytes: number
}

// An unmounted disk leaves its mountpoint as a plain empty directory on the
// root filesystem — backups would then silently land on the same disk as
// the database they're meant to protect, and fill it up.
async function assertSeparateDevice(dir: string): Promise<void> {
  const [target, source] = await Promise.all([stat(dir), stat(dirname(dbPath))])
  if (target.dev === source.dev) {
    throw new Error(`${dir} is on the same device as the database — is the backup disk mounted?`)
  }
}

async function prune(dir: string): Promise<void> {
  const files = (await readdir(dir)).filter((f) => FILE_RE.test(f)).sort()
  for (const old of files.slice(0, Math.max(0, files.length - KEEP))) await rm(join(dir, old))
}

export async function runBackup(dir: string): Promise<BackupResult> {
  await assertSeparateDevice(dir)
  const name = `ergo-hub-${new Date().toISOString().slice(0, 10)}.db.gz`
  const snapshot = join(dir, '.snapshot.db')
  const partial = join(dir, `${name}.partial`)
  try {
    // Online backup API: consistent even while the sync loops keep writing.
    await db.backup(snapshot)
    const check = new Database(snapshot, { readonly: true })
    try {
      const result = check.pragma('quick_check', { simple: true })
      if (result !== 'ok') throw new Error(`snapshot failed quick_check: ${String(result)}`)
    } finally {
      check.close()
    }
    await pipeline(createReadStream(snapshot), createGzip({ level: 6 }), createWriteStream(partial))
    await rename(partial, join(dir, name))
  } finally {
    // -wal/-shm appear when the WAL-mode snapshot is opened for quick_check.
    for (const f of [snapshot, `${snapshot}-wal`, `${snapshot}-shm`, partial]) await rm(f, { force: true })
  }
  await prune(dir)
  return { file: join(dir, name), bytes: (await stat(join(dir, name))).size }
}

async function lastBackupAgeMs(dir: string): Promise<number> {
  const files = (await readdir(dir)).filter((f) => FILE_RE.test(f)).sort()
  if (files.length === 0) return Infinity
  return Date.now() - (await stat(join(dir, files[files.length - 1]))).mtimeMs
}

export async function backupLoop(log: { info: (msg: string) => void; error: (err: unknown, msg: string) => void }): Promise<void> {
  if (!BACKUP_DIR) return
  for (;;) {
    let wait = RETRY_MS
    try {
      const age = await lastBackupAgeMs(BACKUP_DIR)
      if (age >= INTERVAL_MS) {
        const { file, bytes } = await runBackup(BACKUP_DIR)
        log.info(`database backup written: ${file} (${Math.round(bytes / 1e6)}MB)`)
        wait = INTERVAL_MS
      } else {
        wait = INTERVAL_MS - age
      }
    } catch (err) {
      log.error(err, 'database backup failed — retrying in 1h')
    }
    await new Promise((resolve) => setTimeout(resolve, wait))
  }
}
