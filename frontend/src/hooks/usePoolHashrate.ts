import { useEffect, useState } from 'react'
import { fetchJson } from '../lib/api.ts'
import { useRefreshKey } from '../lib/refresh.tsx'

export interface PoolHashrateRow {
  name: string | null
  address: string | null
  hashrateHs: number | null
  // "api": the pool's own self-reported figure (real, current). "onchain":
  // our own estimate from recent block attribution, used only when a pool
  // has no known public API, or an address isn't identified at all yet.
  source: 'api' | 'onchain'
}

export interface PoolHashrateData {
  pools: PoolHashrateRow[]
  // Network hashrate not accounted for by any listed pool — solo miners,
  // private farms and unlisted pools, shown as one aggregate line.
  otherHashrateHs?: number | null
  networkHashrateHs: number | null
  windowBlocks: number
  tipHeight?: number | null
  lastCheckedAt: number | null
}

const POLL_MS = 60_000

// Matches the backend sync loop's own cadence (prices/poolHashrate.ts) —
// polling faster wouldn't show anything newer.
export function usePoolHashrate() {
  const [data, setData] = useState<PoolHashrateData | null>(null)
  const [loading, setLoading] = useState(false)

  const refresh = useRefreshKey()
  useEffect(() => {
    let cancelled = false
    const load = () => {
      setLoading(true)
      fetchJson<PoolHashrateData>('/api/chain-metrics/pool-hashrate')
        .then((d) => {
          if (!cancelled) setData(d)
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    }
    load()
    const id = setInterval(load, POLL_MS)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [refresh])

  return { data, loading }
}
