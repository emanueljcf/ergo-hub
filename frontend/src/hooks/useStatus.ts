import { useEffect, useSyncExternalStore } from 'react'
import { fetchJson } from '../lib/api.ts'
import { useRefreshKey } from '../lib/refresh.tsx'

export type NodeState = 'ok' | 'indexing' | 'syncing' | 'stalled' | 'down'

export interface StatusJob {
  key: string
  label: string
  state: 'ok' | 'stale' | 'waiting'
  detail: string
  lastRunAt: number | null
}

export interface StatusResponse {
  overall: 'ok' | 'degraded'
  checkedAt: number
  backend: { startedAt: number }
  node: {
    state: NodeState
    label: string
    reason: string
    dataSource: 'node' | 'explorer'
    fullHeight: number | null
    headersHeight: number | null
    indexedHeight: number | null
    networkHeight: number | null
    explorerHeight: number | null
    peersCount: number | null
    lastBlockSeenAt: number | null
    checkedAt: number
  }
  jobs: StatusJob[]
  reportUrl: string | null
}

// 'down' is decided here, not by the backend: it's what a failed request
// to /api/status means.
export type Overall = 'loading' | 'ok' | 'degraded' | 'down'

interface Snapshot {
  data: StatusResponse | null
  overall: Overall
  // When the backend last answered — kept across failures so the status
  // page can say how long it has been unreachable.
  lastOkAt: number | null
}

const POLL_MS = 60_000

// Shared store, same pattern as usePrices: the header dot and the /status
// page read one poll.
let shared: Snapshot = { data: null, overall: 'loading', lastOkAt: null }
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | null = null
let inFlight = false

function emit(next: Snapshot) {
  shared = next
  for (const l of listeners) l()
}

export function refreshStatus() {
  if (inFlight) return
  inFlight = true
  fetchJson<StatusResponse>('/api/status', { cache: 'no-store' })
    .then((data) => emit({ data, overall: data.overall, lastOkAt: Date.now() }))
    .catch(() => emit({ ...shared, overall: 'down' }))
    .finally(() => (inFlight = false))
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (listeners.size === 1) {
    refreshStatus()
    timer = setInterval(refreshStatus, POLL_MS)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && timer) {
      clearInterval(timer)
      timer = null
    }
  }
}

export function useStatus(): Snapshot {
  // A page's refresh button (lib/refresh.tsx): fetch again now. Outside a
  // page (header, footer) the key never changes.
  const key = useRefreshKey()
  useEffect(() => {
    if (key > 0) refreshStatus()
  }, [key])
  return useSyncExternalStore(subscribe, () => shared)
}

// One line for the header indicator.
export function statusSummary(s: Snapshot): string {
  if (s.overall === 'loading') return 'Checking status…'
  if (s.overall === 'down') return 'Backend unreachable'
  if (s.overall === 'ok') return 'All systems normal'
  const node = s.data?.node
  if (node && node.state !== 'ok') {
    return node.dataSource === 'explorer' ? `Node ${node.label.toLowerCase()} — using public Explorer` : `Node ${node.label.toLowerCase()}`
  }
  const stale = s.data?.jobs.find((j) => j.state === 'stale')
  return stale ? `${stale.label} not updating` : 'Degraded'
}
