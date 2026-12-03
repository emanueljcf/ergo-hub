import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { createChart, LineSeries, ColorType, type IChartApi, type ISeriesApi, type Time } from 'lightweight-charts'
import { useErgHolders, ergHoldersCaughtUp, ergHoldersIsStale, type HolderCounts } from '../hooks/useErgHolders.ts'
import { PoolHashratePanel } from '../components/PoolHashratePanel.tsx'

const TABS = [
  { key: 'holders', label: 'ERG Holders' },
  { key: 'pools', label: 'Mining Pools' },
] as const satisfies readonly { key: string; label: string }[]

// The first metric in what's meant to be a growing "Chain Metrics"
// category — real, chain-wide stats that don't belong to any one token.
// See backend prices/ergHolders.ts for how this one is actually computed
// (a genesis-to-now replay, not a live query — nothing else on Ergo
// retains historical ERG balance distribution).
const SERIES = [
  { key: 'totalHolders', label: 'All holders', color: '#FF5722' },
  { key: 'gte100', label: '≥ 100 ERG', color: '#3FB950' },
  { key: 'gte1000', label: '≥ 1,000 ERG', color: '#58A6FF' },
  { key: 'gte10000', label: '≥ 10,000 ERG', color: '#D29922' },
  { key: 'gte100000', label: '≥ 100,000 ERG', color: '#F85149' },
] as const satisfies readonly { key: keyof HolderCounts; label: string; color: string }[]

