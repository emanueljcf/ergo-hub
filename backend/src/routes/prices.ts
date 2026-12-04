import type { FastifyInstance, FastifyBaseLogger } from 'fastify'
import { getErgRates, getErgMarketData, type ErgRates, type ErgMarketData } from '../prices/coingecko.js'
import { getAllMarkets, type ErgMarket } from '../prices/markets.js'
import { getTokenStats, type TokenStats, type HolderEntry } from '../prices/tokenStats.js'
import { getTrackedTokenIds, getTrackedTokens } from '../db/trackedTokens.js'
import { MIN_ERG_LIQUIDITY } from '../prices/tokenSelection.js'
import { getPoolReserves } from '../prices/swaps.js'
import { isPlausiblePoolReserve } from '../prices/swapDetection.js'
import { getNodeStats, type NodeStats } from '../prices/nodeStats.js'
import { getPeriodChanges, get24hVolume, getRecentTradePrice, type PeriodChanges } from '../prices/history.js'
import { getTokenMeta, type TokenMeta } from '../prices/tokenMeta.js'
import { ensureRosenAssetsLoaded, getRosenAssetTokenIds } from '../prices/rosenAssets.js'
import { getTradeStats } from '../db/trades.js'
import { getDexVolume } from '../prices/dexVolume.js'

// Building this payload touches a SQL query plus a base58 address decode
// per holder row for every tracked token (getTokenStats), a full trade-
// history scan per tracked token (getPeriodChanges), and 3 upstream
// fetches — at ~180 tracked tokens that's real, measured cost (~5s cold,
// confirmed directly with `time curl`). TTL is short — 15s, far under the
// ~2min average block time — so data still feels live.
const PRICES_TTL_MS = 15_000

// Hidden, not deleted: these tokenIds are excluded from every response
// this route builds (list, tokens, TVL) — no underlying trade/balance
// data is touched. Investigated 2026-10-28: USE's only "pool" Spectrum
// (and CruxFinance, independently confirmed against their own backend
// API) lists is a dust box — 0.004 ERG liquidity, zero trades ever since
// it was created — not a real market. tokenSelection.ts's MIN_ERG_LIQUIDITY
// gate (added later) and computeAutoHiddenTokenIds below now cover this
// class of problem automatically for anything discovered from here on —
// this manual list stays only for USE itself (already tracked before that
// gate existed) and as an escape hatch for a case neither rule catches.
// Revisit if a token here ever gets a real pool with real liquidity.
const MANUALLY_HIDDEN_TOKEN_IDS = new Set([
  'a55b8735ed1a99e46c2c89f8994aacdf4b1109bdcf682f1e5b34479c6e392669', // USE (DexyUSD) — see comment above
  // BBC — investigated 2026-12-02 (also independently flagged in the
  // sibling ergo-arb-agent project): no real ERG market anywhere. Its
  // Spectrum "markets" are BBC priced against other meme tokens (GIF,
  // DOBER) at absurd/zero rates, never ERG directly; its only Lithos pool
  // holds ~0.01 ERG. Not caught by computeAutoHiddenTokenIds below
  // because it has 163 real lifetime trades spread across ~2.5 years
  // (2024-04-28 to present) — real activity by that rule's definition,
  // just never with any real value behind it (priceErg ~1.3e-15).
  'fffe6122886e3b0ab9b72b401b39bf8d3f13580c1335a41d91d19deb8038ccd4', // BBC
])

// Automatic counterpart to the manual list above — for tokens discovered
// through tokenSelection.ts's MIN_ERG_LIQUIDITY gate (see that file) that
// slipped in anyway (e.g. an on-chain pool whose reserve was briefly
// pumped above the floor right at launch, then drained) or a brand-new
// listing that just never found real traders. Neither "All" nor "Spam
// off" should become a graveyard of dead pools that grows forever as more
// DEXs get added — but a token only ever earns this by BOTH being old
// enough to judge fairly AND still showing no real activity, never from
// being new: a genuinely new token with real liquidity/trades from day
// one is never touched by this, and keeps showing in "All" immediately.
// Same "hide, never delete" rule as MANUALLY_HIDDEN_TOKEN_IDS — nothing
// here removes a row from tracked_tokens/trades/token_boxes, it only
// leaves a market out of the payload those tables feed.
const STALE_GRACE_PERIOD_MS = 14 * 24 * 60 * 60 * 1000 // 14 days
const STALE_MAX_LIFETIME_TRADES = 5

