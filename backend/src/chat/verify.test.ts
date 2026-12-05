// Signs real proofs with ergo-lib for each sign-in path, and tries the attacks.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { proofRegister, sigmaBooleanOf, verifyErgoAuth, verifyNautilusAuth, verifyProofTx } from './verify.js'

const require = createRequire(import.meta.url)
const w = require('ergo-lib-wasm-nodejs') as typeof import('ergo-lib-wasm-nodejs')

const proofPath = new URL('../../../frontend/src/lib/chatProof.ts', import.meta.url).href
const { proofTx } = (await import(proofPath)) as { proofTx: (p: unknown) => { inputs: { boxId: string; ergoTree: string }[]; outputs: unknown[] } }

const headers = w.BlockHeaders.from_json(JSON.parse(readFileSync(new URL('../nft/testHeaders.json', import.meta.url), 'utf8')) as object[])
const ctx = new w.ErgoStateContext(w.PreHeader.from_block_header(headers.get(headers.len() - 1)), headers)
const HEIGHT = 1_930_611

class Party {
  sk = w.SecretKey.random_dlog()
  addr = this.sk.get_address()
  address = this.addr.to_base58(w.NetworkPrefix.Mainnet)
  tree = this.addr.to_ergo_tree().to_base16_bytes()
  signMsg(msg: string) {
    const secrets = new w.SecretKeys()
    secrets.add(this.sk)
    return w.Wallet.from_secrets(secrets).sign_message_using_p2pk(this.addr, new TextEncoder().encode(msg))
  }
}

const alice = new Party()
const mallory = new Party()
const hosts = new Set(['localhost', 'hub.example'])
const now = 1_765_000_000
const nonce = 'ab'.repeat(32)

describe('Nautilus auth', () => {
  const msg = (n = nonce, origin = 'localhost:5180', ts = now) => `${n};${origin};${ts};${'cd'.repeat(32)}`
  const signed = (m: string, p = alice) => ({ address: alice.address, signedMessage: m, proof: Buffer.from(p.signMsg(m)).toString('hex') })

  test('accepts a real signature', () => {
    assert.equal(verifyNautilusAuth(signed(msg()), nonce, hosts, now + 5), null)
  })
  test('rejects another key', () => {
    assert.match(verifyNautilusAuth(signed(msg(), mallory), nonce, hosts, now) ?? '', /does not match/)
  })
  test('rejects another nonce, another site, an old signature', () => {
    assert.ok(verifyNautilusAuth(signed(msg('ff'.repeat(32))), nonce, hosts, now))
    assert.match(verifyNautilusAuth(signed(msg(nonce, 'evil.example')), nonce, hosts, now) ?? '', /another website/)
    assert.match(verifyNautilusAuth(signed(msg(nonce, 'localhost:5180', now - 3600)), nonce, hosts, now) ?? '', /too old/)
  })
  test('rejects a message edited after signing', () => {
    const s = signed(msg())
    assert.ok(verifyNautilusAuth({ ...s, signedMessage: msg(nonce, 'hub.example') }, nonce, hosts, now))
  })
})

describe('ErgoAuth (EIP-28)', () => {
  const signingMessage = `Sign in to Ergo Hub chat\u0000${nonce}`
  const reply = (m: string, p = alice) => ({ signedMessage: m, proof: Buffer.from(p.signMsg(m)).toString('base64') })

  test('accepts a real signature with our hostname after the message', () => {
    assert.equal(verifyErgoAuth(alice.address, signingMessage, reply(`${signingMessage}hub.example;1765000000;0011`), 'hub.example'), null)
  })
  test('rejects another key, another host, another message', () => {
    assert.ok(verifyErgoAuth(alice.address, signingMessage, reply(`${signingMessage}hub.example`, mallory), 'hub.example'))
    assert.match(verifyErgoAuth(alice.address, signingMessage, reply(`${signingMessage}evil.example`), 'hub.example') ?? '', /another website/)
    assert.ok(verifyErgoAuth(alice.address, signingMessage, reply(`other${signingMessage}hub.example`), 'hub.example'))
  })
  test('sigmaBoolean is the serialized ProveDlog', () => {
    assert.equal(Buffer.from(sigmaBooleanOf(alice.address)!, 'base64').toString('hex'), `cd${alice.tree.slice(6)}`)
  })
})

describe('Proof transaction (Ledger)', () => {
  function walletBox(p: Party, value: bigint) {
    const b = new w.ErgoBoxCandidateBuilder(w.BoxValue.from_i64(w.I64.from_str(value.toString())), w.Contract.new(w.ErgoTree.from_base16_bytes(p.tree)), HEIGHT)
    const box = w.ErgoBox.from_box_candidate(b.build(), w.TxId.from_str('11'.repeat(32)), 0)
    return box
  }
  function signProof(owner: Party, signer: Party, n = nonce) {
    const box = walletBox(owner, 5_000_000_000n)
    const unsigned = proofTx({ utxos: [box.to_js_eip12()], ergoTree: owner.tree, nonceHex: n, height: HEIGHT })
    const secrets = new w.SecretKeys()
    secrets.add(signer.sk)
    const signed = w.Wallet.from_secrets(secrets).sign_transaction(ctx, w.UnsignedTransaction.from_json(JSON.stringify(unsigned)), new w.ErgoBoxes(box), w.ErgoBoxes.empty())
    const trees = Object.fromEntries(unsigned.inputs.map((i) => [i.boxId, i.ergoTree]))
    return { signed: JSON.parse(signed.to_json()) as { outputs: { additionalRegisters: Record<string, string> }[]; inputs: { spendingProof: { proofBytes: string } }[] }, trees }
  }

  test('proves the box owner', () => {
    const { signed, trees } = signProof(alice, alice)
    assert.deepEqual(verifyProofTx(signed, trees, nonce), { addresses: [alice.address] })
  })
  test('the challenge must be in R4', () => {
    const { signed, trees } = signProof(alice, alice)
    assert.equal(signed.outputs[0].additionalRegisters.R4, proofRegister(nonce))
    assert.ok('error' in verifyProofTx(signed, trees, 'ff'.repeat(32)))
  })
  test('rejects a challenge swapped in after signing', () => {
    const { signed, trees } = signProof(alice, alice, 'ff'.repeat(32))
    signed.outputs[0].additionalRegisters.R4 = proofRegister(nonce)
    assert.ok('error' in verifyProofTx(signed, trees, nonce))
  })
  test('rejects a proof claimed for someone else’s box', () => {
    const { signed, trees } = signProof(mallory, mallory)
    const lie = Object.fromEntries(Object.keys(trees).map((k) => [k, alice.tree]))
    assert.ok('error' in verifyProofTx(signed, lie, nonce))
  })
})
