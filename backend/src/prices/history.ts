import { getTradesSince, getTradeRevision } from '../db/trades.js'

export interface PeriodChanges {
  h1: number | null
  h24: number | null
  d7: number | null
  m1: number | null
}

type TradeRow = ReturnType<typeof getTradesSince>[number]

// A trade is a "local spike" if its price is >3x or <1/3 of the median
// price among the SPIKE_WINDOW nearest trades on each side — what's left,
// after swapDetection.ts's three false-positive fixes, are genuine
// on-chain trades with a legitimate but extreme price, almost always a
// "dust" trade (a tiny real ERG amount against a disproportionate token
// amount). They're real, so they stay in the trade ledger and still count
// toward volume — but feeding one into a daily candle's OHLC produces a
// huge, misleading wick down to near-zero on an otherwise ordinary
// trading day. That's what a user reported as a "dump" colored green: the
// candle's own open/close (from its other, price-consistent trades)
// still closed at/above where it opened that day, so the color was
// correct — the wick was just wildly exaggerated by one dust trade's
// technically-real-but-meaningless price.
//
// Uses a median over a window, not just the single immediate neighbor on
// each side — found a real case (SigUSD, 2024-11-04) where TWO
// consecutive dust trades sat next to each other, each one's nearest
// neighbor being the OTHER dust trade rather than a normal one. Neither
// looked like an outlier relative to its immediate neighbor (a 0.0068
// trade next to a 0.0023 trade is only ~3x off, not >3x), even though
// both were ~250x off the day's real ~1.66 ERG price. A window wide
// enough to reach past a short anomalous run to the real trades on either
// side of it catches this; a single neighbor can't.
const SPIKE_WINDOW = 5

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

function markLocalSpikes(trades: TradeRow[]): boolean[] {
  const isSpike = new Array(trades.length).fill(false)
  for (let i = 0; i < trades.length; i++) {
    const before = trades.slice(Math.max(0, i - SPIKE_WINDOW), i).map((t) => t.price_erg)
    const after = trades.slice(i + 1, i + 1 + SPIKE_WINDOW).map((t) => t.price_erg)
    // Not enough context to judge — a token's first trades. Leave as-is
    // rather than guess. One-sided context is enough: requiring both sides
    // left the newest trades — the ones price and % change are read from —
    // never judged at all. Found 2026-12-03: a token/token swap valued
    // Ergold ~3000× too low as its second-newest trade, and the 24h change
    // showed +293,555%.
    if (before.length + after.length < 3) continue
    const ref = median([...before, ...after])
    const cur = trades[i].price_erg
    if (cur > ref * 3 || cur < ref / 3) isSpike[i] = true
  }
  return isSpike
}

// Full history, ascending, each trade tagged with whether it's a local
// spike — the shared basis for both period-change and candle
// calculations below, so "what counts as a clean price" stays one
// definition instead of two that could drift apart.
//
// Cached per token until a new trade is recorded: /api/prices rebuilds
// every 15s for every token, and re-reading + re-cleaning each full
// history was ~10% of the backend's CPU (profiled 2026-12-03) while most
// tokens go hours without a trade. Callers must not mutate the result.
const cleanedCache = new Map<string, { rev: number; trades: (TradeRow & { isSpike: boolean })[] }>()

function loadCleanedTrades(tokenId: string): (TradeRow & { isSpike: boolean })[] {
  const rev = getTradeRevision(tokenId)
  const hit = cleanedCache.get(tokenId)
  if (hit && hit.rev === rev) return hit.trades
  const trades = getTradesSince(tokenId, 0)
  const spikes = markLocalSpikes(trades)
  const cleaned = trades.map((t, i) => ({ ...t, isSpike: spikes[i] }))
  cleanedCache.set(tokenId, { rev, trades: cleaned })
  return cleaned
}

// Computed from real trade prices in the ledger (see db/trades.ts), never
// fabricated — a period stays null (not a guessed value) until there's an
// actual trade in the ledger from at or before that point in time.
//
// One known simplification: this is % change in the token's ERG price,
// not its USD price — we only store the exact, timeless ERG-denominated
// price per trade, not a historical ERG/USD rate for every moment in the
// past. Over the 1h–1m windows shown here that's a reasonable stand-in
// (same "small discrepancy is fine" allowance as the rest of the app), but
// it's worth knowing this isn't currency-exact the way the live price is.
const PERIODS_MS: Record<keyof PeriodChanges, number> = {
  h1: 60 * 60 * 1000,
  h24: 24 * 60 * 60 * 1000,
  d7: 7 * 24 * 60 * 60 * 1000,
  m1: 30 * 24 * 60 * 60 * 1000,
}