function computeAutoHiddenTokenIds(
  tracked: ReturnType<typeof getTrackedTokens>,
  tradeCounts: Record<string, number>,
  marketsByTokenId: Map<string, ErgMarket>,
  rosenAssetTokenIds: Set<string>,
): Set<string> {
  const now = Date.now()
  const hidden = new Set<string>()
  for (const t of tracked) {
    // A real Rosen Bridge asset is exempt, same as the frontend's "Spam
    // off" tab (Home.tsx) already exempts them from its own trade-count
    // filter — some real bridged assets (rsLQ, rsDOG, rsMIM, rsGIZMO, all
    // confirmed live in the real registry) genuinely have near-zero
    // trades/liquidity in our own ledger despite being real, not spam.
    // Found live while first validating this rule: without this check it
    // hid exactly those four alongside real meme/rug tokens like the same
    // age/trade profile.
    if (rosenAssetTokenIds.has(t.tokenId)) continue
    if (t.addedAt == null || now - t.addedAt < STALE_GRACE_PERIOD_MS) continue
    const trades = tradeCounts[t.tokenId] ?? 0
    if (trades >= STALE_MAX_LIFETIME_TRADES) continue
    const liquidity = marketsByTokenId.get(t.tokenId)?.volumeErg ?? 0
    if (liquidity < MIN_ERG_LIQUIDITY) hidden.add(t.tokenId)
  }
  return hidden
}

