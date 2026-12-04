// The NFT marketplace contracts, exercised by actually signing transactions
// with ergo-lib (the same engine wallets sign with): a spend the contract
// allows signs; one it refuses can't be proven and throws. The chain
// context is 10 real mainnet headers (testHeaders.json), so nothing here
// touches the network.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { COLLECTION_DROP_CONTRACT, MINT_REQUEST_CONTRACT, NFT_OFFER_CONTRACT, NFT_SALE_CONTRACT, TOKEN_LOCK_CONTRACT } from './contractTrees.js'

const require = createRequire(import.meta.url)
// eslint-disable-next-line @typescript-eslint/no-require-imports
const w = require('ergo-lib-wasm-nodejs') as typeof import('ergo-lib-wasm-nodejs')

const headersJson = JSON.parse(readFileSync(new URL('./testHeaders.json', import.meta.url), 'utf8')) as object[]
const headers = w.BlockHeaders.from_json(headersJson)
const ctx = new w.ErgoStateContext(w.PreHeader.from_block_header(headers.get(headers.len() - 1)), headers)
const HEIGHT = 1_930_611

const ERG = 1_000_000_000n
const FEE_TREE =
  '1005040004000e36100204a00b08cd0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798ea02d192a39a8cc7a701730073011001020402d19683030193a38cc7b2a57300000193c2b2a57301007473027303830108cdeeac93b1a57304'

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')
const bytes = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'))

class Party {
  sk = w.SecretKey.random_dlog()
  tree = this.sk.get_address().to_ergo_tree().to_base16_bytes()
  pk = bytes(this.tree.slice(6)) // 0008cd + 33-byte key
}

let txCounter = 0
function fakeTxId(): InstanceType<typeof w.TxId> {
  txCounter++
  return w.TxId.from_str(createHash('sha256').update(`tx${txCounter}`).digest('hex'))
}

type Regs = Partial<Record<4 | 5 | 6 | 7 | 8, InstanceType<typeof w.Constant>>>

function candidate(value: bigint, tree: string, tokens: [string, bigint][] = [], regs: Regs = {}) {
  const b = new w.ErgoBoxCandidateBuilder(
    w.BoxValue.from_i64(w.I64.from_str(value.toString())),
    w.Contract.new(w.ErgoTree.from_base16_bytes(tree)),
    HEIGHT,
  )
  for (const [id, amt] of tokens) b.add_token(w.TokenId.from_str(id), w.TokenAmount.from_i64(w.I64.from_str(amt.toString())))
  for (const [k, v] of Object.entries(regs)) b.set_register_value(Number(k), v!)
  return b.build()
}

function box(value: bigint, tree: string, tokens: [string, bigint][] = [], regs: Regs = {}) {
  return w.ErgoBox.from_box_candidate(candidate(value, tree, tokens, regs), fakeTxId(), 0)
}

const tag = (b: InstanceType<typeof w.ErgoBox>) => w.Constant.from_byte_array(bytes(b.box_id().to_str()))

// An NFT and its issuer box. The token id must equal the issuer box id.
function mintNft(creator: Party, royaltyRegs: Regs = {}) {
  const issuer = box(ERG, creator.tree, [], royaltyRegs)
  return { issuer, nftId: issuer.box_id().to_str() }
}

const v1Royalty = (perMille: number): Regs => ({ 4: w.Constant.from_i32(perMille) })
const v2Royalty = (recipients: [Party, number][]): Regs => ({
  4: w.Constant.from_i32(2),
  5: w.Constant.from_js(recipients.map(([p, pm]) => w.array_as_tuple([bytes(p.tree), pm]))),
})

function saleBox(seller: Party, nft: ReturnType<typeof mintNft>, price: bigint, reserved: Party | null = null) {
  return box(2_000_000n, NFT_SALE_CONTRACT.ergoTree, [[nft.nftId, 1n]], {
    4: w.Constant.from_i64(w.I64.from_str(price.toString())),
    5: w.Constant.from_byte_array(bytes(seller.tree)),
    6: w.Constant.from_ergo_box(nft.issuer),
    7: w.Constant.from_ecpoint_bytes_group_element(seller.pk),
    8: w.Constant.from_byte_array(reserved ? bytes(reserved.tree) : new Uint8Array()),
  })
}

function offerBox(buyer: Party, nft: ReturnType<typeof mintNft>, bid: bigint) {
  return box(bid, NFT_OFFER_CONTRACT.ergoTree, [], {
    4: w.Constant.from_byte_array(bytes(nft.nftId)),
    5: w.Constant.from_byte_array(bytes(buyer.tree)),
    6: w.Constant.from_ergo_box(nft.issuer),
    7: w.Constant.from_ecpoint_bytes_group_element(buyer.pk),
  })
}

