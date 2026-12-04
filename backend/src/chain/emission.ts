// Ergo's monetary policy, from the protocol's own rules: EmissionRules and
// ReemissionRules in the reference node, with mainnet settings. Pure and
// deterministic, so the whole schedule (past and future) comes from block
// height alone, with no chain data needed.
//
// Cross-checked on 2026-12-04 against the chain at height 1,930,579:
// - the block reward was 9 ERG, as emissionAtHeight gives;
// - emitted minus the reemission contract (83.59M ERG) matched the
//   circulating supply implied by CoinGecko's market cap and price (~83.8M).
// The emission contract held 948 ERG (0.001%) more than this schedule says
// should remain. That is too small to matter at the precision shown.

export const NANOERG = 1_000_000_000

const FIXED_RATE_PERIOD = 525_600 // first ~2 years at a fixed rate
const EPOCH_LENGTH = 64_800 // ~3 months per reduction step after that
const FIXED_RATE = 75 // ERG per block
const ONE_EPOCH_REDUCTION = 3 // ERG less per block, each epoch
const FOUNDERS_INITIAL_REWARD = 7.5 // ERG per block, part of the 75

// EIP-27 (activated at this height): part of each block reward is locked
// into a reemission contract. Once regular emission ends, that contract
// pays miners 3 ERG per block until it runs dry.
export const REEMISSION_ACTIVATION_HEIGHT = 777_217
export const REEMISSION_START_HEIGHT = 2_080_800
const REEMISSION_BASIC_CHARGE = 12 // ERG per block while the reward is at least 15
export const REEMISSION_PAYOUT_PER_BLOCK = 3 // ERG per block once regular emission is over

export const TARGET_BLOCK_TIME_SECONDS = 120

function epochOf(height: number): number {
  return 1 + Math.floor((height - FIXED_RATE_PERIOD) / EPOCH_LENGTH)
}

// The total new ERG created at this height, founders' share included.
export function emissionAtHeight(height: number): number {
  if (height < 1) return 0
  if (height < FIXED_RATE_PERIOD) return FIXED_RATE
  return Math.max(FIXED_RATE - ONE_EPOCH_REDUCTION * epochOf(height), 0)
}

// The Ergo Foundation's share, released per block over the first ~2.5 years.
export function foundersRewardAtHeight(height: number): number {
  if (height < 1) return 0
  if (height < FIXED_RATE_PERIOD) return FOUNDERS_INITIAL_REWARD
  return Math.max(FOUNDERS_INITIAL_REWARD - ONE_EPOCH_REDUCTION * epochOf(height), 0)
}

// How much of this height's reward is locked into the reemission contract.
export function reemissionChargeAtHeight(height: number): number {
  if (height < REEMISSION_ACTIVATION_HEIGHT) return 0
  const emission = emissionAtHeight(height)
  if (emission >= REEMISSION_BASIC_CHARGE + 3) return REEMISSION_BASIC_CHARGE
  if (emission > 3) return emission - 3
  return 0
}

// What the miner actually keeps per block from the protocol, before fees:
// emission minus the founders' share and the reemission charge, plus the
// reemission payout once regular emission is over (while funds last).
export function minerRewardAtHeight(height: number): number {
  const fromEmission = emissionAtHeight(height) - foundersRewardAtHeight(height) - reemissionChargeAtHeight(height)
  const fromReemission =
    height >= REEMISSION_START_HEIGHT && height < REEMISSION_END_HEIGHT ? REEMISSION_PAYOUT_PER_BLOCK : 0
  return fromEmission + fromReemission
}

// Every height where emission, the founders' share or the reemission charge
// can change. Between two consecutive ones, all three are constant, and
// from REEMISSION_START_HEIGHT on, emission and the charge are both 0.
const SEGMENT_STARTS: number[] = (() => {
  const starts = [1, FIXED_RATE_PERIOD, REEMISSION_ACTIVATION_HEIGHT]
  for (let h = FIXED_RATE_PERIOD + EPOCH_LENGTH; h <= REEMISSION_START_HEIGHT; h += EPOCH_LENGTH) starts.push(h)
  return [...new Set(starts)].sort((a, b) => a - b)
})()

// Sum of f (emission, founders or charge) over heights 1..height, one
// multiplication per constant segment, so it's cheap for any height.
function cumulative(height: number, f: (h: number) => number): number {
  const last = Math.min(height, REEMISSION_START_HEIGHT - 1)
  let total = 0
  for (let i = 0; i < SEGMENT_STARTS.length; i++) {
    const start = SEGMENT_STARTS[i]
    if (start > last) break
    const end = Math.min(last, (SEGMENT_STARTS[i + 1] ?? Infinity) - 1)
    total += f(start) * (end - start + 1)
  }
  return total
}

// Total new ERG created by the end of this height.
export function emittedAtHeight(height: number): number {
  return cumulative(height, emissionAtHeight)
}

export const MAX_SUPPLY = emittedAtHeight(REEMISSION_START_HEIGHT) // 97,739,925 ERG

// Everything ever charged into the reemission contract.
export const REEMISSION_TOTAL = cumulative(REEMISSION_START_HEIGHT - 1, reemissionChargeAtHeight)

// The height after the last 3-ERG reemission payout.
export const REEMISSION_END_HEIGHT =
  REEMISSION_START_HEIGHT + Math.ceil(REEMISSION_TOTAL / REEMISSION_PAYOUT_PER_BLOCK)

// Reemission contract balance by the end of this height: charged in, minus
// what it has paid out so far.
export function reemissionBalanceAtHeight(height: number): number {
  const charged = cumulative(Math.min(height, REEMISSION_START_HEIGHT - 1), reemissionChargeAtHeight)
  const paidBlocks = Math.max(0, Math.min(height, REEMISSION_END_HEIGHT - 1) - REEMISSION_START_HEIGHT + 1)
  return Math.max(0, charged - paidBlocks * REEMISSION_PAYOUT_PER_BLOCK)
}

// Freely circulating: emitted, minus what's locked in the reemission
// contract (which only re-enters circulation as miner payouts later).
export function circulatingAtHeight(height: number): number {
  return emittedAtHeight(height) - reemissionBalanceAtHeight(height)
}

// The next height at which emission per block drops, or null once it's over.
// Not the miner's reward: since EIP-27 that stays at 3 ERG through every
// remaining step (the reemission charge absorbs each reduction), then
// reemission keeps paying 3 ERG until REEMISSION_END_HEIGHT.
export function nextEmissionReductionHeight(height: number): number | null {
  if (height >= REEMISSION_START_HEIGHT - 1) return null
  return height < FIXED_RATE_PERIOD ? FIXED_RATE_PERIOD : FIXED_RATE_PERIOD + epochOf(height) * EPOCH_LENGTH
}
