import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import type { ExplorerTx, ExplorerTxBox } from '../ergo/explorerClient.js'
import { sumTokenAt, findPoolLegCandidates, parseSwap, MINER_FEE_ADDRESS } from './swapDetection.js'

const TOKEN_ID = 'tok1234567890abcdef'
const DECIMALS = 2 // 100 raw units == 1.00 token, used throughout these fixtures
const POOL_ADDR = 'poolAddrXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX'

function box(address: string, value: number, tokenAmount = 0): ExplorerTxBox {
  return { address, value, assets: tokenAmount > 0 ? [{ tokenId: TOKEN_ID, amount: tokenAmount }] : [] }
}

// A real buy: buyer sends ERG in, pool sends the token out. Pool ERG goes
// up, pool token goes down, both singleton legs at the pool address.
function buyTx(): ExplorerTx {
  return {
    id: 'buy-tx',
    timestamp: 1_700_000_000_000,
    inputs: [box(POOL_ADDR, 100_000_000_000, 500_000), box('buyerAddr', 11_000_000_000)],
    outputs: [
      box(POOL_ADDR, 110_000_000_000, 490_000), // +10 ERG, -100.00 token
      box('buyerAddr', 900_000_000, 100_000), // received 100.00 token
      box(MINER_FEE_ADDRESS, 1_100_000),
    ],
  }
}

// A real sell: seller sends the token in, pool sends ERG out.
function sellTx(): ExplorerTx {
  return {
    id: 'sell-tx',
    timestamp: 1_700_000_100_000,
    inputs: [box(POOL_ADDR, 110_000_000_000, 490_000), box('sellerAddr', 500_000_000, 50_000)],
    outputs: [
      box(POOL_ADDR, 105_000_000_000, 540_000), // -5 ERG, +500.00 token
      box('sellerAddr', 5_400_000_000), // received ERG, token gone
      box(MINER_FEE_ADDRESS, 1_100_000),
    ],
  }
}

describe('sumTokenAt', () => {
  test('sums value and token amount across multiple boxes at the same address', () => {
    const boxes = [box('a', 100, 10), box('a', 50, 5), box('b', 999, 999)]
    assert.deepEqual(sumTokenAt(boxes, 'a', TOKEN_ID), { value: 150, tokenAmt: 15 })
  })

  test('returns zero for an address with no boxes', () => {
    assert.deepEqual(sumTokenAt([box('a', 100, 10)], 'nowhere', TOKEN_ID), { value: 0, tokenAmt: 0 })
  })
})

describe('findPoolLegCandidates', () => {
  test('finds the pool address in a real buy transaction', () => {
    assert.deepEqual(findPoolLegCandidates(buyTx(), TOKEN_ID), [POOL_ADDR])
  })

  test('finds the pool address in a real sell transaction', () => {
    assert.deepEqual(findPoolLegCandidates(sellTx(), TOKEN_ID), [POOL_ADDR])
  })

  // This is the exact failure mode a frequency-based heuristic ("most
  // common address in recent history") got wrong in an earlier version —
  // a wallet or bot consolidating its own UTXOs looks superficially
  // similar (same address in and out, holding the token) but isn't a pool.
  test('does not mistake a many-in/many-out UTXO consolidation for a pool', () => {
    const tx: ExplorerTx = {
      id: 'consolidation-tx',
      timestamp: 1_700_000_200_000,
      inputs: [box('botAddr', 100, 10), box('botAddr', 200, 20), box('botAddr', 300, 30)],
      outputs: [box('botAddr', 590, 55), box('botAddr', 10, 5)],
    }
    assert.deepEqual(findPoolLegCandidates(tx, TOKEN_ID), [])
  })

  test('returns no candidates when no address holds the token on both sides', () => {
    const tx: ExplorerTx = {
      id: 'unrelated-tx',
      timestamp: 1_700_000_300_000,
      inputs: [box('a', 100)],
      outputs: [box('b', 100)],
    }
    assert.deepEqual(findPoolLegCandidates(tx, TOKEN_ID), [])
  })

  test('returns every singleton-shaped address, not just one, when more than one matches', () => {
    // A fee-collector/treasury address (also a singleton self-box
    // accumulating the token — a real pattern on Ergo) alongside the
    // actual pool. Both match the shape; parseSwap's job is to try both.
    const tx: ExplorerTx = {
      id: 'two-candidates-tx',
      timestamp: 1_700_000_800_000,
      inputs: [box('feeCollectorAddr', 50, 5), box(POOL_ADDR, 100_000_000_000, 500_000), box('buyerAddr', 11_000_000_000)],
      outputs: [
        box('feeCollectorAddr', 55, 6), // fee collector grew — not a real swap leg
        box(POOL_ADDR, 110_000_000_000, 490_000),
        box('buyerAddr', 900_000_000, 100_000),
      ],
    }
    assert.deepEqual(findPoolLegCandidates(tx, TOKEN_ID), ['feeCollectorAddr', POOL_ADDR])
  })
})

