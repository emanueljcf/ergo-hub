// The chat's "proof transaction" for wallets that can't sign a plain
// message (Ledger through Nautilus): one of the visitor's own boxes sent
// back to the same address, our challenge in R4, plus the usual miner fee.
// The wallet signs it and we only check the signature — it is never
// submitted, so nothing moves and no fee is paid (see
// backend/src/chat/verify.ts, verifyProofTx).
import { MINER_FEE_ERGO_TREE, type WalletBox } from './rosenBridge.ts'
import { encodeBytes, MIN_BOX, TX_FEE } from './ergoTx.ts'

export function proofTx(p: { utxos: WalletBox[]; ergoTree: string; nonceHex: string; height: number }) {
  // A box of that address with room for the fee; fewest tokens, then smallest, so the
  // wallet's screen stays short.
  const box = p.utxos
    .filter((b) => b.ergoTree === p.ergoTree && BigInt(b.value) >= TX_FEE + MIN_BOX)
    .sort((a, b) => a.assets.length - b.assets.length || Number(BigInt(a.value) - BigInt(b.value)))[0]
  if (!box) throw new Error('This address needs a box with at least 0.0021 ERG to sign the proof.')
  const height = Math.max(p.height, box.creationHeight)
  return {
    inputs: [
      {
        boxId: box.boxId,
        transactionId: box.transactionId,
        index: box.index,
        ergoTree: box.ergoTree,
        creationHeight: box.creationHeight,
        value: String(box.value),
        assets: box.assets.map((a) => ({ tokenId: a.tokenId, amount: String(a.amount) })),
        additionalRegisters: box.additionalRegisters,
        extension: {},
      },
    ],
    dataInputs: [] as { boxId: string }[],
    outputs: [
      {
        value: (BigInt(box.value) - TX_FEE).toString(),
        ergoTree: box.ergoTree,
        creationHeight: height,
        assets: box.assets.map((a) => ({ tokenId: a.tokenId, amount: String(a.amount) })),
        additionalRegisters: { R4: encodeBytes(p.nonceHex) },
      },
      { value: TX_FEE.toString(), ergoTree: MINER_FEE_ERGO_TREE, creationHeight: height, assets: [], additionalRegisters: {} },
    ],
  }
}
