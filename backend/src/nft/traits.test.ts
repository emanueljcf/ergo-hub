// NFT traits: what Create writes (frontend/src/lib/traits.ts, mint.ts) is
// what ergo-lib decodes and nft/traits.ts reads back; plus the shapes seen
// on chain.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { explicitFromR8, fromDescription, mergeTraits, rarityRanks, traitsFromR6, type NftTraits } from './traits.js'

const require = createRequire(import.meta.url)
const w = require('ergo-lib-wasm-nodejs') as typeof import('ergo-lib-wasm-nodejs')
const js = (hex: string) => w.Constant.decode_from_base16(hex).to_js() as unknown
const typeOf = (hex: string) => w.Constant.decode_from_base16(hex).dbg_tpe()

// Paths in variables, so the backend's tsc doesn't pull frontend files.
const traitsPath = new URL('../../../frontend/src/lib/traits.ts', import.meta.url).href
const mintPath = new URL('../../../frontend/src/lib/mint.ts', import.meta.url).href
const f = (await import(traitsPath)) as {
  encodeTraitsR6: (t: NftTraits) => string
  encodeInfoR8: (e: { key: string; valueHex: string }[]) => string
  encodeSocialsR6: (s: Record<string, string>) => string
  itemDescription: (text: string, t: NftTraits | null) => string
  EXPLICIT_ENTRY: { key: string; valueHex: string }
  parseItemDetails: (text: string) => { name?: string; description?: string; traits: NftTraits }[] | string
}
const collectionPath = new URL('../../../frontend/src/lib/collection.ts', import.meta.url).href
const coll = (await import(collectionPath)) as { encodeDropInfo: (uri: string | null, explicit?: boolean) => string }
const mint = (await import(mintPath)) as {
  issuerRegisters: (r: { ergoTree: string; perMille: number }[], minter: string, x?: { traits?: NftTraits | null; explicit?: boolean }) => Record<string, string>
}

const sample: NftTraits = {
  properties: [
    { key: 'Background', value: 'Blue' },
    { key: 'Eyes', value: 'Laser ✨' },
  ],
  levels: [{ key: 'Power', value: 7, max: 10 }],
  stats: [{ key: 'Age', value: 300, max: 1000 }],
}

describe('EIP-24 R6 traits', () => {
  test('round trip through ergo-lib', () => {
    const hex = f.encodeTraitsR6(sample)
    assert.match(typeOf(hex), /STuple/)
    assert.deepEqual(traitsFromR6(js(hex)), sample)
  })
  test('empty traits encode to the canonical empty value', () => {
    assert.equal(f.encodeTraitsR6({ properties: [], levels: [], stats: [] }), '3c0c3c0e0e3c0c3c0e580c3c0e58000000')
    assert.deepEqual(traitsFromR6(js('3c0c3c0e0e3c0c3c0e580c3c0e58000000')), { properties: [], levels: [], stats: [] })
  })
  test('invalid entries are dropped before encoding', () => {
    const hex = f.encodeTraitsR6({ properties: [{ key: ' ', value: 'x' }], levels: [{ key: 'L', value: 11, max: 10 }], stats: [] })
    assert.deepEqual(traitsFromR6(js(hex)), { properties: [], levels: [], stats: [] })
  })
  test('anything else is not traits', () => {
    assert.equal(traitsFromR6(js('0e03414243')), null)
    assert.equal(traitsFromR6(undefined), null)
  })
})

describe('EIP-24 R8 explicit flag', () => {
  test('explicit = 01 is read, 00 is not', () => {
    assert.equal(explicitFromR8(js(f.encodeInfoR8([f.EXPLICIT_ENTRY]))), true)
    assert.equal(explicitFromR8(js('0c3c0e0e01086578706c696369740100')), false) // a real NFT's R8
    assert.equal(explicitFromR8(js('0c3c0e0e00')), false)
  })
  test('socials decode as (name, text) pairs', () => {
    const v = js(f.encodeSocialsR6({ twitter: 'https://x.com/a', website: 'https://a.io' })) as [Uint8Array, Uint8Array][]
    const dec = new TextDecoder()
    assert.deepEqual(
      v.map(([k, x]) => [dec.decode(k), dec.decode(x)]),
      [
        ['website', 'https://a.io'],
        ['twitter', 'https://x.com/a'],
      ],
    )
  })
})

describe('issuer box registers', () => {
  const me = '0008cd' + '02'.padEnd(66, 'a')
  const other = '0008cd' + '03'.padEnd(66, 'b')
  test('royalty only: unchanged (v1 stays R4 alone)', () => {
    assert.deepEqual(Object.keys(mint.issuerRegisters([{ ergoTree: me, perMille: 50 }], me)), ['R4'])
  })
  test('with traits: no gaps, v1 royalty kept in R4, traits in R6, explicit in R8', () => {
    const r = mint.issuerRegisters([{ ergoTree: me, perMille: 50 }], me, { traits: sample, explicit: true })
    assert.deepEqual(Object.keys(r).sort(), ['R4', 'R5', 'R6', 'R7', 'R8'])
    assert.equal(js(r.R4), 50)
    assert.deepEqual(js(r.R5), [])
    assert.deepEqual(traitsFromR6(js(r.R6)), sample)
    assert.equal(explicitFromR8(js(r.R8)), true)
    for (const v of Object.values(r)) w.Constant.decode_from_base16(v) // every register parses
  })
  test('v2 split royalties keep their R5', () => {
    const r = mint.issuerRegisters([{ ergoTree: other, perMille: 30 }], me, { explicit: true })
    assert.equal(js(r.R4), 2)
    assert.equal((js(r.R5) as unknown[]).length, 1)
    assert.equal(explicitFromR8(js(r.R8)), true)
  })
  test('no royalties but traits: v2 with an empty royalty list', () => {
    const r = mint.issuerRegisters([], me, { traits: sample })
    assert.equal(js(r.R4), 2)
    assert.deepEqual(js(r.R5), [])
    assert.equal(explicitFromR8(js(r.R8)), false)
  })
})

