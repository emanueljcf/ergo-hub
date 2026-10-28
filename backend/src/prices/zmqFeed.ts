import { Subscriber } from 'zeromq'
import { getTrackedTokenIds } from '../db/trackedTokens.js'
import { ensureTrackedTokensSelected } from './tokenSelection.js'
import { refreshSwaps } from './swaps.js'
import { NODE_URL } from '../ergo/nodeClient.js'

const ZMQ_URL = process.env.ERGO_ZMQ_URL ?? 'tcp://localhost:9060'
// Bounded, not "fire all ~180 at once" — found via code review: every
// other bulk per-token job in this codebase deliberately processes tokens
// a few at a time specifically to avoid overwhelming the node/public API;
// this handler was the one exception, firing up to ~180 unawaited
// requests simultaneously on every single block (~every 2 minutes).
const CONCURRENCY = 10

// Fed by cruxfinance/ergo-node-zmqpub (a lightweight Ergo P2P peer that
// forwards new-block/mempool announcements over ZMQ) running against our
// own node — see ~/ergo-node-zmqpub. Confirmed-only, same choice as swap
// detection. If the publisher isn't running, this fails silently — polling
// in swaps.ts already covers real data on its own; this is purely a
// latency upgrade, not a dependency.
//
// "newBlock", not "newHeight": verified 2026-10-28 with an A/B against the
// publisher's original config that it never emits newHeight on this
// chain (that path deserializes the header with a 5.0.x library and
// silently swallows the failure on v4 headers, active since 2025-10-06) —
// so this feed had been a no-op since it was deployed. newBlock fires on
// the header announcement, before the node has indexed the block, hence
// the wait below: refreshing earlier would just re-read the previous state.
const INDEX_WAIT_MS = 90_000
const INDEX_POLL_MS = 2_000

async function indexedHeight(): Promise<number | null> {
  try {
    const res = await fetch(`${NODE_URL}/blockchain/indexedHeight`, { signal: AbortSignal.timeout(5_000) })
    return res.ok ? ((await res.json()) as { indexedHeight: number }).indexedHeight : null
  } catch {
    return null
  }
}

async function waitForIndexAbove(height: number): Promise<number | null> {
  const deadline = Date.now() + INDEX_WAIT_MS
  while (Date.now() < deadline) {
    const h = await indexedHeight()
    if (h != null && h > height) return h
    await new Promise((resolve) => setTimeout(resolve, INDEX_POLL_MS))
  }
  return null
}

export async function startZmqFeed(): Promise<void> {
  const sock = new Subscriber()
  try {
    sock.connect(ZMQ_URL)
    sock.subscribe('newBlock')
  } catch (err) {
    console.warn(`[zmq] could not connect to ${ZMQ_URL}, staying on polling only:`, err)
    return
  }

  console.log(`[zmq] subscribed to newBlock on ${ZMQ_URL}`)
  await ensureTrackedTokensSelected()
  let lastHeight = (await indexedHeight()) ?? 0

  try {
    for await (const [topic] of sock) {
      if (topic.toString() !== 'newBlock') continue
      // Announcements queued while a previous refresh ran are all covered by
      // one wait — the loop handles one message at a time.
      const height = await waitForIndexAbove(lastHeight)
      if (height == null) continue // index not advancing (e.g. reindexing) — polling still covers it
      lastHeight = height
      const tokenIds = Object.values(getTrackedTokenIds())
      // One line per block: this feed was silently dead for months once.
      console.log(`[zmq] block ${height} indexed — refreshing ${tokenIds.length} tokens`)
      // refreshSwaps alone is enough — its own completion chain (see
      // swaps.ts's startComputing) already calls syncTokenBoxes for every
      // tracked token once the swap computation finishes. Calling it here
      // too, as an earlier version did, made every tracked token's boxes
      // sync twice per block for no benefit (found via code review).
      for (let i = 0; i < tokenIds.length; i += CONCURRENCY) {
        const batch = tokenIds.slice(i, i + CONCURRENCY)
        await Promise.all(batch.map((tokenId) => refreshSwaps(tokenId).catch(() => {})))
      }
    }
  } catch (err) {
    console.warn('[zmq] feed stopped, staying on polling only:', err)
  }
}
