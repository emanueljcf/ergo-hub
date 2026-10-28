import { fallbackErgoClient } from '../ergo/fallbackClient.js'
import {
  upsertBoxes,
  markSpent,
  getBoxStatus,
  getUnspentBoxIds,
  isBootstrapped,
  markBootstrapped,
  type BoxInput,
} from '../db/tokenBoxes.js'
import { getTrackedTokenIds } from '../db/trackedTokens.js'
import { ensureTrackedTokensSelected } from './tokenSelection.js'

const SYNC_PAGE_SIZE = 100

// One-time per token: same call tokenStats.ts used to make live every 15
// minutes, except now it only ever runs once — the result is persisted
// into token_boxes instead of held in memory and thrown away.
export async function bootstrapTokenBoxes(tokenId: string): Promise<void> {
  if (isBootstrapped(tokenId)) return

  const boxes = await fallbackErgoClient.getUnspentHoldersByTokenId(tokenId)
  if (boxes.length > 0) {
    upsertBoxes(
      tokenId,
      boxes.map((b) => ({ boxId: b.boxId, address: b.address, amountRaw: b.amount, decimals: b.decimals })),
    )
  }
  markBootstrapped(tokenId)
}

// Incremental: reconciles the most recent box-history page (the same data
// swaps.ts already fetches for trade detection — no extra API load beyond
// what's already happening) against our local token_boxes. A box we
// haven't seen before gets inserted; a box we have on record as unspent
// that now shows a spentTransactionId gets flagged spent. This is what
// replaces re-fetching every unspent box from scratch on every refresh.
export async function syncTokenBoxes(tokenId: string): Promise<void> {
  if (!isBootstrapped(tokenId)) {
    await bootstrapTokenBoxes(tokenId)
    return
  }

  const items = await fallbackErgoClient.getTokenBoxHistory(tokenId, SYNC_PAGE_SIZE)

  const toInsert: BoxInput[] = []
  const toMarkSpent: string[] = []

  for (const item of items) {
    const asset = item.assets.find((a) => a.tokenId === tokenId)
    if (!asset) continue

    const status = getBoxStatus(tokenId, item.boxId)
    if (status === 'unknown') {
      toInsert.push({ boxId: item.boxId, address: item.address, amountRaw: asset.amount, decimals: asset.decimals })
      if (item.spentTransactionId) toMarkSpent.push(item.boxId) // created and already spent within this window
    } else if (status === 'unspent' && item.spentTransactionId) {
      toMarkSpent.push(item.boxId)
    }
  }

  if (toInsert.length > 0) upsertBoxes(tokenId, toInsert)
  if (toMarkSpent.length > 0) markSpent(tokenId, toMarkSpent)
}

// Full reconciliation against ground truth — fetches every box that's
// *actually* unspent right now and true-ups the local index against it,
// instead of trusting the incremental sync's ~100-item window alone.
//
// Found via code review, confirmed real: syncTokenBoxes only ever looks
// at the ~100 most recently *created* boxes for a token. A box that was
// unspent at bootstrap and gets spent later, after 100+ newer boxes have
// since been created for the same token, falls outside that window
// forever — it never gets marked spent, and circulating supply/holders/
// market cap silently and permanently inflate. bootstrapTokenBoxes only
// ever runs once per token (guarded by isBootstrapped), so nothing else
// self-corrects this. This function is the fix: called periodically (see
// resyncAllTrackedTokensLoop below), it's the same real-cost call
// bootstrapTokenBoxes makes, just re-run and diffed against what we
// currently believe instead of only running once.
export async function resyncTokenBoxes(tokenId: string): Promise<void> {
  if (!isBootstrapped(tokenId)) {
    await bootstrapTokenBoxes(tokenId)
    return
  }

  const fresh = await fallbackErgoClient.getUnspentHoldersByTokenId(tokenId)
  const freshIds = new Set(fresh.map((b) => b.boxId))
  const localUnspentIds = getUnspentBoxIds(tokenId)
  // An empty answer for a token we hold unspent boxes for is far more likely
  // a bad upstream response than every holder spending at once — applying it
  // would mark the whole token spent.
  if (fresh.length === 0 && localUnspentIds.size > 0) return

  // Anything we currently believe is unspent but isn't in the fresh
  // ground-truth list has actually been spent — exactly the drift the
  // incremental sync's window misses.
  const toMarkSpent = [...localUnspentIds].filter((id) => !freshIds.has(id))
  if (toMarkSpent.length > 0) markSpent(tokenId, toMarkSpent)

  // Upsert is a safe no-op for boxes already on record (ON CONFLICT DO
  // NOTHING in upsertBoxes) — this only actually inserts anything for a
  // box that somehow never made it into the index at all.
  if (fresh.length > 0) {
    upsertBoxes(
      tokenId,
      fresh.map((b) => ({ boxId: b.boxId, address: b.address, amountRaw: b.amount, decimals: b.decimals })),
    )
  }
}

// Every tracked token, one at a time (same reasoning as every other bulk
// per-token job in this codebase — sequential is deliberately gentler on
// the fallback public API than fanning out, and node-accelerated cost per
// token is small anyway). A long interval is appropriate: this exists to
// catch slow drift, not to replace the incremental sync's near-real-time
// behavior.
const RESYNC_INTERVAL_MS = 6 * 60 * 60 * 1000
// The first pass used to wait the full 6h, so any restart reset the clock —
// with frequent restarts (and a 50-day outage) it effectively never ran.
// Found 2026-10-28: the local index had drifted up to ~9x the real unspent
// box count on some tokens (hodlERG3: 1,253 vs 134, confirmed against both
// the node and the public Explorer), inflating holders/supply/market cap.
const FIRST_RESYNC_DELAY_MS = 15 * 60 * 1000

async function resyncAllTrackedTokensLoop(): Promise<void> {
  await ensureTrackedTokensSelected()
  let delay = FIRST_RESYNC_DELAY_MS
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, delay))
    delay = RESYNC_INTERVAL_MS
    for (const tokenId of Object.values(getTrackedTokenIds())) {
      try {
        await resyncTokenBoxes(tokenId)
      } catch {
        // best-effort — this token's drift (if any) gets caught next cycle
      }
    }
  }
}

void resyncAllTrackedTokensLoop()
