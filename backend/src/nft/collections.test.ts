import { test } from 'node:test'
import assert from 'node:assert/strict'
import { baseName, collectionOf } from './collections.js'

test('base names drop the numbering and keep the collection of "<item> - <collection>" series', () => {
  assert.equal(baseName('Ergo Champions #1018'), 'ergo champions')
  assert.equal(baseName('Ergoats #00064'), 'ergoats')
  assert.equal(baseName('CyberCar #594'), 'cybercar')
  assert.equal(baseName('Ergomixer Sloth - Ethugees #09'), 'ethugees')
  assert.equal(baseName('T-Rekt #0347'), 't-rekt')
  assert.equal(baseName('Mona Lisa'), 'mona lisa')
})

test('same name, different minter: two collections; same minter: one', () => {
  const a = collectionOf('Ergo Champions #1', '9fAAA')
  const b = collectionOf('Ergo Champions #2', '9fAAA')
  const fake = collectionOf('Ergo Champions #3', '9fBBB')
  assert.equal(a.id, b.id)
  assert.notEqual(a.id, fake.id)
  assert.equal(a.name, 'Ergo Champions')
  assert.equal(a.verified, false)
})

test('a verified collection spans its listed minters, and only those', () => {
  const verified = [{ slug: 'ergoats', name: 'Ergoats', names: [/^ergoats\b/i], minters: ['9fM1', '9fM2'] }]
  const x = collectionOf('Ergoats #00064', '9fM1', verified)
  const y = collectionOf('Ergoats #00794', '9fM2', verified)
  const copy = collectionOf('Ergoats #1', '9fEVIL', verified)
  assert.deepEqual([x.id, x.verified], ['ergoats', true])
  assert.equal(y.id, 'ergoats')
  assert.equal(copy.verified, false)
  assert.notEqual(copy.id, 'ergoats')
})

test('entries are checked in order: a named series before a catch-all from the same minter', () => {
  const verified = [
    { slug: 'cybercar', name: 'CyberCar', names: [/^cybercar\b/i], minters: ['9fGAME'] },
    { slug: 'cyberverse-items', name: 'Cyberverse tradable items', minters: ['9fGAME'] },
  ]
  assert.equal(collectionOf('CyberCar #12', '9fGAME', verified).id, 'cybercar')
  assert.equal(collectionOf('Ergonium Jackhammer #197', '9fGAME', verified).id, 'cyberverse-items')
  assert.equal(collectionOf('Ergonium Jackhammer #197', '9fOTHER', verified).verified, false)
})
