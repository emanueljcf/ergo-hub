import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { sumCexVolume, type CoinGeckoTicker } from './coingecko.js'

function ticker(identifier: string, usd: number, opts: { anomaly?: boolean; stale?: boolean } = {}): CoinGeckoTicker {
  return {
    market: { identifier },
    converted_volume: { usd },
    is_anomaly: opts.anomaly ?? false,
    is_stale: opts.stale ?? false,
  }
}

describe('sumCexVolume', () => {
  test('sums real CEX tickers, excluding our own DEX', () => {
    // A live CoinGecko fetch for ERG confirmed this exact shape: a mix of
    // real CEXs (MEXC, KuCoin, ...) plus 'spectrum_finance' — our own
    // Spectrum DEX, already counted separately from our own trade ledger.
    const tickers = [
      ticker('mxc', 56764),
      ticker('kucoin', 34039),
      ticker('spectrum_finance', 3741.57),
      ticker('coinex', 18253.61),
    ]
    const result = sumCexVolume(tickers)
    assert.equal(result.count, 3)
    assert.ok(Math.abs(result.volumeUsd - (56764 + 34039 + 18253.61)) < 0.01)
  })

  test('excludes anomalous or stale tickers', () => {
    const tickers = [ticker('mxc', 1000), ticker('kucoin', 2000, { anomaly: true }), ticker('gate', 3000, { stale: true })]
    const result = sumCexVolume(tickers)
    assert.equal(result.count, 1)
    assert.equal(result.volumeUsd, 1000)
  })

  test('skips a ticker with no usable identifier or volume rather than throwing', () => {
    const tickers: CoinGeckoTicker[] = [{}, { market: { identifier: 'mxc' } }, ticker('kucoin', 500)]
    const result = sumCexVolume(tickers)
    assert.equal(result.count, 1)
    assert.equal(result.volumeUsd, 500)
  })

  test('returns zero for an empty ticker list', () => {
    assert.deepEqual(sumCexVolume([]), { volumeUsd: 0, count: 0 })
  })
})
