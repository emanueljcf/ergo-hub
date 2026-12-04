// SigmaUSD mint/redeem, built in the browser and signed by the visitor's
// wallet. The arithmetic is the bank contract's own (AgeUSD v0.4,
// Emurgo/age-usd ageusd-smart-contracts/v0.4/AgeUSD.scala, MIT), in BigInt
// so it truncates exactly like the contract's Long math. Checked against
// the real bank transaction at height 1,930,508 (a mint of 89,917 SigRSV):
// same reserve delta to the nanoERG, same register bytes.
//
// Transaction: inputs [bank box, the user's boxes]; data input [oracle box];
// outputs [new bank box, receipt to the user (R4 = coins delta, R5 = ERG
// delta, both Long), change, miner fee].

import { MINER_FEE_ERGO_TREE, type WalletBox } from './rosenBridge.ts'

export const SIGUSD_ID = '03faf2cb329f2e90d6d23b58d91bbb6c046aa143261cc21f52fbe2824bfcbf04'
export const SIGRSV_ID = '003bd19d0187117f130b62e1bcab0939929ff5c7709f843c5c4dd158949285d0'
export const BANK_NFT = '7d672d1def471720ca5782fd6473e47e796d9ac0c138d9911346f118b2f6d9d9'

const RC_DEFAULT_PRICE = 1_000_000n
const FEE_PERCENT = 2n
const MIN_RR = 400n
const MAX_RR = 800n
const LONG_MAX = 9_223_372_036_854_775_807n
export const TX_FEE = 1_100_000n // 0.0011 ERG, the usual Nautilus default
export const MIN_BOX = 1_000_000n

export type Coin = 'sigusd' | 'sigrsv'
export type Action = 'mint' | 'redeem'

export interface BankBox extends WalletBox {}

export interface BankBoxes {
  bank: BankBox
  bankIsPending: boolean
  oracleBoxId: string
  nanoErgPerUsd: string
}

