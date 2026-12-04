import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useChainMetric, type DexResponse } from '../../hooks/useChainMetric.ts'
import { MetricChart, StatCard, Pills, ChartPanel, compactNumber } from '../../components/MetricChart.tsx'
import { formatCompactErg } from '../../lib/tokens.ts'

const METRICS = [
  { key: 'volume', label: 'Volume' },
  { key: 'trades', label: 'Trades' },
  { key: 'traders', label: 'Traders' },
] as const
type Metric = (typeof METRICS)[number]['key']

const RANGES = [
  { key: '90', label: '90D' },
  { key: '365', label: '1Y' },
  { key: 'all', label: 'All' },
] as const
type Range = (typeof RANGES)[number]['key']

export function DexTab() {
  const { data } = useChainMetric<DexResponse>('dex', 5 * 60_000)
  const [metric, setMetric] = useState<Metric>('volume')
  const [range, setRange] = useState<Range>('365')

  const series = useMemo(() => {
    let days = data?.days ?? []
    if (range !== 'all') {
      const cutoff = new Date(Date.now() - Number(range) * 86_400_000).toISOString().slice(0, 10)
      days = days.filter((d) => d.date >= cutoff)
    }
    const main = {
      data: days.map((d) => ({
        time: d.date,
        value: metric === 'volume' ? d.volumeErg : metric === 'trades' ? d.trades : d.traders,
      })),
      color: metric === 'volume' ? '#FF5722' : metric === 'trades' ? '#58A6FF' : '#3FB950',
      type: 'histogram' as const,
    }
    if (metric !== 'volume') return [main]
    // Drawn over the total, so each bar reads as DEX pools (orange) on top
    // of the SigmaUSD bank's part (blue).
    return [main, { data: days.map((d) => ({ time: d.date, value: d.bankVolumeErg })), color: '#58A6FF', type: 'histogram' as const }]
  }, [data, metric, range])

  return (
    <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 my-6">
        <StatCard
          label="Volume (24h)"
          value={data ? formatCompactErg(data.last24h.volumeErg) : '—'}
          sub={
            data
              ? `${formatCompactErg(data.last24h.bankVolumeErg)} of it via the SigmaUSD bank · ${formatCompactErg(data.last7d.volumeErg)} over 7 days`
              : undefined
          }
        />
        <StatCard label="Trades (24h)" value={data ? data.last24h.trades.toLocaleString('en-US') : '—'} sub={data ? `${data.last7d.trades.toLocaleString('en-US')} over 7 days` : undefined} />
        <StatCard label="Traders (24h)" value={data ? data.last24h.traders.toLocaleString('en-US') : '—'} sub={data ? `${data.last7d.traders.toLocaleString('en-US')} distinct over 7 days` : undefined} />
        <StatCard
          label="Avg trade (7d)"
          value={data && data.last7d.trades ? formatCompactErg(data.last7d.volumeErg / data.last7d.trades) : '—'}
          sub="Volume ÷ trades"
        />
      </div>

      <ChartPanel
        title="DEX activity per day"
        controls={
          <div className="flex items-center gap-3 flex-wrap">
            <Pills options={METRICS} value={metric} onChange={setMetric} />
            <span className="w-px h-4 bg-ergo-border hidden sm:block" />
            <Pills options={RANGES} value={range} onChange={setRange} />
          </div>
        }
        footnote={
          metric === 'volume'
            ? 'From this site’s own swap ledger: every pair on every DEX pool we detect, for every token we track, each swap counted once, plus SigUSD/SigRSV minted and redeemed through the SigmaUSD bank (blue part of each bar). Token-to-token swaps (RSN → rsFIRO) are valued at their tokens’ own ERG-market prices.'
            : 'From this site’s own swap ledger: DEX pools and the SigmaUSD bank, each swap counted once.'
        }
      >
        {series[0].data.length > 0 ? (
          <MetricChart series={series} format={(v) => compactNumber(v, 1)} />
        ) : (
          <div className="h-[380px] flex items-center justify-center text-ergo-muted text-sm">{data ? 'No trades in this range.' : 'Loading…'}</div>
        )}
      </ChartPanel>

      <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4 mt-4">
        <h2 className="font-semibold text-sm mb-2">Most traded tokens (7 days)</h2>
        <p className="text-ergo-muted text-[0.7rem] mb-2">A token-to-token swap counts toward both of its tokens, so shares can add up to more than 100%.</p>
        {data && data.topTokens7d.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-ergo-muted text-xs uppercase tracking-wider">
                  <th className="text-left font-medium py-2 w-8">#</th>
                  <th className="text-left font-medium py-2">Token</th>
                  <th className="text-right font-medium py-2">Volume</th>
                  <th className="text-right font-medium py-2">Share</th>
                  <th className="text-right font-medium py-2">Trades</th>
                  <th className="text-right font-medium py-2">Traders</th>
                </tr>
              </thead>
              <tbody>
                {data.topTokens7d.map((t, i) => (
                  <tr key={t.tokenId} className="border-t border-ergo-border/60 hover:bg-white/[0.02]">
                    <td className="py-2 text-ergo-muted font-mono text-xs">{i + 1}</td>
                    <td className="py-2">
                      <Link to={`/tokens/${t.tokenId}`} className="font-medium hover:text-ergo-orange transition-colors">
                        {t.symbol}
                      </Link>
                    </td>
                    <td className="py-2 text-right font-mono">{formatCompactErg(t.volumeErg)}</td>
                    <td className="py-2 text-right font-mono text-ergo-muted">
                      {data.last7d.volumeErg > 0 ? `${((t.volumeErg / data.last7d.volumeErg) * 100).toFixed(1)}%` : '—'}
                    </td>
                    <td className="py-2 text-right font-mono">{t.trades.toLocaleString('en-US')}</td>
                    <td className="py-2 text-right font-mono">{t.traders.toLocaleString('en-US')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-ergo-muted text-sm py-4 text-center">{data ? 'No trades in the last 7 days.' : 'Loading…'}</p>
        )}
      </section>
    </>
  )
}
