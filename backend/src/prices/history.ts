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
  time: string
  open: number
  high: number
  low: number
  close: number
  // Real, from the trade ledger's own amount_erg — not Spectrum's
  // unwindowed baseVolume (see spectrum.ts) and not a guess for a day
  // with no trades (those days just don't produce a bar at all).
  volumeErg: number
}

// Daily bars bucketed directly from real trade prints — no synthetic walk,
// no rescaling to match "today's" price. A quiet day with zero real trades
// simply produces no bar for that day rather than an interpolated one.
// Always the full history — every real trade ever detected for this
// token. The frontend's range selector (7D/30D/90D/1Y/All) only changes
// which slice of this is *visible* (chart.timeScale().setVisibleRange),
// not what's fetched — a user reported wanting to always be able to
// scroll/zoom back past whatever range is selected, which isn't possible
// if a shorter range means the data past it was never sent at all.
export function getDailyCandles(tokenId: string): Candle[] {
  const all = loadCleanedTrades(tokenId) // full history, ascending

  const byDay = new Map<string, { candle: Candle; dayTrades: (TradeRow & { isSpike: boolean })[] }>()
  for (const t of all) {
    const day = new Date(t.timestamp).toISOString().slice(0, 10)
    let entry = byDay.get(day)
    if (!entry) {
      entry = { candle: { time: day, open: NaN, high: -Infinity, low: Infinity, close: NaN, volumeErg: 0 }, dayTrades: [] }
      byDay.set(day, entry)
    }
    entry.dayTrades.push(t)
    // Real volume counts every trade, dust or not — only OHLC (the price
    // shown) excludes local spikes, see markLocalSpikes above.
    entry.candle.volumeErg += t.amount_erg
    if (t.isSpike) continue
    if (Number.isNaN(entry.candle.open)) entry.candle.open = t.price_erg
    entry.candle.high = Math.max(entry.candle.high, t.price_erg)
    entry.candle.low = Math.min(entry.candle.low, t.price_erg)
    entry.candle.close = t.price_erg // trades are ascending, so the last clean one processed per day is chronologically last
  }

  const candles: Candle[] = []
  for (const { candle, dayTrades } of byDay.values()) {
    // A day whose only real trades all happened to be local spikes (rare)
    // has no clean price at all — fall back to those trades' own prices
    // rather than drop the bar outright. A technically-extreme-but-real
    // price for one bar beats a silent gap in the history.
    if (Number.isNaN(candle.open)) {
      candle.open = dayTrades[0].price_erg
      candle.close = dayTrades[dayTrades.length - 1].price_erg
      candle.high = Math.max(...dayTrades.map((t) => t.price_erg))
      candle.low = Math.min(...dayTrades.map((t) => t.price_erg))
    }
    candles.push(candle)
  }

  return candles.sort((a, b) => a.time.localeCompare(b.time))
}
