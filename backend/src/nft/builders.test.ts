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
import { NFT_OFFER_CONTRACT, NFT_SALE_CONTRACT, TOKEN_LOCK_CONTRACT } from './contractTrees.js'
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
const await_meta = (await import('./meta.js')) as { royaltiesFromIssuer: (b: unknown) => { perMille: number; ergoTree: string }[] }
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

// Token locks / vesting (contracts/lock.es, frontend/src/lib/tokenLock.ts).
const lockPath = new URL('../../../frontend/src/lib/tokenLock.ts', import.meta.url).href
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const lk = (await import(lockPath)) as any
const LOCK_TREE = TOKEN_LOCK_CONTRACT.ergoTree
const CTX_HEIGHT = 1_930_610 // the test headers' tip

function canSign(tx: BuiltTx, signers: Party[]) {
  try {
    sign(tx, signers)
    return true
  } catch (err) {
    if (process.env.DEBUG_NFT_TESTS) console.error('sign failed:', String(err).slice(0, 400))
    return false
  }
}

const regsOf = (hexes: Record<string, string>) =>
  Object.fromEntries(Object.entries(hexes).map(([k, v]) => [Number(k.slice(1)), w.Constant.decode_from_base16(v)]))

// A lock box holding `held` of a fresh token under `schedule`.
function lockBox(beneficiary: Party, schedule: { start: number; period: number; step: bigint; total: bigint }, held = schedule.total, tokenId = createHash('sha256').update(`tok${n++}`).digest('hex')) {
  const s = { beneficiaryPk: beneficiary.pk, ...schedule }
  const box = mkBox(1_000_000n, LOCK_TREE, [[tokenId, held]], regsOf(lk.lockRegisters(s)))
  return { ...eip12(box), schedule: s, tokenId }
}

