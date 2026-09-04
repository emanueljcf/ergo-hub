import { Subscriber } from 'zeromq'
import { getTrackedTokenIds } from '../db/trackedTokens.js'
import { ensureTrackedTokensSelected } from './tokenSelection.js'
import { refreshSwaps } from './swaps.js'

const ZMQ_URL = process.env.ERGO_ZMQ_URL ?? 'tcp://localhost:9060'
// Bounded, not "fire all ~180 at once" — found via code review: every
// other bulk per-token job in this codebase deliberately processes tokens
// a few at a time specifically to avoid overwhelming the node/public API;
// this handler was the one exception, firing up to ~180 unawaited
// requests simultaneously on every single block (~every 2 minutes).
const CONCURRENCY = 10

// Fed by cruxfinance/ergo-node-zmqpub (a lightweight Ergo P2P peer that
// forwards new-block/mempool announcements over ZMQ) running against our
// own node — see ~/ergo-node-zmqpub. Only "newHeight" is used: the same
// "confirmed, not mempool" choice already made for swap detection, just
// triggered by a push the instant a block lands instead of waiting out the
// polling cache TTL. If the publisher isn't running, this fails silently —
// polling in swaps.ts already covers real data on its own; this is purely
// a latency upgrade, not a dependency.
export async function startZmqFeed(): Promise<void> {
  const sock = new Subscriber()
  try {
    sock.connect(ZMQ_URL)
    sock.subscribe('newHeight')
  } catch (err) {
    console.warn(`[zmq] could not connect to ${ZMQ_URL}, staying on polling only:`, err)
    return
  }

  console.log(`[zmq] subscribed to newHeight on ${ZMQ_URL}`)
  await ensureTrackedTokensSelected()

  try {
    for await (const [topic] of sock) {
      if (topic.toString() !== 'newHeight') continue
      const tokenIds = Object.values(getTrackedTokenIds())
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
