// On-chain swap volume from our own swap ledger: every pair on every DEX
// pool we detect, plus SigmaUSD bank mints/redeems (SigUSD/SigRSV), each
// swap counted once. The bank's share is also reported on its own
// (bankVolumeErg), since it isn't a DEX (see sigmausd_bank_txs in
// db/database.ts).
//
// ERG-paired swaps count at the ERG that actually moved.
//
// A token-to-token swap (say RSN → rsFIRO) is stored once per tracked side,
// so up to twice, with an ERG amount derived from the *other* token's last
// trade price. That derived amount went badly wrong on some old trades: one
// ADA swap came out at 1.9M ERG, and kushti/Erdoge swaps at ~1M ERG each
// with both legs agreeing, because kushti's own last price was nonsense.
// So here each swap is valued once, from scratch:
// - each tracked side is valued at that token's own ERG-market price
//   (volume-weighted over ±7 days of its ERG-paired trades);
// - that valuation only counts if the token's ERG market actually moved at
//   least that much ERG over the same ±7 days (a thin pool's price can't
//   value a swap bigger than the pool ever trades);
// - the swap takes the lowest accepted valuation, or is left out when
//   neither side has an ERG market to value it by.
import { db } from '../db/database.js'
import { memoizeWithTtl } from '../util/memoize.js'

const DAY_MS = 86_400_000
const WINDOW_DAYS = 7

const ergPairedDailyStmt = db.prepare<[], { token_id: string; day: number; erg: number; tokens: number }>(
  `SELECT token_id, timestamp / ${DAY_MS} AS day, SUM(amount_erg) AS erg, SUM(amount_token) AS tokens
   FROM trades WHERE quote_token_id IS NULL GROUP BY token_id, day`,
)

const tokenTokenLegsStmt = db.prepare<
  [],
  { tx_id: string; token_id: string; timestamp: number; amount_token: number; amount_erg: number }
>(`SELECT tx_id, token_id, timestamp, amount_token, amount_erg FROM trades WHERE quote_token_id IS NOT NULL`)

const ergPairedSinceStmt = db.prepare<{ since: number }, { token_id: string; erg: number }>(
  `SELECT token_id, SUM(amount_erg) AS erg FROM trades
   WHERE quote_token_id IS NULL AND timestamp >= @since GROUP BY token_id`,
)

const dailyCountsStmt = db.prepare<[], { date: string; trades: number; traders: number }>(
  `SELECT date(timestamp / 1000, 'unixepoch') AS date, COUNT(DISTINCT tx_id) AS trades, COUNT(DISTINCT wallet) AS traders
   FROM trades GROUP BY date`,
)

const countsSinceStmt = db.prepare<{ since: number }, { trades: number; traders: number }>(
  `SELECT COUNT(DISTINCT tx_id) AS trades, COUNT(DISTINCT wallet) AS traders FROM trades WHERE timestamp >= @since`,
)

const tokenCountsSinceStmt = db.prepare<{ since: number }, { token_id: string; symbol: string; trades: number; traders: number }>(
  `SELECT t.token_id, tt.symbol, COUNT(DISTINCT t.tx_id) AS trades, COUNT(DISTINCT t.wallet) AS traders
   FROM trades t JOIN tracked_tokens tt ON tt.token_id = t.token_id
   WHERE t.timestamp >= @since GROUP BY t.token_id`,
)

const BANK = 'tx_id IN (SELECT tx_id FROM sigmausd_bank_txs)'

const bankDailyStmt = db.prepare<[], { date: string; erg: number }>(
  `SELECT date(timestamp / 1000, 'unixepoch') AS date, SUM(amount_erg) AS erg
   FROM trades WHERE quote_token_id IS NULL AND ${BANK} GROUP BY date`,
)

const bankSinceStmt = db.prepare<{ since: number }, { erg: number | null }>(
  `SELECT SUM(amount_erg) AS erg FROM trades WHERE quote_token_id IS NULL AND timestamp >= @since AND ${BANK}`,
)

export interface ValuedSwap {
  timestamp: number
  valueErg: number
  tokenIds: string[]
}

