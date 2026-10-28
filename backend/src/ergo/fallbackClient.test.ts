import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isIndexCaughtUp, MAX_INDEX_LAG_BLOCKS } from './fallbackClient.js'

test('a lagging extraIndex is not trusted', () => {
  // The real state found 2026-10-28 mid-reindex.
  assert.equal(isIndexCaughtUp({ indexedHeight: 1662545, fullHeight: 1904272 }), false)
  assert.equal(isIndexCaughtUp({ indexedHeight: 1904272 - MAX_INDEX_LAG_BLOCKS - 1, fullHeight: 1904272 }), false)
})

test('an index within a few blocks of the tip is trusted', () => {
  assert.equal(isIndexCaughtUp({ indexedHeight: 1904272, fullHeight: 1904272 }), true)
  assert.equal(isIndexCaughtUp({ indexedHeight: 1904272 - MAX_INDEX_LAG_BLOCKS, fullHeight: 1904272 }), true)
})

test('a node reporting no height yet is not trusted', () => {
  assert.equal(isIndexCaughtUp({ indexedHeight: 0, fullHeight: 0 }), false)
})
