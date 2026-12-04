// Collection drops end to end: the frontend's builders
// (frontend/src/lib/collection.ts) against the compiled drop and request
// contracts, signed by ergo-lib. The random draw runs against real mainnet
// headers (testHeaders.json) and a real transaction's Merkle proof in one of
// those blocks (testTxProof.json, from a node's /blocks/{id}/proofFor/{tx}).
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { COLLECTION_DROP_CONTRACT, MINT_REQUEST_CONTRACT } from './contractTrees.js'

const require = createRequire(import.meta.url)
const w = require('ergo-lib-wasm-nodejs') as typeof import('ergo-lib-wasm-nodejs')

const libPath = new URL('../../../frontend/src/lib/collection.ts', import.meta.url).href
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const c = (await import(libPath)) as any

const headerJson = JSON.parse(readFileSync(new URL('./testHeaders.json', import.meta.url), 'utf8')) as { id: string; height: number }[]
// Contexts see the last headers newest first, as on chain.
const newestFirst = [...headerJson].sort((a, b) => b.height - a.height)
const headers = w.BlockHeaders.from_json(newestFirst as object[])
const ctx = new w.ErgoStateContext(w.PreHeader.from_block_header(headers.get(0)), headers)
const proofFix = JSON.parse(readFileSync(new URL('./testTxProof.json', import.meta.url), 'utf8')) as { headerId: string; height: number; txId: string; levels: [string, number][] }
const TIP = newestFirst[0].height
const ERG = 1_000_000_000n
const DROP = COLLECTION_DROP_CONTRACT.ergoTree
const REQUEST = MINT_REQUEST_CONTRACT.ergoTree

let n = 0
const randomTxId = () => createHash('sha256').update(`c${n++}`).digest('hex')
const known = new Map<string, InstanceType<typeof w.ErgoBox>>()

class Party {
  sk = w.SecretKey.random_dlog()
  tree = this.sk.get_address().to_ergo_tree().to_base16_bytes()
  pk = this.tree.slice(6)
}

type Eip12 = { boxId: string; transactionId: string; index: number; ergoTree: string; creationHeight: number; value: string; assets: { tokenId: string; amount: string }[]; additionalRegisters: Record<string, string> }

function mkBox(value: bigint, tree: string, tokens: [string, bigint][] = [], regs: Record<string, string> = {}, opts: { txId?: string; height?: number } = {}) {
  const b = new w.ErgoBoxCandidateBuilder(w.BoxValue.from_i64(w.I64.from_str(value.toString())), w.Contract.new(w.ErgoTree.from_base16_bytes(tree)), opts.height ?? TIP - 1)
  for (const [id, amt] of tokens) b.add_token(w.TokenId.from_str(id), w.TokenAmount.from_i64(w.I64.from_str(amt.toString())))
  for (const [k, v] of Object.entries(regs)) b.set_register_value(Number(k.slice(1)), w.Constant.decode_from_base16(v))
  const box = w.ErgoBox.from_box_candidate(b.build(), w.TxId.from_str(opts.txId ?? randomTxId()), 0)
  known.set(box.box_id().to_str(), box)
  return box
}
const eip12 = (b: InstanceType<typeof w.ErgoBox>) => b.to_js_eip12() as Eip12

function wallet(p: Party, erg = 10n * ERG) {
  return { utxos: [eip12(mkBox(erg, p.tree))], changeErgoTree: p.tree, pk: p.pk, height: TIP }
}

type Tx = { inputs: { boxId: string; extension?: Record<string, string> }[]; outputs: { value: string; ergoTree: string; assets: { tokenId: string; amount: string }[]; additionalRegisters: Record<string, string> }[] }

function sign(tx: Tx, signers: Party[]) {
  const unsigned = w.UnsignedTransaction.from_json(JSON.stringify(tx))
  const ins = tx.inputs.map((i) => known.get(i.boxId)!)
  const boxes = new w.ErgoBoxes(ins[0])
  for (const b of ins.slice(1)) boxes.add(b)
  const secrets = new w.SecretKeys()
  for (const s of signers) secrets.add(s.sk)
  const signed = w.Wallet.from_secrets(secrets).sign_transaction(ctx, unsigned, boxes, w.ErgoBoxes.empty())
  for (let i = 0; i < signed.outputs().len(); i++) known.set(signed.outputs().get(i).box_id().to_str(), signed.outputs().get(i))
  return signed
}
function canSign(tx: Tx, signers: Party[] = []) {
  try {
    sign(tx, signers)
    return true
  } catch (err) {
    if (process.env.DEBUG_NFT_TESTS) console.error('sign failed:', String(err).slice(0, 300))
    return false
  }
}
const out = (s: InstanceType<typeof w.Transaction>, i: number) => eip12(s.outputs().get(i))
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x))

