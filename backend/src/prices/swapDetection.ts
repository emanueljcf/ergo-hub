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
  // Set only for a token/token trade (see findTokenTokenSwapCandidate /
  // swaps.ts's tryParseTokenTokenSwap): the OTHER token this one actually
  // traded against on-chain, before triangulating through its own ERG
  // price to get amountErg/priceErg above. Undefined for a trade observed
  // directly against ERG — lets a future reader (or debugging session)
  // tell a single real observation apart from two chained ones without
  // re-deriving it from the pool address.
  quoteTokenId?: string
}

export interface ParsedSwap {
  trade: SwapTrade
  // Real ERG reserves straight from the pool box this trade was read
  // from — only meaningful when the pool actually holds ERG as one of
  // its two sides. A token/token pool's box.value is storage-fee dust,
  // not liquidity (confirmed: Lithos's own t2t pool contracts document
  // exactly this — "the box value is storage only"), so a token/token
  // trade leaves these undefined rather than reporting a number that
  // looks like a reserve but isn't one. computeRecentSwaps (swaps.ts)
  // picks the newest trade that HAS these for its reserves/TVL figure,
  // skipping any newer token/token trade that doesn't.
  poolErgAfter?: number
  poolTokenAfter?: number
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
//
// Also requires the box to carry exactly 1 or 2 OTHER assets besides the
// traded token — found by investigating real price spikes the user
// noticed (RSN chart showing brief, huge, instantly-reverting price
// jumps CruxFinance's chart didn't have). Traced two distinct false-
// positive shapes to their actual transactions:
//   - A plain wallet holding *only* the traded token, consolidating two
//     of its own UTXOs (one with the token, one pure ERG) and paying a
//     third party — singleton in, singleton out, opposite-direction
//     delta, satisfying the old shape check by coincidence.
//   - A multi-asset treasury/vault box holding ~10 unrelated tokens
//     (confirmed via a real transaction) that happened to also receive
//     more of the traded token than it sent out — passed a first version
//     of this fix that only required "at least one other asset," since
//     "at least one" doesn't rule out a box carrying nine of them.
// A genuine Spectrum pool box, checked directly against a real trade,
// carries exactly its pool identity NFT (amount 1) and a liquidity-token
// reserve (a huge, constant amount) alongside the traded token — 2 other
// assets, never many more. Bounding it at 1–2 catches both false-positive
// shapes above while still matching real pools.
//
// Also excludes plain P2PK (single-sig wallet) addresses outright — a
// THIRD false-positive shape, found chasing the last few remaining RSN
// spikes after the two fixes above: an ordinary personal wallet that
// happens to hold the traded token plus 1-2 other assets can still,
// on rare occasion, show a singleton in/out with an opposite-direction
// delta (e.g. an OTC-style manual trade with someone), satisfying every
// check above by pure coincidence. Confirmed directly on-chain: the
// address behind one such spike decoded to ergoTree `0008cd...`
// (`Right(ConstantNode(SigmaProp(ProveDlog(...))))`) — a bare P2PK
// script, not a contract — while the real pool for that same trading
// pair, checked in the same way, is a ~570-character P2S script address.
// Ergo mainnet P2PK addresses are always exactly 51 base58 characters
// starting with '9'; no real AMM pool address takes that shape, so this
// is a free, parsing-free way to rule wallets out without ever touching
// ErgoTree/sigma-state (which this project can't do — see the module
// header).
function isP2pkAddress(address: string): boolean {
  return address.length === 51 && address.startsWith('9')
}

// minOtherAssets/maxOtherAssets default to the original ERG-pool bound
// (1–2: identity NFT, optionally also an LP/share token) — every existing
// caller (parseSwap) calls this with no third/fourth argument and gets
// byte-for-byte the same candidates as before. A token/token pool box
// carries one more asset than its ERG-pool equivalent (the traded token's
// own counterparty, alongside the same identity/LP pair) — confirmed
// live against a real trade (tx 02240ecbd873e68ff7c0fb526ef681f1b69951963
// 538e463287f4cc75866e428, a LIT-for-RSN swap on a LithosDex pool box
// whose assets were exactly [identity NFT, LIT, RSN, LP-share token]: 3
// "other than LIT" assets). swaps.ts's tryParseTokenTokenSwap calls this
// with (2, 3) for that path, never touching the ERG-path's own default.
export function findPoolLegCandidates(tx: ExplorerTx, tokenId: string, minOtherAssets = 1, maxOtherAssets = 2): string[] {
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
    if (isP2pkAddress(address)) continue
    if (ins.length !== 1) continue
    const outs = outBoxes.get(address)
    if (!outs || outs.length !== 1) continue
    const inHasToken = ins[0].assets.some((a) => a.tokenId === tokenId)
    const outHasToken = outs[0].assets.some((a) => a.tokenId === tokenId)
    if (!inHasToken || !outHasToken) continue
    const inOtherAssetCount = ins[0].assets.filter((a) => a.tokenId !== tokenId).length
    const outOtherAssetCount = outs[0].assets.filter((a) => a.tokenId !== tokenId).length
    const isPoolShaped = (n: number) => n >= minOtherAssets && n <= maxOtherAssets
    if (isPoolShaped(inOtherAssetCount) && isPoolShaped(outOtherAssetCount)) candidates.push(address)
  }
  return candidates
}

