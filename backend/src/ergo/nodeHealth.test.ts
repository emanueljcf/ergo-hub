import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classifyNode, SYNC_STALL_MS, NO_NEW_BLOCK_MS, type ClassifyInput } from './nodeHealth.js'

const NOW = 1_800_000_000_000
type Over = Partial<Omit<ClassifyInput, 'info'>> & { info?: Partial<ClassifyInput['info']> }
const base = (over: Over = {}): ClassifyInput => ({
  indexedHeight: 1_000_000,
  explorerHeight: 1_000_000,
  now: NOW,
  lastProgressAt: NOW - 60_000,
  lastBlockSeenAt: NOW - 60_000,
  ...over,
  info: { fullHeight: 1_000_000, headersHeight: 1_000_000, maxPeerHeight: 1_000_000, peersCount: 20, ...over.info },
})

test('healthy node at the tip is ok', () => {
  assert.equal(classifyNode(base()).state, 'ok')
})

test('2026-12-03 case: node reports itself current but the Explorer is far ahead → stalled', () => {
  // Headers and peers frozen with it, so only the Explorer reveals it.
  const r = classifyNode(
    base({
      explorerHeight: 1_000_270,
      lastProgressAt: NOW - SYNC_STALL_MS - 1,
      lastBlockSeenAt: NOW - 9 * 3_600_000,
    }),
  )
  assert.equal(r.state, 'stalled')
  assert.equal(r.networkHeight, 1_000_270)
})

test('behind but advancing → syncing', () => {
  assert.equal(classifyNode(base({ info: { fullHeight: 900_000 } })).state, 'syncing')
})

test('fresh resync downloading headers → syncing', () => {
  const r = classifyNode(base({ info: { fullHeight: null, headersHeight: 401 }, indexedHeight: null }))
  assert.equal(r.state, 'syncing')
  assert.match(r.reason, /headers/)
})

test('Explorer unreachable and no new block for 30+ min → stalled', () => {
  const r = classifyNode(base({ explorerHeight: null, lastBlockSeenAt: NOW - NO_NEW_BLOCK_MS - 1 }))
  assert.equal(r.state, 'stalled')
})

test('Explorer agrees and no block for 30 min → still ok (real network gap)', () => {
  assert.equal(classifyNode(base({ lastBlockSeenAt: NOW - NO_NEW_BLOCK_MS - 1 })).state, 'ok')
})

test('chain current but index lagging → indexing', () => {
  assert.equal(classifyNode(base({ indexedHeight: 999_000 })).state, 'indexing')
})