describe('token lock / vesting', () => {
  const vesting = { start: CTX_HEIGHT - 250, period: 100, step: 10n, total: 100n } // 3 unlocks so far: 30 free

  test('schedule math matches the contract', () => {
    assert.equal(lk.unlockedAt(vesting, CTX_HEIGHT + 1), 30n)
    assert.equal(lk.unlockedAt(vesting, vesting.start - 1), 0n)
    assert.equal(lk.unlockedAt(vesting, vesting.start), 10n)
    assert.equal(lk.unlockedAt(vesting, vesting.start + 10_000), 100n)
    assert.equal(lk.fullyUnlockedAt(vesting), vesting.start + 900)
    assert.equal(lk.unlockedAt({ start: 5, period: 1, step: 3n, total: 10n }, 8), 10n) // last release is partial
  })

  test('mint with allocations: creator first (with the EIP-4 name), then a send and a vesting lock', () => {
    const creator = new Party()
    const team = new Party()
    const friend = new Party()
    const schedule = { beneficiaryPk: team.pk, start: CTX_HEIGHT + 21_600, period: 21_600, step: 50_000n, total: 200_000n }
    const { tx, tokenId } = mint.mintTx({
      wallet: wallet(creator, ERG),
      name: 'Vested',
      description: '',
      decimals: 0,
      amount: 1_000_000n,
      allocations: [
        { kind: 'send', ergoTree: friend.tree, amount: 100_000n },
        { kind: 'lock', lockErgoTree: LOCK_TREE, schedule },
      ],
    })
    const signed = sign(tx, [creator])
    const [mine, sent, locked] = [0, 1, 2].map((i) => outBox(signed, i))
    assert.equal(text(mine.additionalRegisters.R4), 'Vested')
    assert.deepEqual([mine, sent, locked].map((b) => b.assets[0]), [700_000n, 100_000n, 200_000n].map((a) => ({ tokenId, amount: String(a) })))
    assert.equal(sent.ergoTree, friend.tree)
    assert.equal(locked.ergoTree, LOCK_TREE)
    assert.equal(locked.additionalRegisters.R4, `07${team.pk}`)
  })

  test('mint refuses to hand out the whole supply (the creator box carries the name)', () => {
    const creator = new Party()
    assert.throws(() =>
      mint.mintTx({ wallet: wallet(creator, ERG), name: 'X', description: '', decimals: 0, amount: 10n, allocations: [{ kind: 'send', ergoTree: creator.tree, amount: 10n }] }),
    )
  })

  test('beneficiary claims what has unlocked; the rest is re-locked, tagged', () => {
    const team = new Party()
    const lock = lockBox(team, vesting)
    const tx = lk.claimTx({ wallet: wallet(team, ERG), lock })
    const signed = sign(tx, [team])
    const relock = outBox(signed, 0)
    assert.equal(relock.ergoTree, LOCK_TREE)
    assert.equal(relock.assets[0].amount, '70')
    assert.equal(relock.additionalRegisters.R9, `0e20${lock.boxId}`)
  })

  test('a re-locked box keeps vesting: it can be claimed again later under the same schedule', () => {
    const team = new Party()
    const lock = lockBox(team, { ...vesting, start: CTX_HEIGHT - 650 }) // 7 unlocks: 70 free
    const signed = sign(lk.claimTx({ wallet: wallet(team, ERG), lock }), [team])
    assert.equal(outBox(signed, 0).assets[0].amount, '30')
  })

  test('once fully unlocked, everything can be taken and nothing re-locked', () => {
    const team = new Party()
    const lock = lockBox(team, { ...vesting, start: CTX_HEIGHT - 5_000 })
    const tx = lk.claimTx({ wallet: wallet(team, ERG), lock })
    assert.ok(!tx.outputs.some((o: { ergoTree: string }) => o.ergoTree === LOCK_TREE))
    assert.ok(canSign(tx, [team]))
  })

  test('a plain time lock (step = total) frees nothing before its date', () => {
    const team = new Party()
    const lock = lockBox(team, { start: CTX_HEIGHT + 100, period: 1, step: 100n, total: 100n })
    assert.throws(() => lk.claimTx({ wallet: wallet(team, ERG), lock }), /Nothing has unlocked/)
  })

  // ---- attacks: each must fail to sign ----

  const tamper = (tx: BuiltTx & { outputs: { assets: { tokenId: string; amount: string }[]; additionalRegisters: Record<string, string> }[] }, f: (o: (typeof tx.outputs)[number]) => void) => {
    const copy = JSON.parse(JSON.stringify(tx))
    f(copy.outputs[0])
    return copy
  }

  test('attack: taking more than has unlocked', () => {
    const team = new Party()
    const lock = lockBox(team, vesting)
    const tx = lk.claimTx({ wallet: wallet(team, ERG), lock })
    const bad = tamper(tx, (o) => (o.assets[0].amount = '60')) // 10 tokens too many to the change
    bad.outputs[1].assets.find((a: { tokenId: string }) => a.tokenId === lock.tokenId).amount = '40'
    assert.equal(canSign(bad, [team]), false)
  })

  test('attack: re-locking under a changed schedule (earlier start, bigger step)', () => {
    const team = new Party()
    const lock = lockBox(team, vesting)
    const tx = lk.claimTx({ wallet: wallet(team, ERG), lock })
    assert.equal(canSign(tamper(tx, (o) => (o.additionalRegisters.R5 = lk.encodeInt(vesting.start - 100_000))), [team]), false)
    assert.equal(canSign(tamper(tx, (o) => (o.additionalRegisters.R7 = '05c801')), [team]), false)
  })

  test('attack: one re-lock standing for two identical lock boxes', () => {
    const team = new Party()
    const a = lockBox(team, vesting)
    const b = lockBox(team, vesting, 100n, a.tokenId)
    const tx = lk.claimTx({ wallet: wallet(team, ERG), lock: a })
    // Spend b too, and send all its 100 tokens to the wallet with no re-lock
    // of its own: a's re-lock (tagged with a's id) must not count for b.
    const both = JSON.parse(JSON.stringify(tx))
    const { schedule: _s, tokenId: _t, ...bBox } = b
    both.inputs.splice(1, 0, { ...bBox, extension: {} })
    const change = both.outputs[1]
    const t = change.assets.find((x: { tokenId: string }) => x.tokenId === a.tokenId)
    t.amount = String(BigInt(t.amount) + 100n)
    change.value = String(BigInt(change.value) + 1_000_000n)
    assert.equal(canSign(both, [team]), false)
    // Control: the same two boxes, each with its own tagged re-lock, is fine.
    const ok = JSON.parse(JSON.stringify(both))
    ok.outputs[1] = JSON.parse(JSON.stringify(tx.outputs[1]))
    ok.outputs.splice(1, 0, { ...JSON.parse(JSON.stringify(tx.outputs[0])), additionalRegisters: { ...tx.outputs[0].additionalRegisters, R9: `0e20${b.boxId}` } })
    const okChange = ok.outputs[2]
    okChange.assets.find((x: { tokenId: string }) => x.tokenId === a.tokenId).amount = String(BigInt(okChange.assets.find((x: { tokenId: string }) => x.tokenId === a.tokenId).amount) + 30n)
    assert.equal(canSign(ok, [team]), true)
  })

  test('attack: someone other than the beneficiary claiming', () => {
    const team = new Party()
    const thief = new Party()
    const lock = lockBox(team, { ...vesting, start: CTX_HEIGHT - 5_000 })
    const tx = lk.claimTx({ wallet: wallet(thief, ERG), lock })
    assert.equal(canSign(tx, [thief]), false)
  })

  test('lock tokens already in the wallet (e.g. LP tokens)', () => {
    const owner = new Party()
    const lp = '22'.repeat(32)
    const tx = lk.lockExistingTx({
      wallet: wallet(owner, ERG, [[lp, 500n]]),
      lockErgoTree: LOCK_TREE,
      tokenId: lp,
      schedule: { beneficiaryPk: owner.pk, start: CTX_HEIGHT + 100_000, period: 1, step: 500n, total: 500n },
    })
    const signed = sign(tx, [owner])
    assert.equal(outBox(signed, 0).ergoTree, LOCK_TREE)
    assert.deepEqual(outBox(signed, 0).assets, [{ tokenId: lp, amount: '500' }])
  })
})

