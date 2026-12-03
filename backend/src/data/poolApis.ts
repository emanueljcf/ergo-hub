// Mining pools that publish their own real-time hashrate via a public
// JSON API — confirmed live, 2026-12-02. This is how miningpoolstats.
// stream actually gets its numbers: it doesn't reverse-engineer anything
// from the chain, it just asks each pool directly, since every major pool
// already knows (and shares) its own total hashrate. Preferred over the
// on-chain block-share estimate in prices/poolHashrate.ts whenever both
// exist for the same pool — this is the real, current number; the other
// is a statistical estimate from a recent sample.
//
// Each pool's JSON shape is different enough (nesting, units) that there's
// no single generic parser — extractHashrateHs handles that per source.
export interface PoolApiSource {
  name: string
  statsUrl: string
  extractHashrateHs: (json: unknown) => number | null
}

function asRecord(json: unknown): Record<string, unknown> | null {
  return json && typeof json === 'object' ? (json as Record<string, unknown>) : null
}

// "2.62 GH/s" -> hashes/sec. K1Pool's multi-coin endpoint reports every
// figure as a pre-formatted display string, not a raw number.
function parseHumanHashrate(raw: unknown): number | null {
  if (typeof raw !== 'string') return null
  const m = raw.trim().match(/^([\d.]+)\s*([kKmMgGtTpP]?)H\/s$/)
  if (!m) return null
  const unitMultiplier: Record<string, number> = { '': 1, k: 1e3, m: 1e6, g: 1e9, t: 1e12, p: 1e15 }
  return parseFloat(m[1]) * (unitMultiplier[m[2].toLowerCase()] ?? 1)
}

export const POOL_API_SOURCES: PoolApiSource[] = [
  {
    name: '2Miners',
    statsUrl: 'https://erg.2miners.com/api/stats',
    extractHashrateHs: (json) => {
      const h = asRecord(json)?.hashrate
      return typeof h === 'number' ? h : null
    },
  },
  {
    name: 'HeroMiners',
    statsUrl: 'https://ergo.herominers.com/api/stats',
    extractHashrateHs: (json) => {
      const pool = asRecord(asRecord(json)?.pool)
      const h = pool?.hashrate
      return typeof h === 'number' ? h : null
    },
  },
  {
    name: 'K1Pool',
    statsUrl: 'https://k1pool.com/api/pools',
    extractHashrateHs: (json) => {
      const data = asRecord(asRecord(json)?.data)
      return parseHumanHashrate(data?.ergpoolHashrate)
    },
  },
  // Lithos is a decentralized, non-custodial on-chain pool (no shared pool
  // wallet, no stratum of its own) — confirmed by reading its contracts
  // directly. It still publishes this figure itself: lithosprotocol.org
  // indexes the chain for every block carrying a Lithos "genesis" and
  // serves the count through a standard MiningCore-shaped API, the same
  // format miningpoolstats reads from every other pool. So it's still a
  // self-reported number, just computed from chain data rather than from
  // live shares — real, but noisier than a share-based pool (block-luck
  // variance over a 24h sample, roughly ±9% at Lithos's current rate).
  {
    name: 'Lithos',
    statsUrl: 'https://lithosprotocol.org/api/pools',
    extractHashrateHs: (json) => {
      const pools = asRecord(json)?.pools
      const pool = Array.isArray(pools) ? asRecord(pools[0]) : null
      const h = asRecord(pool?.poolStats)?.poolHashrate
      return typeof h === 'number' ? h : null
    },
  },
  // Documented at pool.kryptex.com/openapi.yaml (GET /{coin}/api/v1/pool/info) —
  // an earlier look only found an undocumented Nuxt page-data file and missed
  // this proper endpoint.
  {
    name: 'Kryptex',
    statsUrl: 'https://pool.kryptex.com/erg/api/v1/pool/info',
    extractHashrateHs: (json) => {
      const h = asRecord(json)?.hashrate
      return typeof h === 'number' ? h : null
    },
  },
  {
    name: 'WoolyPooly',
    statsUrl: 'https://api.woolypooly.com/api/ergo-1/stats',
    // PPLNS and SOLO are separate payout modes but share one payout key
    // on-chain (data/poolLabels.ts) — summing both here is what matches
    // that address's real combined hashrate instead of just one mode's.
    extractHashrateHs: (json) => {
      const modes = asRecord(json)?.modes
      if (!Array.isArray(modes)) return null
      const total = modes.reduce((sum, mode) => {
        const h = asRecord(asRecord(mode)?.algo_stats)?.default
        const hashrate = asRecord(h)?.hashrate
        return sum + (typeof hashrate === 'number' ? hashrate : 0)
      }, 0)
      return total > 0 ? total : null
    },
  },
  // 2Miners' separate solo-mining pool — its own payout key, not counted
  // in erg.2miners.com's own figure, so it needs its own entry.
  {
    name: '2Miners SOLO',
    statsUrl: 'https://solo-erg.2miners.com/api/stats',
    extractHashrateHs: (json) => {
      const h = asRecord(json)?.hashrate
      return typeof h === 'number' ? h : null
    },
  },
  // HeroMiners' /api/stats reports its solo port separately (pool.
  // soloHashrate, not included in pool.hashrate) — miningpoolstats lists
  // it as its own row too, so it gets one here.
  {
    name: 'HeroMiners SOLO',
    statsUrl: 'https://ergo.herominers.com/api/stats',
    extractHashrateHs: (json) => {
      const h = asRecord(asRecord(json)?.pool)?.soloHashrate
      return typeof h === 'number' ? h : null
    },
  },
  // MoneroOcean is a multi-coin auto-switching pool; ERG is its port 9053
  // (its altBlocksFound/portCoinAlgo key for Ergo). Confirmed 2026-12-03
  // against miningpoolstats' own figure for it (2.31 vs 2.38 GH/s).
  {
    name: 'MoneroOcean',
    statsUrl: 'https://api.moneroocean.stream/pool/stats',
    extractHashrateHs: (json) => {
      const ports = asRecord(asRecord(asRecord(json)?.pool_statistics)?.portHash)
      const h = ports?.['9053']
      return typeof h === 'number' ? h : null
    },
  },
  {
    name: 'CruxPool',
    statsUrl: 'https://cruxpool.com/api/ergo/stats',
    extractHashrateHs: (json) => {
      const h = asRecord(json)?.hashrate
      return typeof h === 'number' ? h : null
    },
  },
]
