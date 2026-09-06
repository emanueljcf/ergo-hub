import { getTradesSince } from '../db/trades.js'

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
    // Not enough context to judge — near the very start/end of a token's
    // history. Leave it as-is rather than guess.
    if (before.length < 2 || after.length < 2) continue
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
function loadCleanedTrades(tokenId: string): (TradeRow & { isSpike: boolean })[] {
  const trades = getTradesSince(tokenId, 0)
  const spikes = markLocalSpikes(trades)
  return trades.map((t, i) => ({ ...t, isSpike: spikes[i] }))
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

export type CandleResolution = '5m' | '1h' | '1d' | '1w'

const RESOLUTION_BUCKET_MS: Record<CandleResolution, number> = {
  '5m': 5 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '1d': 24 * 60 * 60 * 1000,
  '1w': 7 * 24 * 60 * 60 * 1000,
}

// How far back each resolution looks — 1d/1w always return the FULL real
// history: it's cheap (the busiest token we track, 66K trades over ~3
// years, tops out around 1,900 daily / 280 weekly candles ever) and a
// trader switching to a daily/weekly view expects every candle that ever
// existed to be there. 5m/1h deliberately don't get the same treatment:
// that same busiest token's full history at 5-minute resolution is
// ~44,000 candles (several MB), almost entirely from years-old activity
// nobody opens a 5-minute chart to look at. Bounding the window instead —
// same idea real trading platforms use, coarsening to daily/weekly for
// older history rather than keeping intraday resolution forever — keeps
// the fine-grained views cheap while still giving generous scrollback
// relative to what each button defaults to showing (1D/7D).
const RESOLUTION_WINDOW_DAYS: Partial<Record<CandleResolution, number>> = {
  '5m': 14,
  '1h': 180,
}

// Daily and weekly buckets align to UTC calendar boundaries (midnight,
// and Monday respectively) — what a trader expects a "daily"/"weekly" bar
// to mean. 5m/1h don't need that special-casing: flooring a UTC timestamp
// to a 5-minute or 1-hour multiple already lands on natural boundaries
// (UTC midnight is itself a multiple of both).
function bucketStart(timestamp: number, resolution: CandleResolution): number {
  if (resolution === '1d' || resolution === '1w') {
    const d = new Date(timestamp)
    if (resolution === '1d') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
    const dayOfWeek = d.getUTCDay() // 0=Sun..6=Sat
    const daysSinceMonday = (dayOfWeek + 6) % 7
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - daysSinceMonday)
  }
  const bucketMs = RESOLUTION_BUCKET_MS[resolution]
  return Math.floor(timestamp / bucketMs) * bucketMs
}

// Bars bucketed directly from real trade prints at the requested
// resolution — no synthetic walk, no rescaling to match "today's" price.
// A quiet bucket with zero real trades simply produces no bar rather than
// an interpolated one. The frontend's range selector (7D/30D/90D/1Y/All)
// pairs each range with a resolution and only changes which slice of the
// result is *visible* (chart.timeScale().setVisibleRange) — not a
// separate concern from resolution, since 1d/1w always return full
// history anyway (see RESOLUTION_WINDOW_DAYS above) and switching within
// the three ranges that share '1w' needs no refetch at all.
export function getCandles(tokenId: string, resolution: CandleResolution): Candle[] {
  const all = loadCleanedTrades(tokenId) // full history, ascending — spike flags need neighbors outside any window cutoff
  const windowDays = RESOLUTION_WINDOW_DAYS[resolution]
  const since = windowDays ? Date.now() - windowDays * 24 * 60 * 60 * 1000 : 0

  const byBucket = new Map<number, { candle: Candle; bucketTrades: (TradeRow & { isSpike: boolean })[] }>()
  for (const t of all) {
    if (t.timestamp < since) continue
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
