import type { FastifyInstance } from 'fastify'
import { getAllHolderSnapshots, getCurrentHolderCounts, getBackfillProgress } from '../db/ergBalances.js'
import { getChainTipHeight, getErgHoldersLastCheckedAt } from '../prices/ergHolders.js'
import {
  getPoolRanking,
  getPoolHashrateLastCheckedAt,
  getPoolHashrateTipHeight,
  getUnidentifiedPools,
  WINDOW_BLOCKS,
} from '../prices/poolHashrate.js'
import { getPoolApiStats } from '../prices/poolApiStats.js'
import { getNodeStats } from '../prices/nodeStats.js'
import { memoizeWithTtl } from '../util/memoize.js'
import { dayKey, getActivityDays, getMetricProgress, getNetworkDays } from '../db/chainDaily.js'
import { getConcentrationHistory, getP2pkTotals, getTierDistribution } from '../db/ergBalances.js'
import { getDexVolume } from '../prices/dexVolume.js'
import { getBankBoxesForTx, getSigmaUsd } from '../prices/sigmausd.js'
import { getBridgeConfig, getBridgeFees, getRosenMetrics } from '../prices/rosen.js'
import { headersInRange, nodeHeights } from '../ergo/nodeBlocks.js'
import {
  NANOERG,
  MAX_SUPPLY,
  REEMISSION_END_HEIGHT,
  REEMISSION_START_HEIGHT,
  REEMISSION_TOTAL,
  TARGET_BLOCK_TIME_SECONDS,
  circulatingAtHeight,
  emissionAtHeight,
  emittedAtHeight,
  minerRewardAtHeight,
  nextEmissionReductionHeight,
  reemissionBalanceAtHeight,
  reemissionChargeAtHeight,
} from '../chain/emission.js'

const DAY_MS = 86_400_000

// Completed UTC days only: today's row is still filling in.
function completedDays<T extends { date: string }>(rows: T[]): T[] {
  const today = dayKey(Date.now())
  return rows.filter((r) => r.date < today)
}

// Realized average block time over the last 30 completed days, for ETAs.
// Falls back to the protocol target before the network history exists.
function recentBlockTimeSec(): number {
  const days = completedDays(getNetworkDays()).slice(-30)
  const blocks = days.reduce((s, d) => s + d.blocks, 0)
  return blocks > 0 ? (days.length * 86_400) / blocks : TARGET_BLOCK_TIME_SECONDS
}

async function tipHeight(): Promise<number | null> {
  return (await nodeHeights())?.headersHeight || null
}

const getNetwork = memoizeWithTtl(async () => {
  const days = completedDays(getNetworkDays())
    .filter((d) => d.blocks > 1)
    .map((d) => {
      const blockTimeSec = (d.last_ts - d.first_ts) / 1000 / (d.blocks - 1)
      const difficulty = d.difficulty_sum / d.blocks
      return {
        date: d.date,
        blocks: d.blocks,
        blockTimeSec,
        difficulty,
        // Realized: work done ÷ time taken, not difficulty ÷ the 120s target.
        hashrateHs: difficulty / blockTimeSec,
      }
    })

  // The last 24h, straight from the node's newest headers.
  let last24h: { blocks: number; blockTimeSec: number | null; difficulty: number | null; height: number } | null = null
  const heights = await nodeHeights()
  if (heights && heights.headersHeight > 1_000) {
    const tip = heights.headersHeight
    const recent = await headersInRange(tip - 999, tip)
    if (recent) {
      const since = Date.now() - DAY_MS
      const inDay = recent.filter((h) => h.timestamp >= since)
      const last = recent[recent.length - 1]
      last24h = {
        height: tip,
        blocks: inDay.length,
        blockTimeSec: inDay.length > 1 ? (last.timestamp - inDay[0].timestamp) / 1000 / (inDay.length - 1) : null,
        difficulty: last.difficulty,
      }
    }
  }
  const stats = await getNodeStats().catch(() => null)
  const height = last24h?.height ?? null
  return {
    days,
    current: {
      height,
      difficulty: last24h?.difficulty ?? null,
      // Same difficulty-implied figure as the Mining Pools tab, so they agree.
      hashrateHs: stats?.networkHashrateHs ?? null,
      blocks24h: last24h?.blocks ?? null,
      blockTime24hSec: last24h?.blockTimeSec ?? null,
      minerRewardErg: height != null ? minerRewardAtHeight(height) : null,
      emissionErg: height != null ? emissionAtHeight(height) : null,
    },
    progress: { height: getMetricProgress('network'), tip: heights?.headersHeight ?? null },
  }
}, 60_000)

