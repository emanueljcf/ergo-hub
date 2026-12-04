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
import { NODE_URL } from '../ergo/nodeClient.js'
import { fullBlocks, headersInRange } from '../ergo/nodeBlocks.js'
import { CONFIRMATIONS } from './chainNetwork.js'
import { db } from '../db/database.js'

const REQUEST_TIMEOUT_MS = 15_000
// Blocks per bulk fetch (ergo/nodeBlocks.ts). One request per height
// used to take ~350ms a block; bulk reads do 400 full blocks in ~0.2s.
const BATCH = 200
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

// Full blocks for heights from..to, in order, or null if any one is
// missing. Never a partial batch: see processFrom.
async function fetchBlocks(from: number, to: number): Promise<BlockData[] | null> {
  const headers = await headersInRange(from, to)
  if (!headers) return null
  const blocks = await fullBlocks(headers)
  if (!blocks) return null
  return blocks.map((b) => ({ height: b.header.height, timestamp: b.header.timestamp, transactions: b.blockTransactions.transactions }))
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

// The height the replay works up to: the node's last full block, minus a
// few confirmations so a short reorg can't land a block in the balances.
export async function getChainTipHeight(): Promise<number | null> {
  const info = await fetchJson<{ fullHeight: number | null }>(`${NODE_URL}/info`)
  return info?.fullHeight ? info.fullHeight - CONFIRMATIONS : null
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
//
// Every block must be applied exactly once, in order. The first version
// skipped a height whose fetch failed and still moved progress past it,
// so that block's spends were never debited: by 2026-12-04 wallets summed
// to 269.8M ERG (more than will ever exist), e.g. a 1.65M ERG box created
// at 460,530 and spent at 460,600 was still counted. Now a batch is fetched
// whole or not at all, and a batch's balance changes, snapshots and
// progress commit in one transaction, so a crash can't apply a block twice.
async function processFrom(startHeight: number, tip: number, initialDay: string | null): Promise<void> {
  let currentDay = initialDay
  let lastCompleteHeight = startHeight - 1

  for (let height = startHeight; height <= tip; ) {
    const to = Math.min(height + BATCH - 1, tip)
    const blocks = await fetchBlocks(height, to)
    if (!blocks) return // retried from this same height next cycle

    applyBatch(() => {
      for (const block of blocks) {
        const day = dayKey(block.timestamp)
        if (currentDay !== null && day !== currentDay) {
          recordHolderSnapshot(currentDay, lastCompleteHeight, getCurrentHolderCounts())
        }
        applyBlock(block)
        currentDay = day
        lastCompleteHeight = block.height
      }
      setBackfillProgress(lastCompleteHeight, currentDay)
    })

    height = to + 1
  }
}

const applyBatch = db.transaction((fn: () => void) => fn())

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
    // Height 1 is the first block (there is no block 0).
    await processFrom(Math.max(1, progress.lastProcessedHeight + 1), tip, progress.lastSnapshotDate)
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
