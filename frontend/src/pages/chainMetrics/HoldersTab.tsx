import { useMemo, useState } from 'react'
import { useErgHolders, ergHoldersCaughtUp, ergHoldersIsStale, type HolderCounts } from '../../hooks/useErgHolders.ts'
import { useChainMetric, type DistributionResponse } from '../../hooks/useChainMetric.ts'
import { MetricChart, StatCard, Pills, ChartPanel, Notice, compactNumber } from '../../components/MetricChart.tsx'
import { getWalletTier } from '../../lib/walletTiers.ts'

// Holder counts come from a genesis-to-now replay of every block (see
// backend prices/ergHolders.ts): nothing else retains ERG's historical
// balance distribution.
const SERIES = [
  { key: 'totalHolders', label: 'All holders', color: '#FF5722' },
  { key: 'gte100', label: '≥ 100 ERG', color: '#3FB950' },
  { key: 'gte1000', label: '≥ 1,000 ERG', color: '#58A6FF' },
  { key: 'gte10000', label: '≥ 10,000 ERG', color: '#D29922' },
  { key: 'gte100000', label: '≥ 100,000 ERG', color: '#F85149' },
] as const satisfies readonly { key: keyof HolderCounts; label: string; color: string }[]
type SeriesKey = (typeof SERIES)[number]['key']

const tierRange = (min: number, next: number | undefined) =>
  next == null ? `≥ ${compactNumber(min, 0)}` : min === 0 ? `< ${compactNumber(next, 0)}` : `${compactNumber(min, 0)} – ${compactNumber(next, 0)}`