// SLong register: type 0x05, then the value zigzag-encoded as a VLQ.
export function encodeSLong(v: bigint): string {
  let n = v >= 0n ? v << 1n : (-v << 1n) - 1n
  const out: number[] = [0x05]
  do {
    let b = Number(n & 0x7fn)
    n >>= 7n
    if (n) b |= 0x80
    out.push(b)
  } while (n)
  return out.map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function decodeSLong(hex: string): bigint {
  if (!hex.startsWith('05')) throw new Error('Not an SLong register')
  let n = 0n
  let shift = 0n
  for (let i = 2; i < hex.length; i += 2) {
    const b = BigInt(parseInt(hex.slice(i, i + 2), 16))
    n |= (b & 0x7fn) << shift
    shift += 7n
    if (!(b & 0x80n)) break
  }
  return n & 1n ? -((n + 1n) >> 1n) : n >> 1n
}

export interface BankState {
  reserves: bigint
  scCirc: bigint
  rcCirc: bigint
  rate: bigint // nanoERG per SigUSD cent, as the contract computes it
}

export function bankStateOf(b: BankBoxes): BankState {
  return {
    reserves: BigInt(b.bank.value),
    scCirc: decodeSLong(b.bank.additionalRegisters.R4),
    rcCirc: decodeSLong(b.bank.additionalRegisters.R5),
    rate: BigInt(b.nanoErgPerUsd) / 100n,
  }
}

const min = (a: bigint, b: bigint) => (a < b ? a : b)
const max = (a: bigint, b: bigint) => (a > b ? a : b)
const abs = (a: bigint) => (a < 0n ? -a : a)

export interface Quote {
  coinsDelta: bigint // + minted, − redeemed (cents for SigUSD, whole coins for SigRSV)
  reserveDelta: bigint // ERG into (+) or out of (−) the bank, protocol fee included
  baseErg: bigint // at the nominal price, before the fee
  protocolFee: bigint
  reserveRatioAfter: bigint | null // percent; null when no SigUSD would be left
  allowed: boolean
  reason: string | null
}

// The contract's exchange equation for one action.
export function quote(s: BankState, coin: Coin, action: Action, amount: bigint): Quote {
  const delta = action === 'mint' ? amount : -amount
  const liabilities = max(min(s.reserves, s.scCirc * s.rate), 0n)
  let base: bigint
  if (coin === 'sigusd') {
    const liableRate = s.scCirc === 0n ? LONG_MAX : liabilities / s.scCirc
    base = min(s.rate, liableRate) * delta
  } else {
    const equity = s.reserves - liabilities
    const equityRate = s.rcCirc === 0n ? RC_DEFAULT_PRICE : equity / s.rcCirc
    base = (equity === 0n ? RC_DEFAULT_PRICE : equityRate) * delta
  }
  const fee = abs((base * FEE_PERCENT) / 100n)
  const reserveDelta = base + fee

  const scOut = s.scCirc + (coin === 'sigusd' ? delta : 0n)
  const rcOut = s.rcCirc + (coin === 'sigrsv' ? delta : 0n)
  const reservesOut = s.reserves + reserveDelta
  const needed = scOut * s.rate
  const rr = needed === 0n ? null : (reservesOut * 100n) / needed

  let reason: string | null = null
  if (amount <= 0n) reason = 'Enter an amount.'
  else if (scOut < 0n || rcOut < 0n) reason = 'More than is in circulation.'
  else if (reservesOut < 10_000_000n) reason = 'The bank can’t pay that much out.'
  else if (coin === 'sigusd' && action === 'mint' && rr != null && rr < MIN_RR)
    reason = `Minting SigUSD needs the reserve ratio to stay at least ${MIN_RR}% (it would be ${rr}%).`
  else if (coin === 'sigrsv' && action === 'mint' && rr != null && rr > MAX_RR)
    reason = `Minting SigRSV needs the reserve ratio to stay at most ${MAX_RR}% (it would be ${rr}%).`
  else if (coin === 'sigrsv' && action === 'redeem' && rr != null && rr < MIN_RR)
    reason = `Redeeming SigRSV needs the reserve ratio to stay at least ${MIN_RR}% (it would be ${rr}%).`

  return { coinsDelta: delta, reserveDelta, baseErg: abs(base), protocolFee: fee, reserveRatioAfter: rr, allowed: reason == null, reason }
}

export interface BuildParams {
  boxes: BankBoxes
  coin: Coin
  quote: Quote
  utxos: WalletBox[]
  changeErgoTree: string
  height: number
}

export function buildBankTx(p: BuildParams) {
  const { bank } = p.boxes
  const q = p.quote
  const tokenId = p.coin === 'sigusd' ? SIGUSD_ID : SIGRSV_ID
  const minting = q.coinsDelta > 0n
  const receiptValue = minting ? MIN_BOX : -q.reserveDelta

  // What the user's own boxes must cover.
  const needErg = (minting ? q.reserveDelta + MIN_BOX : 0n) + TX_FEE
  const needToken = minting ? 0n : -q.coinsDelta

  const sorted = [...p.utxos].sort((a, b) => {
    const has = (x: WalletBox) => (needToken > 0n && x.assets.some((t) => t.tokenId === tokenId) ? 1 : 0)
    return has(b) - has(a) || Number(BigInt(b.value) - BigInt(a.value))
  })
  const inputs: WalletBox[] = []
  let ergIn = 0n
  const tokensIn = new Map<string, bigint>()
  const changeTokens = () =>
    [...tokensIn].map(([id, v]) => [id, v - (id === tokenId ? needToken : 0n)] as const).filter(([, v]) => v > 0n)
  const covered = () => {
    if ((tokensIn.get(tokenId) ?? 0n) < needToken) return false
    const change = ergIn - needErg
    if (change < 0n) return false
    return change === 0n ? changeTokens().length === 0 : change >= MIN_BOX
  }
  for (const box of sorted) {
    if (covered()) break
    if (box.assets.some((a) => a.tokenId === BANK_NFT)) continue
    inputs.push(box)
    ergIn += BigInt(box.value)
    for (const a of box.assets) tokensIn.set(a.tokenId, (tokensIn.get(a.tokenId) ?? 0n) + BigInt(a.amount))
  }
  if (!covered()) throw new Error('Not enough funds in this wallet for this amount plus fees.')

  const height = Math.max(p.height, bank.creationHeight, ...inputs.map((b) => b.creationHeight))
  const scOut = decodeSLong(bank.additionalRegisters.R4) + (p.coin === 'sigusd' ? q.coinsDelta : 0n)
  const rcOut = decodeSLong(bank.additionalRegisters.R5) + (p.coin === 'sigrsv' ? q.coinsDelta : 0n)

  const bankOut = {
    value: (BigInt(bank.value) + q.reserveDelta).toString(),
    ergoTree: bank.ergoTree,
    creationHeight: height,
    // Same tokens in the same order; only the minted/redeemed coin moves.
    assets: bank.assets.map((a) => ({
      tokenId: a.tokenId,
      amount: (BigInt(a.amount) - (a.tokenId === tokenId ? q.coinsDelta : 0n)).toString(),
    })),
    additionalRegisters: { R4: encodeSLong(scOut), R5: encodeSLong(rcOut) },
  }
  const receipt = {
    value: receiptValue.toString(),
    ergoTree: p.changeErgoTree,
    creationHeight: height,
    assets: minting ? [{ tokenId, amount: q.coinsDelta.toString() }] : [],
    additionalRegisters: { R4: encodeSLong(q.coinsDelta), R5: encodeSLong(q.reserveDelta) },
  }
  const outputs: object[] = [bankOut, receipt]
  const changeErg = ergIn - needErg
  if (changeErg > 0n) {
    outputs.push({
      value: changeErg.toString(),
      ergoTree: p.changeErgoTree,
      creationHeight: height,
      assets: changeTokens().map(([tokenId, v]) => ({ tokenId, amount: v.toString() })),
      additionalRegisters: {},
    })
  }
  outputs.push({ value: TX_FEE.toString(), ergoTree: MINER_FEE_ERGO_TREE, creationHeight: height, assets: [], additionalRegisters: {} })

  const asInput = (b: WalletBox) => ({
    boxId: b.boxId,
    transactionId: b.transactionId,
    index: b.index,
    ergoTree: b.ergoTree,
    creationHeight: b.creationHeight,
    value: String(b.value),
    assets: b.assets.map((a) => ({ tokenId: a.tokenId, amount: String(a.amount) })),
    additionalRegisters: b.additionalRegisters,
    extension: {},
  })
  return {
    inputs: [asInput(bank), ...inputs.map(asInput)],
    dataInputs: [{ boxId: p.boxes.oracleBoxId }],
    outputs,
  }
}
