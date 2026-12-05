import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { FEE_ADDRESS, FEE_ERGO_TREE, prettyType, renderRegister, txFrom, type RawTx } from './model.js'
import { describeTx, EMISSION_ADDRESS, netDeltas } from './describe.js'
import { ergoTreeToAddress } from '../ergo/address.js'

const PK = '02ceab7d88e8a1760a0ee1847fc74693ef1814f35a3220756f921cd7e4f9fec954'
const ALICE = ergoTreeToAddress('0008cd' + PK, 1)
const BOB = '9iHPGefijEETkWVtZsbtzsbVaRHHY56hU6dVsrW71addWyYbzYe'
const noFacts = { swaps: [], sigmausd: false, rosen: null }
const ctx = { labelOf: (a: string) => (a === FEE_ADDRESS ? 'Miner fee' : null) }

describe('registers', () => {
  test('types in ErgoScript notation', () => {
    assert.equal(prettyType('SColl(STuple([SColl(SByte), SInt]))'), 'Coll[(Coll[Byte], Int)]')
    assert.equal(prettyType('STuple([SColl(SByte), STuple([SColl(SByte), SColl(SLong)])])'), '(Coll[Byte], (Coll[Byte], Coll[Long]))')
    assert.equal(prettyType('SSigmaProp'), 'SigmaProp')
  })

  test('values', () => {
    const name = renderRegister('R4', '0e084875626572696e6f')
    assert.equal(name.type, 'Coll[Byte]')
    assert.equal(name.value, '4875626572696e6f')
    assert.equal(name.text, 'Huberino')
    assert.equal(renderRegister('R4', '0404').value, '2') // EIP-24 v2
    assert.equal(renderRegister('R5', '05a09c01').value, '10000')
    assert.equal(renderRegister('R4', `08cd${PK}`).value, ALICE)
    // EIP-24 royalty list: the recipient as hex, the share as a number.
    const roy = renderRegister('R5', `0c3c0e0401240008cd${PK}64`)
    assert.equal(roy.type, 'Coll[(Coll[Byte], Int)]')
    assert.equal(roy.value, `[[0008cd${PK}, 50]]`)
    // A (key, link) pair reads as text.
    assert.equal(renderRegister('R8', '0c3c0e0e01056974656d7305697066733a').value, '[["items", "ipfs:"]]')
    // Not a sigma value: hex only, no throw.
    const bad = renderRegister('R4', 'ff00')
    assert.equal(bad.type, null)
    assert.equal(bad.hex, 'ff00')
  })
})

function tx(partial: Partial<RawTx>): RawTx {
  return { id: 'aa'.repeat(32), inclusionHeight: 100, timestamp: 1, inputs: [], outputs: [], ...partial }
}

describe('transactions', () => {
  test('fee, net balances, and the address of a bare ErgoTree', () => {
    const t = txFrom(
      tx({
        inputs: [{ boxId: '11'.repeat(32), address: ALICE, value: 5_000_000_000, assets: [{ tokenId: 'cc'.repeat(32), amount: 10, name: 'T', decimals: 0 }] }],
        outputs: [
          { boxId: '22'.repeat(32), ergoTree: '0008cd' + PK, value: 2_998_900_000, assets: [{ tokenId: 'cc'.repeat(32), amount: 4 }] },
          { boxId: '33'.repeat(32), address: BOB, value: 2_000_000_000, assets: [{ tokenId: 'cc'.repeat(32), amount: 6 }] },
          { boxId: '44'.repeat(32), ergoTree: FEE_ERGO_TREE, value: 1_100_000, assets: [] },
        ],
      }),
    )
    assert.equal(t.outputs[0].address, ALICE)
    assert.equal(t.outputs[2].address, FEE_ADDRESS)
    assert.equal(t.fee, '1100000')
    assert.equal(t.partial, false)
    const d = netDeltas(t, ctx.labelOf)
    assert.deepEqual(
      d.map((x) => [x.address, x.erg, x.tokens.map((k) => k.amount)]),
      [
        [ALICE, '-2001100000', ['-6']],
        [BOB, '2000000000', ['6']],
      ],
    )
    assert.deepEqual(describeTx(t, noFacts, ctx).tags.map((g) => g.kind), ['contract'])
  })

  test('mint, burn, coinbase and database facts', () => {
    const first = '55'.repeat(32)
    const mint = txFrom(
      tx({
        inputs: [{ boxId: first, address: ALICE, value: 1_000_000, assets: [{ tokenId: 'dd'.repeat(32), amount: 3 }] }],
        outputs: [{ boxId: '66'.repeat(32), address: ALICE, value: 1_000_000, assets: [{ tokenId: first, amount: 1 }], additionalRegisters: { R4: '0e084875626572696e6f' } }],
      }),
    )
    const tags = describeTx(mint, noFacts, ctx).tags
    assert.deepEqual(tags.map((g) => g.text), ['Minted NFT Huberino', 'Burned 3 units of dddddd…'])

    const coinbase = txFrom(tx({ inputs: [{ boxId: '77'.repeat(32), address: EMISSION_ADDRESS, value: 9, assets: [] }], outputs: [] }))
    assert.equal(describeTx(coinbase, noFacts, ctx).tags[0].kind, 'reward')

    const swap = describeTx(mint, { swaps: [{ tokenId: 'ee'.repeat(32), type: 'buy', amountToken: 14.11, amountErg: 1, symbol: 'RSN' }], sigmausd: true, rosen: { toChain: 'cardano' } }, ctx)
    assert.deepEqual(swap.tags.slice(0, 3).map((g) => g.text), ['Swap: bought 14.11 RSN for 1 ERG', 'SigmaUSD bank: mint or redeem', 'Rosen bridge: to cardano'])
  })

  test('inputs without tokens: no balances, no false burns', () => {
    const pending = txFrom(
      tx({
        inputs: [{ id: '88'.repeat(32), address: ALICE, value: 5 }], // Explorer v0 mempool: no assets field
        outputs: [{ boxId: '99'.repeat(32), address: BOB, value: 5, assets: [] }],
      }),
      true,
    )
    assert.equal(pending.partial, true)
    assert.equal(pending.pending, true)
    assert.equal(pending.height, null)
    const s = describeTx(pending, noFacts, ctx)
    assert.deepEqual(s.deltas, [])
    assert.equal(s.tags.some((g) => g.kind === 'burn'), false)
  })
})