export function HoldersTab() {
  const { data, loading } = useErgHolders()
  const { data: dist } = useChainMetric<DistributionResponse>('distribution', 5 * 60_000)
  const [active, setActive] = useState<SeriesKey>('totalHolders')

  const history = data?.history ?? []
  const lastCompleteDate = history.length > 0 ? history[history.length - 1].date : null
  const caughtUp = data != null && ergHoldersCaughtUp(data.backfill)
  const stale = data != null && ergHoldersIsStale(data.backfill)
  const current = data?.current ?? null
  const activeSeries = SERIES.find((s) => s.key === active)!

  const series = useMemo(
    () => [{ data: history.map((h) => ({ time: h.date, value: h[active] })), color: activeSeries.color }],
    [history, active, activeSeries.color],
  )

  const concentrationSeries = useMemo(() => {
    const c = dist?.concentration ?? []
    return [
      { data: c.filter((p) => p.top10Pct != null).map((p) => ({ time: p.date, value: p.top10Pct! })), color: '#F85149', title: 'Top 10' },
      { data: c.filter((p) => p.top100Pct != null).map((p) => ({ time: p.date, value: p.top100Pct! })), color: '#D29922', title: 'Top 100' },
    ]
  }, [dist])

  const totalWallets = dist?.tiers.reduce((s, t) => s + t.wallets, 0) ?? 0
  const maxErgShare = dist ? Math.max(...dist.tiers.map((t) => t.erg / dist.walletsErg), 0.0001) : 1

  return (
    <>
      {stale && (
        <div className="bg-ergo-down/10 border border-ergo-down/30 text-ergo-down text-xs rounded-lg p-3 my-4 max-w-2xl">
          The backend hasn't checked in with the node recently, so these numbers may be stale rather than still catching up.
        </div>
      )}

      {!caughtUp && !stale && (
        <Notice>
          Rebuilding ERG's holder history by replaying the whole chain from genesis (nothing else keeps it). It currently
          reaches <span className="font-mono font-semibold">{lastCompleteDate ?? '…'}</span> and keeps advancing on its own.
        </Notice>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5 my-6">
        {SERIES.map((s) => (
          <StatCard
            key={s.key}
            label={s.label}
            value={loading && !current ? '—' : (current?.[s.key] ?? 0).toLocaleString('en-US')}
          />
        ))}
      </div>

      <ChartPanel
        title="Wallets holding ERG, by size"
        controls={<Pills options={SERIES.map((s) => ({ key: s.key, label: s.label }))} value={active} onChange={setActive} />}
        footnote="One point per completed UTC day. Wallet (P2PK) addresses only: ERG held by contracts (pools, vaults, bank reserves) never counts as a holder, the same rule used everywhere on this site."
      >
        {history.length > 0 ? (
          <MetricChart series={series} format={(v) => Math.round(v).toLocaleString('en-US')} className="h-[420px]" />
        ) : (
          <div className="h-[420px] flex items-center justify-center text-ergo-muted text-sm">
            {loading ? 'Loading…' : 'No history yet. The genesis replay hasn’t reached a full day.'}
          </div>
        )}
      </ChartPanel>

      <div className="grid gap-4 lg:grid-cols-5 mt-4">
        <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4 lg:col-span-3">
          <h2 className="font-semibold text-sm mb-3">Wealth distribution</h2>
          {dist ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-ergo-muted text-xs uppercase tracking-wider">
                    <th className="text-left font-medium py-2">Tier</th>
                    <th className="text-right font-medium py-2">Balance (ERG)</th>
                    <th className="text-right font-medium py-2">Wallets</th>
                    <th className="text-left font-medium py-2 pl-4 w-[38%]">Share of wallet-held ERG</th>
                  </tr>
                </thead>
                <tbody>
                  {[...dist.tiers].reverse().map((t, idx, arr) => {
                    const tier = getWalletTier(t.minErg)
                    const next = arr[idx - 1]?.minErg
                    const share = dist.walletsErg > 0 ? t.erg / dist.walletsErg : 0
                    return (
                      <tr key={t.minErg} className="border-t border-ergo-border/60">
                        <td className="py-2 whitespace-nowrap">
                          <span className="mr-1.5">{tier.emoji}</span>
                          {tier.name}
                        </td>
                        <td className="py-2 text-right font-mono text-ergo-muted whitespace-nowrap">{tierRange(t.minErg, next)}</td>
                        <td className="py-2 text-right font-mono">
                          {t.wallets.toLocaleString('en-US')}
                          <div className="text-ergo-muted text-[0.65rem]">
                            {totalWallets ? `${((t.wallets / totalWallets) * 100).toFixed(t.wallets / totalWallets < 0.01 ? 2 : 1)}%` : ''}
                          </div>
                        </td>
                        <td className="py-2 pl-4">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-1.5 bg-ergo-raised rounded-full overflow-hidden">
                              <div className="h-full bg-ergo-orange rounded-full" style={{ width: `${(share / maxErgShare) * 100}%` }} />
                            </div>
                            <span className="font-mono text-xs w-20 text-right">
                              {(share * 100).toFixed(1)}%
                              <div className="text-ergo-muted text-[0.65rem]">{compactNumber(t.erg, 1)}</div>
                            </span>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-ergo-muted text-sm">Loading…</p>
          )}
          {dist && !dist.caughtUp && (
            <p className="text-ergo-muted text-[0.7rem] mt-2">As of where the holder replay has reached, not the current block yet.</p>
          )}
        </section>

        <div className="lg:col-span-2 flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3.5">
            <StatCard
              label="Top 10 wallets"
              value={dist && dist.walletsErg > 0 ? `${((dist.top10Erg / dist.walletsErg) * 100).toFixed(1)}%` : '—'}
              sub={dist ? `${compactNumber(dist.top10Erg, 2)} ERG` : undefined}
            />
            <StatCard
              label="Top 100 wallets"
              value={dist && dist.walletsErg > 0 ? `${((dist.top100Erg / dist.walletsErg) * 100).toFixed(1)}%` : '—'}
              sub={dist ? `${compactNumber(dist.top100Erg, 2)} ERG` : undefined}
            />
          </div>
          <p className="text-ergo-muted text-[0.7rem] leading-relaxed -mt-1">
            Share of all ERG held in wallets. The largest wallets include exchanges' hot and cold wallets, which hold ERG for
            many users.
          </p>
          <ChartPanel title="Concentration over time" footnote="Share of wallet-held ERG, per UTC day, from the genesis replay.">
            {concentrationSeries[0].data.length >= 2 ? (
              <MetricChart series={concentrationSeries} format={(v) => `${v.toFixed(1)}%`} className="h-[200px]" />
            ) : (
              <div className="h-[100px] flex items-center justify-center text-ergo-muted text-xs text-center px-4">
                Filled in by the genesis replay as it goes. The chart appears once it has two days.
              </div>
            )}
          </ChartPanel>
        </div>
      </div>
    </>
  )
}
