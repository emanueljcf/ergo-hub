import { getAllMarkets } from './markets.js'
import { insertTrackedTokens, getTrackedTokens, type TrackedToken } from '../db/trackedTokens.js'

// Every Ergo token with a real, currently-active ERG-quoted market on
// ANY known DEX (not just Spectrum — see markets.ts, which also reads
// Lithos/Crux pools directly from the chain) gets tracked — full treatment
// (swap detection, trade ledger, local balance index, on-chain metadata),
// same as every other tracked token, no separate "curated" tier. This used
// to pick a top-20-by-market-cap subset instead; the user explicitly asked
// to drop that distinction and cover every real Ergo token, "custe o que
// custar" — see project memory for the full request.
//
// Ranking here is by cumulative volume/liquidity (already returned free by
// getAllMarkets(), no extra request) purely for display order —
// there's no cost-driven reason to compute real market cap during sync
// anymore, since every synced token gets bootstrapped into the local box
// index regardless (see tokenStats.ts), and that's what computes the real
// market cap actually shown once it's ready. The old version's real-
// market-cap-during-selection logic existed specifically to decide which
// ~20 of ~180 tokens were worth that expense; with no subset being
// chosen, that reason is gone. (The P2PK-only real-circulating-supply
// fix that logic needed — see tokenStats.ts's decodeErgoAddressType
// filter — still applies wherever market cap is actually computed.)
// Kept in sync with routes/prices.ts's MANUALLY_HIDDEN_TOKEN_IDS (same
// reasoning: USE's only "pool" is a 0.004 ERG dust box, zero real trades
// ever, confirmed 2026-10-28 independently against CruxFinance's own
// backend too). Filtering it out here as well stops every future sync
// from re-affirming it as tracked, so the backend stops spending
// resources (box-index bootstrap, swap-detection polling, trade backfill)
// on a token with nothing real to track — the already-inserted row is
// left alone (not deleted), it just stops being reinforced.
const MANUALLY_EXCLUDED_TOKEN_IDS = new Set([
  'a55b8735ed1a99e46c2c89f8994aacdf4b1109bdcf682f1e5b34479c6e392669', // USE (DexyUSD)
])

// A floor on the market's own volumeErg/liquidityErg (see markets.ts) a
// candidate must clear before it's tracked at all — not applied to a
// token that's already tracked (see the filter below), only to new
// entries. Without this, reading Lithos/Crux pools directly from the
// chain (instead of through a price API that already implicitly filters
// out most test listings) would track every freshly-deployed test/dust
// pool the moment it appears, the same failure mode ergo-arb-agent found
// and fixed the same way (MIN_ERG_LIQUIDITY = 50, caught Crux's own
// pre-launch CRUX pool at ~10.7 ERG and Lithos's thin FAKU pool at ~15
// ERG — see that project's CLAUDE.md). Applied uniformly across sources,
// not just the new on-chain ones, since a Spectrum dust pool (USE, see
// MANUALLY_EXCLUDED_TOKEN_IDS above) is exactly the same problem with a
// different cause — this is meant to make that kind of manual exclusion
// unnecessary going forward, not just cover the newly-added sources.
export const MIN_ERG_LIQUIDITY = 50

let firstSyncPromise: Promise<void> | null = null

// Memoized so every module that needs the tracked-token set to exist
// before it starts (tokenStats, swaps, tokenMeta, zmqFeed all call this at
// the top of their own bootstrap routine) can safely await just the FIRST
// sync without coordinating import order or racing each other — later,
// periodic syncs (see syncTrackedTokensLoop below) aren't awaited by
// anyone, they just keep the set current in the background.
export function ensureTrackedTokensSelected(): Promise<void> {
  if (!firstSyncPromise) firstSyncPromise = syncTrackedTokens()
  return firstSyncPromise
}

async function syncTrackedTokens(): Promise<void> {
  const markets = await getAllMarkets().catch(() => [])
  if (markets.length === 0) return // try again next cycle — nothing persisted yet, harmless no-op

  const alreadyTrackedIds = new Set(getTrackedTokens().map((t) => t.tokenId))
  const ranked = markets
    .filter(
      (m) =>
        m.symbol.trim().length > 0 &&
        !MANUALLY_EXCLUDED_TOKEN_IDS.has(m.tokenId) &&
        (m.volumeErg >= MIN_ERG_LIQUIDITY || alreadyTrackedIds.has(m.tokenId)),
    )
    .sort((a, b) => b.volumeErg - a.volumeErg)
  const rows: TrackedToken[] = ranked.map((m, i) => ({ symbol: m.symbol.trim(), tokenId: m.tokenId, rank: i + 1 }))
  insertTrackedTokens(rows)
}

// DEX listings aren't static — a new token can get its first pool at
// any time, on any known DEX. Re-syncing periodically (instead of the old one-time-ever
// selection) is what makes that "just show up" without a restart: an
// already-tracked token keeps its row (see db/trackedTokens.ts's
// collision handling), a genuinely new one gets added.
const SYNC_INTERVAL_MS = 30 * 60 * 1000

async function syncTrackedTokensLoop(): Promise<void> {
  await ensureTrackedTokensSelected()
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, SYNC_INTERVAL_MS))
    try {
      await syncTrackedTokens()
    } catch {
      // best-effort — try again next interval
    }
  }
}

void syncTrackedTokensLoop()
