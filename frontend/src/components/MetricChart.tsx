import { useEffect, useRef } from 'react'
import {
  createChart,
  LineSeries,
  AreaSeries,
  HistogramSeries,
  ColorType,
  LineStyle,
  type IChartApi,
  type Time,
} from 'lightweight-charts'

export interface MetricSeries {
  data: { time: string; value: number }[]
  color: string
  type?: 'line' | 'area' | 'histogram'
  dashed?: boolean
  title?: string
}

// A daily time-series chart for the Chain Metrics tabs, styled like the
// existing ERG Holders chart. Rebuilt whenever the series change (the data
// is a few thousand points at most), and sized by a ResizeObserver so it
// also lays out correctly in a tab that was hidden when it mounted.
export function MetricChart({
  series,
  format,
  className = 'h-[380px]',
  logScale = false,
}: {
  series: MetricSeries[]
  format: (v: number) => string
  className?: string
  logScale?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const formatRef = useRef(format)
  formatRef.current = format

  useEffect(() => {
    const el = ref.current
    if (!el || series.every((s) => s.data.length === 0)) return
    const chart: IChartApi = createChart(el, {
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: '#8B949E' },
      grid: { vertLines: { color: '#1a1f28' }, horzLines: { color: '#1a1f28' } },
      width: el.clientWidth,
      height: el.clientHeight,
      // Years of daily points: let fitContent squeeze them all in instead
      // of stopping at the default 0.5px per bar and hiding the start.
      timeScale: { borderColor: '#242A33', minBarSpacing: 0.01 },
      rightPriceScale: { borderColor: '#242A33', mode: logScale ? 1 : 0 },
      crosshair: { mode: 0 },
      localization: { locale: 'en-US', priceFormatter: (v: number) => formatRef.current(v) },
    })

    for (const s of series) {
      const common = {
        color: s.color,
        title: s.title,
        priceLineVisible: false,
        lastValueVisible: !s.dashed,
        // Every Chain Metrics value is ≥ 0: without this the default
        // autoscale margin drew a -50K gridline under the bars.
        autoscaleInfoProvider: logScale
          ? undefined
          : (original: () => { priceRange: { minValue: number; maxValue: number } } | null) => {
              const res = original()
              if (res) res.priceRange.minValue = Math.max(0, res.priceRange.minValue)
              return res
            },
      }
      const data = s.data.map((p) => ({ time: p.time as Time, value: p.value }))
      if (s.type === 'histogram') {
        chart.addSeries(HistogramSeries, { ...common }).setData(data)
      } else if (s.type === 'area') {
        chart
          .addSeries(AreaSeries, {
            ...common,
            lineColor: s.color,
            topColor: `${s.color}55`,
            bottomColor: `${s.color}05`,
            lineWidth: 2,
          })
          .setData(data)
      } else {
        chart
          .addSeries(LineSeries, { ...common, lineWidth: 2, lineStyle: s.dashed ? LineStyle.Dashed : LineStyle.Solid })
          .setData(data)
      }
    }
    if (!logScale) chart.priceScale('right').applyOptions({ scaleMargins: { top: 0.1, bottom: 0 } })
    chart.timeScale().fitContent()

    const ro = new ResizeObserver(() => {
      if (el.clientWidth > 0) chart.applyOptions({ width: el.clientWidth, height: el.clientHeight })
    })
    ro.observe(el)
    return () => {
      ro.disconnect()
      chart.remove()
    }
  }, [series, logScale])

  return <div ref={ref} className={`w-full ${className}`} />
}

export function StatCard({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4 flex flex-col gap-1.5 min-w-0">
      <span className="text-ergo-muted text-xs uppercase tracking-wider">{label}</span>
      <span className="font-mono font-bold text-xl truncate">{value}</span>
      {sub != null && <span className="text-ergo-muted text-xs">{sub}</span>}
    </div>
  )
}

export function Pills<K extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly { key: K; label: string }[]
  value: K
  onChange: (k: K) => void
}) {
  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          onClick={() => onChange(o.key)}
          className={`text-xs font-semibold px-2.5 py-1 rounded-full transition-colors ${
            value === o.key ? 'bg-ergo-orange/15 text-ergo-orange' : 'text-ergo-muted hover:text-ergo-text'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function ChartPanel({
  title,
  controls,
  footnote,
  children,
}: {
  title: string
  controls?: React.ReactNode
  footnote?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4">
      <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
        <h2 className="font-semibold text-sm">{title}</h2>
        {controls}
      </div>
      {children}
      {footnote && <p className="text-ergo-muted text-[0.65rem] text-center pt-2 leading-relaxed">{footnote}</p>}
    </section>
  )
}

export function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-ergo-orange/10 border border-ergo-orange/30 text-ergo-orange text-xs rounded-lg p-3 my-4 max-w-2xl">
      {children}
    </div>
  )
}

export function compactNumber(n: number, digits = 1): string {
  const abs = Math.abs(n)
  if (abs >= 1e15) return `${(n / 1e15).toFixed(digits)}P`
  if (abs >= 1e12) return `${(n / 1e12).toFixed(digits)}T`
  if (abs >= 1e9) return `${(n / 1e9).toFixed(digits)}B`
  if (abs >= 1e6) return `${(n / 1e6).toFixed(digits)}M`
  if (abs >= 1e3) return `${(n / 1e3).toFixed(digits)}K`
  return n.toLocaleString('en-US', { maximumFractionDigits: abs >= 10 ? 0 : 2 })
}

export function etaLabel(ms: number | null): string {
  if (ms == null) return '—'
  const d = new Date(ms)
  const days = Math.round((ms - Date.now()) / 86_400_000)
  const date = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  if (days < 1) return `${date} (today)`
  if (days < 60) return `${date} (in ${days} days)`
  if (days < 730) return `${date} (in ~${Math.round(days / 30)} months)`
  return `${date} (in ~${Math.round(days / 365)} years)`
}
