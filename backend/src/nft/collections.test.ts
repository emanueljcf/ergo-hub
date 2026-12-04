import { test } from 'node:test'
import assert from 'node:assert/strict'
import { baseName, collectionOf, type NftIdentity } from './collections.js'

const nft = (name: string, minter: string | null, extra: Partial<NftIdentity> = {}): NftIdentity => ({
  tokenId: `t-${name}`,
  name,
  minter,
  issuerTokens: [],
  ...extra,
})

test('base names drop the numbering and keep the collection of "<item> - <collection>" series', () => {
  assert.equal(baseName('Ergo Champions #1018'), 'ergo champions')
  assert.equal(baseName('Ergoats #00064'), 'ergoats')
  assert.equal(baseName('Ergomixer Sloth - Ethugees #09'), 'ethugees')
  assert.equal(baseName('T-Rekt #0347'), 't-rekt')
})

test('same name, different minter: two collections; same minter: one', () => {
  const a = collectionOf(nft('Foo Club #1', '9fAAA'), [])
  const b = collectionOf(nft('Foo Club #2', '9fAAA'), [])
  const fake = collectionOf(nft('Foo Club #3', '9fBBB'), [])
  assert.equal(a.id, b.id)
  assert.notEqual(a.id, fake.id)
  assert.equal(a.name, 'Foo Club')
})

test('EIP-34: the collection token in the issuer box groups NFTs whatever their names', () => {
  const x = collectionOf(nft('Ace of Spades', '9fA', { issuerTokens: ['abc123'], collectionName: 'Cards' }), [])
  const y = collectionOf(nft('Queen of Hearts', '9fB', { issuerTokens: ['abc123'] }), [])
  assert.equal(x.id, y.id)
  assert.equal(x.name, 'Cards')
})

test('verified: by collection token, by minter + name, or by exact token list', () => {
  const verified = [
    { slug: 'tcg', name: 'TCG', collectionTokens: ['coll1'] },
    { slug: 'cars', name: 'Cars', minters: ['script:game'], names: [/^car\b/i] },
    { slug: 'items', name: 'Items', minters: ['script:game'], names: [/jackhammer/i] },
    { slug: 'divers', name: 'Divers', tokenIds: new Set(['t-Diver #1']) },
  ]
  assert.equal(collectionOf(nft('Anything', '9fX', { issuerTokens: ['coll1'] }), verified).id, 'tcg')
  assert.equal(collectionOf(nft('Car #12', 'script:game'), verified).id, 'cars')
  assert.equal(collectionOf(nft('Ergonium Jackhammer #197', 'script:game'), verified).id, 'items')
  assert.equal(collectionOf(nft('Ergonium Jackhammer #197', 'script:other'), verified).verified, false)
  assert.equal(collectionOf(nft('Diver #1', 'script:service'), verified).id, 'divers')
  assert.equal(collectionOf({ ...nft('Diver #1', 'script:service'), tokenId: 'copy' }, verified).verified, false)
})

// Against the real verified list (data/verifiedCollections.ts).
test('a Jackhammer the game mints later is verified with no list update; copies are not', () => {
  const fresh = collectionOf(nft('Ergonium Jackhammer #2731', 'script:2a3f0d94786d98e6', { tokenId: 'brand-new-token' }))
  assert.deepEqual([fresh.id, fresh.verified], ['cyberverse-tradable-items', true])
  const copy = collectionOf(nft('Ergonium Jackhammer #5', 'script:bc310626e06a6cef', { tokenId: 'someone-elses-copy' }))
  assert.equal(copy.verified, false)
})

test('Mini Champs: only the wallet the owner confirmed', () => {
  assert.equal(collectionOf(nft('Mini Champs #1', '9fwW7V1kYtktNg91wyW6n9TTFUCTgjqhiceiGYp3fFPevrNNZ7r')).id, 'mini-champs')
  assert.equal(collectionOf(nft('Mini Champs #1', '9h4mVa5wA6NjKqn75eSx9LmSF2xo4wjx7onV3Xc5')).verified, false)
})