async function buildPricesPayload(log: FastifyBaseLogger) {
  const [rates, allMarketsRaw, ergMarketData, nodeStats] = await Promise.all([
    getErgRates().catch(() => null as ErgRates | null),
    getAllMarkets().catch(() => [] as ErgMarket[]),
    getErgMarketData().catch(() => null as ErgMarketData | null),
    getNodeStats().catch(() => null as NodeStats | null),
    // Not destructured — just makes sure the very first payload build
    // waits for the (rare, 6h-refreshed) Rosen Bridge registry to load at
    // least once before getRosenAssetTokenIds() is read below, rather
    // than serving an empty set for however long that first fetch takes.
    ensureRosenAssetsLoaded().catch(() => undefined),
  ])
  // tradeCounts/trackedTokens are read here (not down where tokens[] used
  // to compute them) because computeAutoHiddenTokenIds below needs both
  // before the hide filter runs.
  const { counts: tradeCountsForHiding, volumesErg: ledgerVolumesErg } = getTradeStats()
  const autoHiddenTokenIds = computeAutoHiddenTokenIds(
    getTrackedTokens(),
    tradeCountsForHiding,
    new Map(allMarketsRaw.map((m) => [m.tokenId, m])),
    new Set(getRosenAssetTokenIds()),
  )
  // Filtered once, here, so every downstream use (marketsByTokenId, list,
  // TVL) is automatically clean — see MANUALLY_HIDDEN_TOKEN_IDS and
  // computeAutoHiddenTokenIds above.
  //
  // Price: our own ledger's recent trades win over the DEX API's when they
  // exist and agree — see getRecentTradePrice for why.
  const allMarkets = allMarketsRaw
    .filter((m) => !MANUALLY_HIDDEN_TOKEN_IDS.has(m.tokenId) && !autoHiddenTokenIds.has(m.tokenId))
    .map((m) => {
      const recent = getRecentTradePrice(m.tokenId)
      return recent != null ? { ...m, priceErg: recent } : m
    })
  // Synchronous now — a local SQL query, not a live public-API fetch (see
  // tokenStats.ts) — but still wrapped in try/catch: this used to be an
  // async call inside the Promise.all above with its own .catch(), and
  // losing that error isolation was a real regression found by code
  // review — a single throw here (e.g. SQLITE_BUSY from one of the
  // background sync loops writing concurrently) used to only cost this
  // handler token stats; without the guard it 500s the whole /api/prices
  // response, taking ergUsd/allMarkets/nodeStats down with it even though
  // those all resolved fine.
  let stats: Record<string, TokenStats> = {}
  try {
    stats = getTokenStats()
  } catch (err) {
    log.error(err, 'getTokenStats() failed — serving prices without holder/supply stats')
  }
  // On-chain EIP-004 registration data (name/description/declared total
  // supply) — fetched once per token at boot, never re-polled (see
  // tokenMeta.ts), so this is also just a synchronous read. Same
  // error-isolation reasoning as stats above.
  let meta: Record<string, TokenMeta> = {}
  try {
    meta = getTokenMeta()
  } catch (err) {
    log.error(err, 'getTokenMeta() failed — serving prices without description/totalSupply')
  }
  const trackedTokenIds = getTrackedTokenIds()
  // allMarkets already covers every ERG-quoted market on any known DEX
  // (Spectrum's API, plus Lithos/Crux read on-chain — see markets.ts),
  // deduped by tokenId — looking tracked tokens up here instead of a
  // separate fetch removes the need for a second, ticker-name-based
  // lookup that could silently drift out of sync with the DEXes' actual
  // listings (the old TICKER_MAP approach this replaced).
  const marketsByTokenId = new Map(allMarkets.map((m) => [m.tokenId, m]))

  const ergUsd = rates?.usd ?? null
  // How many units of each currency equal 1 USD — every price/volume
  // figure below is computed in USD, so the frontend converts to EUR/BTC
  // by multiplying through this map instead of re-deriving from ERG
  // amounts (which would drift if EUR/BTC ever got their own
  // ERG-denominated source). ERG included the same way (1/ergUsd = how
  // many ERG equal 1 USD) so the frontend's currency selector can treat
  // ERG as just another display currency for site-wide aggregate figures
  // that have no dedicated real ERG field of their own (e.g. TVL, CEX
  // volume) — per-token prices/volumes still prefer their own real
  // ERG-denominated fields (priceErg, volumeErgTotal, etc.) over this
  // conversion where both exist, since those come straight from the
  // trade ledger rather than a derived rate.
  const fxPerUsd = rates
    ? { USD: 1, EUR: rates.eur / rates.usd, BTC: rates.btc / rates.usd, ERG: 1 / rates.usd }
    : null

  const tokens: Record<
    string,
    {
      tokenId: string
      priceErg: number
      priceUsd: number | null
      volumeErgTotal: number
      volumeUsdTotal: number | null
      volume24hErg: number | null
      volume24hUsd: number | null
      marketCapUsd: number | null
      marketCapErg: number | null
      holders: number | null
      circulatingSupply: number | null
      topHolders: HolderEntry[]
      periods: PeriodChanges | null
      description: string | null
      totalSupply: number | null
      // Real lifetime trade count from the ledger — powers the
      // frontend's "Spam off" filter tab. Deliberately a count of real
      // trades, not a volume threshold: a spam/rug token can still show
      // real ERG volume from a handful of large trades, so this is a
      // different, complementary signal.
      tradeCount: number
    }
  > = {}
  const tradeCounts = tradeCountsForHiding

  for (const [symbol, tokenId] of Object.entries(trackedTokenIds)) {
    const market = marketsByTokenId.get(tokenId)
    if (!market) continue // no active pool on any known DEX right now — self-heals next poll if one reappears

    // Per-token try/catch — one token's data throwing (a SQL error, a bad
    // row) shouldn't cost every other token its place in the response.
    // Same error-isolation reasoning as stats/meta above.
    try {
      const priceUsd = ergUsd != null ? market.priceErg * ergUsd : null
      const tokenStats = stats[symbol]
      const volumeUsdTotal = ergUsd != null ? market.volumeErg * ergUsd : null
      // Real, genuinely time-windowed — built from our own trade ledger,
      // unlike volumeErgTotal below (see spectrum.ts for why that one
      // isn't a 24h figure despite living in a "price-tracking" API).
      const real24h = get24hVolume(tokenId)
      const tokenMeta: TokenMeta | undefined = meta[symbol]

      // price × circulatingSupply is only a real market cap if the price
      // itself reflects a real market — found via a real bug: a token
      // with a genuine Spectrum pool but almost no lifetime trading (a
      // handful of dollars, sometimes one trade ever) produced market
      // caps into the billions once multiplied against a large declared
      // supply. Worst case found: GCTT ("Git Circles Testing Token") —
      // 999,999,995,462 of its 1 trillion supply sitting untouched in one
      // wallet, a $0.023 price set by $8 of lifetime volume, extrapolated
      // to a $23 BILLION market cap. The price and the supply are each
      // individually real; extrapolating one $8 trade to the value of a
      // trillion-token supply isn't. $20 of real lifetime volume is a
      // low, deliberately permissive bar — it clears every token with
      // even a modest real trading history while catching every case
      // found this way (also "Elehmental Book" $36M on $0.11, "Love God"
      // $4M on $0, "BTC" $258K on $0.26, "ADA" $224K on $18, ...).
      //
      // Lifetime volume is the larger of Spectrum's (its own pool only) and
      // our ledger's (every pool we detect swaps on). Found via a real bug:
      // COS (812 ERG of real ledger volume) and eRSN (19k trades, mostly on
      // its RSN pair) showed no market cap, because Spectrum's figure only
      // saw $10 and $3 of it.
      const MIN_LIFETIME_VOLUME_USD_FOR_MARKET_CAP = 20
      const lifetimeVolumeErg = Math.max(market.volumeErg, ledgerVolumesErg[tokenId] ?? 0)
      const hasRealLiquidity = ergUsd != null && lifetimeVolumeErg * ergUsd >= MIN_LIFETIME_VOLUME_USD_FOR_MARKET_CAP

      tokens[symbol] = {
        tokenId,
        priceErg: market.priceErg,
        priceUsd,
        volumeErgTotal: market.volumeErg,
        volumeUsdTotal,
        volume24hErg: real24h?.ergAmount ?? null,
        volume24hUsd: real24h != null && ergUsd != null ? real24h.ergAmount * ergUsd : null,
        marketCapUsd: tokenStats && priceUsd != null && hasRealLiquidity ? tokenStats.circulatingSupply * priceUsd : null,
        // Same figure, ERG-denominated — found via a real bug: the site's
        // ERG/fiat toggle didn't change the Market Cap column at all,
        // since only a USD version existed. Same hasRealLiquidity gate as
        // above, so a token hidden in USD stays hidden in ERG too.
        marketCapErg: tokenStats && hasRealLiquidity ? tokenStats.circulatingSupply * market.priceErg : null,
        holders: tokenStats?.holders ?? null,
        circulatingSupply: tokenStats?.circulatingSupply ?? null,
        topHolders: tokenStats?.topHolders ?? [],
        periods: getPeriodChanges(tokenId),
        description: tokenMeta?.description ?? null,
        totalSupply: tokenMeta?.emissionAmount ?? null,
        tradeCount: tradeCounts[tokenId] ?? 0,
      }
    } catch (err) {
      log.error(err, `failed to build prices entry for ${symbol} — leaving it out of this response`)
    }
  }

  // Reverse of trackedTokenIds (symbol->tokenId) — used so `list` shows the
  // same, already-collision-disambiguated symbol `tokens` uses, instead of
  // Spectrum's raw per-market ticker. Found via code review: list
  // previously always used the raw ticker, so two colliding real tokens
  // showed the exact same symbol string here even though
  // trackedTokenIds/tokens had already told them apart — list is what the
  // frontend's whole token table (Home.tsx) is built from.
  const tokenIdToTrackedSymbol = new Map(Object.entries(trackedTokenIds).map(([sym, id]) => [id, sym]))

  const list = allMarkets.map((m) => ({
    tokenId: m.tokenId,
    symbol: tokenIdToTrackedSymbol.get(m.tokenId) ?? m.symbol,
    priceErg: m.priceErg,
    priceUsd: ergUsd != null ? m.priceErg * ergUsd : null,
    // "Total", not "24h" — see spectrum.ts: Spectrum's volume field is
    // unwindowed cumulative volume, confirmed by testing (the API's window
    // param is silently ignored). We don't have a real 24h figure for the
    // full ~179-market list, only for the tracked tokens we keep our own
    // trade ledger for (tokens[symbol].volume24hUsd).
    volumeErgTotal: m.volumeErg,
    volumeUsdTotal: ergUsd != null ? m.volumeErg * ergUsd : null,
  }))

  // Sum of every ERG-quoted Spectrum market's *total* (unwindowed, not
  // 24h) volume — see the comment on `list` above. Only real if every
  // market's volumeUsdTotal resolved (i.e. we have an ERG/USD rate);
  // otherwise null rather than a partial sum masquerading as the total.
  const dexVolumeUsdTotal = ergUsd != null ? list.reduce((sum, m) => sum + (m.volumeUsdTotal ?? 0), 0) : null

  // TVL across our tracked pools only (not ecosystem-wide — we only have
  // live reserve data for the tokens we actively track swaps for).
  let tvlUsd: number | null = null
  if (ergUsd != null) {
    let total = 0
    let any = false
    for (const [symbol, tokenId] of Object.entries(trackedTokenIds)) {
      const reserves = getPoolReserves(tokenId)
      const priceUsd = tokens[symbol]?.priceUsd
      const market = marketsByTokenId.get(tokenId)
      if (!reserves || priceUsd == null || !market) continue
      // Rejects a real false-positive shape (SigmaUSD's bank/reserve
      // contract mistaken for a trading pool, once inflating site-wide
      // TVL to $103 BILLION on one token alone) — see
      // isPlausiblePoolReserve's own comment in swapDetection.ts.
      if (!isPlausiblePoolReserve(reserves.ergAmount, reserves.tokenAmount, market.priceErg)) continue
      any = true
      total += reserves.ergAmount * ergUsd + reserves.tokenAmount * priceUsd
    }
    tvlUsd = any ? total : null
  }

  // Real 24h volume from our own trade ledger, tracked tokens only (same
  // honesty rule as TVL above): every pair, each swap counted once — same
  // figure as the Chain Metrics DEX tab (see prices/dexVolume.ts). Summing
  // each token's own 24h volume counted every token/token swap twice.
  const dexVolume = await getDexVolume().catch(() => null)
  const dexVolumeUsd24h = ergUsd != null && dexVolume ? dexVolume.last24h.volumeErg * ergUsd : null

  return {
    ergUsd,
    fxPerUsd,
    tokens,
    list,
    dexVolumeUsdTotal,
    dexVolumeUsd24h,
    tvlUsd,
    ergMarketData,
    nodeStats,
    // Real Rosen Bridge assets (RSN + every token actually wrapped into
    // Ergo by the bridge) — see rosenAssets.ts. Powers the frontend's
    // "rsAssets" filter tab; a flat tokenId list rather than a per-token
    // flag since it's a small, rarely-changing set and this is the only
    // consumer of it.
    rosenAssetTokenIds: getRosenAssetTokenIds(),
  }
}