// Royalties (EIP-24): issuer box first, then the mint spends it alone.
describe('mint with royalties', () => {
  const { royaltiesFromIssuer } = await_meta
  const asExplorer = (b: Eip12Box) => ({ ...b, value: Number(b.value), assets: b.assets.map((a) => ({ ...a, amount: Number(a.amount) })), additionalRegisters: Object.fromEntries(Object.entries(b.additionalRegisters).map(([k, v]) => [k, { serializedValue: v }])) })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const m2 = mint as any

  test('v1: 5% to the minter, read back as marketplaces read it; token id = issuer box id', () => {
    const creator = new Party()
    const params = { wallet: wallet(creator, ERG), name: 'Royal', description: '', decimals: 0, amount: 1n, nft: { kind: 'image', url: 'ipfs://x', sha256: null } }
    const step1 = sign(m2.issuerTx({ ...params, royalties: [{ ergoTree: creator.tree, perMille: 50 }] }), [creator])
    const issuer = outBox(step1, 0)
    assert.equal(issuer.additionalRegisters.R4, '0464')
    assert.deepEqual(royaltiesFromIssuer(asExplorer(issuer)).map((r: { perMille: number; ergoTree: string }) => [r.perMille, r.ergoTree]), [[50, creator.tree]])
    const { tx, tokenId } = m2.mintFromIssuerTx(params, issuer)
    assert.equal(tokenId, issuer.boxId)
    assert.equal(tx.inputs.length, 1)
    const step2 = sign(tx, [creator])
    assert.deepEqual(outBox(step2, 0).assets, [{ tokenId, amount: '1' }])
    assert.equal(text(outBox(step2, 0).additionalRegisters.R4), 'Royal')
  })

  test('v2: split between two addresses, with the hosting fee, all paid from the issuer box', () => {
    const creator = new Party()
    const artist = new Party()
    const hub = new Party()
    const params = {
      wallet: wallet(creator, ERG),
      name: 'Duo',
      description: '',
      decimals: 0,
      amount: 1n,
      nft: { kind: 'image', url: 'ipfs://y', sha256: null },
      hosting: { address: hub.sk.get_address().to_base58(w.NetworkPrefix.Mainnet), nano: 200_000_000n, batchId: '00'.repeat(16) },
    }
    const step1 = sign(m2.issuerTx({ ...params, royalties: [{ ergoTree: creator.tree, perMille: 30 }, { ergoTree: artist.tree, perMille: 20 }] }), [creator])
    const issuer = outBox(step1, 0)
    assert.deepEqual(
      royaltiesFromIssuer(asExplorer(issuer)).map((r: { perMille: number; ergoTree: string }) => [r.perMille, r.ergoTree]),
      [[30, creator.tree], [20, artist.tree]],
    )
    const step2 = sign(m2.mintFromIssuerTx(params, issuer).tx, [creator])
    assert.equal(outBox(step2, 1).value, '200000000')
    // NFT box, hosting fee, miner fee: the issuer box covered it exactly, no change.
    assert.equal(step2.outputs().len(), 3)
  })

  test('refuses more than 50% in royalties', () => {
    const creator = new Party()
    assert.throws(() => m2.royaltyRegisters([{ ergoTree: creator.tree, perMille: 600 }], creator.tree))
  })
})

