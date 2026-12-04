// Airdrops (Create → Airdrop): a token, or ERG, sent to many addresses in
// batches of up to BATCH outputs per transaction. The wallet signs each
// batch; the next batch spends the previous one's change straight away,
// so there's no waiting for confirmations in between. No Ergo Hub fee.
import { assembleTx, MIN_BOX, TX_FEE, type OutputSpec } from './ergoTx.ts'
import type { WalletBox } from './rosenBridge.ts'
import type { Wallet } from './nftMarket.ts'

export const BATCH = 150

export interface Recipient {
  address: string
  ergoTree: string
  amount: bigint // token units, or nanoERG when airdropping ERG
}

// Splits `total` across holders in proportion to their balances (floor),
// dropping anyone whose share rounds to zero.
export function proportional(holders: { address: string; ergoTree: string; balance: bigint }[], total: bigint): Recipient[] {
  const sum = holders.reduce((t, h) => t + h.balance, 0n)
  if (sum === 0n) return []
  return holders.map((h) => ({ address: h.address, ergoTree: h.ergoTree, amount: (total * h.balance) / sum })).filter((r) => r.amount > 0n)
}

export function batches<T>(list: T[], size = BATCH): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

// ERG needed for the whole airdrop, beyond the tokens themselves.
export function airdropCost(count: number, tokenId: string | null, totalErgSent = 0n): bigint {
  const boxes = tokenId ? BigInt(count) * MIN_BOX : 0n
  return boxes + totalErgSent + BigInt(Math.ceil(count / BATCH)) * TX_FEE
}

export function airdropBatchTx(p: { wallet: Wallet; utxos: WalletBox[]; tokenId: string | null; recipients: Recipient[] }) {
  const outputs: OutputSpec[] = p.recipients.map((r) =>
    p.tokenId
      ? { value: MIN_BOX, ergoTree: r.ergoTree, assets: [{ tokenId: p.tokenId, amount: r.amount }] }
      : { value: r.amount, ergoTree: r.ergoTree },
  )
  return assembleTx({ forcedInputs: [], outputs, utxos: p.utxos, changeErgoTree: p.wallet.changeErgoTree, height: p.wallet.height })
}

// The boxes a signed batch left in the wallet (its change), for the next batch.
export function changeOf(signed: { id: string; outputs: (Omit<WalletBox, 'transactionId' | 'index'> & { boxId: string })[] }, changeErgoTree: string, untouched: WalletBox[]): WalletBox[] {
  const change = signed.outputs
    .map((o, index) => ({ ...o, transactionId: signed.id, index }) as WalletBox)
    .filter((o) => o.ergoTree === changeErgoTree)
  return [...change, ...untouched]
}
