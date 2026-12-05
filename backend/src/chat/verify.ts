// Proving a visitor controls an address, three ways — pure (ergo-lib only,
// no DB, no network), so chat/verify.test.ts can sign real proofs and try
// the attacks.
//
// 1. Nautilus `ergo.auth(address, nonce)` (EIP-12): Nautilus signs
//    `{nonce};{origin host};{unix seconds};{64 random hex}` — read from its
//    source (src/chains/ergo/signing.ts, buildAuthMessage) and its docs,
//    2026-12-05. Not available for Ledger or read-only wallets.
// 2. Ledger (or any wallet that only signs transactions): a "proof
//    transaction" — one of the visitor's boxes sent back to the same
//    address, the challenge in an output's R4, plus the usual miner fee.
//    The wallet signs it; we check the input proofs against the inputs'
//    owners and NEVER submit it. Each P2PK input's proof is a Schnorr
//    signature over the transaction's bytes-to-sign (the tx serialized with
//    empty proofs), which is exactly what verify_signature checks.
// 3. ErgoAuth (EIP-28, mobile wallet): the wallet appends its own bytes,
//    starting with our hostname, to our signingMessage and signs the UTF-8
//    of the result; proof in base64.
import { createRequire } from 'node:module'
import { addressToErgoTree, decodeErgoAddressType, ergoTreeToAddress } from '../ergo/address.js'

const require = createRequire(import.meta.url)
const w = require('ergo-lib-wasm-nodejs') as typeof import('ergo-lib-wasm-nodejs')

const MAX_AUTH_AGE_S = 10 * 60
const utf8 = (s: string) => new TextEncoder().encode(s)

export function isP2pk(address: string): boolean {
  return decodeErgoAddressType(address) === 1
}

// "localhost:5180" / "https://hub.example:443/x" / "hub.example" → "hub.example"
export function hostnameOf(hostOrOrigin: string): string {
  const s = hostOrOrigin.trim().toLowerCase()
  try {
    return new URL(s.includes('://') ? s : `http://${s}`).hostname
  } catch {
    return s
  }
}

function verifyBytes(address: string, message: Uint8Array, proof: Uint8Array): boolean {
  try {
    return w.verify_signature(w.Address.from_base58(address), message, proof)
  } catch {
    return false
  }
}

const hexBytes = (h: string) => (/^([0-9a-f]{2})*$/i.test(h) ? Uint8Array.from(Buffer.from(h, 'hex')) : null)

export interface NautilusAuth {
  address: string
  signedMessage: string
  proof: string // hex
}

// hosts: the hostnames this Hub is served from. nowS: unix seconds.
export function verifyNautilusAuth(a: NautilusAuth, nonce: string, hosts: Set<string>, nowS: number): string | null {
  if (!isP2pk(a.address) || a.signedMessage.length > 1000) return 'Only a normal wallet address (P2PK) can sign in.'
  const parts = a.signedMessage.split(';')
  if (parts.length !== 4 || parts[0] !== nonce) return 'The signed message is not the one we asked for.'
  if (!hosts.has(hostnameOf(parts[1]))) return 'The signature was made for another website.'
  const ts = Number(parts[2])
  if (!Number.isFinite(ts) || Math.abs(nowS - ts) > MAX_AUTH_AGE_S) return 'The signature is too old. Try again.'
  const proof = hexBytes(a.proof)
  if (!proof || !verifyBytes(a.address, utf8(a.signedMessage), proof)) return 'The signature does not match this address.'
  return null
}

export interface ErgoAuthReply {
  signedMessage: string
  proof: string // base64
}

export function verifyErgoAuth(address: string, signingMessage: string, r: ErgoAuthReply, hostname: string): string | null {
  if (!isP2pk(address) || typeof r.signedMessage !== 'string' || r.signedMessage.length > 2000) return 'Bad reply.'
  if (!r.signedMessage.startsWith(signingMessage)) return 'The signed message is not the one we asked for.'
  if (!r.signedMessage.slice(signingMessage.length).toLowerCase().includes(hostname)) return 'The signature was made for another website.'
  let proof: Uint8Array
  try {
    proof = Uint8Array.from(Buffer.from(r.proof, 'base64'))
  } catch {
    return 'Bad proof.'
  }
  if (proof.length === 0 || !verifyBytes(address, utf8(r.signedMessage), proof)) return 'The signature does not match this address.'
  return null
}

// EIP-28's sigmaBoolean for a P2PK address: the serialized ProveDlog
// (0xcd + 33-byte public key), base64.
export function sigmaBooleanOf(address: string): string | null {
  const tree = addressToErgoTree(address)
  if (!tree || !/^0008cd[0-9a-f]{66}$/i.test(tree)) return null
  return Buffer.from(`cd${tree.slice(6)}`, 'hex').toString('base64')
}

// The challenge as it must appear in the proof transaction: R4 = Coll[Byte].
export function proofRegister(nonceHex: string): string {
  return `0e${(nonceHex.length / 2).toString(16).padStart(2, '0')}${nonceHex}`
}

interface SignedTxJson {
  inputs: { boxId: string; spendingProof: { proofBytes: string; extension?: Record<string, string> } }[]
  dataInputs?: { boxId: string }[]
  outputs: { additionalRegisters?: Record<string, string> }[]
}

// signedTx: what the wallet's sign_tx returned. inputTrees: boxId →
// ErgoTree of each input (from the unsigned transaction we built; a lie
// there only makes verification fail, as the proof must match the key).
// Returns the addresses proven, or an error.
export function verifyProofTx(signedTx: unknown, inputTrees: Record<string, string>, nonceHex: string): { addresses: string[] } | { error: string } {
  const tx = signedTx as SignedTxJson
  if (!tx || !Array.isArray(tx.inputs) || !Array.isArray(tx.outputs) || tx.inputs.length === 0 || tx.inputs.length > 50) return { error: 'Bad transaction.' }
  const reg = proofRegister(nonceHex)
  if (!tx.outputs.some((o) => o.additionalRegisters?.R4 === reg)) return { error: 'The transaction does not carry our challenge.' }
  let message: Uint8Array
  try {
    const empty = { ...tx, inputs: tx.inputs.map((i) => ({ ...i, spendingProof: { ...i.spendingProof, proofBytes: '' } })) }
    message = w.Transaction.from_json(JSON.stringify(empty)).sigma_serialize_bytes()
  } catch {
    return { error: 'Bad transaction.' }
  }
  const proven = new Set<string>()
  for (const input of tx.inputs) {
    const tree = inputTrees[input.boxId]
    if (!tree || !/^0008cd[0-9a-f]{66}$/i.test(tree)) continue // not a plain wallet box
    const proof = hexBytes(input.spendingProof?.proofBytes ?? '')
    if (!proof || proof.length === 0) continue
    const address = ergoTreeToAddress(tree, 1)
    if (verifyBytes(address, message, proof)) proven.add(address)
    else return { error: 'A signature in the transaction does not match its box.' }
  }
  if (proven.size === 0) return { error: 'The transaction proves no wallet address.' }
  return { addresses: [...proven] }
}
