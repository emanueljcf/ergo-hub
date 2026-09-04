import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { recordTrades } from '../db/trades.js'
import { getDailyCandles } from './history.js'

// Runs against the in-memory DB (ERGO_HUB_DB_PATH=:memory:, set by
// `npm test` — see package.json) via the real recordTrades/getTradesSince
// path, not a mock — the thing worth testing here is the interaction
// between real stored rows and the spike-filtering logic in history.ts,
// not history.ts in isolation.

const DAY = new Date('2024-01-01T00:00:00Z').getTime()
const HOUR = 60 * 60 * 1000

function trade(tokenId: string, hourOfDay: number, priceErg: number, seq: number) {
  recordTrades(tokenId, [
    {
      txId: `tx-${tokenId}-${seq}`,
      timestamp: DAY + hourOfDay * HOUR,
      type: 'buy',
      priceErg,
      amountToken: 1,
      amountErg: priceErg,
      wallet: 'someWallet',
    },
  ])
}

describe('getDailyCandles — dust-trade filtering', () => {
  test('a single dust trade is excluded from OHLC but still counts toward volume', () => {
    const tokenId = 'single-dust-tok'
    // Real trading around 1.6-1.7 all day...
    for (let h = 0; h < 10; h++) trade(tokenId, h, 1.6 + h * 0.01, h)
    // ...except one tiny real trade at hour 5 that's technically valid but
    // economically dust (e.g. 0.0001 ERG for a large token amount).
    recordTrades(tokenId, [
      { txId: 'dust-tx', timestamp: DAY + 5.5 * HOUR, type: 'sell', priceErg: 0.0000001, amountToken: 30000, amountErg: 0.0001, wallet: 'dustWallet' },
    ])
    for (let h = 10; h < 20; h++) trade(tokenId, h, 1.6 + h * 0.01, h)

    const candles = getDailyCandles(tokenId, 0)
    assert.equal(candles.length, 1)
    const [candle] = candles
    // Low should reflect real trading, not the dust trade's near-zero price.
    assert.ok(candle.low > 1.5, `expected low > 1.5, got ${candle.low}`)
    // Volume still includes the dust trade's real (tiny) ERG amount.
    const expectedVolume = Array.from({ length: 20 }, (_, h) => 1.6 + h * 0.01).reduce((s, p) => s + p, 0) + 0.0001
    assert.ok(Math.abs(candle.volumeErg - expectedVolume) < 1e-9)
  })

  // The real case found investigating a user-reported chart: two
  // consecutive dust trades at SigUSD/ERG on 2024-11-04 (0.0068 and
  // 0.0023 ERG price, back to back) each sat right next to the OTHER
  // dust trade, not a normal one — a single-immediate-neighbor comparison
  // (0.0068 vs 0.0023 is <3x apart) missed both, even though each was
  // ~250x off the day's real ~1.66 ERG price. A window wide enough to
  // reach past the pair to the real trades on either side catches it.
  test('excludes a short run of consecutive dust trades that would hide each other from a single-neighbor comparison', () => {
    const tokenId = 'dust-run-tok'
    for (let h = 0; h < 6; h++) trade(tokenId, h, 1.65 + h * 0.005, h)
    recordTrades(tokenId, [
      { txId: 'dust-tx-1', timestamp: DAY + 6.1 * HOUR, type: 'sell', priceErg: 0.0068, amountToken: 1, amountErg: 0.0068, wallet: 'w1' },
      { txId: 'dust-tx-2', timestamp: DAY + 6.2 * HOUR, type: 'sell', priceErg: 0.0023, amountToken: 1, amountErg: 0.0023, wallet: 'w2' },
    ])
    for (let h = 7; h < 13; h++) trade(tokenId, h, 1.65 + h * 0.005, h)

    const candles = getDailyCandles(tokenId, 0)
    assert.equal(candles.length, 1)
    assert.ok(candles[0].low > 1.5, `expected low > 1.5, got ${candles[0].low}`)
  })

  test('a real, non-dust price move is kept as-is, not filtered out', () => {
    const tokenId = 'real-move-tok'
    for (let h = 0; h < 6; h++) trade(tokenId, h, 1.0, h)
    // A real, sustained move to a new level — stays there, not an isolated
    // one-off spike surrounded by the old price.
    for (let h = 6; h < 13; h++) trade(tokenId, h, 1.5, h)

    const candles = getDailyCandles(tokenId, 0)
    assert.equal(candles.length, 1)
    assert.equal(candles[0].close, 1.5)
    assert.equal(candles[0].high, 1.5)
  })
})
