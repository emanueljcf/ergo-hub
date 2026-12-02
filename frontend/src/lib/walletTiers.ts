export interface WalletTier {
  name: string
  emoji: string
  minErg: number
}

// Thresholds are deliberately round ERG amounts, not supply percentiles —
// easy to reason about and stable even as circulating supply drifts.
// Ordered ascending; getWalletTier walks down from the top so the last
// one whose minErg the balance clears wins.
const TIERS: WalletTier[] = [
  { name: 'Shrimp', emoji: '🦐', minErg: 0 },
  { name: 'Crab', emoji: '🦀', minErg: 100 },
  { name: 'Fish', emoji: '🐟', minErg: 1_000 },
  { name: 'Dolphin', emoji: '🐬', minErg: 10_000 },
  { name: 'Shark', emoji: '🦈', minErg: 50_000 },
  { name: 'Whale', emoji: '🐳', minErg: 200_000 },
]

export function getWalletTier(balanceErg: number): WalletTier {
  let tier = TIERS[0]
  for (const t of TIERS) {
    if (balanceErg >= t.minErg) tier = t
  }
  return tier
}
