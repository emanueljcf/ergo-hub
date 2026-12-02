import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import type { ExplorerTx, ExplorerTxBox } from '../ergo/explorerClient.js'
import {
  sumTokenAt,
  findPoolLegCandidates,
  findTokenTokenSwapCandidate,
  parseSwap,
  isPlausiblePoolReserve,
  MINER_FEE_ADDRESS,
} from './swapDetection.js'

const TOKEN_ID = 'tok1234567890abcdef'
const DECIMALS = 2 // 100 raw units == 1.00 token, used throughout these fixtures
const POOL_ADDR = 'poolAddrXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX'
// A real Spectrum pool box always carries its own identity NFT (amount 1)
// alongside the traded token — see poolBox() below.
const POOL_NFT_ID = 'poolNftIdXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX'

function box(address: string, value: number, tokenAmount = 0): ExplorerTxBox {
  return { address, value, assets: tokenAmount > 0 ? [{ tokenId: TOKEN_ID, amount: tokenAmount }] : [] }
}

// A real pool box, unlike a plain wallet's, always carries at least one
// other asset besides the traded token — its pool identity NFT (amount 1,
// unchanged across a swap), often also a liquidity-token reserve. Found
// by tracing a real reported bug (RSN's chart showing brief, huge,
// instantly-reverting price spikes CruxFinance's didn't have) to its
// actual transaction: the address our old heuristic mistook for the pool
// held *only* the traded token, while a genuine pool box from a real
// trade the same day held its NFT + a huge constant LP-token amount + the
// traded token. A plain wallet consolidating its own UTXOs can
// accidentally match "singleton in, singleton out, holds the token" —
// but essentially never also happens to be carrying an unrelated pool NFT.
function poolBox(address: string, value: number, tokenAmount: number): ExplorerTxBox {
  return { address, value, assets: [{ tokenId: TOKEN_ID, amount: tokenAmount }, { tokenId: POOL_NFT_ID, amount: 1 }] }
}

