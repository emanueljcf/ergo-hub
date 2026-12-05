import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { actionsOf, poolSwapsOf } from './actions.js'
import type { XBox, XTx } from './model.js'

// A real Ergo Hub delisting (tx 854e1909…, 2026-12-05): the sale box and
// every coin of 9g65c… went in; the NFT and all the change came out at
// 9gxxB…, another address of the same wallet.
const DELIST: XTx = JSON.parse(readFileSync(new URL('./testDelistTx.json', import.meta.url), 'utf8'))
const W1 = '9g65cuPXc7HCGXqZ8Q2TFuywPyJcbuUeqgMopHjhJMQsvdzmWTe'
const W2 = '9gxxB7J1kbCY4uRoKpMjQ9SCeJDyHAqE4AA7hDno2BqwzrRFn4Z'
const OTHER = '9iHPGefijEETkWVtZsbtzsbVaRHHY56hU6dVsrW71addWyYbzYe'
const clone = (t: XTx): XTx => JSON.parse(JSON.stringify(t))
const box = (address: string, value: string, assets: XBox['assets'] = [], registers: XBox['registers'] = []): XBox => ({
  boxId: Math.random().toString(16).slice(2).padEnd(64, '0'),
  address,
  ergoTree: '',
  value,
  assets,
  registers,
  creationHeight: null,
  createdTxId: null,
  spentTxId: null,
  index: null,
})

describe('marketplace actions', () => {
  test('a delisting, and the change address joins the wallet', () => {
    const { action, wallets } = actionsOf(DELIST)
    assert.equal(action?.kind, 'nft-delist')
    assert.equal(action?.nftName, 'Mage Champions #131')
    assert.equal(action?.text, 'Took Mage Champions #131 off sale on Ergo Hub')
    assert.equal(wallets.length, 1)
    assert.deepEqual(new Set(wallets[0].addresses), new Set([W1, W2]))
    assert.equal(wallets[0].addresses[0], W2, 'main address: where the coins are now')
    assert.equal(action?.actor, W2)
    assert.equal(wallets[0].sure, true)
  })

  test('re-listing the same NFT at the sale contract is a price change', () => {
    const tx = clone(DELIST)
    const sale = tx.inputs[0]
    const nft = sale.assets[0]
    const wallet = tx.outputs.find((o) => o.address === W2)!
    wallet.assets = wallet.assets.filter((a) => a.tokenId !== nft.tokenId)
    tx.outputs.unshift({ ...box(sale.address, sale.value, [nft], sale.registers.map((r) => (r.key === 'R4' ? { ...r, value: '9000000000' } : r))), ergoTree: sale.ergoTree })
    const { action } = actionsOf(tx)
    assert.equal(action?.kind, 'nft-reprice')
    assert.equal(action?.price, '9000000000')
    assert.equal(action?.oldPrice, '7000000000')
  })
})

describe('wallet grouping', () => {
  test('several inputs each taking their own change back are different people', () => {
    const tx = clone(DELIST)
    tx.inputs.push(box(OTHER, '5000000000'))
    tx.outputs.push(box(OTHER, '4000000000'), box(W1, '1000000000'))
    assert.deepEqual(actionsOf(tx).wallets, [])
  })

  test('without an action: the one output that took every token the wallet gave up is its change', () => {
    const a = { tokenId: 'a'.repeat(64), amount: '5', name: 'A', decimals: 0 }
    const b = { tokenId: 'b'.repeat(64), amount: '7', name: 'B', decimals: 0 }
    const tx: XTx = {
      ...clone(DELIST),
      inputs: [box(W1, '10000000000', [a, b])],
      outputs: [box(OTHER, '1000000000'), box(W2, '8998900000', [a, b])],
    }
    const { action, wallets } = actionsOf(tx)
    assert.equal(action, null)
    assert.deepEqual(wallets, [{ addresses: [W2, W1], sure: false }])
  })

  test('a plain payment with no tokens groups nothing it can’t be sure of', () => {
    const tx: XTx = { ...clone(DELIST), inputs: [box(W1, '10000000000')], outputs: [box(OTHER, '1000000000'), box(W2, '8998900000')] }
    assert.deepEqual(actionsOf(tx).wallets, [])
  })
})