const items = Array.from({ length: 5 }, (_, i) => ({ name: `Hub #${i}`, description: i === 4 ? 'rare' : '', kind: 'image', sha256: 'ab'.repeat(32), url: `ipfs://item${i}` }))

// A drop box straight on chain, with `left` of the items above in order.
function dropBox(creator: Party, payout: Party, mode: 'pick' | 'random', opts: { price?: bigint; start?: number; end?: number } = {}) {
  const collectionId = createHash('sha256').update(`col${n++}`).digest('hex')
  const tree = c.DropTree.of(items)
  const state = { root: tree.root, payoutTree: payout.tree, creatorPk: creator.pk, params: { price: opts.price ?? ERG, mode, left: items.length, start: opts.start ?? 0, end: opts.end ?? -1 } }
  const regs = c.dropRegisters(collectionId, [{ ergoTree: creator.tree, perMille: 50 }], state)
  const box = mkBox(2_000_000n, DROP, [[collectionId, 1n]], regs)
  return { drop: { ...eip12(box), state }, tree, collectionId }
}

describe('collection drop: opening', () => {
  test('issuer box, then the collection token to the creator (with its name) and into the drop', () => {
    const creator = new Party()
    const info = { name: 'Hub Heroes', description: 'test', logoUrl: 'ipfs://logo', bannerUrl: 'ipfs://banner', category: 'art' }
    const w1 = wallet(creator)
    const s1 = sign(c.collectionIssuerTx({ wallet: w1, info }), [creator])
    const issuer = out(s1, 0)
    const state = { payoutTree: creator.tree, creatorPk: creator.pk, params: { price: ERG, mode: 'pick', left: 0, start: 0, end: -1 } }
    const { tx, collectionId, root } = c.openDropTx({ wallet: w1, issuerBox: issuer, info, dropErgoTree: DROP, royalties: [{ ergoTree: creator.tree, perMille: 50 }], state, items, itemsUri: 'ipfs://bafyitems' })
    const s2 = sign(tx, [creator])
    assert.equal(collectionId, issuer.boxId)
    assert.equal(Buffer.from(w.Constant.decode_from_base16(out(s2, 0).additionalRegisters.R4).to_js() as Uint8Array).toString(), 'Hub Heroes')
    assert.equal(out(s2, 1).ergoTree, DROP)
    const r9 = w.Constant.decode_from_base16(out(s2, 1).additionalRegisters.R9).to_js() as [Uint8Array, unknown]
    assert.equal(Buffer.from(r9[0]).toString('hex'), root)
  })
})

