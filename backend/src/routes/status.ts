import type { FastifyInstance } from 'fastify'
import { getNodeHealth, type NodeState } from '../ergo/nodeHealth.js'
import { getPricesBuiltAt } from './prices.js'
import { getPoolHashrateLastCheckedAt } from '../prices/poolHashrate.js'
import { getErgHoldersLastCheckedAt } from '../prices/ergHolders.js'
import { getBackfillProgress } from '../db/ergBalances.js'

// Public health summary behind the status dot in the site's header and the
// /status page — so a visitor can tell a broken site from a slow one and
// report it, and the operator notices a stuck node without checking the
// machine. Only chain heights and job ages; nothing about the host.

type JobState = 'ok' | 'stale' | 'waiting'

interface Job {
  key: string
  label: string
  state: JobState
  detail: string
  lastRunAt: number | null
}

// Each job's own cadence × a generous margin.
const PRICES_STALE_MS = 3 * 60_000 // refreshes every 15s
const POOLS_STALE_MS = 10 * 60_000 // every 60s
const HOLDERS_STALE_MS = 15 * 60_000 // every 2min

const startedAt = Date.now()

function ageJob(key: string, label: string, lastRunAt: number | null, staleMs: number, now: number): Job {
  if (lastRunAt == null) {
    return now - startedAt < staleMs
      ? { key, label, state: 'waiting', detail: 'Starting up', lastRunAt }
      : { key, label, state: 'stale', detail: 'Has not completed a run yet', lastRunAt }
  }
  const stale = now - lastRunAt > staleMs
  return { key, label, state: stale ? 'stale' : 'ok', detail: stale ? 'Not updating' : 'Updating normally', lastRunAt }
}

const NODE_LABEL: Record<NodeState, string> = {
  ok: 'In sync',
  indexing: 'Indexing',
  syncing: 'Syncing',
  stalled: 'Stalled',
  down: 'Offline',
}

export async function statusRoutes(app: FastifyInstance) {
  const reportUrl = process.env.STATUS_REPORT_URL || null

  app.get('/', async (_req, reply) => {
    const now = Date.now()
    const node = await getNodeHealth()
    const nodeUsable = node.state === 'ok'

    const holdersHeight = getBackfillProgress().lastProcessedHeight
    // ERG holders reads only from our own node (nothing public serves the
    // full box history it replays), so it pauses while the node isn't usable.
    let holders: Job
    if (!nodeUsable) {
      holders = { key: 'holders', label: 'ERG holder stats', state: 'waiting', detail: 'Paused until the node is back in sync', lastRunAt: getErgHoldersLastCheckedAt() }
    } else {
      holders = ageJob('holders', 'ERG holder stats', getErgHoldersLastCheckedAt(), HOLDERS_STALE_MS, now)
      const lag = node.networkHeight != null ? node.networkHeight - holdersHeight : 0
      if (holders.state === 'ok' && lag > 10) holders.detail = `Catching up — ${lag.toLocaleString('en-US')} blocks behind`
    }

    const jobs: Job[] = [
      ageJob('prices', 'Prices & market data', getPricesBuiltAt(), PRICES_STALE_MS, now),
      ageJob('pools', 'Mining pool hashrate', getPoolHashrateLastCheckedAt(), POOLS_STALE_MS, now),
      holders,
    ]

    const overall = nodeUsable && jobs.every((j) => j.state !== 'stale') ? 'ok' : 'degraded'
    reply.header('cache-control', 'no-store')
    return {
      overall,
      checkedAt: now,
      backend: { startedAt },
      node: {
        state: node.state,
        label: NODE_LABEL[node.state],
        reason: node.reason,
        // Where the site's chain data comes from right now.
        dataSource: nodeUsable ? 'node' : 'explorer',
        fullHeight: node.fullHeight,
        headersHeight: node.headersHeight,
        indexedHeight: node.indexedHeight,
        networkHeight: node.networkHeight,
        explorerHeight: node.explorerHeight,
        peersCount: node.peersCount,
        lastBlockSeenAt: node.lastBlockSeenAt,
        checkedAt: node.checkedAt,
      },
      jobs,
      reportUrl,
    }
  })
}
