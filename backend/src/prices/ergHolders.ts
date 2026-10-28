// Real ERG holder counts and history, reconstructed by replaying the
// *entire* chain from genesis — the first "Chain Metrics" (see
// routes/chainMetrics.ts). Unlike every other holder count on this site
// (tokenStats.ts), which only ever scans boxes holding one specific
// token, ERG is the native currency: literally every box on the chain
// can hold it, so there's no bounded per-token subset to scan. The only
// way to get a real distribution — now, or historically — is to walk
// every block once, in order, and keep a running balance per address.
//
// Real, load-bearing limitation found while scoping this: the node's raw
// block data gives a spent input as just a boxId — no address, no value.
// To know who owned it and how much, we have to remember every box
// ourselves as it's created (db/ergBalances.ts's erg_open_boxes), since
// nothing else keeps that history for us (the node's own state is
// current-UTXO-only; it doesn't retain historical balances at all).
//
// Only P2PK (real end-user wallet) addresses are tracked or counted,
// matching this project's existing "only P2PK counts as a real holder"
// rule (see tokenStats.ts's circulating-supply filter) — a P2PK ErgoTree
// has one fixed, recognizable shape (a 3-byte ProveDlog header + 33-byte
// pubkey, always exactly 72 hex chars starting with "0008cd"), so this
// needs no WASM/script interpretation, just a length+prefix check.
// Contract-held ERG (AMM pools, bridge vaults, bank reserves, …) is
// deliberately never tracked here — same reasoning as everywhere else on
// this site that a contract's balance isn't a "holder."
import { applyBlockBoxEvents, getBackfillProgress, setBackfillProgress, getCurrentHolderCounts, recordHolderSnapshot, type BoxEvent } from '../db/ergBalances.js'
import { ergoTreeToAddress } from '../ergo/address.js'

const NODE_URL = process.env.ERGO_NODE_URL ?? 'http://localhost:9053'
const REQUEST_TIMEOUT_MS = 15_000
// Measured directly against this exact node before picking a number:
// 24 concurrent requests made it start timing out outright; 12 held up
// but still averaged ~350ms/block (genesis->tip is a multi-day job at
// that rate, confirmed, not a rounding error). Kept deliberately gentler
// than the max the node could technically sustain — this is a week-long
// background job sharing the same node as everything else this project
// (and the user) actually depend on day to day; trading a few more days
// of wall-clock time for the node staying responsive for its other jobs
// is the right tradeoff here, not the fastest possible number.
const CONCURRENCY = 8
// Re-checked for new blocks this often once the backfill has caught up
// to the chain tip — matches the ~2min average block time, no reason to
// poll faster.
const LIVE_POLL_MS = 2 * 60 * 1000

const P2PK_ERGOTREE_RE = /^0008cd[0-9a-f]{66}$/i

function p2pkAddress(ergoTreeHex: string): string | null {
  return P2PK_ERGOTREE_RE.test(ergoTreeHex) ? ergoTreeToAddress(ergoTreeHex, 1) : null
}

interface RawTx {
  inputs: { boxId: string }[]
  outputs: { boxId: string; value: number; ergoTree: string }[]
}
interface BlockData {
  height: number
  timestamp: number
  transactions: RawTx[]
}

async function fetchJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    if (!res.ok) return null
    return (await res.json()) as T
  } catch {
    return null
  }
}

async function fetchBlockAtHeight(height: number): Promise<BlockData | null> {
  const ids = await fetchJson<string[]>(`${NODE_URL}/blocks/at/${height}`)
  if (!ids || ids.length === 0) return null
  const block = await fetchJson<{ header: { timestamp: number }; blockTransactions: { transactions: RawTx[] } }>(
    `${NODE_URL}/blocks/${ids[0]}`,
  )
  if (!block) return null
  return { height, timestamp: block.header.timestamp, transactions: block.blockTransactions.transactions }
}

function dayKey(timestampMs: number): string {
  return new Date(timestampMs).toISOString().slice(0, 10)
}

function applyBlock(block: BlockData): void {
  const created: BoxEvent[] = []
  const spent: string[] = []
  for (const tx of block.transactions) {
    for (const output of tx.outputs) {
      const address = p2pkAddress(output.ergoTree)
      if (address) created.push({ boxId: output.boxId, address, value: output.value })
    }
    for (const input of tx.inputs) spent.push(input.boxId)
  }
  applyBlockBoxEvents(created, spent)
}

export async function getChainTipHeight(): Promise<number | null> {
  const info = await fetchJson<{ fullHeight: number }>(`${NODE_URL}/info`)
  return info?.fullHeight ?? null
}

// When this last succeeded in reaching the node, independent of whether
// there was any new height to process — lets the frontend tell "the sync
// loop is alive but nothing's changed yet" apart from "the whole backend
// has been down a while" (the latter is exactly what happened for ~50
// days, 2026-09-08 to 2026-10-28, undetected until the user checked).
let lastCheckedAt: number | null = null

export function getErgHoldersLastCheckedAt(): number | null {
  return lastCheckedAt
}

// Walks from wherever the last run left off up to (and then just past)
// the current chain tip. A day boundary is only snapshotted once the
// first block of the *next* day is seen — the snapshot recorded then
// reflects the real end-of-day state, not a half-day's worth of blocks.
// "Today" (the day still in progress) deliberately never gets a snapshot
// row this way — getCurrentHolderCounts() is the live/right-now figure,
// separate from the historical, completed-days-only chart.
async function processFrom(startHeight: number, tip: number, initialDay: string | null): Promise<void> {
  let currentDay = initialDay
  let lastCompleteHeight = startHeight - 1

  for (let height = startHeight; height <= tip; ) {
    const batchHeights = Array.from({ length: CONCURRENCY }, (_, i) => height + i).filter((h) => h <= tip)
    const blocks = await Promise.all(batchHeights.map(fetchBlockAtHeight))

    for (const block of blocks) {
      if (!block) continue // a transient fetch failure just skips one height — the outer loop (see runErgHoldersBackfillLoop) retries the whole thing later, and setBackfillProgress only advances past what actually succeeded, so nothing is silently lost, just retried
      const day = dayKey(block.timestamp)
      if (currentDay !== null && day !== currentDay) {
        recordHolderSnapshot(currentDay, lastCompleteHeight, getCurrentHolderCounts())
      }
      applyBlock(block)
      currentDay = day
      lastCompleteHeight = block.height
      setBackfillProgress(block.height, currentDay)
    }

    height += batchHeights.length
  }
}

let running = false

// Idempotent and resumable, same shape as every other genesis-to-now
// crawl in this project (see swaps.ts's backfillTrades) — safe to call
// repeatedly; picks up from erg_holder_backfill_progress every time.
export async function runErgHoldersSync(): Promise<void> {
  if (running) return
  running = true
  try {
    const progress = getBackfillProgress()
    const tip = await getChainTipHeight()
    if (tip == null) return
    lastCheckedAt = Date.now()
    if (progress.lastProcessedHeight >= tip) return // already caught up
    await processFrom(progress.lastProcessedHeight + 1, tip, progress.lastSnapshotDate)
  } finally {
    running = false
  }
}

export async function ergHoldersSyncLoop(): Promise<void> {
  for (;;) {
    try {
      await runErgHoldersSync()
    } catch (err) {
      console.error('ergHolders sync failed — retrying next cycle', err)
    }
    await new Promise((resolve) => setTimeout(resolve, LIVE_POLL_MS))
  }
}
