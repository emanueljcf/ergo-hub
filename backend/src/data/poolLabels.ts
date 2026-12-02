// Known Ergo mining pool payout addresses — the address every block a
// pool finds gets credited to on-chain (via the block header's own
// powSolutions.pk, see prices/poolHashrate.ts), before that pool
// internally distributes rewards to individual miners however it likes.
//
// There's no protocol-level way to tell which pool mined a block (unlike
// some chains' coinbase-tag conventions) — each entry here was manually
// confirmed by cross-referencing a pool's own publicly reported recent
// block heights against what our own node says actually mined that exact
// height. An address not in this list isn't necessarily a small pool —
// it just hasn't been identified yet (see poolHashrate.ts's "Unknown"
// fallback).
export interface PoolLabel {
  address: string
  name: string
}

export const POOL_LABELS: PoolLabel[] = [
  // Confirmed 2026-12-02 against erg.2miners.com/api/blocks (4/4 recent
  // candidate heights matched this address on our own node).
  { address: '9fQYeMEXvSfmL2iUfsDDJ88SVtuPuvTZiB5aR19nKeCKSACVmgx', name: '2Miners' },
  // Confirmed 2026-12-02 against ergo.herominers.com/api/stats' pool.blocks
  // list (2/2 recent heights matched).
  { address: '9gLHUWsNSjEi957E23ChviPKGnD76DoMuNg5ykjrvrvTBZTo5qv', name: 'HeroMiners' },
]