export function getPeriodChanges(tokenId: string): PeriodChanges | null {
  const trades = loadCleanedTrades(tokenId)
  if (trades.length === 0) return null
  const clean = trades.filter((t) => !t.isSpike)

  // The latest real price should never itself be a dust-trade artifact —
  // prefer the latest clean trade; only fall back to the literal latest
  // trade (spike or not) if every trade so far has been flagged, so a
  // brand-new token with too little history to judge "local" isn't left
  // with no price at all.
  const latest = clean.length > 0 ? clean[clean.length - 1] : trades[trades.length - 1]

  // Nearest trade at or before a target timestamp, preferring a clean one
  // but falling back to any trade if the window around that moment
  // happens to be all spikes — same "never regress to null" rule as above.
  const priceBefore = (targetMs: number): number | null => {
    for (let i = clean.length - 1; i >= 0; i--) {
      if (clean[i].timestamp <= targetMs) return clean[i].price_erg
    }
    for (let i = trades.length - 1; i >= 0; i--) {
      if (trades[i].timestamp <= targetMs) return trades[i].price_erg
    }
    return null
  }

  const now = Date.now()
  const changes = {} as PeriodChanges
  for (const key of Object.keys(PERIODS_MS) as (keyof PeriodChanges)[]) {
    const before = priceBefore(now - PERIODS_MS[key])
    changes[key] = before != null && before > 0 ? ((latest.price_erg - before) / before) * 100 : null
  }
  return changes
}

// The token's current price from our own ledger, when it can be trusted
// more than the DEX API's. Spectrum's price-tracking `lastPrice` only moves
// when its own pool trades — found 2026-12-03: SigUSD showed 3.39 ERG (its
// Spectrum pool's last trade, 2026-11-04) while every swap that day, on
// other pools, was 5.2–6.3 ERG (≈ the $1 peg). The ledger sees swaps on
// every pool, so its recent trades are the live market.
//
// Conservative on purpose: needs at least RECENT_MIN_TRADES clean trades in
// the last 24h, and those must agree (max ≤ RECENT_MAX_SPREAD × min) — a
// token trading on two pools at very different prices (thin dust pools)
// keeps the API price rather than flip between them. The median, not the
// last print, so one odd trade can't move it.
const RECENT_WINDOW_MS = 24 * 60 * 60 * 1000
const RECENT_MIN_TRADES = 3
const RECENT_MAX_SPREAD = 1.5

export function getRecentTradePrice(tokenId: string, now = Date.now()): number | null {
  const since = now - RECENT_WINDOW_MS
  const prices: number[] = []
  const trades = loadCleanedTrades(tokenId)
  for (let i = trades.length - 1; i >= 0 && trades[i].timestamp >= since; i--) {
    if (!trades[i].isSpike && trades[i].price_erg > 0) prices.push(trades[i].price_erg)
  }
  return recentPriceFrom(prices)
}

