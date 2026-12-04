import { test } from 'node:test'
import assert from 'node:assert/strict'
import { valueTokenTokenSwaps } from './dexVolume.js'

const DAY = 86_400_000
const T0 = 20_000 * DAY // an arbitrary day boundary

// Daily ERG-paired totals for one token: the same erg/tokens every day of
// ±7 days around T0, so the window price is erg/tokens.
function market(ergPerDay: number, tokensPerDay: number) {
  const days = new Map<number, { erg: number; tokens: number }>()
  for (let d = -7; d <= 7; d++) days.set(20_000 + d, { erg: ergPerDay, tokens: tokensPerDay })
  return days
}

const leg = (txId: string, tokenId: string, amountToken: number, amountErg: number) => ({
  txId,
  tokenId,
  timestamp: T0 + 1000,
  amountToken,
  amountErg,
})

test('a two-legged swap counts once, at the lower ERG-market valuation', () => {
  // RSN at 0.04 ERG, LIT at 0.006 ERG, both with healthy ERG markets.
  const daily = new Map([
    ['RSN', market(1_000, 25_000)],
    ['LIT', market(1_000, 1_000_000 / 6)],
  ])
  const swaps = valueTokenTokenSwaps([leg('a', 'RSN', 100, 4.1), leg('a', 'LIT', 700, 4.2)], daily)
  assert.equal(swaps.length, 1)
  assert.ok(Math.abs(swaps[0].valueErg - 4) < 1e-9, String(swaps[0].valueErg)) // 100 RSN × 0.04
})

test('a token with no ERG market is valued through the other side', () => {
  const daily = new Map([['RSN', market(1_000, 25_000)]])
  const swaps = valueTokenTokenSwaps([leg('b', 'RSN', 50, 2.1), leg('b', 'rsFIRO', 3, 2.0)], daily)
  assert.equal(swaps.length, 1)
  assert.ok(Math.abs(swaps[0].valueErg - 2) < 1e-9) // capped by the stored 2.0
})

// The real 2022 case: 10M "ADA" tokens derived as 1.9M ERG, with ADA's own
// ERG market far too thin to support that.
test('a valuation bigger than the token’s ERG market moved is rejected', () => {
  const daily = new Map([['ADA', market(50, 265)]]) // ~0.19 ERG, ~750 ERG over ±7 days
  const swaps = valueTokenTokenSwaps([leg('c', 'ADA', 10_000_000, 1_910_480)], daily)
  assert.equal(swaps.length, 0)
})

test('neither side has an ERG market: left out', () => {
  const swaps = valueTokenTokenSwaps([leg('d', 'X', 1, 5), leg('d', 'Y', 1, 5)], new Map())
  assert.equal(swaps.length, 0)
})
