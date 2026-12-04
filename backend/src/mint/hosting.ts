// "Host with Ergo Hub": media a creator uploads for minting is pinned on our
// IPFS node (mint/ipfs.ts) and kept for good once paid for, at a flat fee per
// NFT (MINT_HOST_FEE_NANO, default 0.2 ERG) sent to MINT_FEE_ADDRESS.
//
// The fee travels inside the mint transaction itself: an output to the fee
// address whose R4 is the upload batch id (Coll[Byte], 16 bytes). Until a
// batch is covered (paid ≥ fee × its NFT media files) its files are only
// pending, and they're unpinned after PENDING_TTL_MS. Covers (an audio NFT's
// picture) ride free with their NFT, up to one per media file.
//
// Abuse limits: per-file size (media.ts), files per batch, and a global cap
// on pending bytes so unpaid uploads can't fill the disk. Uploaders aren't
// identified or logged.
import { randomBytes, createHash } from 'node:crypto'
import { db } from '../db/database.js'
import { EXPLORER_URL } from '../ergo/explorerClient.js'
import { addFile, ipfsOnline, unpin } from './ipfs.js'
import { replicatePaid } from './replicate.js'
import { MAX_MEDIA_BYTES, sniffMedia, type MediaKind } from './media.js'

export const FEE_ADDRESS = process.env.MINT_FEE_ADDRESS?.trim() || null
export const FEE_PER_NFT_NANO = Number(process.env.MINT_HOST_FEE_NANO ?? 200_000_000)
const PENDING_TTL_MS = 48 * 3600_000
const MAX_FILES_PER_BATCH = 5000
const MAX_PENDING_BYTES = 8 * 1024 ** 3
const POLL_MS = 2 * 60_000

db.exec(`
CREATE TABLE IF NOT EXISTS mint_batches (
  batch_id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  paid_nano INTEGER NOT NULL DEFAULT 0,
  covered_at INTEGER
);
CREATE TABLE IF NOT EXISTS mint_files (
  batch_id TEXT NOT NULL,
  cid TEXT NOT NULL,
  role TEXT NOT NULL,
  kind TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (batch_id, cid, role)
);
CREATE TABLE IF NOT EXISTS mint_payments (
  box_id TEXT PRIMARY KEY,
  tx_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  value INTEGER NOT NULL,
  height INTEGER NOT NULL
);`)
// Each batch records the fee address in force when it was created, so the
// address can change (MINT_FEE_ADDRESS) without stranding batches that are
// about to pay the old one.
if (!(db.prepare('PRAGMA table_info(mint_batches)').all() as { name: string }[]).some((c) => c.name === 'fee_address')) {
  db.exec('ALTER TABLE mint_batches ADD COLUMN fee_address TEXT')
}

export const hostingEnabled = () => FEE_ADDRESS != null

const BATCH_ID = /^[0-9a-f]{32}$/
export const isBatchId = (s: string) => BATCH_ID.test(s)

export function newBatch(): { batchId: string; feeAddress: string | null } {
  const batchId = randomBytes(16).toString('hex')
  db.prepare('INSERT INTO mint_batches (batch_id, created_at, fee_address) VALUES (?, ?, ?)').run(batchId, Date.now(), FEE_ADDRESS)
  return { batchId, feeAddress: FEE_ADDRESS }
}

interface BatchRow {
  batch_id: string
  created_at: number
  paid_nano: number
  covered_at: number | null
  fee_address: string | null
}
const getBatchStmt = db.prepare<[string], BatchRow>('SELECT * FROM mint_batches WHERE batch_id = ?')
const countsStmt = db.prepare<[string], { media: number; covers: number; files: number }>(
  `SELECT COALESCE(SUM(role = 'media'), 0) AS media, COALESCE(SUM(role = 'cover'), 0) AS covers, COUNT(*) AS files FROM mint_files WHERE batch_id = ?`,
)
const pendingBytesStmt = db.prepare<[], { bytes: number }>(
  `SELECT COALESCE(SUM(f.size), 0) AS bytes FROM mint_files f JOIN mint_batches b USING (batch_id) WHERE b.covered_at IS NULL`,
)

export function feeDue(batchId: string): number {
  return countsStmt.get(batchId)!.media * FEE_PER_NFT_NANO
}