// A user reported the homepage briefly showing only the 5 hand-picked
// tokens before all ~180 real ones appeared a few seconds later — traced
// to this being the ONE data source on the whole site still built
// on-demand (memoizeWithTtl computes on the next call after the TTL
// expires, so whichever visitor's request happens to land right after
// expiry pays the full ~5s cost themselves, live, before getting a
// response). Every other background sync in this codebase
// (backfillTrackedTokensLoop, bootstrapAllTrackedTokensLoop, etc.)
// refreshes itself on a timer instead of on request — this now matches
// that pattern: a loop recomputes the payload proactively in the
// background, and a request just reads whatever was last computed,
// instantly, no matter when it lands. The tradeoff (data can be up to
// ~15s stale instead of exact-at-request-time) is the same one the TTL
// already accepted; this just moves who pays the computation cost from
// "whichever visitor is unlucky" to "nobody, ever."
let cachedPricesPayload: Awaited<ReturnType<typeof buildPricesPayload>> | null = null
let pricesBuiltAt: number | null = null

// For /api/status: a loop that has stopped succeeding keeps serving its
// last snapshot, so its age is the only sign of trouble.
export function getPricesBuiltAt(): number | null {
  return pricesBuiltAt
}

// The last built snapshot's ERG price per token id, for other modules that
// value assets in ERG (prices/rosen.ts). Null until the first build.
export function getLatestTokenPrices(): { ergUsd: number | null; priceErgByTokenId: Map<string, number> } | null {
  if (!cachedPricesPayload) return null
  return {
    ergUsd: cachedPricesPayload.ergUsd ?? null,
    priceErgByTokenId: new Map(cachedPricesPayload.list.map((m) => [m.tokenId, m.priceErg])),
  }
}

async function pricesRefreshLoop(app: FastifyInstance): Promise<void> {
  for (;;) {
    try {
      cachedPricesPayload = await buildPricesPayload(app.log)
      pricesBuiltAt = Date.now()
    } catch (err) {
      app.log.error(err, 'buildPricesPayload() failed during background refresh — keeping the last good snapshot')
    }
    await new Promise((resolve) => setTimeout(resolve, PRICES_TTL_MS))
  }
}

export async function pricesRoutes(app: FastifyInstance) {
  void pricesRefreshLoop(app)

  app.get('/', async () => {
    // Only a brand-new server, before the loop's very first iteration has
    // completed, pays the on-demand cost — every request after that reads
    // the already-computed snapshot above.
    if (!cachedPricesPayload) cachedPricesPayload = await buildPricesPayload(app.log)
    return cachedPricesPayload
  })
}
