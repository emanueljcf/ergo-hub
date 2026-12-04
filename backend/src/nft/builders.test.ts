// End to end: the frontend's own transaction builders
// (frontend/src/lib/nftMarket.ts) produce EIP-12 transactions, and ergo-lib
// signs them against the real contracts — ours and SkyHarbor's deployed
// one. If a builder's outputs don't satisfy a contract, signing fails here
// instead of in a visitor's wallet.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { NFT_OFFER_CONTRACT, NFT_SALE_CONTRACT } from './contractTrees.js'
import { addressToErgoTree, base58ToHex } from '../ergo/address.js'
import { SKYHARBOR_SALE_ADDRESS, SKYHARBOR_SERVICE_TREE_B58 } from './market.js'

const require = createRequire(import.meta.url)
const w = require('ergo-lib-wasm-nodejs') as typeof import('ergo-lib-wasm-nodejs')

// A path in a variable, so the backend's tsc doesn't pull frontend files
// into its own program.
const builderPath = new URL('../../../frontend/src/lib/nftMarket.ts', import.meta.url).href
type BuiltTx = { inputs: { boxId: string }[]; outputs: { value: string; ergoTree: string }[] }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Builder = (p: any) => BuiltTx
const m = (await import(builderPath)) as Record<'listTx' | 'cancelListingTx' | 'buyHubTx' | 'buySkyHarborTx' | 'makeOfferTx' | 'cancelOfferTx' | 'acceptOfferTx', Builder>

const headers = w.BlockHeaders.from_json(JSON.parse(readFileSync(new URL('./testHeaders.json', import.meta.url), 'utf8')) as object[])
const ctx = new w.ErgoStateContext(w.PreHeader.from_block_header(headers.get(headers.len() - 1)), headers)
const HEIGHT = 1_930_611
const ERG = 1_000_000_000n

const cfg = {
  sale: { address: NFT_SALE_CONTRACT.address, ergoTree: NFT_SALE_CONTRACT.ergoTree },
  offer: { address: NFT_OFFER_CONTRACT.address, ergoTree: NFT_OFFER_CONTRACT.ergoTree },
  skyharbor: { saleErgoTree: addressToErgoTree(SKYHARBOR_SALE_ADDRESS)!, serviceErgoTree: base58ToHex(SKYHARBOR_SERVICE_TREE_B58) },
}

const bytes = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'))
let n = 0
const txId = () => w.TxId.from_str(createHash('sha256').update(`b${n++}`).digest('hex'))

class Party {
  sk = w.SecretKey.random_dlog()
  tree = this.sk.get_address().to_ergo_tree().to_base16_bytes()
  pk = this.tree.slice(6)
}

type Eip12Box = { boxId: string; transactionId: string; index: number; ergoTree: string; creationHeight: number; value: string; assets: { tokenId: string; amount: string }[]; additionalRegisters: Record<string, string> }

// All boxes known to the test, by id, so a built transaction's inputs can be resolved.
const known = new Map<string, InstanceType<typeof w.ErgoBox>>()

function mkBox(value: bigint, tree: string, tokens: [string, bigint][] = [], regs: Record<number, InstanceType<typeof w.Constant>> = {}) {
  const b = new w.ErgoBoxCandidateBuilder(w.BoxValue.from_i64(w.I64.from_str(value.toString())), w.Contract.new(w.ErgoTree.from_base16_bytes(tree)), HEIGHT)
  for (const [id, amt] of tokens) b.add_token(w.TokenId.from_str(id), w.TokenAmount.from_i64(w.I64.from_str(amt.toString())))
  for (const [k, v] of Object.entries(regs)) b.set_register_value(Number(k), v)
  const box = w.ErgoBox.from_box_candidate(b.build(), txId(), 0)
  known.set(box.box_id().to_str(), box)
  return box
}

const eip12 = (b: InstanceType<typeof w.ErgoBox>): Eip12Box => b.to_js_eip12() as Eip12Box

// A wallet: one ERG box plus optional token boxes.
function wallet(p: Party, erg: bigint, tokens: [string, bigint][] = []) {
  const boxes = [mkBox(erg, p.tree), ...tokens.map((t) => mkBox(1_000_000n, p.tree, [t]))]
  return { utxos: boxes.map(eip12), changeErgoTree: p.tree, pk: p.pk, height: HEIGHT }
}

function sign(tx: BuiltTx, signers: Party[]) {
  const unsigned = w.UnsignedTransaction.from_json(JSON.stringify(tx))
  const ins = tx.inputs.map((i) => known.get(i.boxId)!)
  const boxes = new w.ErgoBoxes(ins[0])
  for (const b of ins.slice(1)) boxes.add(b)
  const secrets = new w.SecretKeys()
  for (const s of signers) secrets.add(s.sk)
  const signed = w.Wallet.from_secrets(secrets).sign_transaction(ctx, unsigned, boxes, w.ErgoBoxes.empty())
  // Outputs of a signed tx become known boxes for the next step.
  for (let i = 0; i < signed.outputs().len(); i++) {
    const o = signed.outputs().get(i)
    known.set(o.box_id().to_str(), o)
  }
  return signed
}