// Pure, for tests: values token/token swaps given each token's daily
// ERG-paired totals.
export function valueTokenTokenSwaps(
  legs: { txId: string; tokenId: string; timestamp: number; amountToken: number; amountErg: number }[],
  daily: Map<string, Map<number, { erg: number; tokens: number }>>,
): ValuedSwap[] {
  const windowCache = new Map<string, { price: number; volume: number } | null>()
  const marketAround = (tokenId: string, day: number) => {
    const key = `${tokenId}:${day}`
    if (windowCache.has(key)) return windowCache.get(key)!
    const days = daily.get(tokenId)
    let erg = 0
    let tokens = 0
    if (days) {
      for (let d = day - WINDOW_DAYS; d <= day + WINDOW_DAYS; d++) {
        const row = days.get(d)
        if (row) {
          erg += row.erg
          tokens += row.tokens
        }
      }
    }
    const market = tokens > 0 && erg > 0 ? { price: erg / tokens, volume: erg } : null
    windowCache.set(key, market)
    return market
  }

  const byTx = new Map<string, typeof legs>()
  for (const leg of legs) {
    const list = byTx.get(leg.txId)
    if (list) list.push(leg)
    else byTx.set(leg.txId, [leg])
  }

  const swaps: ValuedSwap[] = []
  for (const txLegs of byTx.values()) {
    const accepted: number[] = []
    for (const leg of txLegs) {
      const market = marketAround(leg.tokenId, Math.floor(leg.timestamp / DAY_MS))
      if (!market) continue
      const value = leg.amountToken * market.price
      if (value > 0 && value <= market.volume) accepted.push(value)
    }
    if (accepted.length === 0) continue
    // The stored, derived amount can only lower the value, never raise it.
    const stored = Math.min(...txLegs.map((l) => l.amountErg).filter((v) => v > 0))
    swaps.push({
      timestamp: txLegs[0].timestamp,
      valueErg: Math.min(...accepted, Number.isFinite(stored) ? stored : Infinity),
      tokenIds: txLegs.map((l) => l.tokenId),
    })
  }
  return swaps
}

function dateOf(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10)
}

export const getDexVolume = memoizeWithTtl(async () => {
  const now = Date.now()

  const daily = new Map<string, Map<number, { erg: number; tokens: number }>>()
  const volumeByDate = new Map<string, number>()
  for (const r of ergPairedDailyStmt.all()) {
    let days = daily.get(r.token_id)
    if (!days) daily.set(r.token_id, (days = new Map()))
    days.set(r.day, { erg: r.erg, tokens: r.tokens })
    const date = dateOf(r.day * DAY_MS)
    volumeByDate.set(date, (volumeByDate.get(date) ?? 0) + r.erg)
  }

  const swaps = valueTokenTokenSwaps(
    tokenTokenLegsStmt.all().map((r) => ({
      txId: r.tx_id,
      tokenId: r.token_id,
      timestamp: r.timestamp,
      amountToken: r.amount_token,
      amountErg: r.amount_erg,
    })),
    daily,
  )
  for (const s of swaps) {
    const date = dateOf(s.timestamp)
    volumeByDate.set(date, (volumeByDate.get(date) ?? 0) + s.valueErg)
  }

  const bankByDate = new Map(bankDailyStmt.all().map((r) => [r.date, r.erg]))
  const days = dailyCountsStmt.all().map((c) => ({
    date: c.date,
    volumeErg: volumeByDate.get(c.date) ?? 0,
    bankVolumeErg: bankByDate.get(c.date) ?? 0,
    trades: c.trades,
    traders: c.traders,
  }))

  // Rolling windows, plus per-token volume (a token/token swap counts
  // toward both of its tokens).
  const windowTotals = (since: number) => {
    const perToken = new Map<string, number>()
    let volumeErg = 0
    for (const r of ergPairedSinceStmt.all({ since })) {
      perToken.set(r.token_id, r.erg)
      volumeErg += r.erg
    }
    for (const s of swaps) {
      if (s.timestamp < since) continue
      volumeErg += s.valueErg
      for (const id of new Set(s.tokenIds)) perToken.set(id, (perToken.get(id) ?? 0) + s.valueErg)
    }
    const counts = countsSinceStmt.get({ since })
    const bankVolumeErg = bankSinceStmt.get({ since })?.erg ?? 0
    return { volumeErg, bankVolumeErg, trades: counts?.trades ?? 0, traders: counts?.traders ?? 0, perToken }
  }

  const last24h = windowTotals(now - DAY_MS)
  const last7d = windowTotals(now - 7 * DAY_MS)
  const topTokens7d = tokenCountsSinceStmt
    .all({ since: now - 7 * DAY_MS })
    .map((t) => ({ tokenId: t.token_id, symbol: t.symbol, volumeErg: last7d.perToken.get(t.token_id) ?? 0, trades: t.trades, traders: t.traders }))
    .sort((a, b) => b.volumeErg - a.volumeErg)
    .slice(0, 15)

  return {
    days,
    last24h: { volumeErg: last24h.volumeErg, bankVolumeErg: last24h.bankVolumeErg, trades: last24h.trades, traders: last24h.traders },
    last7d: { volumeErg: last7d.volumeErg, bankVolumeErg: last7d.bankVolumeErg, trades: last7d.trades, traders: last7d.traders },
    topTokens7d,
  }
}, 5 * 60_000)
