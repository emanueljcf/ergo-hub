import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseLock } from './locks.js'

const lockPath = new URL('../../../frontend/src/lib/tokenLock.ts', import.meta.url).href
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const lk = (await import(lockPath)) as any

const pk = '02' + 'ab'.repeat(32)
const box = (regs: Record<string, string>, assets = [{ tokenId: 'cd'.repeat(32), amount: 500 }]) => ({
  boxId: 'b'.repeat(64),
  transactionId: 't'.repeat(64),
  index: 0,
  ergoTree: '00',
  creationHeight: 1,
  value: 1_000_000,
  assets,
  additionalRegisters: Object.fromEntries(Object.entries(regs).map(([k, v]) => [k, { serializedValue: v }])),
})

test('parseLock reads back the frontend’s lock registers', () => {
  const regs = lk.lockRegisters({ beneficiaryPk: pk, start: 1_940_000, period: 21_600, step: 125n, total: 500n })
  const lock = parseLock(box(regs))
  assert.deepEqual(lock?.schedule, { beneficiaryPk: pk, start: 1_940_000, period: 21_600, step: '125', total: '500' })
})

test('parseLock rejects malformed locks', () => {
  const good = lk.lockRegisters({ beneficiaryPk: pk, start: 1, period: 1, step: 1n, total: 1n })
  assert.equal(parseLock(box({ ...good, R6: lk.encodeInt(0) })), null) // period 0
  assert.equal(parseLock(box({ ...good, R4: '0e01aa' })), null)
  assert.equal(parseLock(box(good, [])), null)
})