// Signs inputs → outputs (plus a miner fee) with the given parties' keys.
// Returns true if every input could be proven.
function signs(inputs: InstanceType<typeof w.ErgoBox>[], outputs: InstanceType<typeof w.ErgoBoxCandidate>[], signers: Party[]) {
  const ins = new w.UnsignedInputs()
  for (const b of inputs) ins.add(w.UnsignedInput.from_box_id(b.box_id()))
  const outs = new w.ErgoBoxCandidates(outputs[0])
  for (const o of outputs.slice(1)) outs.add(o)
  outs.add(candidate(1_000_000n, FEE_TREE))
  const unsigned = new w.UnsignedTransaction(ins, new w.DataInputs(), outs)
  const secrets = new w.SecretKeys()
  for (const s of signers) secrets.add(s.sk)
  const boxes = new w.ErgoBoxes(inputs[0])
  for (const b of inputs.slice(1)) boxes.add(b)
  try {
    w.Wallet.from_secrets(secrets).sign_transaction(ctx, unsigned, boxes, w.ErgoBoxes.empty())
    return true
  } catch (err) {
    if (process.env.DEBUG_NFT_TESTS) console.error('sign failed:', String(err).slice(0, 400))
    return false
  }
}

test('generated contract trees match the .es sources (run npm run compile:contracts after editing one)', () => {
  for (const [name, c] of [['sale', NFT_SALE_CONTRACT], ['offer', NFT_OFFER_CONTRACT], ['lock', TOKEN_LOCK_CONTRACT], ['drop', COLLECTION_DROP_CONTRACT], ['request', MINT_REQUEST_CONTRACT]] as const) {
    const src = readFileSync(new URL(`./contracts/${name}.es`, import.meta.url), 'utf8')
    assert.equal(createHash('sha256').update(src).digest('hex'), c.sourceSha256, `${name}.es changed since it was compiled`)
  }
})

describe('sale contract', () => {
  const creator = new Party()
  const seller = new Party()
  const buyer = new Party()
  const price = 10n * ERG

  const buy = (sale: InstanceType<typeof w.ErgoBox>, nftId: string, extraOutputs: InstanceType<typeof w.ErgoBoxCandidate>[], to: Party = buyer) => {
    const funds = box(20n * ERG, buyer.tree)
    return { inputs: [sale, funds], nftOut: candidate(1_000_000n, to.tree, [[nftId, 1n]]), extraOutputs }
  }

  test('anyone can buy by paying the seller, tagged with the sale box id', () => {
    const nft = mintNft(creator)
    const sale = saleBox(seller, nft, price)
    const { inputs, nftOut } = buy(sale, nft.nftId, [])
    assert.ok(signs(inputs, [candidate(price, seller.tree, [], { 4: tag(sale) }), nftOut], [buyer]))
  })

  test('underpaying the seller fails', () => {
    const nft = mintNft(creator)
    const sale = saleBox(seller, nft, price)
    const { inputs, nftOut } = buy(sale, nft.nftId, [])
    assert.ok(!signs(inputs, [candidate(price - 1n, seller.tree, [], { 4: tag(sale) }), nftOut], [buyer]))
  })

  test('a payment without the tag fails', () => {
    const nft = mintNft(creator)
    const sale = saleBox(seller, nft, price)
    const { inputs, nftOut } = buy(sale, nft.nftId, [])
    assert.ok(!signs(inputs, [candidate(price, seller.tree), nftOut], [buyer]))
  })

  test('one payment cannot buy two listings (double satisfaction)', () => {
    const a = mintNft(creator)
    const b = mintNft(creator)
    const saleA = saleBox(seller, a, price)
    const saleB = saleBox(seller, b, price)
    const funds = box(30n * ERG, buyer.tree)
    const out = [
      candidate(price, seller.tree, [], { 4: tag(saleA) }),
      candidate(1_000_000n, buyer.tree, [[a.nftId, 1n], [b.nftId, 1n]]),
    ]
    assert.ok(!signs([saleA, saleB, funds], out, [buyer]))
  })

  test('EIP-24 v1 royalty: creator must get its share, tagged', () => {
    const nft = mintNft(creator, v1Royalty(50)) // 5%
    const sale = saleBox(seller, nft, price)
    const { inputs, nftOut } = buy(sale, nft.nftId, [])
    const sellerOut = candidate(price - price / 20n, seller.tree, [], { 4: tag(sale) })
    const royaltyOut = candidate(price / 20n, creator.tree, [], { 4: tag(sale) })
    assert.ok(signs(inputs, [sellerOut, royaltyOut, nftOut], [buyer]))
    assert.ok(!signs(inputs, [sellerOut, nftOut], [buyer]), 'royalty skipped')
    assert.ok(!signs(inputs, [sellerOut, candidate(price / 20n - 1n, creator.tree, [], { 4: tag(sale) }), nftOut], [buyer]), 'royalty short')
  })

  test('EIP-24 v2 royalties: every recipient gets its share', () => {
    const artist = new Party()
    const charity = new Party()
    const nft = mintNft(creator, v2Royalty([[artist, 30], [charity, 20]])) // 3% + 2%
    const sale = saleBox(seller, nft, price)
    const { inputs, nftOut } = buy(sale, nft.nftId, [])
    const sellerOut = candidate(price - (price * 50n) / 1000n, seller.tree, [], { 4: tag(sale) })
    const toArtist = candidate((price * 30n) / 1000n, artist.tree, [], { 4: tag(sale) })
    const toCharity = candidate((price * 20n) / 1000n, charity.tree, [], { 4: tag(sale) })
    assert.ok(signs(inputs, [sellerOut, toArtist, toCharity, nftOut], [buyer]))
    assert.ok(!signs(inputs, [sellerOut, toArtist, nftOut], [buyer]), 'one recipient skipped')
  })

  test('a reserved sale (counter-offer) only goes to the reserved buyer', () => {
    const other = new Party()
    const nft = mintNft(creator)
    const sale = saleBox(seller, nft, price, buyer)
    const pay = candidate(price, seller.tree, [], { 4: tag(sale) })
    const funds = box(20n * ERG, buyer.tree)
    assert.ok(signs([sale, funds], [pay, candidate(1_000_000n, buyer.tree, [[nft.nftId, 1n]])], [buyer]))
    const otherFunds = box(20n * ERG, other.tree)
    assert.ok(!signs([sale, otherFunds], [pay, candidate(1_000_000n, other.tree, [[nft.nftId, 1n]])], [other]))
  })

  test('only the seller can take the NFT back without paying', () => {
    const nft = mintNft(creator)
    const sale = saleBox(seller, nft, price)
    const back = [candidate(1_000_000n, seller.tree, [[nft.nftId, 1n]])]
    assert.ok(signs([sale], back, [seller]))
    assert.ok(!signs([sale], [candidate(1_000_000n, buyer.tree, [[nft.nftId, 1n]])], [buyer]))
  })

  test('a fake issuer box (wrong id) cannot zero out royalties', () => {
    const nft = mintNft(creator, v1Royalty(100))
    const fake = mintNft(creator) // no royalty, different id
    const sale = saleBox(seller, { issuer: fake.issuer, nftId: nft.nftId }, price)
    const { inputs, nftOut } = buy(sale, nft.nftId, [])
    assert.ok(!signs(inputs, [candidate(price, seller.tree, [], { 4: tag(sale) }), nftOut], [buyer]))
  })
})

