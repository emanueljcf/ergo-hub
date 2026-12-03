import type { FastifyInstance } from 'fastify'
import { getAllHolderSnapshots, getCurrentHolderCounts, getBackfillProgress } from '../db/ergBalances.js'
import { getChainTipHeight, getErgHoldersLastCheckedAt } from '../prices/ergHolders.js'
import {
  getPoolRanking,
  getPoolHashrateLastCheckedAt,
  getUnidentifiedPools,
  WINDOW_BLOCKS,
} from '../prices/poolHashrate.js'
import { getPoolApiStats } from '../prices/poolApiStats.js'
import { getNodeStats } from '../prices/nodeStats.js'

export interface PoolHashrateRow {
  name: string | null
  address: string | null
  hashrateHs: number | null
  // "api": the pool's own self-reported figure (real, current — same way
  // miningpoolstats.stream gets its numbers). "onchain": our own estimate
  // from recent block attribution (prices/poolHashrate.ts), used only for
  // a pool with no known public API, or an address we can't identify at
  // all yet ("Unknown").
  source: 'api' | 'onchain'
}

// "Chain Metrics" — real chain-wide statistics that don't belong to any
// one token, the first being ERG holder counts/history (see
// prices/ergHolders.ts for how these are actually computed: a genesis-
// to-now replay, not a live query, since nothing else retains ERG's
// historical balance distribution).
export async function chainMetricsRoutes(app: FastifyInstance) {
  app.get('/erg-holders', async () => {
    const progress = getBackfillProgress()
    // Fetched fresh on every request (not reused from the sync loop's own
    // last-seen tip) so a caller comparing it to lastProcessedHeight gets
    // an honest "caught up as of right now", not a stale one.
    const tip = await getChainTipHeight()
    return {
      // Right now, as of wherever the backfill has actually reached —
      // real, not an estimate, but see backfill.lastProcessedHeight vs
      // backfill.tip below: this figure understates the true current
      // total until those two meet. A consumer showing this as a live
      // "holders now" stat must gate on lastProcessedHeight >= tip first.
      current: getCurrentHolderCounts(),
      // One entry per *completed* UTC day the backfill has passed —
      // today (still in progress) deliberately has no row yet, see
      // ergHolders.ts's processFrom for why.
      history: getAllHolderSnapshots().map((r) => ({
        date: r.date,
        totalHolders: r.total_holders,
        gte100: r.gte_100,
        gte1000: r.gte_1000,
        gte10000: r.gte_10000,
        gte100000: r.gte_100000,
      })),
      backfill: {
        lastProcessedHeight: progress.lastProcessedHeight,
        // Null only if the node itself was unreachable for this request.
        tip,
        // Epoch ms of the last time the sync loop successfully reached
        // the node, regardless of whether there was new work to do — a
        // consumer should treat this as stale (loop/backend likely down,
        // not just "no new blocks yet") past a generous multiple of the
        // ~2min live-poll interval, e.g. 10+ minutes.
        lastCheckedAt: getErgHoldersLastCheckedAt(),
      },
    }
  })

  app.get('/pool-hashrate', async () => {
    const stats = await getNodeStats()
    const networkHashrateHs = stats?.networkHashrateHs ?? null

    const apiStats = await getPoolApiStats()
    const onChain = getPoolRanking(networkHashrateHs, 50)

    // API-reported numbers win whenever a pool has one — only fall back to
    // the on-chain estimate for a named pool with no known API, or an
    // address that isn't identified at all ("Unknown").
    const apiNames = new Set(apiStats.map((s) => s.name))
    const pools: PoolHashrateRow[] = [
      ...apiStats.map((s): PoolHashrateRow => ({ name: s.name, address: null, hashrateHs: s.hashrateHs, source: 'api' })),
      ...onChain
        .filter((p) => p.name == null || !apiNames.has(p.name))
        .map((p): PoolHashrateRow => ({ name: p.name, address: p.address, hashrateHs: p.hashrateHs, source: 'onchain' })),
    ].sort((a, b) => (b.hashrateHs ?? 0) - (a.hashrateHs ?? 0))

    return {
      pools: pools.slice(0, 10),
      networkHashrateHs,
      windowBlocks: WINDOW_BLOCKS,
      lastCheckedAt: getPoolHashrateLastCheckedAt(),
    }
  })

  // Addresses with enough recent blocks to be a real, sustained operation
  // (not luck) but not yet in data/poolLabels.ts or data/poolApis.ts —
  // the manual step the research into this feature concluded isn't worth
  // automating away (new pools are rare, and every aggregator, including
  // miningpoolstats, identifies them by hand). This just makes that step
  // fast: the heights are exactly what's needed to cross-check against a
  // candidate pool's own publicly reported blocks.
  app.get('/pool-hashrate/unidentified', async () => {
    const tip = await getChainTipHeight()
    return { pools: getUnidentifiedPools(tip ?? 0), windowBlocks: WINDOW_BLOCKS }
  })
}
