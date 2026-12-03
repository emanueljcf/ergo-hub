import { RefreshCw } from 'lucide-react'
import { useStatus, statusSummary, refreshStatus, type StatusJob, type NodeState } from '../hooks/useStatus.ts'
import { STATUS_DOT } from '../components/StatusIndicator.tsx'

function ago(ts: number | null): string {
  if (ts == null) return 'never'
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86_400)} d ago`
}

const fmt = (n: number | null) => (n == null ? '—' : n.toLocaleString('en-US'))

const NODE_DOT: Record<NodeState, string> = {
  ok: 'bg-ergo-up',
  indexing: 'bg-ergo-warn',
  syncing: 'bg-ergo-warn',
  stalled: 'bg-ergo-down',
  down: 'bg-ergo-down',
}

const JOB_DOT: Record<StatusJob['state'], string> = {
  ok: 'bg-ergo-up',
  waiting: 'bg-ergo-warn',
  stale: 'bg-ergo-down',
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 border-b border-ergo-border/60 last:border-0 text-sm">
      <span className="text-ergo-muted">{label}</span>
      <span className="font-mono text-right">{value}</span>
    </div>
  )
}

function Card({ title, dot, state, children }: { title: string; dot: string; state: string; children: React.ReactNode }) {
  return (
    <section className="bg-ergo-panel border border-ergo-border rounded-lg p-4">
      <div className="flex items-center justify-between mb-2">
        <h2 className="font-semibold text-sm">{title}</h2>
        <span className="flex items-center gap-1.5 text-xs font-semibold">
          <span className={`h-2 w-2 rounded-full ${dot}`} />
          {state}
        </span>
      </div>
      {children}
    </section>
  )
}

export function Status() {
  const status = useStatus()
  const { data, overall } = status
  const node = data?.node
  const down = overall === 'down'

  const syncPct =
    node && node.networkHeight && node.state === 'syncing'
      ? Math.min(100, ((node.fullHeight ?? node.headersHeight ?? 0) / node.networkHeight) * 100)
      : null

  return (
    <div className="px-3 py-4 md:px-6 md:py-6 max-w-3xl">
      <h1 className="text-xl font-bold tracking-tight">Status</h1>
      <p className="text-ergo-muted text-sm mt-1">Live health of this site's backend and the Ergo node it reads from.</p>

      <div
        className={`flex items-center justify-between gap-3 rounded-lg border p-4 my-5 ${
          overall === 'ok'
            ? 'border-ergo-up/30 bg-ergo-up/5'
            : overall === 'degraded'
              ? 'border-ergo-warn/30 bg-ergo-warn/5'
              : overall === 'down'
                ? 'border-ergo-down/30 bg-ergo-down/5'
                : 'border-ergo-border'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <span className={`h-3 w-3 flex-none rounded-full ${STATUS_DOT[overall]}`} />
          <div className="min-w-0">
            <div className="font-semibold">{statusSummary(status)}</div>
            <div className="text-ergo-muted text-xs mt-0.5">
              {down
                ? `Last answer from the backend: ${ago(status.lastOkAt)}`
                : overall === 'degraded' && node?.dataSource === 'explorer'
                  ? 'The site still works — chain data is read from the public Ergo Explorer until the node is back.'
                  : `Checked ${ago(data?.checkedAt ?? null)}`}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={refreshStatus}
          title="Check again"
          className="flex-none w-9 h-9 flex items-center justify-center rounded-md text-ergo-muted hover:text-ergo-text hover:bg-white/5 transition-colors"
        >
          <RefreshCw size={15} />
        </button>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Backend" dot={down ? 'bg-ergo-down' : data ? 'bg-ergo-up' : 'bg-ergo-muted'} state={down ? 'Unreachable' : data ? 'Online' : '…'}>
          <Row label="Up since" value={data ? new Date(data.backend.startedAt).toLocaleString('en-GB') : '—'} />
          <Row label="Last response" value={ago(status.lastOkAt)} />
        </Card>

        <Card
          title="Ergo node"
          dot={down || !node ? 'bg-ergo-muted' : NODE_DOT[node.state]}
          state={down ? 'Unknown' : (node?.label ?? '…')}
        >
          {node && !down ? (
            <>
              <Row label="State" value={<span className="font-sans">{node.reason}</span>} />
              <Row label="Node height" value={fmt(node.fullHeight)} />
              <Row label="Network height" value={fmt(node.networkHeight)} />
              <Row label="Index height" value={fmt(node.indexedHeight)} />
              <Row label="Peers" value={fmt(node.peersCount)} />
              <Row label="Last new block" value={ago(node.lastBlockSeenAt)} />
              <Row
                label="Chain data from"
                value={<span className="font-sans">{node.dataSource === 'node' ? 'Our node' : 'Public Explorer (fallback)'}</span>}
              />
              {syncPct != null && (
                <div className="mt-3">
                  <div className="h-1.5 rounded-full bg-ergo-border overflow-hidden">
                    <div className="h-full bg-ergo-warn" style={{ width: `${syncPct}%` }} />
                  </div>
                  <div className="text-ergo-muted text-[0.7rem] mt-1 text-right font-mono">{syncPct.toFixed(1)}%</div>
                </div>
              )}
            </>
          ) : (
            <p className="text-ergo-muted text-sm">Can't tell while the backend is unreachable.</p>
          )}
        </Card>
      </div>

      {data && !down && (
        <section className="bg-ergo-panel border border-ergo-border rounded-lg p-4 mt-4">
          <h2 className="font-semibold text-sm mb-2">Background data</h2>
          {data.jobs.map((j) => (
            <div key={j.key} className="flex items-center justify-between gap-4 py-2 border-b border-ergo-border/60 last:border-0 text-sm">
              <span className="flex items-center gap-2 min-w-0">
                <span className={`h-2 w-2 flex-none rounded-full ${JOB_DOT[j.state]}`} />
                {j.label}
              </span>
              <span className="text-ergo-muted text-xs text-right">
                {j.detail}
                {j.lastRunAt != null && <span className="font-mono"> · {ago(j.lastRunAt)}</span>}
              </span>
            </div>
          ))}
        </section>
      )}

      <p className="text-ergo-muted text-xs mt-5 leading-relaxed">
        The node is checked every minute against the public Ergo Explorer's chain height, so a node that is running but
        stuck is caught even when it reports itself as healthy.
        {data?.reportUrl && (
          <>
            {' '}
            Something looks wrong?{' '}
            <a href={data.reportUrl} target="_blank" rel="noopener noreferrer" className="text-ergo-orange hover:underline">
              Report a problem
            </a>
            .
          </>
        )}
      </p>
    </div>
  )
}
