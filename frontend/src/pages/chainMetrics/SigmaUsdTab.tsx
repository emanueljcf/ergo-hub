import { useMemo, useState } from 'react'
import { useChainMetric, type SigmaUsdResponse, type SigmaUsdFlows } from '../../hooks/useChainMetric.ts'
import { MetricChart, StatCard, Pills, ChartPanel, compactNumber, type MetricSeries } from '../../components/MetricChart.tsx'
import { formatCompactErg } from '../../lib/tokens.ts'
import { SigmaUsdTradeForm } from '../../components/SigmaUsdTradeForm.tsx'

const METRICS = [
  { key: 'ratio', label: 'Reserve ratio' },
  { key: 'reserves', label: 'Reserves' },
  { key: 'sigusd', label: 'SigUSD supply' },
  { key: 'sigrsv', label: 'SigRSV supply' },
  { key: 'flows', label: 'ERG in / out' },
] as const
type Metric = (typeof METRICS)[number]['key']

const RANGES = [
  { key: '365', label: '1Y' },
  { key: 'all', label: 'All' },
] as const
type Range = (typeof RANGES)[number]['key']

const FOOTNOTES: Record<Metric, string> = {
  ratio:
    'Reserves ÷ what SigUSD holders are owed, per UTC day, rebuilt from every bank mint and redeem. Approximate: uses that day’s SigUSD mint/redeem price, which includes the bank fee. Log scale.',
  reserves: 'ERG held by the bank at the end of each UTC day: every ERG paid in by mints minus every ERG paid out by redeems.',
  sigusd: 'SigUSD in circulation at the end of each UTC day: minted minus redeemed.',
  sigrsv: 'SigRSV in circulation at the end of each UTC day: minted minus redeemed.',
  flows: 'ERG paid into the bank by mints (green) and out of it by redeems (red), per UTC day.',
}