export function batchStatus(batchId: string) {
  const b = getBatchStmt.get(batchId)
  if (!b) return null
  const c = countsStmt.get(batchId)!
  return {
    batchId,
    feeAddress: b.fee_address ?? FEE_ADDRESS,
    nfts: c.media,
    feeDueNano: String(c.media * FEE_PER_NFT_NANO),
    paidNano: String(b.paid_nano),
    covered: b.covered_at != null,
    expiresAt: b.covered_at != null ? null : b.created_at + PENDING_TTL_MS,
  }
}

export class UploadError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}

export async function upload(batchId: string, role: 'media' | 'cover', body: Buffer) {
  if (!hostingEnabled()) throw new UploadError('Hosting is not available right now', 503)
  const b = getBatchStmt.get(batchId)
  if (!b) throw new UploadError('Unknown upload batch', 404)
  if (b.covered_at == null && Date.now() > b.created_at + PENDING_TTL_MS) throw new UploadError('This upload batch expired; start a new one', 410)
  if (body.length > MAX_MEDIA_BYTES) throw new UploadError('File is too large (max 25 MB)', 413)
  const media = sniffMedia(body)
  if (!media) throw new UploadError('Unsupported file type: PNG, JPEG, GIF, WebP, AVIF, MP3, WAV, OGG, FLAC, M4A, MP4 or WebM')
  if (role === 'cover' && media.kind !== 'image') throw new UploadError('A cover must be an image')
  const c = countsStmt.get(batchId)!
  if (c.files >= MAX_FILES_PER_BATCH) throw new UploadError(`At most ${MAX_FILES_PER_BATCH} files per batch`)
  if (role === 'cover' && c.covers >= c.media) throw new UploadError('Upload the NFT media first; one cover per NFT')
  if (b.covered_at != null && role === 'media') throw new UploadError('This batch is already paid for; start a new batch for more NFTs', 409)
  if (pendingBytesStmt.get()!.bytes + body.length > MAX_PENDING_BYTES) throw new UploadError('Hosting is busy right now; try again later', 503)
  if (!(await ipfsOnline())) throw new UploadError('Hosting is offline right now; try again later', 503)

  const sha256 = createHash('sha256').update(body).digest('hex')
  const cid = await addFile(body, `${sha256.slice(0, 16)}.${media.ext}`)
  db.prepare(
    `INSERT OR IGNORE INTO mint_files (batch_id, cid, role, kind, mime, size, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(batchId, cid, role, media.kind, media.mime, body.length, sha256, Date.now())
  return { cid, uri: `ipfs://${cid}`, sha256, size: body.length, mime: media.mime, kind: media.kind as MediaKind }
}

// ---- payments ----

// R4 = Coll[Byte] of 16 bytes: 0e 10 <32 hex>.
export function batchIdFromR4(serialized: string | undefined): string | null {
  const m = serialized?.match(/^0e10([0-9a-f]{32})$/)
  return m ? m[1] : null
}

const knownPaymentStmt = db.prepare<[string], { box_id: string }>('SELECT box_id FROM mint_payments WHERE tx_id = ?')
const insertPaymentStmt = db.prepare('INSERT OR IGNORE INTO mint_payments (box_id, tx_id, batch_id, value, height) VALUES (?, ?, ?, ?, ?)')
const refreshBatchStmt = db.prepare(
  `UPDATE mint_batches SET paid_nano = (SELECT COALESCE(SUM(value), 0) FROM mint_payments WHERE batch_id = mint_batches.batch_id) WHERE batch_id = ?`,
)
const coverStmt = db.prepare('UPDATE mint_batches SET covered_at = ? WHERE batch_id = ? AND covered_at IS NULL')

interface ExplorerTx {
  id: string
  inclusionHeight: number
  outputs: { boxId: string; address: string; value: number; additionalRegisters?: Record<string, { serializedValue: string } | undefined> }[]
}

// Every address a batch still waiting for payment may pay.
function addressesToWatch(): string[] {
  const rows = db
    .prepare<[number], { a: string | null }>('SELECT DISTINCT fee_address AS a FROM mint_batches WHERE covered_at IS NULL AND created_at >= ?')
    .all(Date.now() - PENDING_TTL_MS)
  return [...new Set([FEE_ADDRESS, ...rows.map((r) => r.a)].filter((a): a is string => !!a))]
}

async function scanPayments(): Promise<void> {
  const touched = new Set<string>()
  for (const address of addressesToWatch()) await scanAddress(address, touched)
  for (const batchId of touched) refreshBatch(batchId)
}

db.exec('CREATE TABLE IF NOT EXISTS mint_scan (address TEXT PRIMARY KEY, height INTEGER NOT NULL)')
const getScanStmt = db.prepare<[string], { height: number }>('SELECT height FROM mint_scan WHERE address = ?')
const setScanStmt = db.prepare('INSERT INTO mint_scan (address, height) VALUES (?, ?) ON CONFLICT (address) DO UPDATE SET height = excluded.height')

async function scanAddress(address: string, touched: Set<string>): Promise<void> {
  // Newest first, back to a few blocks below the last scan (the fee address
  // may be an ordinary wallet with plenty of unrelated transactions). The
  // first scan of an address goes back 2,000 transactions at most.
  const since = (getScanStmt.get(address)?.height ?? 0) - 10
  let top = 0
  for (let offset = 0; offset < 2000; offset += 100) {
    const res = await fetch(`${EXPLORER_URL}/api/v1/addresses/${address}/transactions?offset=${offset}&limit=100`, { signal: AbortSignal.timeout(60_000) })
    if (!res.ok) return
    const { items } = (await res.json()) as { items: ExplorerTx[] }
    let reachedKnown = false
    for (const tx of items) {
      top = Math.max(top, tx.inclusionHeight)
      if (tx.inclusionHeight < since) reachedKnown = true
      if (knownPaymentStmt.get(tx.id)) continue
      for (const o of tx.outputs) {
        if (o.address !== address) continue
        const batchId = batchIdFromR4(o.additionalRegisters?.R4?.serializedValue)
        const batch = batchId ? getBatchStmt.get(batchId) : undefined
        if (!batchId || !batch || (batch.fee_address ?? FEE_ADDRESS) !== address) continue
        insertPaymentStmt.run(o.boxId, tx.id, batchId, o.value, tx.inclusionHeight)
        touched.add(batchId)
      }
    }
    if (reachedKnown || items.length < 100) break
  }
  if (top > 0) setScanStmt.run(address, top)
}

function refreshBatch(batchId: string): void {
  refreshBatchStmt.run(batchId)
  const b = getBatchStmt.get(batchId)!
  const due = feeDue(batchId)
  if (due > 0 && b.paid_nano >= due) coverStmt.run(Date.now(), batchId)
}

// Unpaid batches past their time: unpin files no paid batch also uses.
async function expirePending(): Promise<void> {
  const expired = db
    .prepare<[number], { batch_id: string }>('SELECT batch_id FROM mint_batches WHERE covered_at IS NULL AND created_at < ?')
    .all(Date.now() - PENDING_TTL_MS)
  for (const { batch_id } of expired) {
    const files = db.prepare<[string], { cid: string }>('SELECT DISTINCT cid FROM mint_files WHERE batch_id = ?').all(batch_id)
    for (const { cid } of files) {
      const keep = db
        .prepare<[string, string, number], { n: number }>(
          `SELECT COUNT(*) AS n FROM mint_files f JOIN mint_batches b USING (batch_id) WHERE f.cid = ? AND f.batch_id <> ? AND (b.covered_at IS NOT NULL OR b.created_at >= ?)`,
        )
        .get(cid, batch_id, Date.now() - PENDING_TTL_MS)
      if (!keep?.n) await unpin(cid)
    }
    db.prepare('DELETE FROM mint_files WHERE batch_id = ?').run(batch_id)
    db.prepare('DELETE FROM mint_batches WHERE batch_id = ?').run(batch_id)
  }
}

export async function hostingLoop(): Promise<void> {
  if (!FEE_ADDRESS) console.log('mint hosting disabled: MINT_FEE_ADDRESS is not set')
  for (;;) {
    try {
      await scanPayments()
      await expirePending()
      await replicatePaid()
    } catch (err) {
      console.error('mint hosting cycle failed, retrying next cycle', err)
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
}
