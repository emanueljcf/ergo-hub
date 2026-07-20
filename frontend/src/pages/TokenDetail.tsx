import { useEffect, useRef, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { createChart, CandlestickSeries, ColorType, type IChartApi } from 'lightweight-charts'
import { ArrowLeft, Star } from 'lucide-react'
import {
  findToken,
  erg,
  colorForSymbol,
  formatPrice,
  formatErgPrice,
  formatCompactUsd,
  formatCompactErg,
  generateCandles,
  type Periods,
} from '../lib/tokens.ts'
import { TokenIcon } from '../components/TokenIcon.tsx'
import { ChangeChip } from '../components/ChangeChip.tsx'
import { CurrencyToggle, type Currency } from '../components/CurrencyToggle.tsx'
import { useWallet } from '../hooks/useWallet.tsx'
import { useFavorites } from '../hooks/useFavorites.tsx'
import { usePrices } from '../hooks/usePrices.ts'
import ergoLogo from '../assets/ergo-logo.svg'

export function TokenDetail() {
  const { symbol = '' } = useParams()
  const navigate = useNavigate()
  const wallet = useWallet()
  const { isFavorite, toggleFavorite } = useFavorites()
  const prices = usePrices()
  const [currency, setCurrency] = useState<Currency>('USD')
  const chartContainerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)

  const isErg = symbol.toUpperCase() === 'ERG'
  const token = isErg ? null : findToken(symbol)
  // Untracked but real: any ERG-quoted token from Spectrum's full market
  // list that we don't curate metadata for.
  const listEntry = !isErg && !token ? prices?.list?.find((e) => e.symbol === symbol) : undefined

  const data = isErg
    ? {
        symbol: 'ERG',
        name: 'Ergo',
        color: '#FF5722',
        logo: undefined as string | undefined,
        price: erg.price,
        periods: erg.periods as Periods | null,
        volume24h: erg.volume24h,
        marketCap: erg.marketCap as number | null,
        holders: erg.holders as number | null,
      }
    : token
      ? {
          symbol: token.symbol,
          name: token.name,
          color: token.color,
          logo: token.logo,
          price: token.price,
          periods: token.periods as Periods | null,
          volume24h: token.volume24h,
          marketCap: token.marketCap as number | null,
          holders: token.holders as number | null,
        }
      : listEntry
        ? {
            symbol: listEntry.symbol,
            name: listEntry.symbol,
            color: colorForSymbol(listEntry.symbol),
            logo: undefined as string | undefined,
            price: listEntry.priceUsd ?? 0,
            periods: null as Periods | null,
            volume24h: listEntry.volumeUsd ?? 0,
            marketCap: null as number | null,
            holders: null as number | null,
          }
        : null

  const ergUsd = prices?.ergUsd ?? erg.price
  const real = data ? prices?.tokens[data.symbol] : undefined

  // Real price when Spectrum has a liquid pool for this token; otherwise
  // fall back to the illustrative mock so the page still renders something.
  const priceUsd = isErg ? ergUsd : (real?.priceUsd ?? data?.price ?? 0)
  const priceErg = isErg ? 1 : (real?.priceErg ?? (data ? data.price / ergUsd : 0))
  const volumeUsd = isErg ? data?.volume24h ?? 0 : (real?.volumeUsd ?? data?.volume24h ?? 0)
  const volumeErg = isErg ? (data?.volume24h ?? 0) / ergUsd : (real?.volumeErg ?? (data ? data.volume24h / ergUsd : 0))

  const chartAnchorPrice = currency === 'USD' ? priceUsd : priceErg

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
    series.setData(generateCandles(chartAnchorPrice, seed))
    chart.timeScale().fitContent()

    const onResize = () => chart.applyOptions({ width: container.clientWidth })
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      chart.remove()
      chartRef.current = null
    }
  }, [data?.symbol, chartAnchorPrice])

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
  const displayPrice = currency === 'USD' ? formatPrice(priceUsd) : formatErgPrice(priceErg)
  const displayVolume = currency === 'USD' ? formatCompactUsd(volumeUsd) : formatCompactErg(volumeErg)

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
            <TokenIcon symbol={data.symbol} color={data.color} logo={data.logo} size={44} />
          )}
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold">{data.name}</h1>
              {!isErg && <span className="text-ergo-muted text-sm font-mono">{data.symbol}/ERG</span>}
            </div>
            <span className="font-mono font-semibold text-ergo-orange">{displayPrice}</span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {!isErg && <CurrencyToggle value={currency} onChange={setCurrency} />}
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
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-6 items-start">
        <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4">
          <div ref={chartContainerRef} className="w-full h-[420px]" />
        </section>

        <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4.5 flex flex-col gap-3">
          <h2 className="font-semibold text-sm mb-1">Token Info</h2>
          <div className="flex items-center justify-between text-sm">
            <span className="text-ergo-muted">Price</span>
            <span className="font-mono font-semibold">{displayPrice}</span>
          </div>
          {(['h1', 'h24', 'd7', 'm1'] as const).map((period) => (
            <div key={period} className="flex items-center justify-between text-sm">
              <span className="text-ergo-muted">{{ h1: '1h', h24: '24h', d7: '7d', m1: '1m' }[period]}</span>
              {data.periods ? (
                <ChangeChip value={data.periods[period].changePct} />
              ) : (
                <span className="font-mono text-ergo-muted">—</span>
              )}
            </div>
          ))}
          <div className="h-px bg-ergo-border my-1" />
          <div className="flex items-center justify-between text-sm">
            <span className="text-ergo-muted">24h Volume</span>
            <span className="font-mono font-semibold">{displayVolume}</span>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-ergo-muted">Market Cap</span>
            <span className="font-mono font-semibold">
              {(() => {
                const v = real?.marketCapUsd ?? data.marketCap
                return v != null ? formatCompactUsd(v) : '—'
              })()}
            </span>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-ergo-muted">Holders</span>
            <span className="font-mono font-semibold">
              {(() => {
                const v = real?.holders ?? data.holders
                return v != null ? v.toLocaleString('en-US') : '—'
              })()}
            </span>
          </div>
        </section>
      </div>

      <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg mt-6 p-8 text-center text-ergo-muted text-sm">
        Recent activity, holder breakdown, and swap — coming soon.
      </section>

      <footer className="pt-6 text-ergo-muted text-xs">
        {real || isErg || listEntry
          ? 'Price and volume are live from Spectrum Finance + CoinGecko. Chart history is still illustrative (anchored to the real current price).'
          : 'Illustrative chart and numbers — not yet wired to a live price source for this token.'}
      </footer>
    </div>
  )
}