const getSupply = memoizeWithTtl(async () => {
  const tip = await tipHeight()
  const blockTime = recentBlockTimeSec()
  const now = Date.now()
  const etaMs = (h: number | null) => (h != null && tip != null ? now + (h - tip) * blockTime * 1000 : null)

  // Past: the chain's real height at the end of every 7th day (and the
  // last one). Weekly like the projection: the chart spaces points evenly,
  // so daily history next to a weekly projection squeezed 18 years of
  // future into a sliver.
  const days = completedDays(getNetworkDays())
  const history = days
    .filter((_, i) => (days.length - 1 - i) % 7 === 0)
    .map((d) => ({
      date: d.date,
      emitted: emittedAtHeight(d.last_height),
      circulating: circulatingAtHeight(d.last_height),
    }))

  // Future: weekly points from today until reemission runs out, at the
  // recent realized block time.
  const projection: { date: string; emitted: number; circulating: number }[] = []
  if (tip != null) {
    const blocksPerWeek = Math.round((7 * 86_400) / blockTime)
    for (let h = tip, t = now; h <= REEMISSION_END_HEIGHT + blocksPerWeek; h += blocksPerWeek, t += 7 * DAY_MS) {
      projection.push({ date: dayKey(t), emitted: emittedAtHeight(h), circulating: circulatingAtHeight(h) })
    }
  }

  const reduction = tip != null ? nextEmissionReductionHeight(tip) : null
  const totals = getP2pkTotals()
  const holdersCaughtUp = tip != null && tip - getBackfillProgress().lastProcessedHeight <= 20
  const circulating = tip != null ? circulatingAtHeight(tip) : null
  const walletsErg = holdersCaughtUp ? totals.totalNano / NANOERG : null

  return {
    height: tip,
    blockTimeSec: blockTime,
    maxSupply: MAX_SUPPLY,
    emitted: tip != null ? emittedAtHeight(tip) : null,
    circulating,
    reemissionLocked: tip != null ? reemissionBalanceAtHeight(tip) : null,
    emissionPerBlock: tip != null ? emissionAtHeight(tip) : null,
    reemissionChargePerBlock: tip != null ? reemissionChargeAtHeight(tip) : null,
    minerRewardPerBlock: tip != null ? minerRewardAtHeight(tip) : null,
    nextReduction:
      reduction != null
        ? { height: reduction, etaMs: etaMs(reduction), emissionAfter: emissionAtHeight(reduction) }
        : null,
    emissionEnd: { height: REEMISSION_START_HEIGHT, etaMs: etaMs(REEMISSION_START_HEIGHT) },
    reemission: { total: REEMISSION_TOTAL, endHeight: REEMISSION_END_HEIGHT, endEtaMs: etaMs(REEMISSION_END_HEIGHT) },
    // Where the circulating supply sits. Wallets is the sum of every P2PK
    // balance from the genesis replay, so it's null until that replay is
    // at the tip; contracts is everything else that's circulating (DEX
    // pools, bridges, SigmaUSD, the treasury, other dApps).
    holdings:
      walletsErg != null && circulating != null ? { walletsErg, contractsErg: Math.max(0, circulating - walletsErg) } : null,
    holdingsHistory: getConcentrationHistory().map((r) => {
      const c = circulatingAtHeight(r.height)
      const w = r.p2pk_total_nano / NANOERG
      return { date: r.date, walletsErg: w, contractsErg: Math.max(0, c - w) }
    }),
    history,
    projection,
  }
}, 60_000)

const getDistribution = memoizeWithTtl(async () => {
  const tip = await tipHeight()
  const caughtUp = tip != null && tip - getBackfillProgress().lastProcessedHeight <= 20
  const totals = getP2pkTotals()
  return {
    caughtUp,
    tiers: getTierDistribution().map((t) => ({ minErg: t.minErg, wallets: t.wallets, erg: t.ergNano / NANOERG })),
    walletsErg: totals.totalNano / NANOERG,
    top10Erg: totals.top10Nano / NANOERG,
    top100Erg: totals.top100Nano / NANOERG,
    concentration: getConcentrationHistory().map((r) => ({
      date: r.date,
      top10Pct: r.p2pk_total_nano > 0 ? (r.top10_nano / r.p2pk_total_nano) * 100 : null,
      top100Pct: r.p2pk_total_nano > 0 ? (r.top100_nano / r.p2pk_total_nano) * 100 : null,
    })),
  }
}, 5 * 60_000)

