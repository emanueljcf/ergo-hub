import { useEffect, useState } from 'react'
import { fetchJson } from '../lib/api.ts'
import { useRefreshKey } from '../lib/refresh.tsx'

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
  backfill: { lastProcessedHeight: number; tip: number | null; lastCheckedAt: number | null }
}

// `current` only reflects reality once the genesis replay has reached the
// live chain tip — before that it understates the true total. Treat it as
// a live figure only when this is true. A couple of blocks' slack covers
// the tip moving between the backend's own check and this response
// reaching the browser.
export function ergHoldersCaughtUp(backfill: ErgHoldersResponse['backfill']): boolean {
  return backfill.tip != null && backfill.tip - backfill.lastProcessedHeight <= 2
}

// The sync loop checks in with the node every ~2 minutes once caught up;
// no check-in for this much longer than that means the backend process
// itself is likely down (this is exactly what happened, undetected, for
// ~50 days during a real server outage — 2026-09-08 to 2026-10-28).
const STALE_AFTER_MS = 10 * 60 * 1000

export function ergHoldersIsStale(backfill: ErgHoldersResponse['backfill']): boolean {
  return backfill.lastCheckedAt == null || Date.now() - backfill.lastCheckedAt > STALE_AFTER_MS
}

// Real ERG holder counts, reconstructed by replaying the chain from
// genesis (see backend prices/ergHolders.ts) — not a live query, since
// nothing else retains ERG's historical balance distribution. Polls
// every 30s: while the one-time genesis backfill is still catching up,
// this is how the page shows real progress advancing instead of a
// static "loading" state for however many days the backfill takes.
const POLL_MS = 30_000

// `enabled` lets a page that only sometimes needs it (TokenDetail, on
// ERG's own page) call the hook unconditionally without fetching the full
// history on every other token page.
export function useErgHolders(enabled = true): { data: ErgHoldersResponse | null; loading: boolean } {
  const [data, setData] = useState<ErgHoldersResponse | null>(null)
  const [loading, setLoading] = useState(enabled)

  const refresh = useRefreshKey()
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    const fetchOnce = () => {
      fetchJson<ErgHoldersResponse>('/api/chain-metrics/erg-holders')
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
  }, [enabled, refresh])

  return { data, loading }
}