// A real buy: buyer sends ERG in, pool sends the token out. Pool ERG goes
// up, pool token goes down, both singleton legs at the pool address.
function buyTx(): ExplorerTx {
  return {
    id: 'buy-tx',
    timestamp: 1_700_000_000_000,
    inputs: [poolBox(POOL_ADDR, 100_000_000_000, 500_000), box('buyerAddr', 11_000_000_000)],
    outputs: [
      poolBox(POOL_ADDR, 110_000_000_000, 490_000), // +10 ERG, -100.00 token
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
    inputs: [poolBox(POOL_ADDR, 110_000_000_000, 490_000), box('sellerAddr', 500_000_000, 50_000)],
    outputs: [
      poolBox(POOL_ADDR, 105_000_000_000, 540_000), // -5 ERG, +500.00 token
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

  // The real bug this session found and fixed: a plain wallet, singleton
  // in and out, holding the traded token both times, with ERG and token
  // deltas moving in opposite directions purely from consolidating a
  // separate ERG-only UTXO — every check the *old* heuristic had, but not
  // a pool. Traced from an actual RSN transaction that produced a
  // momentary 302 ERG/token price spike (prev/next real trades were both
  // ~0.044). The real pool box in a genuine trade from the same period
  // carried its identity NFT alongside RSN; this wallet's box carried
  // only RSN — which is what the fix below is checking for.
  test('excludes a wallet holding only the traded token, even with the right in/out shape', () => {
    const tx: ExplorerTx = {
      id: 'wallet-consolidation-tx',
      timestamp: 1_700_000_900_000,
      inputs: [
        box('traderAddr', 1_080_095, 9_000_000), // small box: a little ERG, some token
        box('otherAddr', 1_517_566_767_400), // separate, unrelated large ERG-only box
      ],
      outputs: [
        box('someRecipient', 5_000_000_000, 5_000), // paid out to a third party
        box(MINER_FEE_ADDRESS, 1_100_000),
        box('traderAddr', 1_512_566_747_495, 8_995_000), // change: most of the ERG, token minus what was paid out
      ],
    }
    assert.deepEqual(findPoolLegCandidates(tx, TOKEN_ID), [])
  })

  // A second real false-positive shape found while cleaning up the bug
  // above: a multi-asset treasury/vault box (confirmed via a real RSN
  // transaction holding ~10 unrelated tokens) that received more of the
  // traded token than it sent out. It has "at least one other asset," so
  // a first version of the fix (checking only for that) still let it
  // through. A real Spectrum pool box carries exactly its identity NFT
  // and a liquidity-token reserve — 2 other assets, never nine.
  test('excludes a multi-asset treasury/vault box holding many unrelated tokens', () => {
    const manyAssetsBox = (value: number, tokenAmount: number): ExplorerTxBox => ({
      address: 'treasuryAddr',
      value,
      assets: [
        { tokenId: TOKEN_ID, amount: tokenAmount },
        ...Array.from({ length: 9 }, (_, i) => ({ tokenId: `unrelatedToken${i}`, amount: 1000 + i })),
      ],
    })
    const tx: ExplorerTx = {
      id: 'treasury-vault-tx',
      timestamp: 1_700_001_000_000,
      inputs: [manyAssetsBox(4_818_863_128_543, 8_367_706), box('sellerAddr', 1_000_000, 10_451_366)],
      outputs: [
        box('someRecipient', 65_723_052_870),
        box(MINER_FEE_ADDRESS, 1_000_000),
        manyAssetsBox(4_763_140_075_673, 18_819_072), // received the seller's token, holds 9 unrelated assets too
      ],
    }
    assert.deepEqual(findPoolLegCandidates(tx, TOKEN_ID), [])
  })

  // A third real false-positive shape, found while chasing the last few
  // RSN spikes still standing after the two fixes above: an ordinary P2PK
  // wallet that happens to hold the traded token plus 1-2 other assets,
  // with a singleton in/out and an opposite-direction delta — e.g. an
  // OTC-style manual trade with someone else — coincidentally satisfies
  // every check above without being a pool. Confirmed on-chain: the
  // address behind a real remaining spike decoded to a bare P2PK
  // ergoTree, while the real pool for that pair is a ~570-character P2S
  // script address. Ergo mainnet P2PK addresses are always exactly 51
  // base58 characters starting with '9' — never a real pool's shape.
  test('excludes a plain P2PK wallet even when the asset-count shape looks pool-like', () => {
    const P2PK_ADDR = '9hmKfojT6Ua6i5zLSLaVxzTMoGu9cdMs96JjLn3EV2gz5dr38rh' // real 51-char P2PK shape
    const walletBox = (value: number, tokenAmount: number): ExplorerTxBox => ({
      address: P2PK_ADDR,
      value,
      assets: [{ tokenId: TOKEN_ID, amount: tokenAmount }, { tokenId: POOL_NFT_ID, amount: 1 }],
    })
    const tx: ExplorerTx = {
      id: 'p2pk-lookalike-tx',
      timestamp: 1_700_001_100_000,
      inputs: [walletBox(1_080_119, 6_097_290), box('otherAddr', 900_434_987_587)],
      outputs: [box('someRecipient', 1_000_000_000, 6_000_000), box(MINER_FEE_ADDRESS, 1_100_000), walletBox(899_434_967_706, 136_471)],
    }
    assert.deepEqual(findPoolLegCandidates(tx, TOKEN_ID), [])
  })

  test('returns every singleton-shaped, multi-asset address, not just one, when more than one matches', () => {
    // A second pool-shaped box (e.g. from an unrelated pair sharing this
    // token) alongside the actual pool. Both carry an extra asset and so
    // both qualify as candidates; parseSwap's job is to try both.
    const OTHER_NFT_ID = 'otherNftIdXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX'
    const otherPoolBox = (value: number, tokenAmount: number): ExplorerTxBox => ({
      address: 'otherPoolAddr',
      value,
      assets: [{ tokenId: TOKEN_ID, amount: tokenAmount }, { tokenId: OTHER_NFT_ID, amount: 1 }],
    })
    const tx: ExplorerTx = {
      id: 'two-candidates-tx',
      timestamp: 1_700_000_800_000,
      inputs: [otherPoolBox(50, 5), poolBox(POOL_ADDR, 100_000_000_000, 500_000), box('buyerAddr', 11_000_000_000)],
      outputs: [
        otherPoolBox(55, 6), // grew in both ERG and token — not a real swap leg
        poolBox(POOL_ADDR, 110_000_000_000, 490_000),
        box('buyerAddr', 900_000_000, 100_000),
      ],
    }
    assert.deepEqual(findPoolLegCandidates(tx, TOKEN_ID), ['otherPoolAddr', POOL_ADDR])
  })
})

describe('parseSwap', () => {
  // The actual fix for the "no fallback candidate" bug: a wrong-but-shape-
  // matching address (here, a second pool-shaped box whose ERG/token
  // deltas move in the SAME direction, so it fails the sign check) is
  // tried first — since it's ordered before the real pool in tx.inputs —
  // but parseSwap must still fall through to the next candidate and find
  // the real swap instead of giving up after the first wrong guess.
  test('falls through to the next candidate when the first one is not a real swap leg', () => {
    const OTHER_NFT_ID = 'otherNftIdXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX'
    const otherPoolBox = (value: number, tokenAmount: number): ExplorerTxBox => ({
      address: 'otherPoolAddr',
      value,
      assets: [{ tokenId: TOKEN_ID, amount: tokenAmount }, { tokenId: OTHER_NFT_ID, amount: 1 }],
    })
    const tx: ExplorerTx = {
      id: 'two-candidates-tx',
      timestamp: 1_700_000_800_000,
      inputs: [otherPoolBox(50, 5), poolBox(POOL_ADDR, 100_000_000_000, 500_000), box('buyerAddr', 11_000_000_000)],
      outputs: [
        otherPoolBox(55, 6),
        poolBox(POOL_ADDR, 110_000_000_000, 490_000),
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
    // Singleton in/out at the pool address (passes findPoolLegCandidates),
    // but not a real swap — e.g. a pool-adjacent maintenance tx, not a trade.
    const tx: ExplorerTx = {
      id: 'same-direction-tx',
      timestamp: 1_700_000_400_000,
      inputs: [poolBox(POOL_ADDR, 100, 10)],
      outputs: [poolBox(POOL_ADDR, 110, 20)], // both ERG and token went UP
    }
    assert.equal(parseSwap(tx, TOKEN_ID, DECIMALS), null)
  })

  test('rejects a transaction with no real delta (identical in and out)', () => {
    const tx: ExplorerTx = {
      id: 'no-op-tx',
      timestamp: 1_700_000_500_000,
      inputs: [poolBox(POOL_ADDR, 100, 10)],
      outputs: [poolBox(POOL_ADDR, 100, 10)],
    }
    assert.equal(parseSwap(tx, TOKEN_ID, DECIMALS), null)
  })

  test('rejects a trade that would attribute the wallet to the miner-fee address', () => {
    // Same shape as a real buy, but the only other token-holding output is
    // the miner-fee address instead of a real buyer box.
    const tx: ExplorerTx = {
      id: 'miner-fee-only-tx',
      timestamp: 1_700_000_600_000,
      inputs: [poolBox(POOL_ADDR, 100_000_000_000, 500_000), box('someAddr', 11_000_000_000)],
      outputs: [poolBox(POOL_ADDR, 110_000_000_000, 490_000), box(MINER_FEE_ADDRESS, 900_000_000, 10_000)],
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

describe('isPlausiblePoolReserve', () => {
  // The real bug this exists to catch: SigUSD's "pool reserves" briefly
  // read as ~100 billion SigUSD backed by ~784K ERG — SigmaUSD's bank
  // contract, not a trading pool — implying a price of ~0.0000078
  // ERG/SigUSD against a real market price of ~3.8, ~487,000x off.
  test('rejects a reserve reading wildly inconsistent with the real market price', () => {
    assert.equal(isPlausiblePoolReserve(783_699.78, 99_999_999_498.89, 3.8), false)
  })

  test('accepts a real pool reserve whose implied price is close to the market price', () => {
    // 110,000 ERG / 490,000 token implies ~0.2245 ERG/token, close to a
    // 0.22 real market price.
    assert.equal(isPlausiblePoolReserve(110_000, 490_000, 0.22), true)
  })

  test('tolerates a genuinely thin/stale pool up to 10x off, not just an exact match', () => {
    assert.equal(isPlausiblePoolReserve(1000, 10_000, 0.05), true) // implied 0.1, market 0.05 -> 2x, fine
    assert.equal(isPlausiblePoolReserve(1000, 10_000, 0.005), false) // implied 0.1, market 0.005 -> 20x, rejected
  })

  test('rejects non-positive token amount or market price rather than dividing by zero', () => {
    assert.equal(isPlausiblePoolReserve(100, 0, 1), false)
    assert.equal(isPlausiblePoolReserve(100, 10, 0), false)
    assert.equal(isPlausiblePoolReserve(100, -10, 1), false)
  })
})

// Token/token swap detection — generalizes the ERG-only path above for a
// pool with no ERG leg at all. Found necessary live, 2026-12-02: a real
// LIT trade (tx 02240ecbd873e68ff7c0fb526ef681f1b69951963538e463287f4cc
// 75866e428) turned out to be LIT sold directly for RSN on a LithosDex
// pool, invisible to parseSwap since the pool's own ERG value never
// changed. Fixtures below match that real transaction's shape: identity
// NFT + the traded token + its counterparty (the "quote" token) + a
// constant LP/share-token reserve.
const QUOTE_TOKEN_ID = 'quoteTokenIdXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX'
const LP_TOKEN_ID = 'lpTokenIdXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX'
const TT_POOL_ADDR = 'ttPoolAddrXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX'

function tokenBox(address: string, value: number, tokenId: string, amount: number): ExplorerTxBox {
  return { address, value, assets: amount > 0 ? [{ tokenId, amount }] : [] }
}

// value stays constant across in/out, same as the real trade (a token/
// token pool's box.value is storage-fee dust, not liquidity — it has no
// reason to move on a swap that doesn't touch ERG).
function ttPoolBox(tokenAmount: number, quoteAmount: number): ExplorerTxBox {
  return {
    address: TT_POOL_ADDR,
    value: 6_300_000_000,
    assets: [
      { tokenId: POOL_NFT_ID, amount: 1 },
      { tokenId: TOKEN_ID, amount: tokenAmount },
      { tokenId: QUOTE_TOKEN_ID, amount: quoteAmount },
      { tokenId: LP_TOKEN_ID, amount: 999_999_999_999_998 },
    ],
  }
}

describe('findPoolLegCandidates with a widened bound (token/token pools)', () => {
  function sellTxTT(): ExplorerTx {
    return {
      id: 'tt-sell-tx',
      timestamp: 1_700_002_000_000,
      inputs: [ttPoolBox(1_000, 500), tokenBox('traderAddr', 900_000_000, TOKEN_ID, 100)],
      outputs: [ttPoolBox(1_100, 400), tokenBox('traderAddr', 900_000_000, QUOTE_TOKEN_ID, 100)],
    }
  }

  test('the default (1, 2) ERG-pool bound does not match a token/token pool box', () => {
    // 3 "other than TOKEN_ID" assets (NFT, quote token, LP token) — one
    // more than an ERG pool's own shape ever has, since ERG isn't one of
    // a box's `assets` entries at all.
    assert.deepEqual(findPoolLegCandidates(sellTxTT(), TOKEN_ID), [])
  })

  test('a (2, 3) bound finds it, untouched default behavior for the ERG path', () => {
    assert.deepEqual(findPoolLegCandidates(sellTxTT(), TOKEN_ID, 2, 3), [TT_POOL_ADDR])
    // The ERG-path's own fixtures still behave exactly as before with
    // their default call — this bound change is additive, not a
    // replacement.
    assert.deepEqual(findPoolLegCandidates(buyTx(), TOKEN_ID), [POOL_ADDR])
  })
})

describe('findTokenTokenSwapCandidate', () => {
  test('identifies a sell: the traded token paid in, the quote token received out', () => {
    const tx: ExplorerTx = {
      id: 'tt-sell-tx',
      timestamp: 1_700_002_000_000,
      inputs: [ttPoolBox(1_000, 500), tokenBox('traderAddr', 900_000_000, TOKEN_ID, 100)],
      outputs: [ttPoolBox(1_100, 400), tokenBox('traderAddr', 900_000_000, QUOTE_TOKEN_ID, 100)],
    }
    const candidate = findTokenTokenSwapCandidate(tx, TOKEN_ID, TT_POOL_ADDR, [TT_POOL_ADDR])
    assert.deepEqual(candidate, {
      quoteTokenId: QUOTE_TOKEN_ID,
      type: 'sell',
      rawAmountToken: 100,
      rawAmountQuote: 100,
      wallet: 'traderAddr',
    })
  })

  test('identifies a buy: the quote token paid in, the traded token received out', () => {
    const tx: ExplorerTx = {
      id: 'tt-buy-tx',
      timestamp: 1_700_002_100_000,
      inputs: [ttPoolBox(1_100, 400), tokenBox('traderAddr', 900_000_000, QUOTE_TOKEN_ID, 100)],
      outputs: [ttPoolBox(1_000, 500), tokenBox('traderAddr', 900_000_000, TOKEN_ID, 100)],
    }
    const candidate = findTokenTokenSwapCandidate(tx, TOKEN_ID, TT_POOL_ADDR, [TT_POOL_ADDR])
    assert.deepEqual(candidate, {
      quoteTokenId: QUOTE_TOKEN_ID,
      type: 'buy',
      rawAmountToken: 100,
      rawAmountQuote: 100,
      wallet: 'traderAddr',
    })
  })

  test('refuses to guess when two other assets both move opposite the traded token', () => {
    const SECOND_QUOTE_ID = 'secondQuoteIdXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX'
    const ambiguousPoolBox = (tokenAmount: number, quoteAmount: number, secondAmount: number): ExplorerTxBox => ({
      address: TT_POOL_ADDR,
      value: 6_300_000_000,
      assets: [
        { tokenId: POOL_NFT_ID, amount: 1 },
        { tokenId: TOKEN_ID, amount: tokenAmount },
        { tokenId: QUOTE_TOKEN_ID, amount: quoteAmount },
        { tokenId: SECOND_QUOTE_ID, amount: secondAmount },
      ],
    })
    const tx: ExplorerTx = {
      id: 'tt-ambiguous-tx',
      timestamp: 1_700_002_200_000,
      inputs: [ambiguousPoolBox(1_000, 500, 500), tokenBox('traderAddr', 900_000_000, TOKEN_ID, 100)],
      outputs: [ambiguousPoolBox(1_100, 400, 400), tokenBox('traderAddr', 900_000_000, QUOTE_TOKEN_ID, 100)],
    }
    assert.equal(findTokenTokenSwapCandidate(tx, TOKEN_ID, TT_POOL_ADDR, [TT_POOL_ADDR]), null)
  })

  test('returns null when no other asset actually moved (no real counterparty)', () => {
    const tx: ExplorerTx = {
      id: 'tt-no-counterparty-tx',
      timestamp: 1_700_002_300_000,
      inputs: [ttPoolBox(1_000, 500)],
      outputs: [ttPoolBox(1_100, 500)], // traded token moved, quote token didn't — not a real swap
    }
    assert.equal(findTokenTokenSwapCandidate(tx, TOKEN_ID, TT_POOL_ADDR, [TT_POOL_ADDR]), null)
  })

  test('rejects a trade that would attribute the wallet to the miner-fee address', () => {
    // A buy shape (pool's traded-token side goes DOWN, quote side goes
    // UP) — wallet lookup for 'buy' checks the OUTPUT holding the traded
    // token, so that's the side that needs to be the miner-fee address
    // here, same as the equivalent ERG-path test above.
    const tx: ExplorerTx = {
      id: 'tt-miner-fee-only-tx',
      timestamp: 1_700_002_400_000,
      inputs: [ttPoolBox(1_100, 400), tokenBox('someAddr', 900_000_000, QUOTE_TOKEN_ID, 100)],
      outputs: [ttPoolBox(1_000, 500), tokenBox(MINER_FEE_ADDRESS, 900_000_000, TOKEN_ID, 100)],
    }
    assert.equal(findTokenTokenSwapCandidate(tx, TOKEN_ID, TT_POOL_ADDR, [TT_POOL_ADDR]), null)
  })
})
