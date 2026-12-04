// Token locks and vesting (backend/src/nft/contracts/lock.es): the schedule
// math, the lock box's registers, and the transactions that create a lock
// for a token already in the wallet and that claim what has unlocked.
import { assembleTx, encodeBytes, encodeGroupElement, encodeLong, MIN_BOX, type OutputSpec } from './ergoTx.ts'
import type { WalletBox } from './rosenBridge.ts'
import type { Wallet } from './nftMarket.ts'

export const BLOCKS_PER_DAY = 720 // ~2 minutes a block
export const BLOCKS_PER_MONTH = 21_600 // 30 days

export interface LockSchedule {
  beneficiaryPk: string // 33-byte key, hex (P2PK addresses only)
  start: number // height of the first unlock
  period: number // blocks between unlocks, >= 1
  step: bigint // tokens freed at each unlock, > 0
  total: bigint // tokens locked
}

// The contract's own formula: tokens unlocked at `height`.
export function unlockedAt(s: Pick<LockSchedule, 'start' | 'period' | 'step' | 'total'>, height: number): bigint {
  if (height < s.start) return 0n
  const unlocks = BigInt(Math.floor((height - s.start) / s.period)) + 1n
  return unlocks >= (s.total + s.step - 1n) / s.step ? s.total : unlocks * s.step
}

// Height at which everything is free.
export const fullyUnlockedAt = (s: Pick<LockSchedule, 'start' | 'period' | 'step' | 'total'>) =>
  s.start + Number((s.total + s.step - 1n) / s.step - 1n) * s.period

function zigzagVlq(n: number): string {
  let z = n >= 0 ? n * 2 : -n * 2 - 1
  const out: number[] = []
  do {
    let b = z & 0x7f
    z = Math.floor(z / 128)
    if (z) b |= 0x80
    out.push(b)
  } while (z)
  return out.map((b) => b.toString(16).padStart(2, '0')).join('')
}
export const encodeInt = (n: number) => `04${zigzagVlq(n)}`

export function lockRegisters(s: LockSchedule, replacesBoxId?: string): Record<string, string> {
  const regs: Record<string, string> = {
    R4: encodeGroupElement(s.beneficiaryPk),
    R5: encodeInt(s.start),
    R6: encodeInt(s.period),
    R7: encodeLong(s.step),
    R8: encodeLong(s.total),
  }
  if (replacesBoxId) regs.R9 = encodeBytes(replacesBoxId)
  return regs
}

export function validateSchedule(s: LockSchedule): string | null {
  if (!/^0[23][0-9a-f]{64}$/i.test(s.beneficiaryPk)) return 'The beneficiary must be a regular wallet address'
  if (!Number.isInteger(s.start) || s.start < 0 || s.start > 2 ** 31 - 1) return 'Invalid start'
  if (!Number.isInteger(s.period) || s.period < 1 || s.period > 2 ** 31 - 1) return 'Invalid period'
  if (s.total <= 0n) return 'Lock at least one token unit'
  if (s.step <= 0n || s.step > s.total) return 'Each release must be between one unit and the whole amount'
  return null
}

// A lock for tokens already in the wallet (team tokens later, LP tokens for
// a liquidity lock, …).
export function lockExistingTx(p: { wallet: Wallet; lockErgoTree: string; tokenId: string; schedule: LockSchedule }) {
  const out: OutputSpec = {
    value: MIN_BOX,
    ergoTree: p.lockErgoTree,
    assets: [{ tokenId: p.tokenId, amount: p.schedule.total }],
    registers: lockRegisters(p.schedule),
  }
  return assembleTx({ forcedInputs: [], outputs: [out], utxos: p.wallet.utxos, changeErgoTree: p.wallet.changeErgoTree, height: p.wallet.height })
}

export interface LockBox extends WalletBox {
  schedule: LockSchedule
}

// Takes everything unlocked so far into the wallet; the rest is re-locked
// under the same schedule, tagged with the spent box's id.
export function claimTx(p: { wallet: Wallet; lock: LockBox }) {
  const { schedule } = p.lock
  const tokenId = p.lock.assets[0].tokenId
  const held = BigInt(p.lock.assets[0].amount)
  const stillLocked = schedule.total - unlockedAt(schedule, p.wallet.height)
  const keep = stillLocked > 0n ? (stillLocked < held ? stillLocked : held) : 0n
  if (keep === held) throw new Error('Nothing has unlocked yet')
  const outputs: OutputSpec[] = keep > 0n ? [{ value: MIN_BOX, ergoTree: p.lock.ergoTree, assets: [{ tokenId, amount: keep }], registers: lockRegisters(schedule, p.lock.boxId) }] : []
  return assembleTx({ forcedInputs: [p.lock], outputs, utxos: p.wallet.utxos, changeErgoTree: p.wallet.changeErgoTree, height: p.wallet.height })
}
