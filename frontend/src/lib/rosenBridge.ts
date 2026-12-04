// Rosen Bridge transfers out of Ergo, signed in the visitor's own wallet
// (Nautilus, EIP-12). Mirrors the official Rosen UI's Ergo lock
// transaction (rosen-bridge/ui networks/ergo/src/generateLockTx.ts):
// - output 0: the lock box at Rosen's lock address, holding the amount
//   (ERG as its value, or the token plus the minimum box value), with R4 =
//   [to chain, to address, network fee, bridge fee, from address];
// - then the change, then the miner fee.
// Checked against a real Ergo→Cardano lock (tx 975815ea…): same outputs, and
// our R4 bytes match the chain's exactly.

export interface BridgeTarget {
  chain: string
  name: string
}

export interface BridgeToken {
  ergoTokenId: string // 'erg' for ERG
  name: string
  decimals: number
  targets: BridgeTarget[]
}

export interface BridgeConfig {
  version: string
  lockAddress: string
  lockErgoTree: string
  minBoxValue: string
  txFee: string
  tokens: BridgeToken[]
}

export interface BridgeFeeConfig {
  bridgeFee: string
  networkFee: string
  feeRatio: string
  feeRatioDivisor: string
  height: number
}

export interface WalletBox {
  boxId: string
  transactionId: string
  index: number
  ergoTree: string
  creationHeight: number
  value: string | number
  assets: { tokenId: string; amount: string | number }[]
  additionalRegisters: Record<string, string>
}

export const MINER_FEE_ERGO_TREE =
  '1005040004000e36100204a00b08cd0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798ea02d192a39a8cc7a701730073011001020402d19683030193a38cc7b2a57300000193c2b2a57301007473027303830108cdeeac93b1a57304'

export const CHAIN_LABELS: Record<string, string> = {
  ergo: 'Ergo',
  cardano: 'Cardano',
  bitcoin: 'Bitcoin',
  'bitcoin-runes': 'Bitcoin Runes',
  ethereum: 'Ethereum',
  binance: 'BNB Chain',
  doge: 'Dogecoin',
  firo: 'Firo',
  handshake: 'Handshake',
}

export const chainLabel = (c: string) => CHAIN_LABELS[c] ?? c

// A sanity check on the destination address's format, per chain. Not a full
// validation (no checksums), but it stops the most likely mistake: pasting
// an address meant for a different chain.
const ADDRESS_FORMATS: Record<string, { re: RegExp; hint: string }> = {
  cardano: { re: /^addr1[0-9a-z]{50,120}$/, hint: 'a Cardano address starting with addr1' },
  bitcoin: { re: /^bc1q[0-9a-z]{38,58}$/, hint: 'a native SegWit Bitcoin address starting with bc1q' },
  'bitcoin-runes': { re: /^bc1p[0-9a-z]{58}$/, hint: 'a Taproot Bitcoin address starting with bc1p' },
  ethereum: { re: /^0x[0-9a-fA-F]{40}$/, hint: 'an Ethereum address starting with 0x' },
  binance: { re: /^0x[0-9a-fA-F]{40}$/, hint: 'a BNB Chain address starting with 0x' },
  doge: { re: /^D[1-9A-HJ-NP-Za-km-z]{25,34}$/, hint: 'a Dogecoin address starting with D' },
  firo: { re: /^a[1-9A-HJ-NP-Za-km-z]{33}$/, hint: 'a transparent Firo address starting with a' },
  handshake: { re: /^hs1[0-9a-z]{20,90}$/, hint: 'a Handshake address starting with hs1' },
}

export function checkDestination(chain: string, address: string): string | null {
  const f = ADDRESS_FORMATS[chain]
  if (!f) return null
  return f.re.test(address.trim()) ? null : `That doesn’t look like ${f.hint}.`
}

// Final fees for an amount, as the official UI computes them
// (useTransactionFees.tsx): bridge fee = max(minimum, amount × ratio).
export function computeFees(amount: bigint, f: BridgeFeeConfig) {
  const minBridgeFee = BigInt(f.bridgeFee)
  const networkFee = BigInt(f.networkFee)
  const variable = (amount * BigInt(f.feeRatio)) / BigInt(f.feeRatioDivisor)
  const bridgeFee = variable > minBridgeFee ? variable : minBridgeFee
  const minTransfer = minBridgeFee + networkFee + 1n
  return { bridgeFee, networkFee, receive: amount - bridgeFee - networkFee, minTransfer }
}

// R4: a Coll[Coll[Byte]] constant (type 0x1a), item count and lengths as
// VLQ varints.
export function encodeLockR4(items: string[]): string {
  const vlq = (n: number) => {
    const out: number[] = []
    do {
      let b = n & 0x7f
      n >>>= 7
      if (n) b |= 0x80
      out.push(b)
    } while (n)
    return out
  }
  const out: number[] = [0x1a, ...vlq(items.length)]
  for (const item of items) {
    const b = [...new TextEncoder().encode(item)]
    out.push(...vlq(b.length), ...b)
  }
  return out.map((b) => b.toString(16).padStart(2, '0')).join('')
}

