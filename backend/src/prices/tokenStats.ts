import { getHolderSummary, isBootstrapped } from '../db/tokenBoxes.js'
import { bootstrapTokenBoxes } from './balanceSync.js'
import { getAddressLabel } from '../ergo/labels.js'
import { decodeErgoAddressType } from '../ergo/address.js'
import { getTrackedTokenIds } from '../db/trackedTokens.js'
import { ensureTrackedTokensSelected } from './tokenSelection.js'

export interface HolderEntry {
  address: string
  amount: number
  label: string | null
  // Whether this holder is a real end-user wallet (P2PK) vs a contract
  // (P2S/P2SH — a pool, vault, bank reserve, etc.). circulatingSupply
  // only counts P2PK balances, so "this holder's % of supply" only means
  // anything for a P2PK holder — a contract's amount divided by
  // circulatingSupply can come out well over 100% (found via code review:
  // SigUSD's bank contract, holding ~99.9997% of declared supply as an
  // unsold reserve, showed as a holder with a six-figure percentage).
  // Consumers should only compute/show a percentage when this is true.
  isP2PK: boolean
}

export interface TokenStats {
  circulatingSupply: number
  holders: number
  topHolders: HolderEntry[]
}

// Holders/circulating supply are a local SQL query (see db/tokenBoxes.ts)
// instead of a live paginated fetch against the public Explorer API — that
// expensive fetch only happens once, ever, per token
// (prices/balanceSync.ts's bootstrapTokenBoxes), kicked off in the
// background below and kept current afterward by incremental sync (see
// balanceSync.ts, wired into the ZMQ feed and the swap-polling fallback).
// From here on this is just reading whatever the local index currently
// says, which is why it's synchronous and no longer needs the multi-minute
// stale-while-revalidate dance the old live-recompute version did — a
// SQLite GROUP BY over a few thousand rows is milliseconds, not minutes.
//
// Circulating supply counts P2PK (real end-user wallet) balances only —
// anything held at a P2S/P2SH (smart-contract) address is excluded, since
// that's a bank/vault reserve, an AMM pool, a staking/lending lock, etc.,
// not tokens actually in someone's hands. This is what SigUSD needed a
// hand-picked address exclusion for originally (its bank contract holds
// ~99.9997% of "supply" as an unsold reserve) — generalizing to "exclude
// every non-P2PK holder" fixes that without needing to know SigUSD's bank
// address specifically, and catches the same failure mode on any other
// token with a similar reserve/vault pattern (confirmed necessary: a naive
// full-supply sum put a bridge-wrapped token's market cap in the trillions
// during initial top-20 selection, entirely from its bridge vault box).
// topHolders is NOT filtered the same way — a contract holding a big
// balance is real, useful information (e.g. "Phoenix HodlCOMET 10% Bank"
// shows up there, correctly labeled), it just isn't "circulating."
export function getTokenStats(): Record<string, TokenStats> {
  const data: Record<string, TokenStats> = {}

  for (const [symbol, tokenId] of Object.entries(getTrackedTokenIds())) {
    let rows: ReturnType<typeof getHolderSummary>
    try {
      rows = getHolderSummary(tokenId)
    } catch (err) {
      // One token's bad row shouldn't blank holder stats for every token.
      console.warn(`[tokenStats] ${symbol} holder summary failed`, err)
      continue
    }
    if (rows.length === 0) continue

    const decimals = rows[0].decimals
    const p2pkRows = rows.filter((r) => decodeErgoAddressType(r.address) === 1)
    const circulatingSupply = p2pkRows.reduce((sum, r) => sum + r.amount_raw, 0) / 10 ** decimals
    const topHolders: HolderEntry[] = rows.slice(0, 10).map((r) => ({
      address: r.address,
      amount: r.amount_raw / 10 ** decimals,
      label: getAddressLabel(r.address)?.label ?? null,
      isP2PK: decodeErgoAddressType(r.address) === 1,
    }))

    data[symbol] = { circulatingSupply, holders: p2pkRows.length, topHolders }
  }

  return data
}

// Bootstraps every tracked token's local box index in the background —
// idempotent (skips tokens already bootstrapped via isBootstrapped), so
// this is cheap on every pass except the first time a token is seen.
// Sequential per-token, same reasoning as before: this still fans out
// several concurrent page requests internally per token, and running
// multiple tokens' worth of that at once made the public API slower
// per-request in testing.
//
// This used to run once at boot and never again — a token whose bootstrap
// failed (a transient public-API blip) stayed unbootstrapped (holders/
// supply permanently "—") until the *next full process restart*. Found
// the hard way: COMET sat unbootstrapped for the 6 weeks this backend
// happened to stay up without a restart, completely silently. Trade
// backfill (see swaps.ts's backfillTrackedTokensLoop) already had this
// exact retry shape; bootstrap gets the same one now — loop with a retry
// delay, re-check the tracked-token set each pass (so a token added later
// gets picked up too).
//
// This must never fully exit (an earlier version had `if (allDone) break`
// here) — tokenSelection.ts's syncTrackedTokensLoop can add a genuinely
// new token at any later time (every 30 min), and a loop that already
// returned never bootstraps it: the exact COMET bug above, reintroduced
// for any token tracked after the *first* time everything caught up.
// Instead: short retry delay while any token still needs bootstrapping,
// a longer idle delay once everything's caught up (just rechecking for
// newly-tracked tokens) — same dual-delay shape as backfillTrackedTokensLoop.
const BOOTSTRAP_RETRY_DELAY_MS = 10 * 60 * 1000
const BOOTSTRAP_IDLE_RECHECK_DELAY_MS = 30 * 60 * 1000

async function bootstrapAllTrackedTokensLoop(): Promise<void> {
  await ensureTrackedTokensSelected()
  for (;;) {
    const trackedIds = Object.values(getTrackedTokenIds())
    let anyStillWorking = false

    for (const tokenId of trackedIds) {
      if (isBootstrapped(tokenId)) continue
      try {
        await bootstrapTokenBoxes(tokenId)
      } catch {
        anyStillWorking = true // best-effort — retried next cycle rather than abandoned
      }
    }

    await new Promise((resolve) =>
      setTimeout(resolve, anyStillWorking ? BOOTSTRAP_RETRY_DELAY_MS : BOOTSTRAP_IDLE_RECHECK_DELAY_MS),
    )
  }
}

void bootstrapAllTrackedTokensLoop()
