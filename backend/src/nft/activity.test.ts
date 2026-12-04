import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { tradesIn } from './activity.js'

// The site's first real NFT transactions (2026-12-04), newest first:
// 9c55adac re-priced our listing 6 -> 7 ERG, c4573c6c listed it on our
// contract at 6 ERG, 4c170fc2 bought Mage Champions #131 on SkyHarbor for
// 5 ERG.
const [reprice, list, buy] = JSON.parse(readFileSync(new URL('./testUserTrades.json', import.meta.url), 'utf8'))
const me = new Set([buy.inputs[1].address as string])
const skySeller = new Set([buy.outputs[0].address as string])

test('a SkyHarbor purchase: bought for the buyer, sold for the seller', () => {
  assert.deepEqual(tradesIn(buy, me).map((t) => [t.role, t.venue, t.priceNano]), [['bought', 'skyharbor', '5000000000']])
  assert.deepEqual(tradesIn(buy, skySeller).map((t) => t.role), ['sold'])
})

test('listing on our contract', () => {
  assert.deepEqual(tradesIn(list, me).map((t) => [t.role, t.venue, t.priceNano]), [['listed', 'hub', '6000000000']])
})

test('changing the price is a re-price at the new price, not a cancel', () => {
  assert.deepEqual(tradesIn(reprice, me).map((t) => [t.role, t.priceNano]), [['repriced', '7000000000']])
})

test('a bystander sees nothing', () => {
  for (const tx of [reprice, list, buy]) assert.deepEqual(tradesIn(tx, new Set(['9fNOBODY'])), [])
})

test('a mint: the token whose id is the first input’s box id, received by the wallet', () => {
  const addr = buy.inputs[1].address as string
  const mint = {
    id: 'm'.repeat(64),
    timestamp: 1,
    inclusionHeight: 1,
    inputs: [{ boxId: 'ab'.repeat(32), address: addr, value: 2_000_000_000, assets: [] }],
    outputs: [
      { address: addr, value: 1_000_000, assets: [{ tokenId: 'ab'.repeat(32), amount: 1 }] },
      { address: addr, value: 1_997_900_000, assets: [] },
    ],
  }
  assert.deepEqual(tradesIn(mint, me).map((t) => [t.role, t.nftId]), [['minted', 'ab'.repeat(32)]])
  assert.deepEqual(tradesIn(mint, skySeller), [])
  // Ordinary transactions (the fixtures) mint nothing.
  for (const tx of [reprice, list, buy]) assert.ok(!tradesIn(tx, me).some((t) => t.role === 'minted'))
})
