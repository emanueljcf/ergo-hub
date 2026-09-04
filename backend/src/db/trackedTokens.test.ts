import { test, describe, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { insertTrackedTokens, getTrackedTokenIds, getTrackedTokens } from './trackedTokens.js'
import { db } from './database.js'

// Runs against an in-memory SQLite instance — see database.ts's
// ERGO_HUB_DB_PATH override and package.json's "test" script, which sets
// it to ":memory:" for every test run. This must never touch the real
// production database file.
//
// All tests in this file share one in-memory DB connection (one process
// per test file, per node:test's default), so every test starts from a
// clean table rather than relying on distinct-enough fixture symbols to
// avoid colliding with rows an earlier test left behind.
beforeEach(() => {
  db.exec('DELETE FROM tracked_tokens')
})

describe('insertTrackedTokens', () => {
  test('tracks a fresh token under its preferred symbol', () => {
    insertTrackedTokens([{ symbol: 'ALPHA', tokenId: 'tokenAAA', rank: 1 }])
    assert.equal(getTrackedTokenIds().ALPHA, 'tokenAAA')
  })

  // The real bug this was built to prevent: with only ~20 hand-picked
  // tokens a ticker collision was unlikely; tracking every real-market
  // token (~180+) makes it plausible, and a naive upsert keyed by symbol
  // alone would silently replace an earlier token's row — losing the
  // symbol->tokenId mapping every other module reads for it (its
  // trades/token_boxes data stays keyed by token_id and is unaffected,
  // but it becomes unreachable through the normal API).
  test('disambiguates a genuinely new token whose preferred symbol is already taken', () => {
    insertTrackedTokens([{ symbol: 'DUP', tokenId: 'tokenOriginal', rank: 1 }])
    insertTrackedTokens([{ symbol: 'DUP', tokenId: 'tokenImpostor', rank: 2 }])

    const ids = getTrackedTokenIds()
    assert.equal(ids.DUP, 'tokenOriginal', 'the first token to claim the symbol must keep it')
    assert.equal(ids['DUP-toke'], 'tokenImpostor', 'the colliding token must be disambiguated, not dropped')
    assert.equal(Object.keys(ids).length, 2, 'both tokens must remain reachable')
  })

  test('an already-tracked token keeps its assigned symbol across resyncs, only rank changes', () => {
    insertTrackedTokens([{ symbol: 'STABLE', tokenId: 'tokenX', rank: 5 }])
    insertTrackedTokens([{ symbol: 'STABLE', tokenId: 'tokenX', rank: 1 }]) // re-synced with a new rank

    const tracked = getTrackedTokens()
    const entry = tracked.find((t) => t.tokenId === 'tokenX')
    assert.equal(entry?.symbol, 'STABLE')
    assert.equal(entry?.rank, 1)
  })

  test('a token that was disambiguated once keeps its disambiguated symbol on later resyncs', () => {
    insertTrackedTokens([{ symbol: 'DUP2', tokenId: 'tokenOriginal2', rank: 1 }])
    insertTrackedTokens([{ symbol: 'DUP2', tokenId: 'tokenImpostor2', rank: 2 }])
    // Resync both again, as the periodic sync loop does — neither should
    // move, and the second one must NOT get re-disambiguated a second
    // time (that would orphan the row from its first sync).
    insertTrackedTokens([
      { symbol: 'DUP2', tokenId: 'tokenOriginal2', rank: 1 },
      { symbol: 'DUP2', tokenId: 'tokenImpostor2', rank: 3 },
    ])

    const ids = getTrackedTokenIds()
    assert.equal(ids.DUP2, 'tokenOriginal2')
    assert.equal(ids['DUP2-toke'], 'tokenImpostor2')
    assert.equal(Object.keys(ids).filter((s) => s.startsWith('DUP2')).length, 2)
  })
})