describe('pending DEX swaps', () => {
  const POOL = '5vSUZRZbdVbnk4sJWjg2uhL94VZWRg4iatK9VgMChufzUgdihgvhR8yWSUEJKszzV7Vmi6K8hCyKTNhUaiP8p5ko6YEU9yfHpjVuXdQ4i5p4cRCzch6ZiqWrNukYjv7Vs5jvBwqg5hcEJ8u1eerr537YLWUoxxi1M4vQxuaCihzPKMt8NDXP4WcbN6mfNxxLZeGBvsHVvVmina5THaECosCWozKJFBnscjhpr3AJsdaL8evXAvPfEjGhVMoTKXAb2ZGGRmR8g1eZshaHmgTg2imSiaoXU5eiF3HvBnDuawaCtt674ikZ3oZdekqswcVPGMwqqUKVsGY4QuFeQoGwRkMqEYTdV2UDMMsfrjrBYQYKUBFMwsQGMNBL1VoY78aotXzdeqJCBVKbQdD3ZZWvukhSe4xrz8tcF3PoxpysDLt89boMqZJtGEHTV9UBTBEac6sDyQP693qT3nKaErN8TCXrJBUmHPqKozAg9bwxTqMYkpmb9iVKLSoJxG7MjAj72SRbcqQfNcxaDJGGLbYCD6R6Jj2mNSTTAMKJrNbNGPjWLvYdA6Pb8Qn8K3zAPrVdDhB2uZkTXQzfS2ovRdLnaQCsPUaacDUjdc6P4pGaEcPXc8xnU7j2BpyZGYbPm3dzhpk8xaUUEyp5ppHCXCyrBVRCkVhLHsYRiPPV1PXPxKp7w8vGEG3pdvZqh1u4FNjm6cyZ6PoKTu2RxtbuKDxGBXX8CrQdfYmbQT1KsJYXLHJVm2E5ARmWchBrxpNjzVEj9uHvJpBdQHhiVq1F4xPfhfj56o2E2fvpB5rLFFjsBHhSfRzCq1amk4dAU8ZhF5BYEt4E9iXZW4EuQ7TjzaSiyzsCbFzUvmqVEdpejgemGoN7gCMvj2BRF7VZB1EMBmavUbBy5n2mo5iu9PDB3YjWb1yYEqXP4esTbeyhvx2AFWy3Kt6ftHDaZQtbcNsd1vPt8zeNFuLaWSJb2B3dBxnzZjsijaWWyeGWDcyq8ByCzThGAEoBGMcMwLGJGVJpEPW5ymBKKq2iYekG6Qe5mYzwsKNHZKFygjXK2mL3zJwMYpTeydr3M1iqqemmDvCzUMNhavRMXjVtLKuvpWRzJbUYTgGF6YFVSp3oSttqdyHfY5ae6BPMYjbXhTWpbDf8gLr12rCJpHmMhpz9yAKNASqVBNp76CB9GYcAyumsLaN4vsYavkjx8ty81QX4jBEbaD7XQ3fwGHGu2E4xdYzokMQUfpJDtqtQqU2QJNKsnFQGFPcuJMd6nm7UfDufdWjdXEKH91qmXEVk1NM6m3HsRRNxNmtfMmT3TUVoDdc8QvPBDHf2tPJE9zpN6Q41SCPEwt5Yqk9FV3otW5USqU1QJPfdHVJekfN6mNZRrbzxJAqJ5NfzX2a3cHvZ9oSLQfUHEyDJ5dwZPeYxHDqSoZSmw6E4HQKqxYrUnmuFeZjvHU3hxgR'
  test('pool ERG up, token down: the trader bought the token', () => {
    const id = { tokenId: 'f'.repeat(64), amount: '1', name: null, decimals: 0 }
    const lp = { tokenId: 'e'.repeat(64), amount: '9000', name: null, decimals: 0 }
    const tok = (n: string) => ({ tokenId: 'c'.repeat(64), amount: n, name: 'COMET', decimals: 0 })
    const tx: XTx = { ...clone(DELIST), inputs: [box(POOL, '100000000000', [id, lp, tok('1000000')]), box(W1, '5000000000')], outputs: [box(POOL, '102000000000', [id, lp, tok('980000')]), box(W1, '2900000000', [tok('20000')])] }
    const [s] = poolSwapsOf(tx)
    assert.equal(s.type, 'buy')
    assert.equal(s.amountToken, 20000n)
    assert.equal(s.amountErg, 2000000000n)
    assert.equal(s.name, 'COMET')
  })
})