// Pure part, exported for tests.
export function recentPriceFrom(prices: number[]): number | null {
  if (prices.length < RECENT_MIN_TRADES) return null
  const sorted = [...prices].sort((a, b) => a - b)
  if (sorted[sorted.length - 1] > sorted[0] * RECENT_MAX_SPREAD) return null
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

// Genuinely time-windowed 24h volume, summed from our own real trade
// ledger — unlike Spectrum's "baseVolume" field (which we mistakenly
// treated as 24h volume everywhere before this fix), this one actually is
// bounded to the last 24 hours, because it's built from timestamped rows
// we control instead of an upstream field whose window turned out to be
// unbounded (`window: {from: null, to: null}` on every entry — confirmed
// by testing, the API's `?window=24h` param is silently ignored).
export function get24hVolume(tokenId: string): { ergAmount: number } | null {
  const since = Date.now() - 24 * 60 * 60 * 1000
  const trades = getTradesSince(tokenId, since)
  if (trades.length === 0) return null
  return { ergAmount: trades.reduce((sum, t) => sum + t.amount_erg, 0) }
}

export interface Candle {
  // Unix seconds, UTC — the bucket's start instant. A single numeric type
  // across every resolution (rather than a 'yyyy-mm-dd' string for daily
  // bars and something else for intraday ones) since lightweight-charts
  // accepts a UTCTimestamp uniformly and it's what 5m/1h bars need anyway
  // (a date string can't express a time of day).
  time: number
  open: number
  high: number
  low: number
  close: number
  // Real, from the trade ledger's own amount_erg — not Spectrum's
  // unwindowed baseVolume (see spectrum.ts) and not a guess for a bar
  // with no trades (those just don't produce a bar at all).
  volumeErg: number
}

export type CandleResolution = '5m' | '1h' | '1d' | '1w' | '1mo' | '1y'

// Only the fixed-length resolutions can bucket by flooring a timestamp to
// a constant millisecond size — a month/year doesn't have one (28-31 or
// 365-366 days), so those two are handled by calendar math in
// bucketStart() below instead.
const FIXED_RESOLUTION_BUCKET_MS: Record<'5m' | '1h', number> = {
  '5m': 5 * 60 * 1000,
  '1h': 60 * 60 * 1000,
}

// Every resolution returns the FULL real history — including 5m/1h, even
// though that's several MB for the busiest tokens (e.g. ~44,000 5-minute
// candles for SigUSD's ~66K trades over ~3 years). Deliberate: real data
// or nothing means "give up your own history past 14/180 days" isn't a
// tradeoff to make silently on a trader's behalf. If this ever needs
// bounding again for a genuine performance reason, this is the place.

// Daily/weekly/monthly/yearly buckets align to UTC calendar boundaries
// (midnight, Monday, the 1st, and Jan 1st respectively) — what a trader
// expects those bar sizes to mean. 5m/1h don't need that special-casing:
// flooring a UTC timestamp to a 5-minute or 1-hour multiple already lands
// on natural boundaries (UTC midnight is itself a multiple of both).
function bucketStart(timestamp: number, resolution: CandleResolution): number {
  if (resolution === '5m' || resolution === '1h') {
    const bucketMs = FIXED_RESOLUTION_BUCKET_MS[resolution]
    return Math.floor(timestamp / bucketMs) * bucketMs
  }
  const d = new Date(timestamp)
  if (resolution === '1d') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
  if (resolution === '1mo') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)
  if (resolution === '1y') return Date.UTC(d.getUTCFullYear(), 0, 1)
  const dayOfWeek = d.getUTCDay() // 0=Sun..6=Sat
  const daysSinceMonday = (dayOfWeek + 6) % 7
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - daysSinceMonday)
}

// Bars bucketed directly from real trade prints at the requested
// resolution, across the FULL real history regardless of resolution — no
// synthetic walk, no rescaling to match "today's" price, no bounded
// window. A quiet bucket with zero real trades simply produces no bar
// rather than an interpolated one. The frontend's range selector
// (1D/7D/30D/90D/1Y/All) pairs each range with its own resolution — 5m,
// 1h, 1d, 1w, 1mo, 1y respectively — and only changes which slice of the
// result is *visible* (chart.timeScale().setVisibleRange).
export function getCandles(tokenId: string, resolution: CandleResolution): Candle[] {
  const all = loadCleanedTrades(tokenId) // full history, ascending

  const byBucket = new Map<number, { candle: Candle; bucketTrades: (TradeRow & { isSpike: boolean })[] }>()
  for (const t of all) {
    const bucket = bucketStart(t.timestamp, resolution)
    let entry = byBucket.get(bucket)
    if (!entry) {
      entry = { candle: { time: bucket / 1000, open: NaN, high: -Infinity, low: Infinity, close: NaN, volumeErg: 0 }, bucketTrades: [] }
      byBucket.set(bucket, entry)
    }
    entry.bucketTrades.push(t)
    // Real volume counts every trade, dust or not — only OHLC (the price
    // shown) excludes local spikes, see markLocalSpikes above.
    entry.candle.volumeErg += t.amount_erg
    if (t.isSpike) continue
    if (Number.isNaN(entry.candle.open)) entry.candle.open = t.price_erg
    entry.candle.high = Math.max(entry.candle.high, t.price_erg)
    entry.candle.low = Math.min(entry.candle.low, t.price_erg)
    entry.candle.close = t.price_erg // trades are ascending, so the last clean one processed per bucket is chronologically last
  }

  const candles: Candle[] = []
  for (const { candle, bucketTrades } of byBucket.values()) {
    // A bucket whose only real trades all happened to be local spikes
    // (rare) has no clean price at all — fall back to those trades' own
    // prices rather than drop the bar outright. A technically-extreme-
    // but-real price for one bar beats a silent gap in the history.
    if (Number.isNaN(candle.open)) {
      candle.open = bucketTrades[0].price_erg
      candle.close = bucketTrades[bucketTrades.length - 1].price_erg
      candle.high = Math.max(...bucketTrades.map((t) => t.price_erg))
      candle.low = Math.min(...bucketTrades.map((t) => t.price_erg))
    }
    candles.push(candle)
  }

  return candles.sort((a, b) => a.time - b.time)
}
