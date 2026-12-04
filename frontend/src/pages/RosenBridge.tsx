import { useMemo, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { useChainMetric, type RosenResponse } from '../hooks/useChainMetric.ts'
import { MetricChart, StatCard, Pills, ChartPanel, compactNumber, type MetricSeries } from '../components/MetricChart.tsx'
import { RosenBridgeForm } from '../components/RosenBridgeForm.tsx'
import { chainLabel } from '../lib/rosenBridge.ts'
import { formatCompactErg } from '../lib/tokens.ts'

const METRICS = [
  { key: 'volume', label: 'Volume' },
  { key: 'events', label: 'Transfers' },
  { key: 'fees', label: 'Fees' },
] as const
type Metric = (typeof METRICS)[number]['key']

const RANGES = [
  { key: '90', label: '90D' },
  { key: '365', label: '1Y' },
  { key: 'all', label: 'All' },
] as const
type Range = (typeof RANGES)[number]['key']

const usd = (erg: number | null | undefined, ergUsd: number | null) =>
  erg != null && ergUsd != null ? `≈ $${compactNumber(erg * ergUsd, 2)}` : undefined

const shortAddr = (a: string) => (a.length > 16 ? `${a.slice(0, 8)}…${a.slice(-4)}` : a)

function Route({ from, to }: { from: string; to: string }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      {chainLabel(from)} <ArrowRight size={11} className="text-ergo-muted" /> {chainLabel(to)}
    </span>
  )
}