describe('collection drop: buyer picks', () => {
  test('mint the item at a position; the successor holds the moved tree; mint again from it', () => {
    const creator = new Party()
    const buyer = new Party()
    const { drop, tree } = dropBox(creator, creator, 'pick')
    const { tx, tokenId } = c.mintPickTx({ wallet: wallet(buyer), drop, tree, position: 1, item: items[1] })
    const s = sign(tx, [buyer])
    assert.deepEqual(out(s, 1).assets, [{ tokenId, amount: '1' }])
    assert.equal(out(s, 1).ergoTree, buyer.tree)
    assert.equal(out(s, 2).ergoTree, creator.tree)
    assert.equal(out(s, 2).value, String(ERG))
    // Position 1 now holds the last item (#4); 4 left.
    const next = { ...out(s, 0), state: { ...drop.state, root: tree.root, params: { ...drop.state.params, left: 4 } } }
    const again = c.mintPickTx({ wallet: wallet(buyer), drop: next, tree, position: 1, item: items[4] })
    assert.ok(canSign(again.tx, [buyer]))
  })

  test('the last position needs no move', () => {
    const creator = new Party()
    const buyer = new Party()
    const { drop, tree } = dropBox(creator, creator, 'pick')
    assert.ok(canSign(c.mintPickTx({ wallet: wallet(buyer), drop, tree, position: 4, item: items[4] }).tx, [buyer]))
  })

  // ---- attacks ----
  const setup = () => {
    const creator = new Party()
    const buyer = new Party()
    const d = dropBox(creator, creator, 'pick')
    const built = c.mintPickTx({ wallet: wallet(buyer), drop: d.drop, tree: d.tree, position: 1, item: items[1] })
    return { creator, buyer, ...d, tx: built.tx as Tx }
  }

  test('attack: claiming a different item than the one at that position', () => {
    const { buyer, tx } = setup()
    const bad = copy(tx)
    const rare = c.dropRegisters ? null : null
    void rare
    bad.outputs[1].additionalRegisters.R5 = w.Constant.from_byte_array(Buffer.from('rare')).encode_to_base16()
    assert.equal(canSign(bad, [buyer]), false)
  })

  test('attack: underpaying, or paying someone else', () => {
    const { buyer, tx } = setup()
    const cheap = copy(tx)
    cheap.outputs[2].value = String(ERG / 2n)
    cheap.outputs[cheap.outputs.length - 2].value = String(BigInt(cheap.outputs[cheap.outputs.length - 2].value) + ERG / 2n)
    assert.equal(canSign(cheap, [buyer]), false)
    const elsewhere = copy(tx)
    elsewhere.outputs[2].ergoTree = buyer.tree
    assert.equal(canSign(elsewhere, [buyer]), false)
  })

  test('attack: keeping the item in the list (successor root unchanged)', () => {
    const { buyer, drop, tx } = setup()
    const bad = copy(tx)
    bad.outputs[0].additionalRegisters.R9 = drop.additionalRegisters.R9
    assert.equal(canSign(bad, [buyer]), false)
  })

  test('attack: changing the royalties on the way', () => {
    const { buyer, tx } = setup()
    const bad = copy(tx)
    bad.outputs[0].additionalRegisters.R5 = c.encodeRoyaltiesV2([{ ergoTree: buyer.tree, perMille: 500 }])
    assert.equal(canSign(bad, [buyer]), false)
  })

  test('not before the start height, not after the end', () => {
    const creator = new Party()
    const buyer = new Party()
    const early = dropBox(creator, creator, 'pick', { start: TIP + 100 })
    assert.equal(canSign(c.mintPickTx({ wallet: wallet(buyer), drop: early.drop, tree: early.tree, position: 0, item: items[0] }).tx, [buyer]), false)
    const over = dropBox(creator, creator, 'pick', { end: TIP - 100 })
    assert.equal(canSign(c.mintPickTx({ wallet: wallet(buyer), drop: over.drop, tree: over.tree, position: 0, item: items[0] }).tx, [buyer]), false)
  })

  test('the creator can close the drop; nobody else can', () => {
    const creator = new Party()
    const thief = new Party()
    const { drop } = dropBox(creator, creator, 'pick')
    assert.ok(canSign(c.closeDropTx({ wallet: wallet(creator), drop }), [creator]))
    const { drop: drop2 } = dropBox(creator, creator, 'pick')
    assert.equal(canSign(c.closeDropTx({ wallet: wallet(thief), drop: drop2 }), [thief]), false)
  })
})

