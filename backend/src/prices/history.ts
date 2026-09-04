import { getPriceBefore, getLatestTrade, getTradesSince } from '../db/trades.js'

export interface PeriodChanges {
  h1: number | null
  h24: number | null
  d7: number | null
  m1: number | null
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
  const latest = getLatestTrade(tokenId)
  if (!latest) return null

  const now = Date.now()
  const changes = {} as PeriodChanges
  for (const key of Object.keys(PERIODS_MS) as (keyof PeriodChanges)[]) {
    const before = getPriceBefore(tokenId, now - PERIODS_MS[key])
    changes[key] = before != null && before > 0 ? ((latest.priceErg - before) / before) * 100 : null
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
// `days` omitted (or 0) means the full history — every real trade ever
// detected for this token, for the chart's "All" range.
export function getDailyCandles(tokenId: string, days?: number): Candle[] {
  const since = days ? Date.now() - days * 24 * 60 * 60 * 1000 : 0
  const trades = getTradesSince(tokenId, since) // ascending by timestamp

  const byDay = new Map<string, Candle>()
  for (const t of trades) {
    const day = new Date(t.timestamp).toISOString().slice(0, 10)
    const existing = byDay.get(day)
    if (!existing) {
      byDay.set(day, {
        time: day,
        open: t.price_erg,
        high: t.price_erg,
        low: t.price_erg,
        close: t.price_erg,
        volumeErg: t.amount_erg,
      })
    } else {
      existing.high = Math.max(existing.high, t.price_erg)
      existing.low = Math.min(existing.low, t.price_erg)
      existing.close = t.price_erg // trades are ascending, so the last one processed per day is chronologically last
      existing.volumeErg += t.amount_erg
    }
  }

  return Array.from(byDay.values()).sort((a, b) => a.time.localeCompare(b.time))
}
