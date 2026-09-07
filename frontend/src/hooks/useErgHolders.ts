import { useEffect, useState } from 'react'

export interface HolderCounts {
  totalHolders: number
  gte100: number
  gte1000: number
  gte10000: number
  gte100000: number
}

export interface HolderHistoryPoint extends HolderCounts {
  date: string // 'YYYY-MM-DD', UTC — one row per *completed* day
}

export interface ErgHoldersResponse {
  current: HolderCounts
  history: HolderHistoryPoint[]
  backfill: { lastProcessedHeight: number }
}

// Real ERG holder counts, reconstructed by replaying the chain from
// genesis (see backend prices/ergHolders.ts) — not a live query, since
// nothing else retains ERG's historical balance distribution. Polls
// every 30s: while the one-time genesis backfill is still catching up,
// this is how the page shows real progress advancing instead of a
// static "loading" state for however many days the backfill takes.
const POLL_MS = 30_000

export function useErgHolders(): { data: ErgHoldersResponse | null; loading: boolean } {
  const [data, setData] = useState<ErgHoldersResponse | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    const fetchOnce = () => {
      fetch('/api/chain-metrics/erg-holders')
        .then((res) => res.json() as Promise<ErgHoldersResponse>)
        .then((d) => {
          if (!cancelled) setData(d)
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    }
    fetchOnce()
    const id = setInterval(fetchOnce, POLL_MS)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [])

  return { data, loading }
}
