import { useEffect, useState } from 'react'

export interface PoolRanking {
  name: string | null
  address: string
  blocks: number
  blockShare: number
  hashrateHs: number | null
}

export interface PoolHashrateData {
  pools: PoolRanking[]
  networkHashrateHs: number | null
  windowBlocks: number
  lastCheckedAt: number | null
}

const POLL_MS = 60_000

// Matches the backend sync loop's own cadence (prices/poolHashrate.ts) —
// polling faster wouldn't show anything newer.
export function usePoolHashrate() {
  const [data, setData] = useState<PoolHashrateData | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let cancelled = false
    const load = () => {
      setLoading(true)
      fetch('/api/chain-metrics/pool-hashrate')
        .then((res) => res.json() as Promise<PoolHashrateData>)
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
  }, [])

  return { data, loading }
}
