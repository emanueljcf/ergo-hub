import type { ExplorerTx, ExplorerTxBox } from '../ergo/explorerClient.js'

// Pure, side-effect-free swap-detection logic — deliberately split out of
// swaps.ts, which has module-level `void someLoop()` background jobs that
// start real network/DB activity the instant it's imported (confirmed the
// hard way: importing swaps.ts from a test file made the test process hang
// forever, since it pulled in backfillTrackedTokensLoop's infinite `for
// (;;)` along with it). Nothing in this file does that — it's safe to
// import from anywhere, including tests, with zero side effects.

// The well-known Ergo protocol miner-fee contract — shows up as a small
// output on nearly every transaction and should never be mistaken for a
// trader's wallet.
export const MINER_FEE_ADDRESS =
  '2iHkR7CWvD1R4j1yZg5bkeDRQavjAaVPeTDFGGLZduHyfWMuYpmhHocX8GJoaieTx78FntzJbCBVL6rf96ocJoZdmWBL2fci7NqWgAirppPQmZ7fN9V6z13Ay6brPriBKYqLp1bT2Fk4FkFLCfdPpe'

export interface SwapTrade {
  txId: string
  timestamp: number
  type: 'buy' | 'sell'
  priceErg: number
  amountToken: number
  amountErg: number
  wallet: string
}

export interface ParsedSwap {
  trade: SwapTrade
  poolErgAfter: number
  poolTokenAfter: number
}

export function sumTokenAt(boxes: ExplorerTxBox[], address: string, tokenId: string): { value: number; tokenAmt: number } {
  let value = 0
  let tokenAmt = 0
  for (const b of boxes) {
    if (b.address !== address) continue
    value += b.value
    tokenAmt += b.assets.find((a) => a.tokenId === tokenId)?.amount ?? 0
  }
  return { value, tokenAmt }
}

// A pool box is spent and recreated *within the same transaction*, at the
// same address, holding both ERG and the traded token before and after —
// and, because the AMM contract enforces a singleton, as *exactly one* box
// on each side. That combination — not any fixed, pre-known address — is
// what identifies it: an address appearing on both sides alone isn't
// enough, since an active wallet or bot consolidating its own UTXOs (many
// boxes in, several out, all at its own address) matches that too. Tokens
// with heavy lending/transfer/bot activity outside their AMM pool have too
// much unrelated traffic for "most frequent address in recent history" to
// reliably single out the pool on its own.
//
// Returns every address matching that shape, not just the first — found
// via code review: a single-result version had no fallback if its pick
// turned out wrong. A fee-collector/treasury address that also
// accumulates the traded token as its own singleton self-box (a real
// pattern on Ergo) can match the same shape as the actual pool; with only
// one candidate ever tried, parseSwap either misattributed a trade to the
// wrong address or silently dropped a real trade whenever that wrong
// address happened to come first in transaction order.
export function findPoolLegCandidates(tx: ExplorerTx, tokenId: string): string[] {
  const inBoxes = new Map<string, ExplorerTxBox[]>()
  for (const i of tx.inputs) {
    const boxes = inBoxes.get(i.address) ?? []
    boxes.push(i)
    inBoxes.set(i.address, boxes)
  }
  const outBoxes = new Map<string, ExplorerTxBox[]>()
  for (const o of tx.outputs) {
    const boxes = outBoxes.get(o.address) ?? []
    boxes.push(o)
    outBoxes.set(o.address, boxes)
  }

  const candidates: string[] = []
  for (const [address, ins] of inBoxes) {
    if (ins.length !== 1) continue
    const outs = outBoxes.get(address)
    if (!outs || outs.length !== 1) continue
    const inHasToken = ins[0].assets.some((a) => a.tokenId === tokenId)
    const outHasToken = outs[0].assets.some((a) => a.tokenId === tokenId)
    if (inHasToken && outHasToken) candidates.push(address)
  }
  return candidates
}

// Tries parsing a swap against one specific candidate pool address —
// separated out so parseSwap can try every candidate findPoolLegCandidates
// finds, not just the first. `otherCandidates` are every OTHER
// singleton-shaped address in the same tx — found via a test written for
// the fallback fix above: the wallet lookup below used to only exclude
// the one poolAddress being tried, so a second candidate-shaped address
// (e.g. a fee collector, which is itself excluded as the *pool* by its
// same-direction delta) could still be wrongly picked as the *wallet*
// if its output/input happened to come before the real trader's in the
// tx. None of these candidate addresses is ever a real trader, so all of
// them are excluded from the wallet search, not just the current one.
function tryParseSwapAt(
  tx: ExplorerTx,
  tokenId: string,
  decimals: number,
  poolAddress: string,
  otherCandidates: readonly string[],
): ParsedSwap | null {
  const poolIn = sumTokenAt(tx.inputs, poolAddress, tokenId)
  const poolOut = sumTokenAt(tx.outputs, poolAddress, tokenId)

  const deltaErg = poolOut.value - poolIn.value
  const deltaToken = poolOut.tokenAmt - poolIn.tokenAmt
  if (deltaErg === 0 || deltaToken === 0) return null
  // A real swap always moves ERG and the token in opposite directions —
  // same-direction deltas mean this was some other same-address pattern
  // (e.g. a wallet consolidating change to itself), not an AMM trade.
  if (Math.sign(deltaErg) === Math.sign(deltaToken)) return null

  const type: 'buy' | 'sell' = deltaErg > 0 ? 'buy' : 'sell'
  const amountToken = Math.abs(deltaToken) / 10 ** decimals
  const amountErg = Math.abs(deltaErg) / 1_000_000_000
  const priceErg = amountErg / amountToken

  const isCandidateAddress = (address: string) => address === poolAddress || otherCandidates.includes(address)
  const wallet =
    type === 'buy'
      ? tx.outputs.find((o) => !isCandidateAddress(o.address) && o.assets.some((a) => a.tokenId === tokenId))?.address
      : tx.inputs.find((i) => !isCandidateAddress(i.address) && i.assets.some((a) => a.tokenId === tokenId))?.address

  if (!wallet || wallet === MINER_FEE_ADDRESS) return null

  return {
    trade: { txId: tx.id, timestamp: tx.timestamp, type, priceErg, amountToken, amountErg, wallet },
    poolErgAfter: poolOut.value,
    poolTokenAfter: poolOut.tokenAmt / 10 ** decimals,
  }
}

export function parseSwap(tx: ExplorerTx, tokenId: string, decimals: number): ParsedSwap | null {
  const candidates = findPoolLegCandidates(tx, tokenId)
  for (const poolAddress of candidates) {
    const parsed = tryParseSwapAt(tx, tokenId, decimals, poolAddress, candidates)
    if (parsed) return parsed
  }
  return null
}