export function ChainMetrics() {
  const { data, loading } = useErgHolders()
  // In the URL (?tab=pools) so a tab can be linked to and survives reload.
  const [searchParams, setSearchParams] = useSearchParams()
  const tab: (typeof TABS)[number]['key'] = searchParams.get('tab') === 'pools' ? 'pools' : 'holders'
  const setTab = (key: (typeof TABS)[number]['key']) =>
    setSearchParams(key === 'holders' ? {} : { tab: key }, { replace: true })
  const [activeSeries, setActiveSeries] = useState<(typeof SERIES)[number]>(SERIES[0])
  const chartContainerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const seriesRef = useRef<ISeriesApi<'Line'> | null>(null)

  const history = data?.history ?? []
  const lastCompleteDate = history.length > 0 ? history[history.length - 1].date : null
  // Backfill is a one-time, genesis-to-now replay (see the backend
  // module's own comment on why this can take real days) — this is
  // real, honest progress, not a spinner: it tells you exactly how far
  // back the history already reaches. Compared by block height against
  // the live tip (not by date — "last complete day" can never equal
  // "today" by definition, which made the previous version of this flag
  // never clear even once fully caught up).
  const caughtUp = data != null && ergHoldersCaughtUp(data.backfill)
  const stale = data != null && ergHoldersIsStale(data.backfill)

  useEffect(() => {
    if (!chartContainerRef.current || history.length === 0) return
    const container = chartContainerRef.current

    const chart = createChart(container, {
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: '#8B949E' },
      grid: { vertLines: { color: '#1a1f28' }, horzLines: { color: '#1a1f28' } },
      width: container.clientWidth,
      height: container.clientHeight,
      timeScale: { borderColor: '#242A33' },
      rightPriceScale: { borderColor: '#242A33' },
      crosshair: { mode: 0 },
      localization: { locale: 'en-US' },
    })
    chartRef.current = chart

    const series = chart.addSeries(LineSeries, {
      color: activeSeries.color,
      lineWidth: 2,
      priceFormat: { type: 'volume', precision: 0 },
      // A holder count can't be negative — without this the default
      // autoscale margin drew a -25K gridline under the 2021 lows.
      autoscaleInfoProvider: (original: () => { priceRange: { minValue: number; maxValue: number } } | null) => {
        const res = original()
        if (res) res.priceRange.minValue = Math.max(0, res.priceRange.minValue)
        return res
      },
    })
    chart.priceScale('right').applyOptions({ scaleMargins: { top: 0.1, bottom: 0 } })
    seriesRef.current = series

    const onResize = () => chart.applyOptions({ width: container.clientWidth })
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      chart.remove()
      chartRef.current = null
      seriesRef.current = null
    }
    // Deliberately only recreated when the underlying data actually
    // changes shape (new days arriving) — switching which threshold is
    // selected just re-colors/re-populates the same series (see the
    // effect below), not a full chart teardown/rebuild.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history.length])

  useEffect(() => {
    if (!seriesRef.current) return
    seriesRef.current.applyOptions({ color: activeSeries.color })
    seriesRef.current.setData(history.map((h) => ({ time: h.date as Time, value: h[activeSeries.key] })))
    chartRef.current?.timeScale().fitContent()
  }, [history, activeSeries])

  const currentCounts = useMemo(() => data?.current ?? null, [data])

  return (
    <div className="px-3 py-4 md:px-6 md:py-6">
      <div className="mb-1">
        <h1 className="text-xl font-bold tracking-tight">Chain Metrics</h1>
        <p className="text-ergo-muted text-sm mt-1 max-w-2xl">
          Real, chain-wide statistics that don't belong to any one token.
        </p>
      </div>

      <div className="flex items-center gap-1.5 my-4">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`text-sm font-semibold px-3 py-1.5 rounded-md transition-colors ${
              tab === t.key ? 'bg-ergo-orange/15 text-ergo-orange' : 'text-ergo-muted hover:text-ergo-text'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Kept mounted (just hidden) rather than conditionally rendered —
          the lightweight-charts instance below is built once around this
          tab's own container div; unmounting that div when switching tabs
          away and back would leave the chart attached to a detached node
          with nothing to re-attach it, since its own effect doesn't depend
          on `tab` and so never reruns on the way back. */}
      <div className={tab === 'holders' ? '' : 'hidden'}>
      {stale && (
        <div className="bg-ergo-down/10 border border-ergo-down/30 text-ergo-down text-xs rounded-lg p-3 my-4 max-w-2xl">
          The backend hasn't checked in with the node recently — these numbers may be stale rather than just "still
          catching up." (This is exactly what happened, silently, for ~50 days during a real server outage — now
          surfaced here instead of going unnoticed.)
        </div>
      )}

      {!caughtUp && !stale && (
        <div className="bg-ergo-orange/10 border border-ergo-orange/30 text-ergo-orange text-xs rounded-lg p-3 my-4 max-w-2xl">
          Reconstructing ERG's real holder history from genesis — a real, one-time replay of the entire chain, not a
          live query (nothing else retains this). Real history currently reaches{' '}
          <span className="font-mono font-semibold">{lastCompleteDate ?? '…'}</span> and keeps advancing on its own;
          this can take real days given how much chain history there is to walk. This page updates itself as it
          goes — no need to keep it open.
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5 my-6">
        {SERIES.map((s) => (
          <div key={s.key} className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4 flex flex-col gap-1.5">
            <span className="text-ergo-muted text-xs uppercase tracking-wider">{s.label}</span>
            <span className="font-mono font-bold text-xl">
              {loading && !currentCounts ? '—' : (currentCounts?.[s.key] ?? 0).toLocaleString('en-US')}
            </span>
          </div>
        ))}
      </div>

      <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4">
        <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
          <h2 className="font-semibold text-sm">Wallets holding ERG, by tier</h2>
          <div className="flex items-center gap-1.5 flex-wrap">
            {SERIES.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => setActiveSeries(s)}
                className={`text-xs font-semibold px-2.5 py-1 rounded-full transition-colors ${
                  activeSeries.key === s.key
                    ? 'bg-ergo-orange/15 text-ergo-orange'
                    : 'text-ergo-muted hover:text-ergo-text'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
        {history.length > 0 ? (
          <div ref={chartContainerRef} className="w-full h-[420px]" />
        ) : (
          <div className="h-[420px] flex items-center justify-center">
            <p className="text-ergo-muted text-sm">
              {loading ? 'Loading…' : 'No history yet — the genesis replay hasn’t reached a full day yet.'}
            </p>
          </div>
        )}
        <p className="text-ergo-muted text-[0.65rem] text-center pt-2">
          One point per completed UTC day, real P2PK addresses only (contract-held ERG — pools, vaults, bank
          reserves — never counts as a "holder" here, same rule used everywhere else on this site).
        </p>
      </section>
      </div>

      <div className={tab === 'pools' ? '' : 'hidden'}>
        <PoolHashratePanel />
      </div>
    </div>
  )
}
