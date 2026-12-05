import { useEffect, useState } from 'react'
import { useRefreshKey } from '../../lib/refresh.tsx'
import { Link } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { ExplorerProblem, TxTags, useExplorer } from '../../components/explorer/ExplorerParts.tsx'
import { useExplorerMode } from '../../hooks/useExplorerMode.ts'
import { useExplorerSite } from '../../hooks/useExplorerSite.tsx'
import { usd, useUsd } from '../../components/explorer/Visual.tsx'
import type { XTxLite } from '../../lib/explorer.ts'
import { bytes, ergOf, OFFICIAL_EXPLORER, shortId, timeAgo, type LiveData } from '../../lib/explorer.ts'

const TARGET_BLOCK_MS = 120_000 // Ergo aims at one block every 2 minutes

function useNow(ms: number) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

// The backend pushes every change (Server-Sent Events). If the stream
// can't be opened or drops, ask every 5 seconds until it's back.
function useLive() {
  const [pushed, setPushed] = useState<(LiveData & { via?: 'push' | 'poll' }) | null>(null)
  const [streaming, setStreaming] = useState(true)
  const refresh = useRefreshKey()
  useEffect(() => {
    if (typeof EventSource === 'undefined') return setStreaming(false)
    const es = new EventSource('/api/explorer/live/stream')
    es.onmessage = (e) => {
      try {
        setPushed(JSON.parse(e.data as string))
        setStreaming(true)
      } catch {
        // a malformed message: wait for the next
      }
    }
    // EventSource reconnects on its own; poll meanwhile.
    es.onerror = () => setStreaming(false)
    return () => es.close()
  }, [refresh])
  const polled = useExplorer<LiveData>(streaming ? null : '/live', 5_000)
  const data = streaming ? (pushed ?? polled.data) : (polled.data ?? pushed)
  const how: keyof typeof HOW = streaming && pushed ? (pushed.via === 'push' ? 'instant' : 'stream') : 'poll'
  return { data, error: data ? null : polled.error, how }
}

const HOW = {
  instant: 'Live: updates the moment our node hears of a transaction or block',
  stream: 'Live: updates within ~3 seconds of a change',
  poll: 'Updating every 5 seconds',
} as const