const outBox = (signed: InstanceType<typeof w.Transaction>, i: number) => eip12(signed.outputs().get(i))

// Issuer box with an EIP-24 v1 royalty, and the metadata the backend would serve for it.
function nft(creator: Party, perMille: number) {
  const issuer = mkBox(ERG, creator.tree, [], perMille ? { 4: w.Constant.from_i32(perMille) } : {})
  const nftId = issuer.box_id().to_str()
  const meta = {
    tokenId: nftId,
    name: 'T',
    description: null,
    image: null,
    collection: null,
    emission: 1,
    decimals: 0,
    royalties: perMille ? [{ ergoTree: creator.tree, address: '', perMille }] : [],
    issuerRegister: w.Constant.from_ergo_box(issuer).encode_to_base16(),
    issuerErgoTree: creator.tree,
    issuerR4: perMille || null,
  }
  return { nftId, meta, issuer }
}

describe('frontend builders against our contracts', () => {
  const creator = new Party()
  const seller = new Party()
  const buyer = new Party()

  test('list, then buy with a 5% royalty', () => {
    const { nftId, meta } = nft(creator, 50)
    const listed = sign(m.listTx({ cfg, wallet: wallet(seller, ERG, [[nftId, 1n]]), nftId, price: 10n * ERG, meta }), [seller])
    const saleBox = outBox(listed, 0)
    assert.equal(saleBox.ergoTree, cfg.sale.ergoTree)
    const bought = sign(m.buyHubTx({ wallet: wallet(buyer, 20n * ERG), saleBox, nftId, price: 10n * ERG, sellerTree: seller.tree, royalties: meta.royalties }), [buyer])
    const nftOut = [...Array(bought.outputs().len()).keys()].map((i) => outBox(bought, i)).find((o) => o.assets.some((a) => a.tokenId === nftId))
    assert.equal(nftOut?.ergoTree, buyer.tree)
  })

  test('edit price, then cancel', () => {
    const { nftId, meta } = nft(creator, 0)
    const sw = wallet(seller, ERG, [[nftId, 1n]])
    const listed = sign(m.listTx({ cfg, wallet: sw, nftId, price: 5n * ERG, meta }), [seller])
    const edited = sign(m.listTx({ cfg, wallet: wallet(seller, ERG), nftId, price: 4n * ERG, meta, replace: outBox(listed, 0) }), [seller])
    const back = sign(m.cancelListingTx({ wallet: wallet(seller, ERG), saleBox: outBox(edited, 0) }), [seller])
    assert.ok([...Array(back.outputs().len()).keys()].some((i) => outBox(back, i).assets.some((a) => a.tokenId === nftId)))
  })

  test('counter-offer: a reserved listing only the bidder can buy', () => {
    const { nftId, meta } = nft(creator, 20)
    const reserved = sign(m.listTx({ cfg, wallet: wallet(seller, ERG, [[nftId, 1n]]), nftId, price: 3n * ERG, meta, reservedTree: buyer.tree }), [seller])
    const saleBox = outBox(reserved, 0)
    const stranger = new Party()
    assert.throws(() => sign(m.buyHubTx({ wallet: wallet(stranger, 10n * ERG), saleBox, nftId, price: 3n * ERG, sellerTree: seller.tree, royalties: meta.royalties }), [stranger]))
    sign(m.buyHubTx({ wallet: wallet(buyer, 10n * ERG), saleBox, nftId, price: 3n * ERG, sellerTree: seller.tree, royalties: meta.royalties }), [buyer])
  })

  test('offer, raise it, then the holder accepts (royalty from the bid)', () => {
    const { nftId, meta } = nft(creator, 30)
    const offered = sign(m.makeOfferTx({ cfg, wallet: wallet(buyer, 10n * ERG), nftId, bid: 2n * ERG, meta }), [buyer])
    const raised = sign(m.makeOfferTx({ cfg, wallet: wallet(buyer, 10n * ERG), nftId, bid: 3n * ERG, meta, replace: outBox(offered, 0) }), [buyer])
    const offerBox = outBox(raised, 0)
    assert.equal(offerBox.value, String(3n * ERG))
    const accepted = sign(m.acceptOfferTx({ wallet: wallet(seller, ERG, [[nftId, 1n]]), offerBox, nftId, buyerTree: buyer.tree, royalties: meta.royalties }), [seller])
    assert.equal(outBox(accepted, 0).ergoTree, buyer.tree)
  })

  test('accept an offer on an NFT that is listed: the listing comes down in the same tx', () => {
    const { nftId, meta } = nft(creator, 0)
    const listed = sign(m.listTx({ cfg, wallet: wallet(seller, ERG, [[nftId, 1n]]), nftId, price: 9n * ERG, meta }), [seller])
    const offered = sign(m.makeOfferTx({ cfg, wallet: wallet(buyer, 10n * ERG), nftId, bid: 5n * ERG, meta }), [buyer])
    sign(
      m.acceptOfferTx({ wallet: wallet(seller, ERG), offerBox: outBox(offered, 0), nftId, buyerTree: buyer.tree, royalties: [], listingBox: outBox(listed, 0) }),
      [seller],
    )
  })

  test('cancel an offer', () => {
    const { nftId, meta } = nft(creator, 0)
    const offered = sign(m.makeOfferTx({ cfg, wallet: wallet(buyer, 10n * ERG), nftId, bid: 2n * ERG, meta }), [buyer])
    sign(m.cancelOfferTx({ wallet: wallet(buyer, ERG), offerBox: outBox(offered, 0) }), [buyer])
  })
})