// A wallet address (from the wallet itself, so trusted) → the ErgoTree its
// outputs carry. P2PK: 0008cd + the 33-byte key; P2S: the bytes as-is.
// Done here rather than on the server so the visitor's address never
// leaves their browser.
export function addressToErgoTree(address: string): string {
  const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  let n = 0n
  for (const c of address) {
    const i = ALPHABET.indexOf(c)
    if (i < 0) throw new Error('Invalid wallet address')
    n = n * 58n + BigInt(i)
  }
  let hex = n.toString(16)
  if (hex.length % 2) hex = `0${hex}`
  const leadingZeros = address.match(/^1*/)![0].length
  hex = '00'.repeat(leadingZeros) + hex
  const body = hex.slice(2, -8) // drop the prefix byte and the 4-byte checksum
  const type = parseInt(hex.slice(0, 2), 16) & 0x0f
  if (type === 1) return `0008cd${body}`
  if (type === 3) return body
  throw new Error('Unsupported wallet address type')
}

export function walletBalances(boxes: WalletBox[]): Map<string, bigint> {
  const m = new Map<string, bigint>([['erg', 0n]])
  for (const b of boxes) {
    m.set('erg', m.get('erg')! + BigInt(b.value))
    for (const a of b.assets) m.set(a.tokenId, (m.get(a.tokenId) ?? 0n) + BigInt(a.amount))
  }
  return m
}

// The most of an asset that can be bridged: everything, less (for ERG) the
// miner fee and a minimum change box, as the official UI does.
export function maxTransfer(tokenId: string, balance: bigint, cfg: BridgeConfig): bigint {
  if (tokenId !== 'erg') return balance
  const max = balance - BigInt(cfg.txFee) - BigInt(cfg.minBoxValue)
  return max > 0n ? max : 0n
}

export interface LockTxParams {
  config: BridgeConfig
  tokenId: string
  amount: bigint
  toChain: string
  toAddress: string
  bridgeFee: bigint
  networkFee: bigint
  fromAddress: string
  changeErgoTree: string
  utxos: WalletBox[]
  height: number
}

// The unsigned transaction, in the EIP-12 shape a wallet's sign_tx takes.
export function buildLockTx(p: LockTxParams) {
  const minBox = BigInt(p.config.minBoxValue)
  const fee = BigInt(p.config.txFee)
  const isErg = p.tokenId === 'erg'
  const lockValue = isErg ? p.amount : minBox

  // Boxes holding the token first, then the rest, until the lock, the fee
  // and a valid change box are covered.
  const sorted = [...p.utxos].sort((a, b) => {
    const has = (x: WalletBox) => (!isErg && x.assets.some((t) => t.tokenId === p.tokenId) ? 1 : 0)
    return has(b) - has(a) || Number(BigInt(b.value) - BigInt(a.value))
  })
  const inputs: WalletBox[] = []
  let ergIn = 0n
  let tokenIn = 0n
  const tokensIn = new Map<string, bigint>()
  const covered = () => {
    if (!isErg && tokenIn < p.amount) return false
    const changeErg = ergIn - lockValue - fee
    if (changeErg < 0n) return false
    const changeHasTokens = [...tokensIn].some(([id, v]) => v - (id === p.tokenId ? p.amount : 0n) > 0n)
    return changeErg === 0n ? !changeHasTokens : changeErg >= minBox
  }
  for (const box of sorted) {
    if (covered()) break
    inputs.push(box)
    ergIn += BigInt(box.value)
    for (const a of box.assets) {
      tokensIn.set(a.tokenId, (tokensIn.get(a.tokenId) ?? 0n) + BigInt(a.amount))
      if (a.tokenId === p.tokenId) tokenIn += BigInt(a.amount)
    }
  }
  if (!covered()) throw new Error('Not enough funds in this wallet for the amount plus fees.')

  const height = Math.max(p.height, ...inputs.map((b) => b.creationHeight))
  const lockBox = {
    value: lockValue.toString(),
    ergoTree: p.config.lockErgoTree,
    creationHeight: height,
    assets: isErg ? [] : [{ tokenId: p.tokenId, amount: p.amount.toString() }],
    additionalRegisters: {
      R4: encodeLockR4([p.toChain, p.toAddress.trim(), p.networkFee.toString(), p.bridgeFee.toString(), p.fromAddress]),
    },
  }
  const changeTokens = [...tokensIn]
    .map(([tokenId, v]) => ({ tokenId, amount: v - (tokenId === p.tokenId ? p.amount : 0n) }))
    .filter((t) => t.amount > 0n)
    .map((t) => ({ tokenId: t.tokenId, amount: t.amount.toString() }))
  const changeErg = ergIn - lockValue - fee
  const outputs: object[] = [lockBox]
  if (changeErg > 0n) {
    outputs.push({
      value: changeErg.toString(),
      ergoTree: p.changeErgoTree,
      creationHeight: height,
      assets: changeTokens,
      additionalRegisters: {},
    })
  }
  outputs.push({ value: fee.toString(), ergoTree: MINER_FEE_ERGO_TREE, creationHeight: height, assets: [], additionalRegisters: {} })

  return {
    inputs: inputs.map((b) => ({
      boxId: b.boxId,
      transactionId: b.transactionId,
      index: b.index,
      ergoTree: b.ergoTree,
      creationHeight: b.creationHeight,
      value: String(b.value),
      assets: b.assets.map((a) => ({ tokenId: a.tokenId, amount: String(a.amount) })),
      additionalRegisters: b.additionalRegisters,
      extension: {},
    })),
    dataInputs: [],
    outputs,
  }
}
