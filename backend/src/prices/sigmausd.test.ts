import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bankState } from './sigmausd.js'

// The live bank and oracle boxes on 2026-12-04 (bank at height 1,930,508).
test('bank state from the 2026-12-04 bank and oracle boxes', () => {
  const s = bankState(1_578_761_640_224_919, 14_616_814, 5_567_340_988, 5_512_173_631)
  assert.equal(s.sigusdCirculating, 146_168.14)
  assert.ok(Math.abs(s.ergUsd - 0.18142) < 0.0001, String(s.ergUsd))
  assert.ok(Math.abs(s.sigusdPriceErg - 5.512) < 0.001)
  // ~805.7K ERG owed to SigUSD holders against 1.58M ERG of reserves.
  assert.ok(Math.abs(s.liabilitiesErg - 805_704) < 1, String(s.liabilitiesErg))
  assert.ok(Math.abs(s.reserveRatioPct! - 195.9) < 0.1, String(s.reserveRatioPct))
  assert.equal(s.canMintSigUsd, false) // below 400%
  assert.equal(s.canRedeemSigRsv, false)
  assert.equal(s.canMintSigRsv, true)
  assert.ok(Math.abs(s.sigrsvPriceErg - s.equityErg / 5_567_340_988) < 1e-12)
})

test('undercollateralised: SigRSV falls back to its 0.001 ERG floor', () => {
  const s = bankState(100e9, 100_000, 1_000, 1e9) // 100 ERG vs 1,000 USD owed at 1 ERG = $1
  assert.equal(s.liabilitiesErg, 100)
  assert.equal(s.equityErg, 0)
  assert.equal(s.sigrsvPriceErg, 0.001)
})