// Airdrops (frontend/src/lib/airdrop.ts): batches chained through change.
describe('airdrop', () => {
  const airdropPath = new URL('../../../frontend/src/lib/airdrop.ts', import.meta.url).href
  test('200 recipients: two batches, the second spending the first one’s change', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const a = (await import(airdropPath)) as any
    const sender = new Party()
    const token = '33'.repeat(32)
    const w0 = wallet(sender, 2n * ERG, [[token, 1_000_000n]])
    const recipients = Array.from({ length: 200 }, () => {
      const p = new Party()
      return { address: '', ergoTree: p.tree, amount: 1000n }
    })
    const [b1, b2] = a.batches(recipients)
    assert.equal(b1.length, 150)
    const tx1 = a.airdropBatchTx({ wallet: w0, utxos: w0.utxos, tokenId: token, recipients: b1 })
    const s1 = sign(tx1, [sender])
    assert.ok(s1.sigma_serialize_bytes().length < 64 * 1024)
    const signed1 = { id: s1.id().to_str(), outputs: s1.to_js_eip12().outputs }
    const utxos2 = a.changeOf(signed1, sender.tree, w0.utxos.filter((b: { boxId: string }) => !tx1.inputs.some((i: { boxId: string }) => i.boxId === b.boxId)))
    const s2 = sign(a.airdropBatchTx({ wallet: w0, utxos: utxos2, tokenId: token, recipients: b2 }), [sender])
    const received = [s1, s2].flatMap((s) => Array.from({ length: s.outputs().len() }, (_, i) => outBox(s, i))).filter((o) => o.ergoTree !== sender.tree && o.assets.some((x) => x.tokenId === token))
    assert.equal(received.length, 200)
  })

  test('proportional split: floor shares, zero shares dropped', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const a = (await import(airdropPath)) as any
    const r = a.proportional(
      [
        { address: 'a', ergoTree: 'aa', balance: 700n },
        { address: 'b', ergoTree: 'bb', balance: 299n },
        { address: 'c', ergoTree: 'cc', balance: 1n },
      ],
      100n,
    )
    assert.deepEqual(r.map((x: { address: string; amount: bigint }) => [x.address, x.amount]), [['a', 70n], ['b', 29n]])
  })
})

// Babel fee boxes (frontend/src/lib/babel.ts) against the EIP-31 template.
describe('babel fee boxes', () => {
  const babelPath = new URL('../../../frontend/src/lib/babel.ts', import.meta.url).href
  test('create; someone pays a fee in tokens (EIP-31 swap); the creator withdraws ERG + tokens', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b = (await import(babelPath)) as any
    const creator = new Party()
    const user = new Party()
    const token = '44'.repeat(32)
    const s1 = sign(b.createBabelTx({ wallet: wallet(creator, ERG), tokenId: token, nanoErg: 100_000_000n, priceNanoPerUnit: 1_000_000n }), [creator])
    const babel = outBox(s1, 0)
    assert.equal(babel.ergoTree, b.babelErgoTree(token))

    // The user buys 0.002 ERG of fee with 2 tokens (1,000,000 nanoERG each).
    const userWallet = wallet(user, 1_000_000n, [[token, 10n]])
    const tokenBox = userWallet.utxos[1]
    const swap = {
      inputs: [{ ...babel, extension: { '0': '0400' } }, { ...tokenBox, extension: {} }, { ...userWallet.utxos[0], extension: {} }],
      dataInputs: [],
      outputs: [
        { value: String(98_000_000n), ergoTree: babel.ergoTree, creationHeight: HEIGHT, assets: [{ tokenId: token, amount: '2' }], additionalRegisters: { R4: babel.additionalRegisters.R4, R5: babel.additionalRegisters.R5, R6: `0e20${babel.boxId}` } },
        { value: String(BigInt(tokenBox.value) + BigInt(userWallet.utxos[0].value)), ergoTree: user.tree, creationHeight: HEIGHT, assets: [{ tokenId: token, amount: '8' }], additionalRegisters: {} },
        { value: '2000000', ergoTree: '1005040004000e36100204a00b08cd0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798ea02d192a39a8cc7a701730073011001020402d19683030193a38cc7b2a57300000193c2b2a57301007473027303830108cdeeac93b1a57304', creationHeight: HEIGHT, assets: [], additionalRegisters: {} },
      ],
    }
    const s2 = sign(swap as never, [user])
    const refilled = outBox(s2, 0)
    // Underpaying (1 token for 0.002 ERG) is refused by the contract.
    const cheat = JSON.parse(JSON.stringify(swap))
    cheat.outputs[0].assets[0].amount = '1'
    cheat.outputs[1].assets[0].amount = '9'
    const known2 = (() => {
      try {
        sign(cheat as never, [user])
        return true
      } catch {
        return false
      }
    })()
    assert.equal(known2, false)

    const s3 = sign(b.withdrawBabelTx({ wallet: wallet(creator, ERG), box: refilled }), [creator])
    const back = Array.from({ length: s3.outputs().len() }, (_, i) => outBox(s3, i)).find((o) => o.ergoTree === creator.tree)!
    assert.deepEqual(back.assets, [{ tokenId: token, amount: '2' }])
  })
})
