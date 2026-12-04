import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  emissionAtHeight,
  foundersRewardAtHeight,
  reemissionChargeAtHeight,
  minerRewardAtHeight,
  emittedAtHeight,
  reemissionBalanceAtHeight,
  circulatingAtHeight,
  nextEmissionReductionHeight,
  MAX_SUPPLY,
  REEMISSION_TOTAL,
  REEMISSION_END_HEIGHT,
  REEMISSION_START_HEIGHT,
} from './emission.js'

// Brute-force sum, to check the closed-form segment sums against.
function slowSum(to: number, f: (h: number) => number): number {
  let s = 0
  for (let h = 1; h <= to; h++) s += f(h)
  return s
}

test('max supply is the documented 97,739,925 ERG', () => {
  assert.equal(MAX_SUPPLY, 97_739_925)
  assert.equal(emittedAtHeight(10_000_000), MAX_SUPPLY)
})

test('founders received 4,330,792.5 ERG in total', () => {
  assert.equal(slowSum(REEMISSION_START_HEIGHT, foundersRewardAtHeight), 4_330_792.5)
})

test('block reward steps: 75 fixed, then -3 ERG every 64,800 blocks', () => {
  assert.equal(emissionAtHeight(1), 75)
  assert.equal(emissionAtHeight(525_599), 75)
  assert.equal(emissionAtHeight(525_600), 72)
  assert.equal(emissionAtHeight(590_400), 69)
  assert.equal(emissionAtHeight(2_080_799), 3)
  assert.equal(emissionAtHeight(2_080_800), 0)
})

// Seen on chain: block 1,930,579's emission transaction took 9 ERG from the
// emission contract.
test('reward at height 1,930,579 matches the chain (9 ERG, 6 of it to reemission)', () => {
  assert.equal(emissionAtHeight(1_930_579), 9)
  assert.equal(reemissionChargeAtHeight(1_930_579), 6)
  assert.equal(minerRewardAtHeight(1_930_579), 3)
})

test('EIP-27 charge starts exactly at its activation height', () => {
  assert.equal(reemissionChargeAtHeight(777_216), 0)
  assert.equal(reemissionChargeAtHeight(777_217), 12)
})

test('closed-form sums match a brute-force sum (across the EIP-27 mid-epoch start)', () => {
  for (const h of [1, 525_599, 525_600, 777_216, 777_217, 800_000, 1_930_579, 2_080_799]) {
    assert.equal(emittedAtHeight(h), slowSum(h, emissionAtHeight), `emitted @${h}`)
    assert.equal(reemissionBalanceAtHeight(h), slowSum(h, reemissionChargeAtHeight), `reemission @${h}`)
  }
})

test('circulating at 1,930,579 is ~83.59M ERG, as implied by market cap ÷ price', () => {
  const c = circulatingAtHeight(1_930_579)
  assert.ok(c > 83_500_000 && c < 83_700_000, String(c))
})

test('reemission pays 3 ERG/block after emission ends, until it runs dry', () => {
  assert.equal(minerRewardAtHeight(REEMISSION_START_HEIGHT), 3)
  assert.equal(minerRewardAtHeight(REEMISSION_END_HEIGHT), 0)
  assert.equal(reemissionBalanceAtHeight(REEMISSION_START_HEIGHT - 1), REEMISSION_TOTAL)
  assert.equal(reemissionBalanceAtHeight(REEMISSION_END_HEIGHT), 0)
})

test('next emission reduction: the next epoch boundary while emission lasts', () => {
  assert.equal(nextEmissionReductionHeight(1_930_579), 1_951_200)
  assert.equal(nextEmissionReductionHeight(100), 525_600)
  assert.equal(nextEmissionReductionHeight(2_080_799), null)
  // Miners keep 3 ERG across the step: the reemission charge absorbs it.
  assert.equal(minerRewardAtHeight(1_951_200), 3)
})
