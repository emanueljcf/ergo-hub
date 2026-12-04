// Our own IPFS node (kubo, deploy/ergo-hub-ipfs.service), for media that
// creators choose to host with us when minting. Its RPC API listens on
// 127.0.0.1 only; nothing here takes a URL from outside, only content and
// CIDs that are validated first.
const API = process.env.IPFS_API_URL ?? 'http://127.0.0.1:5001'

// CIDv0 (Qm…) or CIDv1 base32 (b…), optionally followed by a plain path.
const CID_PATH = /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{50,})(\/[A-Za-z0-9._\- ]{1,200})*$/

export const isIpfsPath = (s: string) => CID_PATH.test(s)

async function rpc(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  const res = await fetch(`${API}/api/v0/${path}`, { method: 'POST', ...init, signal: AbortSignal.timeout(init.timeoutMs ?? 60_000) })
  if (!res.ok) throw new Error(`ipfs ${path.split('?')[0]}: HTTP ${res.status}`)
  return res
}

// Adds and pins a file; returns its CIDv1. Pinned straight away, so the
// node's garbage collector never drops a file between upload and payment
// (unpaid ones are unpinned by the mint module when they expire).
export async function addFile(body: Buffer, name: string): Promise<string> {
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(body)]), name)
  const res = await rpc('add?cid-version=1&pin=true&quieter=true', { body: form, timeoutMs: 120_000 })
  const out = (await res.json()) as { Hash: string }
  return out.Hash
}

export async function unpin(cid: string): Promise<void> {
  await rpc(`pin/rm?arg=${encodeURIComponent(cid)}`).catch(() => undefined)
}

// A file this node already holds (never fetched from the network), for the
// NFT image proxy: our own uploads are served from disk instead of through
// public gateways.
export async function catLocal(path: string, maxBytes: number): Promise<Buffer | null> {
  if (!isIpfsPath(path)) return null
  try {
    const res = await rpc(`cat?arg=${encodeURIComponent(path)}&offline=true&length=${maxBytes + 1}`, { timeoutMs: 10_000 })
    const body = Buffer.from(await res.arrayBuffer())
    return body.length > maxBytes ? null : body
  } catch {
    return null
  }
}

export async function ipfsOnline(): Promise<boolean> {
  try {
    await rpc('id', { timeoutMs: 3000 })
    return true
  } catch {
    return false
  }
}