function Status({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full ${
        ok ? 'bg-ergo-up/10 text-ergo-up' : 'bg-ergo-down/10 text-ergo-down'
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-ergo-up' : 'bg-ergo-down'}`} />
      {label}: {ok ? 'open' : 'closed'}
    </span>
  )
}

function FlowTable({ title, f }: { title: string; f: SigmaUsdFlows | undefined }) {
  const row = (label: string, minted: number, redeemed: number, digits: number) => (
    <tr className="border-t border-ergo-border/60">
      <td className="py-2">{label}</td>
      <td className="py-2 text-right font-mono text-ergo-up">{minted ? `+${compactNumber(minted, digits)}` : '—'}</td>
      <td className="py-2 text-right font-mono text-ergo-down">{redeemed ? `−${compactNumber(redeemed, digits)}` : '—'}</td>
    </tr>
  )
  return (
    <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4">
      <div className="flex items-baseline justify-between mb-2">
        <h2 className="font-semibold text-sm">{title}</h2>
        <span className="text-ergo-muted text-xs">{f ? `${f.txs.toLocaleString('en-US')} bank transactions` : ''}</span>
      </div>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-ergo-muted text-xs uppercase tracking-wider">
            <th className="text-left font-medium py-1.5" />
            <th className="text-right font-medium py-1.5">Minted</th>
            <th className="text-right font-medium py-1.5">Redeemed</th>
          </tr>
        </thead>
        <tbody>
          {f ? (
            <>
              {row('SigUSD', f.sigusdMinted, f.sigusdRedeemed, 2)}
              {row('SigRSV', f.sigrsvMinted, f.sigrsvRedeemed, 2)}
              <tr className="border-t border-ergo-border/60">
                <td className="py-2">ERG</td>
                <td className="py-2 text-right font-mono text-ergo-up">{f.ergIn ? `+${formatCompactErg(f.ergIn)}` : '—'}</td>
                <td className="py-2 text-right font-mono text-ergo-down">{f.ergOut ? `−${formatCompactErg(f.ergOut)}` : '—'}</td>
              </tr>
            </>
          ) : (
            <tr>
              <td colSpan={3} className="py-4 text-center text-ergo-muted">
                Loading…
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  )
}

export function SigmaUsdTab() {
  const { data } = useChainMetric<SigmaUsdResponse>('sigmausd')
  const [metric, setMetric] = useState<Metric>('ratio')
  const [range, setRange] = useState<Range>('all')
  const s = data?.state

  const series = useMemo((): MetricSeries[] => {
    let days = data?.days ?? []
    if (range !== 'all') {
      const cutoff = new Date(Date.now() - Number(range) * 86_400_000).toISOString().slice(0, 10)
      days = days.filter((d) => d.date >= cutoff)
    }
    if (metric === 'flows') {
      return [
        { data: days.map((d) => ({ time: d.date, value: d.ergIn })), color: '#3FB950', type: 'histogram', title: 'In' },
        { data: days.map((d) => ({ time: d.date, value: d.ergOut })), color: '#F85149', type: 'histogram', title: 'Out' },
      ]
    }
    if (metric === 'ratio') {
      const pts = days.filter((d) => d.reserveRatioPct != null).map((d) => ({ time: d.date, value: d.reserveRatioPct! }))
      const flat = (v: number) => pts.map((p) => ({ time: p.time, value: v }))
      return [
        { data: pts, color: '#FF5722', title: 'Ratio' },
        { data: flat(data?.rules.minReserveRatioPct ?? 400), color: '#8B949E', dashed: true },
        { data: flat(data?.rules.maxReserveRatioPct ?? 800), color: '#8B949E', dashed: true },
      ]
    }
    const pick = metric === 'reserves' ? 'reservesErg' : metric === 'sigusd' ? 'sigusdCirculating' : 'sigrsvCirculating'
    return [
      {
        data: days.map((d) => ({ time: d.date, value: d[pick] })),
        color: metric === 'reserves' ? '#FF5722' : metric === 'sigusd' ? '#3FB950' : '#58A6FF',
        type: 'area',
      },
    ]
  }, [data, metric, range])

  const format = (v: number) => (metric === 'ratio' ? `${compactNumber(v, 0)}%` : compactNumber(v, 2))
  const ratioColor =
    s?.reserveRatioPct == null || !data
      ? ''
      : s.reserveRatioPct < data.rules.minReserveRatioPct
        ? 'text-ergo-down'
        : s.reserveRatioPct > data.rules.maxReserveRatioPct
          ? 'text-ergo-warn'
          : 'text-ergo-up'

  return (
    <>
      <p className="text-ergo-muted text-sm max-w-3xl mt-2">
        SigmaUSD’s bank holds ERG as collateral. SigUSD is a USD-pegged stablecoin minted against it; SigRSV is the reserve coin
        that absorbs ERG’s price swings and earns the bank’s fees. Minting SigUSD and redeeming SigRSV are only allowed while
        the reserve ratio is at least {data?.rules.minReserveRatioPct ?? 400}%; minting SigRSV only up to{' '}
        {data?.rules.maxReserveRatioPct ?? 800}%.
      </p>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 my-6">
        <StatCard
          label="Reserve ratio"
          value={<span className={ratioColor}>{s?.reserveRatioPct != null ? `${s.reserveRatioPct.toFixed(0)}%` : '—'}</span>}
          sub={s ? `${formatCompactErg(s.liabilitiesErg)} owed to SigUSD holders` : undefined}
        />
        <StatCard
          label="Reserves"
          value={s ? formatCompactErg(s.reservesErg) : '—'}
          sub={s ? `≈ $${compactNumber(s.reservesErg * s.ergUsd, 2)} at the oracle’s $${s.ergUsd.toFixed(4)}` : undefined}
        />
        <StatCard
          label="SigUSD"
          value={s ? compactNumber(s.sigusdCirculating, 2) : '—'}
          sub={s ? `In circulation · ${s.sigusdPriceErg.toFixed(3)} ERG each` : undefined}
        />
        <StatCard
          label="SigRSV"
          value={s ? compactNumber(s.sigrsvCirculating, 2) : '—'}
          sub={s ? `In circulation · ${s.sigrsvPriceErg.toPrecision(3)} ERG each` : undefined}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_360px] items-start">
      <div className="min-w-0">
      {s && (
        <div className="flex flex-wrap gap-2 mb-4">
          <Status ok={s.canMintSigUsd} label="Mint SigUSD" />
          <Status ok label="Redeem SigUSD" />
          <Status ok={s.canMintSigRsv} label="Mint SigRSV" />
          <Status ok={s.canRedeemSigRsv} label="Redeem SigRSV" />
        </div>
      )}

      <ChartPanel
        title="Bank history"
        controls={
          <div className="flex items-center gap-3 flex-wrap">
            <Pills options={METRICS} value={metric} onChange={setMetric} />
            <span className="w-px h-4 bg-ergo-border hidden sm:block" />
            <Pills options={RANGES} value={range} onChange={setRange} />
          </div>
        }
        footnote={FOOTNOTES[metric]}
      >
        {series[0]?.data.length ? (
          <MetricChart series={series} format={format} logScale={metric === 'ratio'} />
        ) : (
          <div className="h-[380px] flex items-center justify-center text-ergo-muted text-sm">{data ? 'No history yet.' : 'Loading…'}</div>
        )}
      </ChartPanel>
      </div>
      <SigmaUsdTradeForm />
      </div>

      <div className="grid gap-4 md:grid-cols-2 mt-4">
        <FlowTable title="Last 24 hours" f={data?.last24h} />
        <FlowTable title="Last 7 days" f={data?.last7d} />
      </div>
    </>
  )
}
