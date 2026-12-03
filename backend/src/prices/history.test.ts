import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { recordTrades } from '../db/trades.js'
import { getCandles, recentPriceFrom } from './history.js'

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

describe('getCandles — dust-trade filtering', () => {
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

    const candles = getCandles(tokenId, '1d')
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

    const candles = getCandles(tokenId, '1d')
    assert.equal(candles.length, 1)
    assert.ok(candles[0].low > 1.5, `expected low > 1.5, got ${candles[0].low}`)
  })

  test('a real, non-dust price move is kept as-is, not filtered out', () => {
    const tokenId = 'real-move-tok'
    for (let h = 0; h < 6; h++) trade(tokenId, h, 1.0, h)
    // A real, sustained move to a new level — stays there, not an isolated
    // one-off spike surrounded by the old price.
    for (let h = 6; h < 13; h++) trade(tokenId, h, 1.5, h)

    const candles = getCandles(tokenId, '1d')
    assert.equal(candles.length, 1)
    assert.equal(candles[0].close, 1.5)
    assert.equal(candles[0].high, 1.5)
  })
})

describe('getCandles — resolution bucketing', () => {
  test('5m buckets trades into separate candles by 5-minute window', () => {
    const tokenId = 'res-5m-tok'
    const now = Date.now()
    recordTrades(tokenId, [
      { txId: 'a', timestamp: now - 1000, type: 'buy', priceErg: 1.0, amountToken: 1, amountErg: 1, wallet: 'w' },
      { txId: 'b', timestamp: now - 1000 + 6 * 60 * 1000, type: 'buy', priceErg: 1.1, amountToken: 1, amountErg: 1, wallet: 'w' },
    ])
    const candles = getCandles(tokenId, '5m')
    // Two trades 6 minutes apart land in different 5-minute buckets.
    assert.equal(candles.length, 2)
  })

  test('1h buckets several trades in the same hour into one candle', () => {
    const tokenId = 'res-1h-tok'
    // Fixed timestamps within one UTC hour, not relative to Date.now() —
    // the previous version (`now - 20min`, `now - 10min`) was flaky
    // whenever the test happened to run within 20 minutes of an hour
    // boundary, since the two trades would then land in different real
    // hours despite the fixed 10-minute gap between them.
    recordTrades(tokenId, [
      { txId: 'a', timestamp: new Date('2024-01-01T10:10:00Z').getTime(), type: 'buy', priceErg: 1.0, amountToken: 1, amountErg: 1, wallet: 'w' },
      { txId: 'b', timestamp: new Date('2024-01-01T10:40:00Z').getTime(), type: 'buy', priceErg: 1.2, amountToken: 1, amountErg: 1, wallet: 'w' },
    ])
    const candles = getCandles(tokenId, '1h')
    assert.equal(candles.length, 1)
  })

  test('1w buckets align to the UTC calendar week (Monday), not a rolling 7 days', () => {
    const tokenId = 'res-1w-tok'
    // 2024-01-01 is a Monday and 2024-01-07 is the following Sunday — same
    // ISO week, should collapse into one weekly candle.
    recordTrades(tokenId, [
      { txId: 'mon', timestamp: new Date('2024-01-01T12:00:00Z').getTime(), type: 'buy', priceErg: 1.0, amountToken: 1, amountErg: 1, wallet: 'w' },
      { txId: 'sun', timestamp: new Date('2024-01-07T12:00:00Z').getTime(), type: 'buy', priceErg: 1.2, amountToken: 1, amountErg: 1, wallet: 'w' },
      // The next Monday starts a new week.
      { txId: 'nextmon', timestamp: new Date('2024-01-08T12:00:00Z').getTime(), type: 'buy', priceErg: 1.3, amountToken: 1, amountErg: 1, wallet: 'w' },
    ])
    const candles = getCandles(tokenId, '1w')
    assert.equal(candles.length, 2)
    assert.equal(new Date(candles[0].time * 1000).toISOString().slice(0, 10), '2024-01-01')
    assert.equal(new Date(candles[1].time * 1000).toISOString().slice(0, 10), '2024-01-08')
  })

  test('1mo buckets align to the UTC calendar month, not a rolling 30 days', () => {
    const tokenId = 'res-1mo-tok'
    recordTrades(tokenId, [
      { txId: 'a', timestamp: new Date('2024-01-01T00:00:00Z').getTime(), type: 'buy', priceErg: 1.0, amountToken: 1, amountErg: 1, wallet: 'w' },
      { txId: 'b', timestamp: new Date('2024-01-31T23:00:00Z').getTime(), type: 'buy', priceErg: 1.1, amountToken: 1, amountErg: 1, wallet: 'w' },
      { txId: 'c', timestamp: new Date('2024-02-01T00:00:00Z').getTime(), type: 'buy', priceErg: 1.2, amountToken: 1, amountErg: 1, wallet: 'w' },
    ])
    const candles = getCandles(tokenId, '1mo')
    assert.equal(candles.length, 2)
    assert.equal(new Date(candles[0].time * 1000).toISOString().slice(0, 10), '2024-01-01')
    assert.equal(new Date(candles[1].time * 1000).toISOString().slice(0, 10), '2024-02-01')
  })

  test('1y buckets align to the UTC calendar year', () => {
    const tokenId = 'res-1y-tok'
    recordTrades(tokenId, [
      { txId: 'a', timestamp: new Date('2024-03-01T00:00:00Z').getTime(), type: 'buy', priceErg: 1.0, amountToken: 1, amountErg: 1, wallet: 'w' },
      { txId: 'b', timestamp: new Date('2024-11-01T00:00:00Z').getTime(), type: 'buy', priceErg: 1.1, amountToken: 1, amountErg: 1, wallet: 'w' },
      { txId: 'c', timestamp: new Date('2025-01-01T00:00:00Z').getTime(), type: 'buy', priceErg: 1.2, amountToken: 1, amountErg: 1, wallet: 'w' },
    ])
    const candles = getCandles(tokenId, '1y')
    assert.equal(candles.length, 2)
    assert.equal(new Date(candles[0].time * 1000).toISOString().slice(0, 10), '2024-01-01')
    assert.equal(new Date(candles[1].time * 1000).toISOString().slice(0, 10), '2025-01-01')
  })

  // Every resolution returns the full real history, including 5m/1h — a
  // deliberate choice (not the default for a busy token, several MB of
  // mostly-old data) the user asked for explicitly: never trim a trader's
  // own history to save bandwidth.
  test('every resolution returns full history, even a trade far in the past', () => {
    const tokenId = 'res-full-history-tok'
    // DAY is a fixed 2024-01-01 timestamp — long before whenever this test
    // actually runs, which is exactly the case this locks in.
    trade(tokenId, 0, 1.0, 0)
    assert.equal(getCandles(tokenId, '5m').length, 1)
    assert.equal(getCandles(tokenId, '1h').length, 1)
    assert.equal(getCandles(tokenId, '1d').length, 1)
    assert.equal(getCandles(tokenId, '1w').length, 1)
    assert.equal(getCandles(tokenId, '1mo').length, 1)
    assert.equal(getCandles(tokenId, '1y').length, 1)
  })
})

describe('recentPriceFrom', () => {
  test('needs at least 3 trades', () => {
    assert.equal(recentPriceFrom([5.2, 5.9]), null)
  })
  test('median of agreeing trades (SigUSD 2026-12-03)', () => {
    assert.equal(recentPriceFrom([5.2, 6.27, 5.53, 5.99, 5.47]), 5.53)
    assert.equal(recentPriceFrom([1, 2, 1.2, 1.4]), null) // spread 2× → disagree
    assert.equal(recentPriceFrom([1, 1.2, 1.4, 1.3]), 1.25)
  })
  test('two pools at very different prices → no opinion', () => {
    assert.equal(recentPriceFrom([9.9e-7, 9.1e-9, 9.4e-9]), null)
  })
})
