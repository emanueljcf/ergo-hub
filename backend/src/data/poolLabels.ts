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
  // HeroMiners' second payout key, used by its eu-fi/eu-es/eu-ru servers.
  // Confirmed 2026-12-03: HeroMiners' own block list (api/stats +
  // api/get_blocks?height=N) reports this exact key as the miner of 8/8
  // checked heights (1929271, 1929437, 1929493, 1929668, 1929686,
  // 1929735, 1929797, 1929938), block hashes matching our node. Its
  // "prop" blocks already count toward HeroMiners' self-reported API
  // hashrate, so sharing the name keeps it from being double-counted.
  { address: '9giun3ba4ZnPvxYdXpk89XvwWkmWqJNQpGxgTRz932PajDPjE2z', name: 'HeroMiners' },
  // Confirmed 2026-12-03 against api.woolypooly.com/api/ergo-1/blocks —
  // 20/20 recent heights (PPLNS and SOLO modes share this one key) matched
  // this address on our own node, block hashes included.
  { address: '9eZ8u92tKiXZrojwjsHcdkPgQEDhpRSfcUZ2LnGrBe7qtyeUNJ8', name: 'WoolyPooly' },
  // 2Miners' separate solo pool (solo-erg.2miners.com), not part of the
  // main erg.2miners.com figure, so it gets its own name instead of
  // '2Miners'. Confirmed 2026-12-03 against solo-erg.2miners.com/api/blocks
  // (8/8 recent heights, block hashes matching our node).
  { address: '9fbZfAeTPGsrb6KYgAzq7uLA8U9JfgH5qutSWStJcbKdVy3v7Dr', name: '2Miners SOLO' },
  // Confirmed 2026-12-03 against k1pool.com/api/blocks/erg (7/7 recent
  // heights, block hashes matching our node).
  { address: '9gqURqNpyUdNXBDH6t9p8cYrhQvzz8UEPsyoPyZNhTi8J2QB4Le', name: 'K1Pool' },
  // Kryptex has no public pool-wide blocks list, so this was confirmed
  // through its payout records instead. On 2026-12-03, 8 distinct payout
  // txids that pool.kryptex.com/erg/api/v1/miner/payouts/{address} reports
  // to two of its miners each spend this key's own block-reward boxes,
  // which only this key's holder can sign for.
  // Replaces an earlier, circumstantial Kryptex label on
  // 9gt6gUHYWFS9u448GyP5eqvCTk3eRHcdcC4JcReJxKFmviztSEV. None of those
  // Kryptex payouts touch that address. Its block rewards are swept in
  // bulk to one wallet, not paid out to miners. Its "fan-out" transactions
  // turned out to be third-party batch txs (DeFi tokens, not mining
  // payouts) where it's only an output. Still unidentified, likely a
  // private/solo operation.
  { address: '9gsbKAia1ARpA2zyotMzrWnJvmfuqcPemue5pfbm87Mnt5h1Tmm', name: 'Kryptex' },
  // CruxPool has no public pool-wide blocks list either. Confirmed
  // 2026-12-03 the same way as Kryptex: all 6 payout txids that
  // cruxpool.com/api/ergo/miner/{address}/payments reports for one of its
  // miners spend this key's block-reward boxes. Two other ~1 ERG
  // recipients of this key's payouts are also live CruxPool miners.
  { address: '9h63FtUFfabZgkcnuQEKgMQtLggmL28NwGkTECRpNu1ruWTwpCZ', name: 'CruxPool' },
]
