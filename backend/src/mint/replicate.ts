// A second copy of every paid-for hosted file on Filebase (IPFS pinning,
// free tier: 5 GB / 1,000 files), so public gateways find the media fast
// and it survives this machine being off. Our node sits behind the ISP's
// CGNAT (2026-12-04): reachable only through relays, ~10–15 s for a
// gateway's first fetch. Filebase's RPC API is Kubo's own /api/v0/add, so
// the same bytes with the same options give the same CID; a mismatch is
// treated as a failure. Off while FILEBASE_IPFS_KEY is unset.
import { db } from '../db/database.js'
import { catLocal } from './ipfs.js'
import { MAX_MEDIA_BYTES } from './media.js'

const KEY = process.env.FILEBASE_IPFS_KEY?.trim() || null
const RPC = process.env.FILEBASE_RPC_URL ?? 'https://rpc.filebase.io'
const PER_CYCLE = 20

export const replicationEnabled = () => KEY != null

// Prepared on first use: hosting.ts (which imports this module) creates
// mint_files after its imports have run.
let stmts: { pending: import('better-sqlite3').Statement<[number], { cid: string }>; done: import('better-sqlite3').Statement } | null = null
function prepared() {
  if (stmts) return stmts
  if (!(db.prepare('PRAGMA table_info(mint_files)').all() as { name: string }[]).some((c) => c.name === 'replicated_at')) {
    db.exec('ALTER TABLE mint_files ADD COLUMN replicated_at INTEGER')
  }
  stmts = {
    pending: db.prepare<[number], { cid: string }>(
      `SELECT DISTINCT f.cid FROM mint_files f JOIN mint_batches b USING (batch_id)
       WHERE b.covered_at IS NOT NULL AND f.replicated_at IS NULL LIMIT ?`,
    ),
    done: db.prepare('UPDATE mint_files SET replicated_at = ? WHERE cid = ?'),
  }
  return stmts
}

export async function replicateOne(cid: string): Promise<boolean> {
  const body = await catLocal(cid, MAX_MEDIA_BYTES)
  if (!body) return false
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(body)]), cid)
  const res = await fetch(`${RPC}/api/v0/add?cid-version=1&pin=true&quieter=true`, {
    method: 'POST',
    headers: { authorization: `Bearer ${KEY}` },
    body: form,
    signal: AbortSignal.timeout(180_000),
  }).catch(() => null)
  if (!res?.ok) return false
  const out = (await res.json().catch(() => null)) as { Hash?: string } | null
  if (out?.Hash !== cid) {
    console.error(`filebase replica of ${cid} came back as ${out?.Hash ?? 'nothing'}`)
    return false
  }
  prepared().done.run(Date.now(), cid)
  return true
}

// Called from the hosting loop every couple of minutes.
export async function replicatePaid(): Promise<void> {
  if (!KEY) return
  for (const { cid } of prepared().pending.all(PER_CYCLE)) await replicateOne(cid)
}
