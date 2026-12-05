// The Live view, pushed: while anyone is watching, the mempool and the
// newest blocks are re-read and every change is sent to the browsers over
// Server-Sent Events (GET /api/explorer/live/stream).
//
// When something changes: our node's ZMQ publisher (~/ergo-node-zmqpub)
// announces each new mempool transaction and block the moment our node
// hears of it, and we re-read at once. That needs a synced node: until
// then it stays quiet, and a short poll (every 3 s) of the same sources
// catches changes instead.
import { Subscriber } from 'zeromq'
import { getBlocks, getMempool, type MempoolView } from './source.js'
import type { XBlockSummary } from './model.js'

const ZMQ_URL = process.env.ERGO_ZMQ_URL ?? 'tcp://localhost:9060'
const POLL_MS = 3_000
const DEBOUNCE_MS = 300

export interface LiveSnapshot {
  mempool: MempoolView
  blocks: XBlockSummary[]
  tip: number | null
  // 'push' while the node's announcements arrive, else 'poll'.
  via: 'push' | 'poll'
}

type Client = (snapshot: string) => void
const clients = new Set<Client>()
let last: { key: string; json: string } | null = null
let timer: ReturnType<typeof setTimeout> | null = null
let running = false
let again = false
let lastPushAt = 0

async function refresh(fresh: boolean): Promise<void> {
  if (running) {
    again = true
    return
  }
  running = true
  try {
    // The mempool is always re-read; blocks (cached 10 s) only when told one came.
    const [mempool, blocks] = await Promise.all([getMempool(true), getBlocks(0, 12, fresh)])
    const snap: LiveSnapshot = { mempool, blocks, tip: blocks[0]?.height ?? null, via: Date.now() - lastPushAt < 5 * 60_000 ? 'push' : 'poll' }
    // Only what a viewer would see change: the tx list, the counts, the tip.
    const key = `${blocks[0]?.id}|${mempool.count}|${mempool.txs.map((t) => t.id).join(',')}|${snap.via}`
    if (key !== last?.key) {
      last = { key, json: JSON.stringify(snap) }
      for (const c of clients) c(last.json)
    }
  } catch {
    // both sources down for a moment: the next tick tries again
  } finally {
    running = false
    if (again) {
      again = false
      void refresh(true)
    }
  }
}

function schedule() {
  if (timer || clients.size === 0) return
  timer = setTimeout(() => {
    timer = null
    void refresh(false).finally(schedule)
  }, POLL_MS)
}

let debounce: ReturnType<typeof setTimeout> | null = null
function nudge() {
  lastPushAt = Date.now()
  if (clients.size === 0 || debounce) return
  debounce = setTimeout(() => {
    debounce = null
    void refresh(true)
  }, DEBOUNCE_MS)
}

let zmqStarted = false
async function startZmq(): Promise<void> {
  if (zmqStarted) return
  zmqStarted = true
  const sock = new Subscriber()
  try {
    sock.connect(ZMQ_URL)
    sock.subscribe('mempool')
    sock.subscribe('newBlock')
    for await (const _msg of sock) nudge()
  } catch (err) {
    console.warn('[live] ZMQ feed unavailable, polling only:', (err as Error).message)
  }
}

// A new watcher: gets the latest snapshot at once, then every change.
export const MAX_WATCHERS = 200

export function subscribeLive(send: Client): () => void {
  clients.add(send)
  void startZmq()
  if (last) send(last.json)
  else void refresh(false)
  schedule()
  return () => {
    clients.delete(send)
  }
}

export function liveWatchers(): number {
  return clients.size
}