// Rosen Bridge's own page (sidebar → Rosen Bridge): its metrics, read from
// the event records it keeps on Ergo (backend prices/rosen.ts), and a form
// to bridge out of Ergo from the visitor's wallet.
export function RosenBridge() {
  const { data } = useChainMetric<RosenResponse>('rosen')
  const [metric, setMetric] = useState<Metric>('volume')
  const [range, setRange] = useState<Range>('365')
  const ergUsd = data?.ergUsd ?? null

  const tvl = data?.tvl?.assets ?? []
  const lockedErg = tvl.filter((a) => a.kind === 'locked').reduce((s, a) => s + (a.valueErg ?? 0), 0)
  const wrappedErg = tvl.filter((a) => a.kind === 'wrapped').reduce((s, a) => s + (a.valueErg ?? 0), 0)

  const series = useMemo((): MetricSeries[] => {
    let days = data?.days ?? []
    if (range !== 'all') {
      const cutoff = new Date(Date.now() - Number(range) * 86_400_000).toISOString().slice(0, 10)
      days = days.filter((d) => d.date >= cutoff)
    }
    if (metric === 'events') return [{ data: days.map((d) => ({ time: d.date, value: d.events })), color: '#58A6FF', type: 'histogram' }]
    if (metric === 'fees') return [{ data: days.map((d) => ({ time: d.date, value: d.feesErg })), color: '#D29922', type: 'histogram' }]
    // Total first, then the parts drawn over it: each bar reads as other
    // routes (grey) on top of out of Ergo (red) on top of into Ergo (green).
    return [
      { data: days.map((d) => ({ time: d.date, value: d.inErg + d.outErg + d.otherErg })), color: '#6E7681', type: 'histogram', title: 'Other routes' },
      { data: days.map((d) => ({ time: d.date, value: d.inErg + d.outErg })), color: '#F85149', type: 'histogram', title: 'Out of Ergo' },
      { data: days.map((d) => ({ time: d.date, value: d.inErg })), color: '#3FB950', type: 'histogram', title: 'Into Ergo' },
    ]
  }, [data, metric, range])

  return (
    <div className="px-3 py-4 md:px-6 md:py-6">
      <h1 className="text-xl font-bold tracking-tight">Rosen Bridge</h1>
      <p className="text-ergo-muted text-sm max-w-3xl mt-1">
        Rosen Bridge connects Ergo with Cardano, Bitcoin, Ethereum, BNB Chain, Dogecoin, Firo and Handshake. Ergo is its
        hub: every transfer, between any two chains, is recorded on Ergo, and assets bridged out of Ergo are held by its
        lock contract here.
      </p>

      <div className="grid gap-4 xl:grid-cols-[1fr_380px] mt-6">
        <div className="flex flex-col gap-4 min-w-0">
          <div className="grid grid-cols-2 gap-3.5">
            <StatCard
              label="Total value bridged"
              value={data?.tvl ? formatCompactErg(lockedErg + wrappedErg) : '—'}
              sub={usd(lockedErg + wrappedErg, ergUsd)}
            />
            <StatCard
              label="Locked on Ergo"
              value={data?.tvl ? formatCompactErg(lockedErg) : '—'}
              sub="Ergo assets (ERG, RSN, …) backing their copies on other chains"
            />
            <StatCard
              label="Bridged into Ergo"
              value={data?.tvl ? formatCompactErg(wrappedErg) : '—'}
              sub="rsBTC, rsADA, … circulating on Ergo"
            />
            <StatCard
              label="Transfers (30d)"
              value={data ? data.last30d.events.toLocaleString('en-US') : '—'}
              sub={data ? `${formatCompactErg(data.last30d.volumeErg)} · ${data.last30d.users} senders` : undefined}
            />
          </div>

          <ChartPanel
            title="Bridge activity per day"
            controls={
              <div className="flex items-center gap-3 flex-wrap">
                <Pills options={METRICS} value={metric} onChange={setMetric} />
                <span className="w-px h-4 bg-ergo-border hidden sm:block" />
                <Pills options={RANGES} value={range} onChange={setRange} />
              </div>
            }
            footnote={
              metric === 'volume'
                ? 'Value of every Rosen transfer per UTC day, in ERG at today’s prices: into Ergo (green), out of Ergo (red) and between other chains (grey). Assets with no ERG market on Ergo (e.g. HNS) count as transfers but add no value.'
                : metric === 'events'
                  ? 'Rosen transfers per UTC day, every route.'
                  : 'Bridge and network fees paid per UTC day, in ERG at today’s prices.'
            }
          >
            {series[0]?.data.length ? (
              <MetricChart series={series} format={(v) => compactNumber(v, 1)} className="h-[340px]" />
            ) : (
              <div className="h-[340px] flex items-center justify-center text-ergo-muted text-sm">{data ? 'No transfers yet.' : 'Loading…'}</div>
            )}
          </ChartPanel>
        </div>

        <RosenBridgeForm />
      </div>

      <div className="grid gap-4 lg:grid-cols-3 mt-4">
        {[
          { title: 'Last 24 hours', s: data?.last24h },
          { title: 'Last 7 days', s: data?.last7d },
          { title: 'All time', s: data?.allTime, sub: data?.firstEventDate ? `since ${data.firstEventDate}` : undefined },
        ].map(({ title, s, sub }) => (
          <section key={title} className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4 text-sm">
            <div className="flex items-baseline justify-between mb-2">
              <h2 className="font-semibold">{title}</h2>
              {sub && <span className="text-ergo-muted text-xs">{sub}</span>}
            </div>
            {s ? (
              <div className="grid grid-cols-2 gap-y-1.5 gap-x-4 text-xs">
                <span className="text-ergo-muted">Transfers</span>
                <span className="font-mono text-right">{s.events.toLocaleString('en-US')}</span>
                <span className="text-ergo-muted">Into Ergo</span>
                <span className="font-mono text-right text-ergo-up">{formatCompactErg(s.inErg)}</span>
                <span className="text-ergo-muted">Out of Ergo</span>
                <span className="font-mono text-right text-ergo-down">{formatCompactErg(s.outErg)}</span>
                <span className="text-ergo-muted">All routes</span>
                <span className="font-mono text-right">{formatCompactErg(s.volumeErg)}</span>
                <span className="text-ergo-muted">Fees paid</span>
                <span className="font-mono text-right">{formatCompactErg(s.feesErg)}</span>
              </div>
            ) : (
              <p className="text-ergo-muted text-xs">Loading…</p>
            )}
          </section>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2 mt-4">
        <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4">
          <h2 className="font-semibold text-sm mb-2">Bridged assets</h2>
          <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-ergo-panel">
                <tr className="text-ergo-muted text-xs uppercase tracking-wider">
                  <th className="text-left font-medium py-2">Asset</th>
                  <th className="text-left font-medium py-2">Origin</th>
                  <th className="text-right font-medium py-2">Amount</th>
                  <th className="text-right font-medium py-2">Value</th>
                </tr>
              </thead>
              <tbody>
                {tvl.map((a) => (
                  <tr key={a.ergoTokenId} className="border-t border-ergo-border/60">
                    <td className="py-2">
                      {a.name}
                      <div className="text-ergo-muted text-[0.65rem]">{a.kind === 'locked' ? 'Locked on Ergo' : 'Circulating on Ergo'}</div>
                    </td>
                    <td className="py-2 text-ergo-muted text-xs">{a.home ? chainLabel(a.home) : '—'}</td>
                    <td className="py-2 text-right font-mono text-xs">{compactNumber(a.amount, 2)}</td>
                    <td className="py-2 text-right font-mono text-xs">{a.valueErg != null ? formatCompactErg(a.valueErg) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!data?.tvl && <p className="text-ergo-muted text-sm py-4 text-center">Loading…</p>}
          </div>
        </section>

        <div className="flex flex-col gap-4">
          <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4">
            <h2 className="font-semibold text-sm mb-2">Busiest routes (30 days)</h2>
            <table className="w-full text-sm">
              <tbody>
                {(data?.routes30d ?? []).slice(0, 8).map((r) => {
                  const [from, to] = r.key.split('→')
                  return (
                    <tr key={r.key} className="border-t border-ergo-border/60 first:border-0">
                      <td className="py-1.5 text-xs">
                        <Route from={from} to={to} />
                      </td>
                      <td className="py-1.5 text-right font-mono text-xs text-ergo-muted">{r.events}×</td>
                      <td className="py-1.5 text-right font-mono text-xs">{formatCompactErg(r.volumeErg)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>
          <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4">
            <h2 className="font-semibold text-sm mb-2">Most bridged assets (30 days)</h2>
            <table className="w-full text-sm">
              <tbody>
                {(data?.assets30d ?? []).slice(0, 8).map((r) => (
                  <tr key={r.key} className="border-t border-ergo-border/60 first:border-0">
                    <td className="py-1.5 text-xs">{r.key}</td>
                    <td className="py-1.5 text-right font-mono text-xs text-ergo-muted">{r.events}×</td>
                    <td className="py-1.5 text-right font-mono text-xs">{r.volumeErg ? formatCompactErg(r.volumeErg) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      </div>

      <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4 mt-4">
        <h2 className="font-semibold text-sm mb-2">Latest transfers</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-ergo-muted text-xs uppercase tracking-wider">
                <th className="text-left font-medium py-2">Date</th>
                <th className="text-left font-medium py-2">Route</th>
                <th className="text-left font-medium py-2">Asset</th>
                <th className="text-right font-medium py-2">Amount</th>
                <th className="text-right font-medium py-2">Value</th>
                <th className="text-left font-medium py-2 pl-4">To</th>
              </tr>
            </thead>
            <tbody>
              {(data?.recent ?? []).map((e) => (
                <tr key={`${e.fromChain}:${e.sourceTxId}`} className="border-t border-ergo-border/60">
                  <td className="py-2 text-xs text-ergo-muted whitespace-nowrap">{e.date ?? '—'}</td>
                  <td className="py-2 text-xs">
                    <Route from={e.fromChain} to={e.toChain} />
                  </td>
                  <td className="py-2 text-xs">{e.asset}</td>
                  <td className="py-2 text-right font-mono text-xs">{compactNumber(e.amount, 2)}</td>
                  <td className="py-2 text-right font-mono text-xs">{e.valueErg != null ? formatCompactErg(e.valueErg) : '—'}</td>
                  <td className="py-2 pl-4 font-mono text-[0.7rem] text-ergo-muted" title={e.toAddress}>
                    {shortAddr(e.toAddress)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-ergo-muted text-[0.65rem] pt-2">
          Read from the event records Rosen’s watchers create on Ergo (Rosen contracts v{data?.version ?? '…'}). A transfer
          shows here once watchers have reported it, before its payout on the destination chain.
        </p>
      </section>
    </div>
  )
}
