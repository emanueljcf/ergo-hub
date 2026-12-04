import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseTriggerR5, encodeLockR4, findAsset, homeChain, significantDecimals, toUnits, type TokenMapEntry } from './rosenEvents.js'

const hex = (s: string) => Buffer.from(s, 'utf8').toString('hex')

// The real cardano→ergo trigger box 8a5f84a2… (height 1,930,117): 10,000
// ERG coming back from Cardano, 50 ERG bridge fee, 0.207 ERG network fee.
const REAL_R5 =
  '[' +
  [
    hex('133cfe49de4cae5f32f9c1eed9b41c1cdeb2068e80e377225ffb049ebc1b5bd0'),
    hex('cardano'),
    hex('ergo'),
    hex('addr1q8ps5fs73vmg5k0'),
    hex('9ebCJZeMWRDkouf3Y5r7x4HpPRVsKDiNFufraZFTMtVrsf16b8r'),
    '0000091863078abd',
    '0000000ba455cc36',
    '000000000c5691c0',
    hex('04b95368393c821f180deee8229fbd941baaf9bd748ebcdbf7adbb14.7273455247'),
    hex('erg'),
    hex('b669cea0823660b7'),
    '00000000005a3b1c',
  ].join(',') +
  ']'

test('parses a real trigger box event', () => {
  const e = parseTriggerR5(REAL_R5)!
  assert.equal(e.fromChain, 'cardano')
  assert.equal(e.toChain, 'ergo')
  assert.equal(e.amount, 10_000_345_303_741n)
  assert.equal(e.bridgeFee, 50_001_726_518n)
  assert.equal(e.networkFee, 207_000_000n)
  assert.equal(e.targetToken, 'erg')
  assert.ok(e.toAddress.startsWith('9ebCJ'))
})

test('rejects registers that are not an event', () => {
  assert.equal(parseTriggerR5('[00,01]'), null)
  assert.equal(parseTriggerR5('not hex'), null)
})

test('lock R4 encodes as Coll[Coll[Byte]] with VLQ lengths', () => {
  // 0x1a, 2 items, "ab" (len 2), then a 200-byte item (len 200 = c8 01).
  const long = 'x'.repeat(200)
  const encoded = encodeLockR4(['ab', long])
  assert.ok(encoded.startsWith(`1a02` + `02` + hex('ab') + `c801`))
  assert.equal(encoded.length, (1 + 1 + 1 + 2 + 2 + 200) * 2)
})

test('asset lookup, home chain and units', () => {
  const tokens: TokenMapEntry[] = [
    {
      ergo: { tokenId: 'erg', name: 'ERG', decimals: 9, residency: 'native' },
      cardano: { tokenId: 'policy.rsERG', name: 'rsERG', decimals: 9, residency: 'wrapped' },
    },
  ]
  const asset = findAsset(tokens, 'cardano', 'policy.rsERG')!
  assert.equal(asset.ergo.tokenId, 'erg')
  assert.equal(homeChain(asset), 'ergo')
  assert.equal(toUnits(10_000_345_303_741n, 9), 10_000.345303741)
})

test('event amounts use the asset’s fewest decimals across chains', () => {
  const eth: TokenMapEntry = {
    ethereum: { tokenId: 'eth', name: 'ETH', decimals: 18, residency: 'native' },
    ergo: { tokenId: 'abc', name: 'rsETH', decimals: 9, residency: 'wrapped' },
  }
  assert.equal(significantDecimals(eth), 9)
  assert.equal(toUnits(26_100_000n, significantDecimals(eth)), 0.0261)
})