const getActivity = memoizeWithTtl(async () => {
  const heights = await nodeHeights()
  return {
    days: completedDays(
      getActivityDays().map((d) => ({
        date: d.date,
        blocks: d.blocks,
        txs: d.txs,
        feesErg: d.fees_nano / NANOERG,
        activeAddresses: d.active_addresses,
      })),
    ),
    progress: {
      height: getMetricProgress('activity'),
      nodeFullHeight: heights?.fullHeight ?? null,
      tip: heights?.headersHeight ?? null,
    },
  }
}, 60_000)

const getDex = async () => {
  const dex = await getDexVolume()
  return { ...dex, days: completedDays(dex.days) }
}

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
    const onChain = getPoolRanking(Number.MAX_SAFE_INTEGER)

    // API-reported numbers win whenever a pool has one — only fall back to
    // the on-chain estimate for a named pool with no known API. Unnamed
    // addresses are not ranked as if they were pools: miningpoolstats (the
    // reference this panel is meant to match) lists pools only, and an
    // unidentified address is usually a solo miner or private farm.
    const apiNames = new Set(apiStats.map((s) => s.name))
    const pools: PoolHashrateRow[] = [
      ...apiStats
        .filter((s) => s.hashrateHs > 0)
        .map((s): PoolHashrateRow => ({ name: s.name, address: null, hashrateHs: s.hashrateHs, source: 'api' })),
      ...onChain
        .filter((p) => p.name != null && !apiNames.has(p.name))
        .map((p): PoolHashrateRow => ({ name: p.name, address: p.address, hashrateHs: p.hashrateHs, source: 'onchain' })),
    ].sort((a, b) => (b.hashrateHs ?? 0) - (a.hashrateHs ?? 0))

    // Network minus every listed pool — NOT the sum of unnamed on-chain
    // addresses: Lithos is non-custodial, so each of its miners finds
    // blocks under their own key, and those blocks would be counted once
    // in Lithos' own figure and again as "unidentified" addresses. Noisy
    // (pool figures are live, network is difficulty-implied), so clamped.
    const listedHs = pools.reduce((s, p) => s + (p.hashrateHs ?? 0), 0)
    return {
      pools: pools.slice(0, 20),
      otherHashrateHs: networkHashrateHs != null ? Math.max(0, networkHashrateHs - listedHs) : null,
      networkHashrateHs,
      windowBlocks: WINDOW_BLOCKS,
      tipHeight: getPoolHashrateTipHeight(),
      lastCheckedAt: getPoolHashrateLastCheckedAt(),
    }
  })

  app.get('/network', () => getNetwork())
  app.get('/supply', () => getSupply())
  app.get('/distribution', () => getDistribution())
  app.get('/activity', () => getActivity())
  app.get('/dex', () => getDex())
  app.get('/rosen', async (_req, reply) => {
    try {
      return await getRosenMetrics()
    } catch {
      // Only right after a restart, before the first price snapshot.
      return reply.code(503).send({ error: 'Still loading prices, try again shortly' })
    }
  })
  app.get('/rosen/bridge-config', () => getBridgeConfig())
  app.get('/rosen/fees', async (req, reply) => {
    const { tokenId, toChain } = req.query as { tokenId?: string; toChain?: string }
    if (!tokenId || !(tokenId === 'erg' || /^[0-9a-f]{64}$/.test(tokenId)) || !toChain || !/^[a-z-]{2,30}$/.test(toChain)) {
      return reply.code(400).send({ error: 'tokenId (64 hex chars or "erg") and toChain are required' })
    }
    try {
      return await getBridgeFees(tokenId, toChain)
    } catch (err) {
      return reply.code(422).send({ error: err instanceof Error ? err.message : 'Fees unavailable' })
    }
  })
  app.get('/sigmausd/boxes', async (req, reply) => {
    reply.header('cache-control', 'no-store')
    try {
      return await getBankBoxesForTx()
    } catch (err) {
      req.log.warn({ err }, 'sigmausd boxes lookup failed')
      return reply.code(503).send({ error: 'Couldn’t read the SigmaUSD bank right now' })
    }
  })
  app.get('/sigmausd', async () => {
    const s = await getSigmaUsd()
    return { ...s, days: completedDays(s.days) }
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
