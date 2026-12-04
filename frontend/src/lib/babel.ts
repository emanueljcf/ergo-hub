// Babel fee boxes (EIP-31, github.com/ergoplatform/eips eip-0031.md): ERG
// offered to anyone who pays a transaction fee in a given token, at the
// box's price. Uses the EIP's own contract template, so boxes made here are
// the ones wallets that support babel fees (Nautilus) already look for.
import { assembleTx, encodeLong, type OutputSpec } from './ergoTx.ts'
import type { WalletBox } from './rosenBridge.ts'
import type { Wallet } from './nftMarket.ts'

const TEMPLATE_HEAD = '100604000e20'
const TEMPLATE_TAIL =
  '0400040005000500d803d601e30004d602e4c6a70408d603e4c6a7050595e67201d804d604b2a5e4720100d605b2db63087204730000d606db6308a7d60799c1a7c17204d1968302019683050193c27204c2a7938c720501730193e4c672040408720293e4c672040505720393e4c67204060ec5a796830201929c998c7205029591b1720673028cb272067303000273047203720792720773057202'

export const babelErgoTree = (tokenId: string) => `${TEMPLATE_HEAD}${tokenId}${TEMPLATE_TAIL}`

export interface BabelBoxInfo {
  boxId: string
  tokenId: string
  creatorPk: string
  priceNanoPerUnit: string // nanoERG paid per smallest unit of the token
  value: string
  collected: string
  box: WalletBox
}

// R4: the creator's key as a SigmaProp; R5: the price (nanoERG per token unit).
export function babelRegisters(creatorPk: string, priceNanoPerUnit: bigint): Record<string, string> {
  return { R4: `08cd${creatorPk}`, R5: encodeLong(priceNanoPerUnit) }
}

export function createBabelTx(p: { wallet: Wallet; tokenId: string; nanoErg: bigint; priceNanoPerUnit: bigint }) {
  if (p.priceNanoPerUnit <= 0n) throw new Error('Set a price')
  const out: OutputSpec = { value: p.nanoErg, ergoTree: babelErgoTree(p.tokenId), registers: babelRegisters(p.wallet.pk, p.priceNanoPerUnit) }
  return assembleTx({ forcedInputs: [], outputs: [out], utxos: p.wallet.utxos, changeErgoTree: p.wallet.changeErgoTree, height: p.wallet.height })
}

// The creator takes the box back: its ERG and every token it has collected.
export function withdrawBabelTx(p: { wallet: Wallet; box: WalletBox }) {
  return assembleTx({ forcedInputs: [p.box], outputs: [], utxos: p.wallet.utxos, changeErgoTree: p.wallet.changeErgoTree, height: p.wallet.height })
}