// The mempool and the newest blocks, as they change. `compact`: the
// summary shown on the explorer's front page.
export function LivePanel({ compact = false }: { compact?: boolean }) {
  const { data, error, how } = useLive()
  const now = useNow(1_000)
  const [mode] = useExplorerMode()
  const site = useExplorerSite()

  if (error && !data) return <ExplorerProblem error={error} officialHref={OFFICIAL_EXPLORER} what="Live view" />
  if (!data)
    return (
      <p className="text-sm text-ergo-muted flex items-center gap-2">
        <Loader2 size={14} className="animate-spin" /> Connecting…
      </p>
    )

  const last = data.blocks[0]
  const spans = data.blocks.slice(0, -1).map((b, i) => b.timestamp - data.blocks[i + 1].timestamp)
  const avg = spans.length ? spans.reduce((a, b) => a + b, 0) / spans.length : TARGET_BLOCK_MS
  const since = last ? now - last.timestamp : 0
  const m = data.mempool

  return (
    <div className="space-y-4">
      <p className="flex items-center gap-2 text-xs text-ergo-muted">
        <span className={`w-2 h-2 rounded-full ${how === 'poll' ? 'bg-yellow-400' : 'bg-ergo-up animate-pulse'}`} />
        {HOW[how]}
      </p>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card label="Since the last block">
          <span className={since > 2 * TARGET_BLOCK_MS ? 'text-yellow-300' : ''}>{clock(since)}</span>
          <span className="block text-xs text-ergo-muted font-normal">recent average {clock(avg)}, target 2:00</span>
        </Card>
        <Card label="Waiting in the mempool">
          {m.count.toLocaleString()} tx{m.count === 1 ? '' : 's'}
          <span className="block text-xs text-ergo-muted font-normal">{bytes(m.totalSize)}</span>
        </Card>
        <Card label="Fees waiting">{ergOf(m.totalFee, 4)} ERG</Card>
        <Card label="Chain height">
          {data.tip != null ? (
            <Link className="text-ergo-orange hover:underline" to={`/block/${last?.id ?? data.tip}`}>
              {data.tip.toLocaleString()}
            </Link>
          ) : (
            '—'
          )}
        </Card>
      </div>

      {/* Newest blocks, left to right. */}
      <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]">
        <div className="flex-none w-28 rounded-md border border-dashed border-ergo-orange/60 p-2 text-xs">
          <div className="font-semibold text-ergo-orange">Next block</div>
          <div className="text-ergo-muted mt-1">{m.count} waiting</div>
          <div className="text-ergo-muted">{clock(since)} so far</div>
        </div>
        {data.blocks.map((b) => (
          <Link key={b.id} to={`/block/${b.id}`} className="flex-none w-28 rounded-md border border-ergo-border bg-ergo-panel p-2 text-xs hover:border-ergo-orange/60">
            <div className="font-semibold font-mono">{b.height.toLocaleString()}</div>
            <div className="text-ergo-muted mt-1">{b.txCount ?? '—'} txs</div>
            <div className="text-ergo-muted">{timeAgo(b.timestamp)}</div>
            <div className="text-ergo-muted truncate">{b.minerName ?? (b.minerAddress ? shortId(b.minerAddress, 4) : '')}</div>
          </Link>
        ))}
      </div>

      {mode === 'easy' ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Happening now</h2>
          {m.txs.length === 0 ? (
            <p className="text-sm text-ergo-muted">Nothing waiting: everything sent has made it into a block.</p>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {m.txs.slice(0, compact ? 9 : 60).map((t) => (
                <PendingCard key={t.id} t={t} />
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="rounded-md border border-ergo-border bg-ergo-panel overflow-x-auto">
          {m.txs.length === 0 ? (
            <p className="p-3 text-sm text-ergo-muted">The mempool is empty: everything sent has made it into a block.</p>
          ) : (
            <table className="w-full text-sm tabular-nums">
              <thead className="text-xs text-ergo-muted text-left">
                <tr>
                  <th className="px-3 py-2 font-semibold">Transaction</th>
                  <th className="px-3 py-2 font-semibold">Sent</th>
                  <th className="px-3 py-2 font-semibold">What</th>
                  <th className="px-3 py-2 font-semibold text-right">ERG moved</th>
                  <th className="px-3 py-2 font-semibold text-right">Fee</th>
                  <th className="px-3 py-2 font-semibold text-right">nanoERG/byte</th>
                  <th className="px-3 py-2 font-semibold text-right">Size</th>
                </tr>
              </thead>
              <tbody>
                {m.txs.slice(0, compact ? 10 : undefined).map((t) => (
                  <tr key={t.id} className="pop-in border-t border-ergo-border/50">
                    <td className="px-3 py-2">
                      <Link to={`/tx/${t.id}`} className="font-mono text-ergo-orange hover:underline">
                        {shortId(t.id, 6)}
                      </Link>
                      <span className="block text-[11px] text-ergo-muted">
                        {t.inputs} in · {t.outputs} out
                      </span>
                    </td>
                    <td className="px-3 py-2 text-ergo-muted whitespace-nowrap">{timeAgo(t.timestamp)}</td>
                    <td className="px-3 py-2">
                      {t.tags.length > 0 ? <TxTags tags={t.tags} /> : <span className="text-xs text-ergo-muted">Transfer</span>}
                    </td>
                    <td className="px-3 py-2 text-right font-mono">{ergOf(t.value, 3)}</td>
                    <td className="px-3 py-2 text-right font-mono">{ergOf(t.fee, 4)}</td>
                    <td className="px-3 py-2 text-right font-mono">{t.feePerByte != null ? Math.round(t.feePerByte).toLocaleString() : '—'}</td>
                    <td className="px-3 py-2 text-right">{bytes(t.size)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {m.count > m.txs.length && <p className="px-3 py-2 text-xs text-ergo-muted border-t border-ergo-border/50">Showing the newest {m.txs.length} of {m.count}.</p>}
        </section>
      )}
      {compact && m.txs.length > 0 && (
        <Link to={site.live} className="text-xs text-ergo-orange hover:underline">
          See every pending transaction →
        </Link>
      )}
    </div>
  )
}

function Card({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-ergo-border bg-ergo-panel p-3">
      <div className="text-xs text-ergo-muted">{label}</div>
      <div className="text-lg font-semibold mt-0.5 tabular-nums">{children}</div>
    </div>
  )
}

// A pending transaction as a card: what it does, how much, how long ago.
function PendingCard({ t }: { t: XTxLite }) {
  const { erg } = useUsd()
  // The most telling tag: a named action or swap before a contract's name.
  const tag = t.tags.find((x) => x.kind !== 'contract') ?? t.tags.find((x) => x.text !== 'Miner fee')
  return (
    <Link to={`/tx/${t.id}`} className="pop-in rounded-xl border border-ergo-border bg-ergo-raised/50 p-3 hover:border-ergo-orange/60 min-w-0 block">
      <div className="flex items-center justify-between gap-2">
        <span className={`text-xs font-semibold truncate ${tag && tag.kind !== 'contract' ? 'text-ergo-orange' : ''}`}>{tag ? tag.text : 'Transfer'}</span>
        <span className="text-[11px] text-ergo-muted whitespace-nowrap">{timeAgo(t.timestamp)}</span>
      </div>
      <div className="mt-1 font-mono text-lg font-semibold">
        {ergOf(t.value, 3)} <span className="text-xs text-ergo-muted">ERG</span> <span className="text-xs text-ergo-muted font-sans font-normal">{usd(erg(BigInt(t.value)))}</span>
      </div>
      <div className="text-[11px] text-ergo-muted">
        {t.inputs} in → {t.outputs} out · fee {ergOf(t.fee, 4)} ERG
      </div>
    </Link>
  )
}
