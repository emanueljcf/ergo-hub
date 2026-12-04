// Node reads the random-mint fulfiller needs and the public Explorer doesn't
// serve: the last block headers (the context a transaction is checked
// against) and a transaction's Merkle proof in its block. From our own node
// once it has caught up with the chain, else from a public node.
import { NODE_URL } from '../ergo/nodeClient.js'
import { nodeIndexHealthy } from '../ergo/fallbackClient.js'

const PUBLIC_NODES = (process.env.PUBLIC_NODE_URLS ?? 'https://node.ergopool.io').split(',').map((s) => s.trim()).filter(Boolean)

async function nodes(): Promise<string[]> {
  return (await nodeIndexHealthy()) ? [NODE_URL, ...PUBLIC_NODES] : PUBLIC_NODES
}

async function getJson<T>(path: string): Promise<T> {
  let last: unknown = null
  for (const base of await nodes()) {
    try {
      const res = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(20_000) })
      if (res.ok) return (await res.json()) as T
      last = new Error(`${base}${path}: HTTP ${res.status}`)
    } catch (err) {
      last = err
    }
  }
  throw last instanceof Error ? last : new Error(`no node answered ${path}`)
}

export interface NodeHeader {
  id: string
  height: number
  [k: string]: unknown
}

// The last `n` headers, newest first (what CONTEXT.headers holds).
export async function lastHeaders(n = 10): Promise<NodeHeader[]> {
  const hs = await getJson<NodeHeader[]>(`/blocks/lastHeaders/${n}`)
  return [...hs].sort((a, b) => b.height - a.height)
}

export async function txMerkleProof(headerId: string, txId: string): Promise<{ sibling: string; siblingLeft: boolean }[]> {
  if (!/^[0-9a-f]{64}$/.test(headerId) || !/^[0-9a-f]{64}$/.test(txId)) throw new Error('bad id')
  const p = await getJson<{ leafData: string; levels: [string, number][] }>(`/blocks/${headerId}/proofFor/${txId}`)
  if (p.leafData !== txId) throw new Error('proof is for another transaction')
  // Node convention, checked against a block root: side 1 = sibling on the left.
  return p.levels.map(([sibling, side]) => ({ sibling, siblingLeft: side === 1 }))
}

// Submits a signed transaction; returns its id.
export async function submitTx(tx: unknown): Promise<string> {
  let last: unknown = null
  for (const base of await nodes()) {
    try {
      const res = await fetch(`${base}/transactions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(tx),
        signal: AbortSignal.timeout(30_000),
      })
      const body = await res.text()
      if (res.ok) return JSON.parse(body) as string
      last = new Error(`${base}: ${res.status} ${body.slice(0, 200)}`)
    } catch (err) {
      last = err
    }
  }
  throw last instanceof Error ? last : new Error('no node accepted the transaction')
}
