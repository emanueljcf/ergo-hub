// Fetches each known pool's own self-reported hashrate directly from its
// public API (data/poolApis.ts) — the real, current figure a pool already
// computes from its connected miners' submitted shares, not an estimate.
import { memoizeWithTtl } from '../util/memoize.js'
import { POOL_API_SOURCES, type PoolApiSource } from '../data/poolApis.js'

const REQUEST_TIMEOUT_MS = 8_000
// Short-ish — these are small, fast third-party requests (unlike the
// node's own genesis-scale work elsewhere), and a pool's own hashrate
// naturally drifts minute to minute as miners connect/disconnect.
const TTL_MS = 60_000

export interface PoolApiStat {
  name: string
  hashrateHs: number
}

async function fetchOne(source: PoolApiSource): Promise<PoolApiStat | null> {
  try {
    const res = await fetch(source.statsUrl, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    if (!res.ok) return null
    const hashrateHs = source.extractHashrateHs(await res.json())
    return hashrateHs != null ? { name: source.name, hashrateHs } : null
  } catch {
    // One pool's API being down/changed shape shouldn't blank out the
    // others — each source fails independently.
    return null
  }
}

async function fetchAll(): Promise<PoolApiStat[]> {
  const results = await Promise.all(POOL_API_SOURCES.map(fetchOne))
  return results.filter((r): r is PoolApiStat => r != null)
}

const getStats = memoizeWithTtl(fetchAll, TTL_MS, { staleOnError: true })

export async function getPoolApiStats(): Promise<PoolApiStat[]> {
  try {
    return await getStats()
  } catch {
    return []
  }
}