describe('frontend builder against SkyHarbor’s deployed sale contract', () => {
  test('buy a SkyHarbor listing with a 2% royalty', () => {
    const creator = new Party()
    const seller = new Party()
    const buyer = new Party()
    const { nftId, issuer } = nft(creator, 20)
    const price = ERG
    const saleBox = eip12(
      mkBox(2_000_000n, cfg.skyharbor.saleErgoTree, [[nftId, 1n]], {
        4: w.Constant.from_i64(w.I64.from_str(price.toString())),
        5: w.Constant.from_byte_array(bytes(seller.tree)),
        6: w.Constant.from_ergo_box(issuer),
        7: w.Constant.from_ecpoint_bytes_group_element(bytes(seller.pk)),
      }),
    )
    const tx = m.buySkyHarborTx({ cfg, wallet: wallet(buyer, 5n * ERG), saleBox, nftId, price, sellerTree: seller.tree, issuerR4: 20, issuerErgoTree: creator.tree })
    // The same split as a real SkyHarbor purchase of a 1 ERG, 2% royalty NFT.
    assert.deepEqual(tx.outputs.slice(0, 3).map((o) => o.value), ['960000000', '20000000', '20000000'])
    sign(tx, [buyer])
  })
})

// Minting (frontend/src/lib/mint.ts): tokens and NFTs signed by ergo-lib,
// with the EIP-4 registers decoded back.
const mintPath = new URL('../../../frontend/src/lib/mint.ts', import.meta.url).href
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mint = (await import(mintPath)) as { mintTx: (p: any) => { tx: BuiltTx & { outputs: { assets: { tokenId: string; amount: string }[]; additionalRegisters: Record<string, string> }[] }; tokenId: string } }
const text = (hex: string) => Buffer.from(w.Constant.decode_from_base16(hex).to_js() as Uint8Array).toString('utf8')

describe('mint builders', () => {
  test('a fungible token: whole supply to the creator, id = first input', () => {
    const creator = new Party()
    const { tx, tokenId } = mint.mintTx({ wallet: wallet(creator, ERG), name: 'Hub Coin', description: 'test', decimals: 2, amount: 100_000n })
    assert.equal(tokenId, tx.inputs[0].boxId)
    const signed = sign(tx, [creator])
    const out = outBox(signed, 0)
    assert.deepEqual(out.assets, [{ tokenId, amount: '100000' }])
    assert.equal(text(out.additionalRegisters.R4), 'Hub Coin')
    assert.equal(text(out.additionalRegisters.R6), '2')
    assert.equal(out.additionalRegisters.R7, undefined)
  })

  test('an audio NFT hosted with Ergo Hub pays the fee, tagged with its batch', () => {
    const creator = new Party()
    const hub = new Party()
    const hubAddress = hub.sk.get_address().to_base58(w.NetworkPrefix.Mainnet)
    const batchId = '00112233445566778899aabbccddeeff'
    const sha = 'ab'.repeat(32)
    const { tx, tokenId } = mint.mintTx({
      wallet: wallet(creator, ERG, [['11'.repeat(32), 5n]]),
      name: 'Song',
      description: '',
      decimals: 0,
      amount: 1n,
      nft: { kind: 'audio', url: 'ipfs://bafyaudio', sha256: sha, coverUrl: 'ipfs://bafycover' },
      hosting: { address: hubAddress, nano: 200_000_000n, batchId },
    })
    const signed = sign(tx, [creator])
    const nftBox = outBox(signed, 0)
    assert.deepEqual(nftBox.assets, [{ tokenId, amount: '1' }])
    assert.equal(nftBox.additionalRegisters.R7, '0e020102')
    assert.equal(Buffer.from(w.Constant.decode_from_base16(nftBox.additionalRegisters.R8).to_js() as Uint8Array).toString('hex'), sha)
    const pair = w.Constant.decode_from_base16(nftBox.additionalRegisters.R9).to_js() as Uint8Array[]
    assert.deepEqual(pair.map((b) => Buffer.from(b).toString()), ['ipfs://bafyaudio', 'ipfs://bafycover'])
    const fee = outBox(signed, 1)
    assert.equal(fee.ergoTree, hub.tree)
    assert.equal(fee.value, '200000000')
    assert.equal(fee.additionalRegisters.R4, `0e10${batchId}`)
  })
})