describe('parseSwap', () => {
  // The actual fix for the "no fallback candidate" bug: a wrong-but-shape-
  // matching address (here, a fee collector whose ERG/token deltas move in
  // the SAME direction, so it fails the sign check) is tried first — since
  // it's ordered before the real pool in tx.inputs — but parseSwap must
  // still fall through to the next candidate and find the real swap
  // instead of giving up after the first wrong guess.
  test('falls through to the next candidate when the first one is not a real swap leg', () => {
    const tx: ExplorerTx = {
      id: 'two-candidates-tx',
      timestamp: 1_700_000_800_000,
      inputs: [box('feeCollectorAddr', 50, 5), box(POOL_ADDR, 100_000_000_000, 500_000), box('buyerAddr', 11_000_000_000)],
      outputs: [
        box('feeCollectorAddr', 55, 6),
        box(POOL_ADDR, 110_000_000_000, 490_000),
        box('buyerAddr', 900_000_000, 100_000),
      ],
    }
    const swap = parseSwap(tx, TOKEN_ID, DECIMALS)
    assert.ok(swap)
    assert.equal(swap.trade.type, 'buy')
    assert.equal(swap.trade.wallet, 'buyerAddr')
  })

  test('parses a real buy: ERG in, token out, priced and attributed to the buyer', () => {
    const swap = parseSwap(buyTx(), TOKEN_ID, DECIMALS)
    assert.ok(swap)
    assert.equal(swap.trade.type, 'buy')
    assert.equal(swap.trade.amountToken, 100)
    assert.equal(swap.trade.amountErg, 10)
    assert.equal(swap.trade.priceErg, 0.1)
    assert.equal(swap.trade.wallet, 'buyerAddr')
    assert.equal(swap.poolErgAfter, 110_000_000_000)
    assert.equal(swap.poolTokenAfter, 4900) // 490_000 raw / 10^2
  })

  test('parses a real sell: token in, ERG out, attributed to the seller', () => {
    const swap = parseSwap(sellTx(), TOKEN_ID, DECIMALS)
    assert.ok(swap)
    assert.equal(swap.trade.type, 'sell')
    assert.equal(swap.trade.amountToken, 500)
    assert.equal(swap.trade.amountErg, 5)
    assert.equal(swap.trade.wallet, 'sellerAddr')
  })

  test('rejects a same-address box where ERG and token move in the same direction', () => {
    // Singleton in/out at one address (passes findPoolLegCandidates), but
    // not a real swap — e.g. a pool-adjacent maintenance tx, not a trade.
    const tx: ExplorerTx = {
      id: 'same-direction-tx',
      timestamp: 1_700_000_400_000,
      inputs: [box(POOL_ADDR, 100, 10)],
      outputs: [box(POOL_ADDR, 110, 20)], // both ERG and token went UP
    }
    assert.equal(parseSwap(tx, TOKEN_ID, DECIMALS), null)
  })

  test('rejects a transaction with no real delta (identical in and out)', () => {
    const tx: ExplorerTx = {
      id: 'no-op-tx',
      timestamp: 1_700_000_500_000,
      inputs: [box(POOL_ADDR, 100, 10)],
      outputs: [box(POOL_ADDR, 100, 10)],
    }
    assert.equal(parseSwap(tx, TOKEN_ID, DECIMALS), null)
  })

  test('rejects a trade that would attribute the wallet to the miner-fee address', () => {
    // Same shape as a real buy, but the only other token-holding output is
    // the miner-fee address instead of a real buyer box.
    const tx: ExplorerTx = {
      id: 'miner-fee-only-tx',
      timestamp: 1_700_000_600_000,
      inputs: [box(POOL_ADDR, 100_000_000_000, 500_000), box('someAddr', 11_000_000_000)],
      outputs: [box(POOL_ADDR, 110_000_000_000, 490_000), box(MINER_FEE_ADDRESS, 900_000_000, 10_000)],
    }
    assert.equal(parseSwap(tx, TOKEN_ID, DECIMALS), null)
  })

  test('returns null when there is no pool leg at all', () => {
    const tx: ExplorerTx = {
      id: 'no-pool-tx',
      timestamp: 1_700_000_700_000,
      inputs: [box('a', 100)],
      outputs: [box('b', 100)],
    }
    assert.equal(parseSwap(tx, TOKEN_ID, DECIMALS), null)
  })
})