describe('offer contract', () => {
  const creator = new Party()
  const holder = new Party()
  const buyer = new Party()
  const bid = 5n * ERG

  test('the NFT holder accepts by delivering the NFT to the buyer, tagged', () => {
    const nft = mintNft(creator)
    const offer = offerBox(buyer, nft, bid)
    const nftBox = box(1_000_000n, holder.tree, [[nft.nftId, 1n]])
    const out = [candidate(1_000_000n, buyer.tree, [[nft.nftId, 1n]], { 4: tag(offer) }), candidate(bid - 1_000_000n, holder.tree)]
    assert.ok(signs([offer, nftBox], out, [holder]))
  })

  test('delivery without the tag, or to someone else, fails', () => {
    const other = new Party()
    const nft = mintNft(creator)
    const offer = offerBox(buyer, nft, bid)
    const nftBox = box(1_000_000n, holder.tree, [[nft.nftId, 1n]])
    assert.ok(!signs([offer, nftBox], [candidate(1_000_000n, buyer.tree, [[nft.nftId, 1n]]), candidate(bid - 1_000_000n, holder.tree)], [holder]))
    assert.ok(!signs([offer, nftBox], [candidate(1_000_000n, other.tree, [[nft.nftId, 1n]], { 4: tag(offer) }), candidate(bid - 1_000_000n, holder.tree)], [holder]))
  })

  test('accepting pays the creator royalty out of the bid', () => {
    const nft = mintNft(creator, v1Royalty(25)) // 2.5%
    const offer = offerBox(buyer, nft, bid)
    const nftBox = box(1_000_000n, holder.tree, [[nft.nftId, 1n]])
    const deliver = candidate(1_000_000n, buyer.tree, [[nft.nftId, 1n]], { 4: tag(offer) })
    const royalty = (bid * 25n) / 1000n
    assert.ok(signs([offer, nftBox], [deliver, candidate(royalty, creator.tree, [], { 4: tag(offer) }), candidate(bid - royalty - 1_000_000n, holder.tree)], [holder]))
    assert.ok(!signs([offer, nftBox], [deliver, candidate(bid - 1_000_000n, holder.tree)], [holder]), 'royalty skipped')
  })

  test('only the buyer can cancel and take the ERG back', () => {
    const nft = mintNft(creator)
    const offer = offerBox(buyer, nft, bid)
    assert.ok(signs([offer], [candidate(bid - 1_000_000n, buyer.tree)], [buyer]))
    assert.ok(!signs([offer], [candidate(bid - 1_000_000n, holder.tree)], [holder]))
  })

  test('one delivery cannot accept two offers from the same buyer', () => {
    const nft = mintNft(creator)
    const o1 = offerBox(buyer, nft, bid)
    const o2 = offerBox(buyer, nft, bid)
    const nftBox = box(1_000_000n, holder.tree, [[nft.nftId, 1n]])
    const out = [candidate(1_000_000n, buyer.tree, [[nft.nftId, 1n]], { 4: tag(o1) }), candidate(2n * bid - 1_000_000n, holder.tree)]
    assert.ok(!signs([o1, o2, nftBox], out, [holder]))
  })
})
