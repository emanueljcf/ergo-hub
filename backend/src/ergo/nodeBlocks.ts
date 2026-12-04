import { NODE_URL } from './nodeClient.js'

// Bulk block reads from the local node, for the Chain Metrics walkers
// (prices/chainNetwork.ts, prices/chainActivity.ts). Bulk endpoints, not
// one request per height: measured on this node, 2,000 headers come back
// in ~0.16s and 400 full blocks in ~0.2s.

const REQUEST_TIMEOUT_MS = 30_000

export interface NodeHeader {
  id: string
  height: number
  timestamp: number
  difficulty: number
}

export interface NodeTx {
  id: string
  inputs: { boxId: string }[]
  outputs: { boxId: string; value: number; ergoTree: string; assets?: { tokenId: string; amount: number }[]; additionalRegisters?: Record<string, string> }[]
}

export interface NodeFullBlock {
  header: NodeHeader
  blockTransactions: { transactions: NodeTx[] }
}

export async function nodeHeights(): Promise<{ headersHeight: number; fullHeight: number } | null> {
  try {
    const res = await fetch(`${NODE_URL}/info`, { signal: AbortSignal.timeout(10_000) })
    if (!res.ok) return null
    const info = (await res.json()) as { headersHeight?: number | null; fullHeight?: number | null }
    return { headersHeight: info.headersHeight ?? 0, fullHeight: info.fullHeight ?? 0 }
  } catch {
    return null
  }
}

// Headers for heights from..to inclusive, in height order. Null unless the
// node returned exactly that contiguous range, so callers never record a
// partial batch.
export async function headersInRange(from: number, to: number): Promise<NodeHeader[] | null> {
  try {
    // chainSlice's range is (fromHeight, toHeight].
    const res = await fetch(`${NODE_URL}/blocks/chainSlice?fromHeight=${from - 1}&toHeight=${to}`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!res.ok) return null
    const raw = (await res.json()) as { id: string; height: number; timestamp: number; difficulty: number | string }[]
    const headers = raw
      .filter((h) => h.height >= from && h.height <= to)
      .sort((a, b) => a.height - b.height)
      .map((h) => ({ id: h.id, height: h.height, timestamp: h.timestamp, difficulty: Number(h.difficulty) }))
    return headers.length === to - from + 1 ? headers : null
  } catch {
    return null
  }
}

// Full blocks for these header ids, in the same order. Null unless every
// one came back (the node only has full blocks up to its fullHeight).
export async function fullBlocks(headers: NodeHeader[]): Promise<NodeFullBlock[] | null> {
  try {
    const res = await fetch(`${NODE_URL}/blocks/headerIds`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(headers.map((h) => h.id)),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!res.ok) return null
    const blocks = (await res.json()) as NodeFullBlock[]
    const byId = new Map(blocks.map((b) => [b.header.id, b]))
    const ordered = headers.map((h) => byId.get(h.id))
    return ordered.every((b) => b != null) ? (ordered as NodeFullBlock[]) : null
  } catch {
    return null
  }
}
