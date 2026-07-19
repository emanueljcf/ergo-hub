import { useEffect, useRef } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { createChart, CandlestickSeries, ColorType, type IChartApi } from 'lightweight-charts'
import { ArrowLeft, Star } from 'lucide-react'
import { findToken, erg, formatPrice, formatCompactUsd, generateCandles } from '../lib/tokens.ts'
import { TokenIcon } from '../components/TokenIcon.tsx'
import { ChangeChip } from '../components/ChangeChip.tsx'
import { useWallet } from '../hooks/useWallet.tsx'
import { useFavorites } from '../hooks/useFavorites.tsx'
import ergoLogo from '../assets/ergo-logo.svg'

export function TokenDetail() {
  const { symbol = '' } = useParams()
  const navigate = useNavigate()
  const wallet = useWallet()
  const { isFavorite, toggleFavorite } = useFavorites()
  const chartContainerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)

  const isErg = symbol.toUpperCase() === 'ERG'
  const token = isErg ? null : findToken(symbol)

  const data = isErg
    ? {
        symbol: 'ERG',
        name: 'Ergo',
        color: '#FF5722',
        price: erg.price,
        periods: erg.periods,
        volume24h: erg.volume24h,
        marketCap: erg.marketCap,
        holders: erg.holders,
      }
    : token
      ? {
          symbol: token.symbol,
          name: token.name,
          color: token.color,
          price: token.price,
          periods: token.periods,
          volume24h: token.volume24h,
          marketCap: token.marketCap,
          holders: token.holders,
        }
      : null

  useEffect(() => {
    if (!chartContainerRef.current || !data) return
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

    const series = chart.addSeries(CandlestickSeries, {
      upColor: '#3FB950',
      downColor: '#F85149',
      borderVisible: false,
      wickUpColor: '#3FB950',
      wickDownColor: '#F85149',
    })

    const seed = data.symbol.split('').reduce((sum, ch) => sum + ch.charCodeAt(0), 0)
    series.setData(generateCandles(data.price, seed))
    chart.timeScale().fitContent()

    const onResize = () => chart.applyOptions({ width: container.clientWidth })
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      chart.remove()
      chartRef.current = null
    }
  }, [data?.symbol, data?.price])

  if (!data) {
    return (
      <div className="px-6 py-16 text-center">
        <p className="text-ergo-muted mb-4">Token not found.</p>
        <button onClick={() => navigate('/')} className="text-ergo-orange underline text-sm">
          Back to Ecosystem
        </button>
      </div>
    )
  }

  const active = isFavorite(data.symbol)

  return (
    <div className="px-6 py-6">
      <button
        onClick={() => navigate(-1)}
        className="flex items-center gap-1.5 text-ergo-muted hover:text-ergo-text text-sm mb-4 transition-colors"
      >
        <ArrowLeft size={14} /> Back
      </button>

      <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
        <div className="flex items-center gap-3">
          {isErg ? (
            <span className="w-11 h-11 rounded-full bg-ergo-orange flex items-center justify-center p-2 flex-none">
              <img src={ergoLogo} alt="Ergo" className="w-full h-full" />
            </span>
          ) : (
            <TokenIcon symbol={data.symbol} color={data.color} size={44} />
          )}
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold">{data.name}</h1>
              {!isErg && <span className="text-ergo-muted text-sm font-mono">{data.symbol}/ERG</span>}
            </div>
            <span className="font-mono font-semibold text-ergo-orange">{formatPrice(data.price)}</span>
          </div>
        </div>

        <button
          onClick={() => {
            if (wallet.status === 'connected') toggleFavorite(data.symbol, data.name)
            else wallet.connect()
          }}
          className="flex items-center gap-1.5 text-sm font-semibold px-3 py-2 rounded-md border border-ergo-chrome/20 hover:border-ergo-orange/40 transition-colors"
        >
          <Star size={14} className={active ? 'text-ergo-orange' : 'text-ergo-muted'} fill={active ? 'currentColor' : 'none'} />
          {active ? 'Favorited' : 'Add to favorites'}
        </button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-6 items-start">
        <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4">
          <div ref={chartContainerRef} className="w-full h-[420px]" />
        </section>

        <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4.5 flex flex-col gap-3">
          <h2 className="font-semibold text-sm mb-1">Token Info</h2>
          <div className="flex items-center justify-between text-sm">
            <span className="text-ergo-muted">Price</span>
            <span className="font-mono font-semibold">{formatPrice(data.price)}</span>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-ergo-muted">1h</span>
            <ChangeChip value={data.periods.h1.changePct} />
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-ergo-muted">24h</span>
            <ChangeChip value={data.periods.h24.changePct} />
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-ergo-muted">7d</span>
            <ChangeChip value={data.periods.d7.changePct} />
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-ergo-muted">1m</span>
            <ChangeChip value={data.periods.m1.changePct} />
          </div>
          <div className="h-px bg-ergo-border my-1" />
          <div className="flex items-center justify-between text-sm">
            <span className="text-ergo-muted">24h Volume</span>
            <span className="font-mono font-semibold">{formatCompactUsd(data.volume24h)}</span>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-ergo-muted">Market Cap</span>
            <span className="font-mono font-semibold">{formatCompactUsd(data.marketCap)}</span>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-ergo-muted">Holders</span>
            <span className="font-mono font-semibold">{data.holders.toLocaleString('en-US')}</span>
          </div>
        </section>
      </div>

      <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg mt-6 p-8 text-center text-ergo-muted text-sm">
        Recent activity, holder breakdown, and swap — coming soon.
      </section>

      <footer className="pt-6 text-ergo-muted text-xs">
        Illustrative chart and numbers — not yet wired to the Explorer API or CoinGecko.
      </footer>
    </div>
  )
}
