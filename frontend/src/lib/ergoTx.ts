// A small EIP-12 transaction assembler for contract interactions signed in
// the visitor's wallet (the NFT marketplace): given the contract boxes a
// transaction must spend and the outputs it must create, it picks wallet
// boxes to cover the rest and returns the unsigned transaction with change
// and miner fee. Everything is plain data; the wallet signs and submits.

import { MINER_FEE_ERGO_TREE, type WalletBox } from './rosenBridge.ts'

export const TX_FEE = 1_100_000n // 0.0011 ERG, the usual Nautilus default
export const MIN_BOX = 1_000_000n // comfortably above Ergo's per-byte minimum for a plain box

export interface OutputSpec {
  value: bigint
  ergoTree: string
  assets?: { tokenId: string; amount: bigint }[]
  registers?: Record<string, string> // R4…R9, serialized hex
}

// ---- Register encoding (serialized Constant hex) ----

function vlq(n: bigint): string {
  const out: number[] = []
  do {
    let b = Number(n & 0x7fn)
    n >>= 7n
    if (n) b |= 0x80
    out.push(b)
  } while (n)
  return out.map((b) => b.toString(16).padStart(2, '0')).join('')
}

export const encodeLong = (v: bigint) => `05${vlq(v >= 0n ? v << 1n : (-v << 1n) - 1n)}`
export const encodeBytes = (hex: string) => `0e${vlq(BigInt(hex.length / 2))}${hex}`
export const encodeGroupElement = (pkHex: string) => `07${pkHex}`

// A P2PK ErgoTree's public key (0008cd + 33 bytes), or null for a contract.
export const pkOfTree = (tree: string) => (/^0008cd[0-9a-f]{66}$/i.test(tree) ? tree.slice(6) : null)

export interface AssembleParams {
  forcedInputs: WalletBox[] // contract boxes this transaction must spend, first, in this order
  outputs: OutputSpec[]
  utxos: WalletBox[] // the wallet's boxes, to cover whatever the forced inputs don't
  changeErgoTree: string
  height: number
  dataInputs?: string[]
}

export function assembleTx(p: AssembleParams) {
  const forcedIds = new Set(p.forcedInputs.map((b) => b.boxId))
  const ergNeeded = p.outputs.reduce((s, o) => s + o.value, 0n) + TX_FEE
  const tokensNeeded = new Map<string, bigint>()
  for (const o of p.outputs) for (const a of o.assets ?? []) tokensNeeded.set(a.tokenId, (tokensNeeded.get(a.tokenId) ?? 0n) + a.amount)

  const inputs = [...p.forcedInputs]
  let ergIn = 0n
  const tokensIn = new Map<string, bigint>()
  const add = (b: WalletBox) => {
    ergIn += BigInt(b.value)
    for (const a of b.assets) tokensIn.set(a.tokenId, (tokensIn.get(a.tokenId) ?? 0n) + BigInt(a.amount))
  }
  p.forcedInputs.forEach(add)

  const changeTokens = () =>
    [...tokensIn].map(([id, v]) => [id, v - (tokensNeeded.get(id) ?? 0n)] as const).filter(([, v]) => v !== 0n)
  const covered = () => {
    for (const [id, need] of tokensNeeded) if ((tokensIn.get(id) ?? 0n) < need) return false
    const change = ergIn - ergNeeded
    if (change < 0n) return false
    const leftover = changeTokens().filter(([, v]) => v > 0n)
    return change === 0n ? leftover.length === 0 : change >= MIN_BOX
  }

  // Boxes holding a needed token first, then the biggest ERG boxes.
  const candidates = p.utxos
    .filter((b) => !forcedIds.has(b.boxId))
    .sort((a, b) => {
      const useful = (x: WalletBox) => (x.assets.some((t) => (tokensNeeded.get(t.tokenId) ?? 0n) > (tokensIn.get(t.tokenId) ?? 0n)) ? 1 : 0)
      return useful(b) - useful(a) || Number(BigInt(b.value) - BigInt(a.value))
    })
  for (const b of candidates) {
    if (covered()) break
    inputs.push(b)
    add(b)
  }
  if (!covered()) throw new Error('Not enough funds in this wallet for this, plus the network fee.')

  const height = Math.max(p.height, ...inputs.map((b) => b.creationHeight))
  const out = (o: OutputSpec) => ({
    value: o.value.toString(),
    ergoTree: o.ergoTree,
    creationHeight: height,
    assets: (o.assets ?? []).map((a) => ({ tokenId: a.tokenId, amount: a.amount.toString() })),
    additionalRegisters: o.registers ?? {},
  })
  const outputs = p.outputs.map(out)
  const changeErg = ergIn - ergNeeded
  if (changeErg > 0n) {
    outputs.push(
      out({
        value: changeErg,
        ergoTree: p.changeErgoTree,
        assets: changeTokens().map(([tokenId, amount]) => ({ tokenId, amount })),
      }),
    )
  }
  outputs.push(out({ value: TX_FEE, ergoTree: MINER_FEE_ERGO_TREE }))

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
    dataInputs: (p.dataInputs ?? []).map((boxId) => ({ boxId })),
    outputs,
  }
}