describe('traits in the description', () => {
  test('a collection item: ours round-trips', () => {
    const d = fromDescription(f.itemDescription('A blue one', sample))
    assert.equal(d.text, 'A blue one')
    assert.deepEqual(d.traits, sample)
  })
  test('no traits: plain text stays plain', () => {
    assert.equal(f.itemDescription('Just text', null), 'Just text')
    assert.deepEqual(fromDescription('Just text'), { text: 'Just text', traits: null })
  })
  test('one-element array of a flat object (seen on chain)', () => {
    const d = fromDescription('[{"creator":"x","rarity":"Common","image":"ipfs://abc"}]')
    assert.deepEqual(d.traits?.properties, [
      { key: 'creator', value: 'x' },
      { key: 'rarity', value: 'Common' },
    ])
  })
  test('OpenSea-style attributes', () => {
    const d = fromDescription('{"description":"hi","attributes":[{"trait_type":"Eyes","value":"Blue"},{"trait_type":"Power","value":3,"max_value":5}]}')
    assert.equal(d.text, 'hi')
    assert.deepEqual(d.traits, { properties: [{ key: 'Eyes', value: 'Blue' }], levels: [{ key: 'Power', value: 3, max: 5 }], stats: [] })
  })
  test('the issuer box wins over the description', () => {
    const other: NftTraits = { properties: [{ key: 'a', value: 'b' }], levels: [], stats: [] }
    assert.deepEqual(mergeTraits(sample, other), sample)
    assert.deepEqual(mergeTraits({ properties: [], levels: [], stats: [] }, other), other)
  })
})

test('rarity: the rarer the values, the better the rank', () => {
  const t = (bg: string, eyes: string): NftTraits => ({
    properties: [
      { key: 'Background', value: bg },
      { key: 'Eyes', value: eyes },
    ],
    levels: [],
    stats: [],
  })
  const r = rarityRanks([t('Blue', 'Red'), t('Blue', 'Red'), t('Blue', 'Red'), t('Gold', 'Laser'), null])
  assert.equal(r[3]?.rank, 1)
  assert.equal(r[0]?.rank, 2)
  assert.equal(r[1]?.rank, 2) // ties share a rank
  assert.equal(r[4], null)
})

describe('per-item details (Create → Collection)', () => {
  test('CSV: name, description, properties, levels; quoted commas; empty cells skipped', () => {
    const rows = f.parseItemDetails('name,description,Background,level:Power\nHero #1,"Big, bold",Blue,7/10\nHero #2,,Gold,\n')
    assert.ok(Array.isArray(rows))
    assert.deepEqual(rows[0], { name: 'Hero #1', description: 'Big, bold', traits: { properties: [{ key: 'Background', value: 'Blue' }], levels: [{ key: 'Power', value: 7, max: 10 }], stats: [] } })
    assert.deepEqual(rows[1], { name: 'Hero #2', traits: { properties: [{ key: 'Background', value: 'Gold' }], levels: [], stats: [] } })
  })
  test('CSV: a bad level is an error, not a silent drop', () => {
    assert.equal(typeof f.parseItemDetails('level:Power\nseven'), 'string')
  })
  test('JSON: OpenSea attributes and our levels', () => {
    const rows = f.parseItemDetails('[{"name":"A","attributes":[{"trait_type":"Eyes","value":"Red"}],"levels":{"Power":[3,5]}}]')
    assert.ok(Array.isArray(rows))
    assert.deepEqual(rows[0].traits, { properties: [{ key: 'Eyes', value: 'Red' }], levels: [{ key: 'Power', value: 3, max: 5 }], stats: [] })
  })
  test('what the parser reads, the item description carries and the backend reads back', () => {
    const rows = f.parseItemDetails('Background,stat:Age\nBlue,30/100')
    assert.ok(Array.isArray(rows))
    assert.deepEqual(fromDescription(f.itemDescription('x', rows[0].traits)).traits, { properties: [{ key: 'Background', value: 'Blue' }], levels: [], stats: [{ key: 'Age', value: 30, max: 100 }] })
  })
})

describe('drop box R8', () => {
  const dec = new TextDecoder()
  test('items link alone is unchanged from before (existing drops)', () => {
    assert.equal(coll.encodeDropInfo('ipfs://x'), '0c3c0e0e01056974656d7308697066733a2f2f78')
  })
  test('with explicit: both entries, and the flag reads as explicit', () => {
    const v = js(coll.encodeDropInfo('ipfs://x', true)) as [Uint8Array, Uint8Array][]
    assert.deepEqual(v.map(([k]) => dec.decode(k)), ['items', 'explicit'])
    assert.equal(explicitFromR8(v), true)
  })
})
