import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { ergoTreeToAddress, decodeErgoAddressType, addressToErgoTree } from './address.js'
import { CONTRACT_LABELS } from '../data/contractLabels.js'

// Known real address/ergoTree pair — used to validate the base58 +
// blake2b encoding logic against ground truth the first time this module
// was built. First attempt (hashing the FULL ergoTree bytes for P2PK, same
// as P2S) produced a completely different, wrong address; the fix was
// realizing P2PK is a shortcut — only the 33-byte group element after the
// 3-byte ProveDlog header (00 08 cd) gets hashed, not the whole tree. This
// test is what would have caught that regression immediately instead of
// needing a manual side-by-side comparison to find.
const KNOWN_P2PK_ERGOTREE = '0008cd03efbadc67707bcbf8b17e816dcc60b980d313891104ea89b83775172d553cbed8'
const KNOWN_P2PK_ADDRESS = '9iHPGefijEETkWVtZsbtzsbVaRHHY56hU6dVsrW71addWyYbzYe'

// The SigUSD bank contract's address — hand-identified this session as
// the box that made SigUSD's circulating supply look like ~200 billion
// instead of ~190 thousand when summed naively. A P2S address (a smart
// contract's reserve, not a real person's wallet) is exactly the case
// decodeErgoAddressType exists to catch.
const SIGUSD_BANK_ADDRESS =
  'MUbV38YgqHy7XbsoXWF5z7EZm524Ybdwe5p9WDrbhruZRtehkRPT92imXer2eTkjwPDfboa1pR3zb3deVKVq3H7Xt98qcTqLuSBSbHb7izzo5jphEpcnqyKJ2xhmpNPVvmtbdJNdvdopPrHHDBbAGGeW7XYTQwEeoRfosXzcDtiGgw97b2aqjTsNFmZk7khBEQywjYfmoDc9nUCJMZ3vbSspnYo3LarLe55mh2Np8MNJqUN9APA6XkhZCrTTDRZb1B4krgFY1sVMswg2ceqguZRvC9pqt3tUUxmSnB24N6dowfVJKhLXwHPbrkHViBv1AKAJTmEaQW2DN1fRmD9ypXxZk8GXmYtxTtrj3BiunQ4qzUCu1eGzxSREjpkFSi2ATLSSDqUwxtRz639sHM6Lav4axoJNPCHbY8pvuBKUxgnGRex8LEGM8DeEJwaJCaoy8dBw9Lz49nq5mSsXLeoC4xpTUmp47Bh7GAZtwkaNreCu74m9rcZ8Di4w1cmdsiK1NWuDh9pJ2Bv7u3EfcurHFVqCkT3P86JUbKnXeNxCypfrWsFuYNKYqmjsix82g9vWcGMmAcu5nagxD4iET86iE2tMMfZZ5vqZNvntQswJyQqv2Wc6MTh4jQx1q2qJZCQe4QdEK63meTGbZNNKMctHQbp3gRkZYNrBtxQyVtNLR8xEY8zGp85GeQKbb37vqLXxRpGiigAdMe3XZA4hhYPmAAU5hpSMYaRAjtvvMT3bNiHRACGrfjvSsEG9G2zY5in2YWz5X9zXQLGTYRsQ4uNFkYoQRCBdjNxGv6R58Xq74zCgt19TxYZ87gPWxkXpWwTaHogG1eps8WXt8QzwJ9rVx6Vu9a5GjtcGsQxHovWmYixgBU8X9fPNJ9UQhYyAWbjtRSuVBtDAmoV1gCBEPwnYVP5GCGhCocbwoYhZkZjFZy6ws4uxVLid3FxuvhWvQrVEDYp7WRvGXbNdCbcSXnbeTrPMey1WPaXX'

describe('ergoTreeToAddress', () => {
  test('derives the correct P2PK address (33-byte group element, not the full tree)', () => {
    assert.equal(ergoTreeToAddress(KNOWN_P2PK_ERGOTREE, 1), KNOWN_P2PK_ADDRESS)
  })

  test('derives distinct addresses for the same tree under different address types', () => {
    const p2pk = ergoTreeToAddress(KNOWN_P2PK_ERGOTREE, 1)
    const p2s = ergoTreeToAddress(KNOWN_P2PK_ERGOTREE, 3)
    assert.notEqual(p2pk, p2s)
  })

  test('every real contract label derives to a non-empty, stable P2S address', () => {
    for (const label of CONTRACT_LABELS) {
      const addr = ergoTreeToAddress(label.ergoTreeHex, 3)
      assert.ok(addr.length > 0, `${label.label} produced an empty address`)
      // Deterministic: re-deriving the same tree must give the same address.
      assert.equal(addr, ergoTreeToAddress(label.ergoTreeHex, 3))
    }
  })
})

describe('decodeErgoAddressType', () => {
  test('recognizes a real P2PK address as type 1', () => {
    assert.equal(decodeErgoAddressType(KNOWN_P2PK_ADDRESS), 1)
  })

  test('recognizes the SigUSD bank (a real P2S contract address) as type 3, not P2PK', () => {
    assert.equal(decodeErgoAddressType(SIGUSD_BANK_ADDRESS), 3)
  })

  test('round-trips every derived contract-label address back to type 3 (P2S)', () => {
    for (const label of CONTRACT_LABELS) {
      const addr = ergoTreeToAddress(label.ergoTreeHex, 3)
      assert.equal(decodeErgoAddressType(addr), 3, `${label.label} did not round-trip to P2S`)
    }
  })

  test('round-trips a derived P2PK address back to type 1', () => {
    const addr = ergoTreeToAddress(KNOWN_P2PK_ERGOTREE, 1)
    assert.equal(decodeErgoAddressType(addr), 1)
  })

  test('returns null for garbage input instead of throwing', () => {
    assert.equal(decodeErgoAddressType(''), null)
    assert.equal(decodeErgoAddressType('not a real address'), null)
    assert.equal(decodeErgoAddressType('0'), null) // '0' isn't in the base58 alphabet
  })
})

describe('addressToErgoTree', () => {
  // The miner-fee contract: its address and tree are both well known.
  const FEE_TREE =
    '1005040004000e36100204a00b08cd0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798ea02d192a39a8cc7a701730073011001020402d19683030193a38cc7b2a57300000193c2b2a57301007473027303830108cdeeac93b1a57304'

  test('round-trips a P2S tree through its address', () => {
    assert.equal(addressToErgoTree(ergoTreeToAddress(FEE_TREE, 3)), FEE_TREE)
  })

  test('round-trips a P2PK tree through its address', () => {
    const tree = '0008cd0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
    assert.equal(addressToErgoTree(ergoTreeToAddress(tree, 1)), tree)
  })

  test('rejects a corrupted address', () => {
    const addr = ergoTreeToAddress(FEE_TREE, 3)
    const broken = addr.slice(0, -1) + (addr.endsWith('a') ? 'b' : 'a')
    assert.equal(addressToErgoTree(broken), null)
  })
})