describe('collection drop: random mint', () => {
  // The request sits in a real transaction of block proofFix.height; the
  // headers (newest first) put that block at index TIP - height.
  const headerIndex = TIP - proofFix.height
  const nextHeaderId = newestFirst[headerIndex - 1].id
  const txProof = proofFix.levels.map(([sibling, side]) => ({ sibling, siblingLeft: side === 1 }))

  const requestBox = (buyer: Party, collectionId: string, price: bigint, creationHeight = proofFix.height - 1) =>
    mkBox(c.requestValue(price), REQUEST, [], {
      R4: w.Constant.from_byte_array(Buffer.from(buyer.tree, 'hex')).encode_to_base16(),
      R5: w.Constant.from_byte_array(Buffer.from(collectionId, 'hex')).encode_to_base16(),
      R6: w.Constant.from_byte_array(Buffer.from(c.blake(Buffer.from(DROP, 'hex')))).encode_to_base16(),
    }, { txId: proofFix.txId, height: creationHeight })

  const fulfil = (drop: unknown, tree: unknown, request: InstanceType<typeof w.ErgoBox>, buyer: Party, overrides: Record<string, unknown> = {}) =>
    c.fulfilTx({ drop, tree, request: eip12(request), buyerTree: buyer.tree, nextHeaderId, headerIndex, txProof, itemAt: (j: number) => items[j], height: TIP, ...overrides })

  test('anyone fulfils (no signature); the drawn item goes to the buyer and the price to the creator', () => {
    const creator = new Party()
    const buyer = new Party()
    const { drop, tree, collectionId } = dropBox(creator, creator, 'random')
    const req = requestBox(buyer, collectionId, ERG)
    const { tx, position, tokenId } = fulfil(drop, tree, req, buyer)
    assert.equal(position, c.drawPosition(nextHeaderId, req.box_id().to_str(), items.length))
    const s = sign(tx, [])
    assert.equal(out(s, 1).ergoTree, buyer.tree)
    assert.deepEqual(out(s, 1).assets, [{ tokenId, amount: '1' }])
    assert.equal(Buffer.from(w.Constant.decode_from_base16(out(s, 1).additionalRegisters.R4).to_js() as Uint8Array).toString(), items[position].name)
    assert.equal(out(s, 2).value, String(ERG))
  })

  test('attack: handing out a different item than the drawn one', () => {
    const creator = new Party()
    const buyer = new Party()
    const { drop, tree, collectionId } = dropBox(creator, creator, 'random')
    const req = requestBox(buyer, collectionId, ERG)
    const drawn = c.drawPosition(nextHeaderId, req.box_id().to_str(), items.length)
    // Build it as if another block had drawn a different position: the
    // contract recomputes the draw from the real next block.
    const fake = newestFirst.find((h) => c.drawPosition(h.id, req.box_id().to_str(), items.length) !== drawn)!
    const { tx, position } = fulfil(drop, tree, req, buyer, { nextHeaderId: fake.id })
    assert.notEqual(position, drawn)
    assert.equal(canSign(tx as Tx), false)
  })

  test('attack: an old box passed off as a fresh request (creation height far before inclusion)', () => {
    const creator = new Party()
    const buyer = new Party()
    const { drop, tree, collectionId } = dropBox(creator, creator, 'random')
    const old = requestBox(buyer, collectionId, ERG, proofFix.height - 50)
    assert.equal(canSign(fulfil(drop, tree, old, buyer).tx as Tx), false)
  })

  test('attack: a forged inclusion proof', () => {
    const creator = new Party()
    const buyer = new Party()
    const { drop, tree, collectionId } = dropBox(creator, creator, 'random')
    const req = requestBox(buyer, collectionId, ERG)
    const forged = txProof.map((l, i) => (i === 0 ? { ...l, sibling: '00'.repeat(32) } : l))
    assert.equal(canSign(fulfil(drop, tree, req, buyer, { txProof: forged }).tx as Tx), false)
  })

  test('attack: sending the NFT to someone other than the buyer', () => {
    const creator = new Party()
    const buyer = new Party()
    const thief = new Party()
    const { drop, tree, collectionId } = dropBox(creator, creator, 'random')
    const req = requestBox(buyer, collectionId, ERG)
    const { tx } = fulfil(drop, tree, req, buyer)
    const bad = copy(tx) as Tx
    bad.outputs[1].ergoTree = thief.tree
    assert.equal(canSign(bad), false)
  })

  test('a buyer-picks drop can’t be used for random requests, and vice versa', () => {
    const creator = new Party()
    const buyer = new Party()
    const pick = dropBox(creator, creator, 'pick')
    const req = requestBox(buyer, pick.collectionId, ERG)
    const { tx } = fulfil({ ...pick.drop, state: { ...pick.drop.state, params: { ...pick.drop.state.params, mode: 'random' } } }, pick.tree, req, buyer)
    assert.equal(canSign(tx as Tx), false)
  })

  test('refund: only after 30 blocks, only to the buyer', () => {
    const buyer = new Party()
    const collectionId = '11'.repeat(32)
    const refund = (req: InstanceType<typeof w.ErgoBox>, to: string) => ({
      inputs: [{ ...eip12(req), extension: {} }],
      dataInputs: [],
      outputs: [
        { value: String(BigInt(eip12(req).value) - 1_100_000n), ergoTree: to, creationHeight: TIP, assets: [], additionalRegisters: { R4: w.Constant.from_byte_array(Buffer.from(req.box_id().to_str(), 'hex')).encode_to_base16() } },
        { value: '1100000', ergoTree: '1005040004000e36100204a00b08cd0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798ea02d192a39a8cc7a701730073011001020402d19683030193a38cc7b2a57300000193c2b2a57301007473027303830108cdeeac93b1a57304', creationHeight: TIP, assets: [], additionalRegisters: {} },
      ],
    })
    const fresh = requestBox(buyer, collectionId, ERG, TIP - 5)
    assert.equal(canSign(refund(fresh, buyer.tree) as unknown as Tx), false)
    const stale = requestBox(buyer, collectionId, ERG, TIP - 40)
    assert.ok(canSign(refund(stale, buyer.tree) as unknown as Tx))
    const stale2 = requestBox(buyer, collectionId, ERG, TIP - 40)
    assert.equal(canSign(refund(stale2, new Party().tree) as unknown as Tx), false)
  })
})