// Every asset's total amount at a given address across a set of boxes —
// sumTokenAt generalized from "ERG + one named token" to "every token",
// which the token/token path needs (it doesn't know the counterparty's
// identity ahead of time; sumTokenAt would require already knowing it).
function sumAssetsAt(boxes: ExplorerTxBox[], address: string): Map<string, number> {
  const totals = new Map<string, number>()
  for (const b of boxes) {
    if (b.address !== address) continue
    for (const a of b.assets) totals.set(a.tokenId, (totals.get(a.tokenId) ?? 0) + a.amount)
  }
  return totals
}

export interface TokenTokenSwapCandidate {
  quoteTokenId: string
  type: 'buy' | 'sell'
  rawAmountToken: number
  rawAmountQuote: number
  wallet: string
}

// The token/token counterpart to tryParseSwapAt below: same AMM box-
// diffing idea (a pool box spent and recreated in the same tx, moving two
// of its assets in opposite directions), generalized for a pool with no
// ERG leg at all — found necessary live (see findPoolLegCandidates'
// comment above) when a real LIT trade turned out to be LIT-for-RSN
// directly, invisible to the ERG-only path since the pool's own ERG
// value never changed.
//
// Deliberately stops short of producing a finished SwapTrade: that needs
// the quote token's own decimals and a real ERG price for it at this
// trade's timestamp, neither of which this file has access to (kept
// synchronous/pure, like the rest of this file, and database/network-free
// per the module header) — swaps.ts's tryParseTokenTokenSwap resolves
// both and does the actual triangulation. Raw amounts only, here.
export function findTokenTokenSwapCandidate(
  tx: ExplorerTx,
  tokenId: string,
  poolAddress: string,
  otherCandidates: readonly string[],
): TokenTokenSwapCandidate | null {
  const assetsIn = sumAssetsAt(tx.inputs, poolAddress)
  const assetsOut = sumAssetsAt(tx.outputs, poolAddress)
  const deltaToken = (assetsOut.get(tokenId) ?? 0) - (assetsIn.get(tokenId) ?? 0)
  if (deltaToken === 0) return null

  // The counterparty is whichever OTHER asset this box holds moved by a
  // nonzero amount opposite to the traded token — the pool's own identity
  // NFT and LP/share token, also present, are constant across a swap by
  // construction. Exactly one such asset is expected; more than one means
  // this transaction did something this project doesn't have a real
  // (non-guessed) interpretation for, so it's refused rather than picking
  // one arbitrarily.
  const otherIds = new Set([...assetsIn.keys(), ...assetsOut.keys()].filter((id) => id !== tokenId))
  let quoteTokenId: string | null = null
  let deltaQuote = 0
  for (const id of otherIds) {
    const d = (assetsOut.get(id) ?? 0) - (assetsIn.get(id) ?? 0)
    if (d === 0) continue
    if (Math.sign(d) === Math.sign(deltaToken)) continue
    if (quoteTokenId !== null) return null
    quoteTokenId = id
    deltaQuote = d
  }
  if (quoteTokenId === null) return null

  // Same convention as tryParseSwapAt's ERG-based type: the pool GAINING
  // its quote asset means the trader paid that in and received the
  // traded token out — a 'buy' of tokenId.
  const type: 'buy' | 'sell' = deltaQuote > 0 ? 'buy' : 'sell'

  const isCandidateAddress = (address: string) => address === poolAddress || otherCandidates.includes(address)
  const wallet =
    type === 'buy'
      ? tx.outputs.find((o) => !isCandidateAddress(o.address) && o.assets.some((a) => a.tokenId === tokenId))?.address
      : tx.inputs.find((i) => !isCandidateAddress(i.address) && i.assets.some((a) => a.tokenId === tokenId))?.address

  if (!wallet || wallet === MINER_FEE_ADDRESS) return null

  return { quoteTokenId, type, rawAmountToken: Math.abs(deltaToken), rawAmountQuote: Math.abs(deltaQuote), wallet }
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

// A fourth real false-positive shape, found investigating a wildly wrong
// TVL figure (site-wide total reading $103 BILLION, one token alone
// dwarfing Ergo's entire ~$22M real market cap): SigUSD's "pool reserves"
// briefly read as ~100 billion SigUSD backed by ~784K ERG. That box
// wasn't a Spectrum trading pool at all — it was SigmaUSD's bank/reserve
// contract, holding the un-minted SigUSD supply as ERG collateral, which
// structurally matches findPoolLegCandidates()'s shape checks the same
// way a real AMM pool does (singleton in/out, opposite-direction delta,
// the right number of other assets). Unlike the first three false
// positives, this one still parses a perfectly reasonable per-trade PRICE
// (a mint/redeem moves a small, real delta) — it's specifically the
// box's absolute post-trade BALANCE that's nonsensical to treat as pool
// liquidity, so this check belongs at the reserves/TVL layer, not inside
// parseSwap's per-trade logic.
//
// A genuine AMM pool's own reserve ratio (ergAmount / tokenAmount) is by
// definition close to its last real trade price — that IS the pool's
// price. A reserve reading implying a price orders of magnitude away from
// the token's actual known market price isn't a trading pool's liquidity,
// whatever contract it came from. 10x in either direction comfortably
// covers real staleness/slippage in a genuinely thin pool while rejecting
// shape-alike non-pool contracts like a stablecoin's bank reserve.
export function isPlausiblePoolReserve(ergAmount: number, tokenAmount: number, marketPriceErg: number): boolean {
  if (tokenAmount <= 0 || marketPriceErg <= 0) return false
  const impliedPriceErg = ergAmount / tokenAmount
  return impliedPriceErg > 0 && impliedPriceErg <= marketPriceErg * 10 && impliedPriceErg >= marketPriceErg / 10
}
