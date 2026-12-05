import { LockedSupply } from '../components/TokenLocks.tsx'
import { useEffect, useMemo, useRef, useState, lazy, Suspense } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  ColorType,
  type IChartApi,
  type ISeriesApi,
  type MouseEventParams,
  type Time,
} from 'lightweight-charts'
import { ArrowLeft, ExternalLink, Star } from 'lucide-react'
import {
  findTokenById,
  colorForSymbol,
  getTokenLogo,
  formatErgPrice,
  formatCompactErg,
  formatFiat,
  formatCompactFiat,
  chartPricePrecision,
  convertCandlesToUsd,
  type Candle,
  type CandleResolution,
} from '../lib/tokens.ts'
import { TokenIcon } from '../components/TokenIcon.tsx'
import { ChangeChip } from '../components/ChangeChip.tsx'
import { TransactionsFeed } from '../components/TransactionsFeed.tsx'
import { useWallet } from '../hooks/useWallet.tsx'
import { useFavorites } from '../hooks/useFavorites.tsx'
import { usePrices } from '../hooks/usePrices.ts'
import { useTokenHistory } from '../hooks/useTokenHistory.ts'
import { useErgUsdHistory } from '../hooks/useErgUsdHistory.ts'
import { useErgHolders, ergHoldersCaughtUp } from '../hooks/useErgHolders.ts'
import { useCurrency } from '../hooks/useCurrency.tsx'
import { truncateAddress } from '../lib/wallet.ts'
import ergoLogo from '../assets/ergo-logo.svg'
import { ErrorBoundary } from '../components/ErrorBoundary.tsx'

// Lazy — SwapCard pulls in a heavy WASM-backed dependency
// (@ergolabs/ergo-sdk) for real swap construction/signing. Loading it
// eagerly here once put it in the app's single initial bundle (routes in
// App.tsx aren't code-split), so any runtime failure in that import
// chain blanked the *entire* site, every route, not just token pages —
// a real incident, not a hypothetical one. Lazy + the ErrorBoundary
// around it below confine any future failure to this one card.
const SwapCard = lazy(() => import('../components/SwapCard.tsx').then((m) => ({ default: m.SwapCard })))


// Each range pairs a candle resolution with how much of it is initially
// visible — a real trader wants finer candles for a shorter window (a 90-
// day view of 5-minute bars is unreadable noise) and coarser ones for a
// longer one (a 3-year view of daily bars is too dense to read). The
// underlying data is always that resolution's FULL real history —
// visibleDays only sets where the chart starts zoomed to; scrolling/
// zooming out from there reaches everything further back, all the way to
// genesis, at that same resolution.
// visibleDays: 0 means "All" (fitContent, not a fixed window).
interface RangeOption {
  label: string
  resolution: CandleResolution
  visibleDays: number
}

const RANGE_OPTIONS: RangeOption[] = [
  { label: '1D', resolution: '5m', visibleDays: 1 },
  { label: '7D', resolution: '1h', visibleDays: 7 },
  { label: '30D', resolution: '1d', visibleDays: 30 },
  { label: '90D', resolution: '1w', visibleDays: 90 },
  { label: '1Y', resolution: '1mo', visibleDays: 365 },
  { label: 'All', resolution: '1y', visibleDays: 0 },
]

// ERG's own chart is daily bars only (see ergCandles), so sub-day ranges
// would show one bar; resolution is unused for it.
const ERG_RANGE_OPTIONS: RangeOption[] = [
  { label: '30D', resolution: '1d', visibleDays: 30 },
  { label: '90D', resolution: '1d', visibleDays: 90 },
  { label: '1Y', resolution: '1d', visibleDays: 365 },
]

function formatCandleTime(unixSeconds: number, resolution: CandleResolution): string {
  const d = new Date(unixSeconds * 1000)
  if (resolution === '5m' || resolution === '1h') {
    return (
      d.toLocaleString('en-US', {
        timeZone: 'UTC',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }) + ' UTC'
    )
  }
  if (resolution === '1mo') return d.toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long' })
  if (resolution === '1y') return d.toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric' })
  return d.toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' })
}


export function TokenDetail() {
  // Route is /tokens/:id, where id is a real tokenId or the literal "ERG"
  // — never a display symbol. Ticker symbols aren't unique on a
  // permissionless DEX (two different real tokens can share one), so a
  // symbol can't safely identify which token a URL means; a bug review
  // confirmed this was a real, live problem (routing by symbol could show
  // one token's page under a URL a user clicked expecting a different
  // one). tokenId is the only value guaranteed unique on-chain.
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const wallet = useWallet()
  const { isFavorite, toggleFavorite } = useFavorites()
  const { data: prices } = usePrices()
  // Single global choice (USD/EUR/BTC/ERG), picked in the header's
  // CurrencySelector — previously ERG-vs-fiat was a second, separate
  // toggle local to this page (CurrencyToggle, since removed).
  const { currency } = useCurrency()
  const fx = prices?.fxPerUsd ?? null
  const chartContainerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const [selectedRange, setSelectedRange] = useState<RangeOption>(RANGE_OPTIONS[3]) // 90D default
  // Chart-only currency toggle — separate from the header's global
  // currency selector (that one picks ERG/USD/EUR/BTC for every headline
  // stat on the site; this one is specifically "which currency is the
  // chart itself plotted in," and only ever ERG or USD since that's what
  // we have real historical daily rates for, see useErgUsdHistory.
  const [chartCurrency, setChartCurrency] = useState<'ERG' | 'USD'>('ERG')
  const dailyRates = useErgUsdHistory()
  const [crosshairInfo, setCrosshairInfo] = useState<{
    time: number
    open: number
    high: number
    low: number
    close: number
    volumeErg: number
  } | null>(null)

  const isErg = id.toUpperCase() === 'ERG'
  const token = isErg ? null : findTokenById(id)
  // Untracked but real: any ERG-quoted token from Spectrum's full market
  // list that we don't curate metadata for.
  const listEntry = !isErg && !token ? prices?.list?.find((e) => e.tokenId === id) : undefined

  // Identity only — no numbers here. Every number below comes straight
  // from `prices` (or is left null/"—" when we don't have a real source).
  const data = isErg
    ? { symbol: 'ERG', name: 'Ergo', color: '#FF5722', logo: undefined as string | undefined, tokenId: undefined as string | undefined }
    : token
      ? { symbol: token.symbol, name: token.name, color: token.color, logo: getTokenLogo(token.tokenId), tokenId: token.tokenId as string | undefined }
      : listEntry
        ? {
            symbol: listEntry.symbol,
            name: listEntry.symbol,
            color: colorForSymbol(listEntry.symbol),
            logo: getTokenLogo(listEntry.tokenId),
            tokenId: listEntry.tokenId as string | undefined,
          }
        : null

  // Matched by tokenId, the only reliable key (see route comment above).
  const real = data?.tokenId ? Object.values(prices?.tokens ?? {}).find((t) => t.tokenId === data.tokenId) : undefined
  const history = useTokenHistory(data?.tokenId, selectedRange.resolution)
  const candles = history?.candles ?? []

  // Converted using the REAL historical rate for each candle's own day
  // (see convertCandlesToUsd) — not today's rate stretched across the
  // whole chart. A candle older than the ~365-day window we have real
  // rates for is dropped rather than shown with a guessed conversion;
  // switching to USD on a token with history older than that will
  // legitimately show less chart than ERG mode does, which is correct,
  // not a bug.
  // ERG itself has no trade ledger (it's what everything is priced in),
  // but it does have a real daily ERG/USD close (CoinGecko, ~1 year — see
  // useErgUsdHistory): each day's bar opens at the previous day's close.
  // Always plotted in USD; there's no volume pane data for it.
  const ergCandles = useMemo<Candle[]>(() => {
    if (!isErg || !dailyRates) return []
    const days = Object.keys(dailyRates).sort()
    return days.map((day, i) => {
      const close = dailyRates[day]
      const open = i > 0 ? dailyRates[days[i - 1]] : close
      return {
        time: Date.parse(`${day}T00:00:00Z`) / 1000,
        open,
        high: Math.max(open, close),
        low: Math.min(open, close),
        close,
        volumeErg: 0,
      }
    })
  }, [isErg, dailyRates])
  const plotCurrency: 'ERG' | 'USD' = isErg ? 'USD' : chartCurrency
  const displayCandles = useMemo(
    () => (isErg ? ergCandles : chartCurrency === 'USD' ? convertCandlesToUsd(candles, dailyRates) : candles),
    [isErg, ergCandles, candles, chartCurrency, dailyRates],
  )
  const hasChartData = isErg ? ergCandles.length > 0 : candles.length > 0
  const formatChartPrice = (v: number) => (plotCurrency === 'USD' ? formatFiat(v, 'USD', null) : formatErgPrice(v))
  const { data: ergHolders } = useErgHolders(isErg)
  const periods = isErg ? (prices?.ergMarketData?.periods ?? null) : (real?.periods ?? null)
  const holders = isErg
    ? ergHolders && ergHoldersCaughtUp(ergHolders.backfill)
      ? ergHolders.current.totalHolders
      : null
    : (real?.holders ?? null)
  const totalSupply = isErg ? (prices?.ergMarketData?.totalSupply ?? null) : (real?.totalSupply ?? null)

  // % change over exactly the selected range (1D/7D/30D/90D/1Y/All) —
  // computed straight from the already-loaded candles, no separate
  // backend call: the open of the first candle at or after
  // "now - visibleDays" versus the latest close. "All" compares the very
  // first candle ever to the latest. Real trade-derived prices only — null
  // (not a guess) until there's at least one candle to compare against.
  // Uses displayCandles so the % shown always matches whichever currency
  // the chart itself is showing (ERG and USD can genuinely disagree over
  // a range, since ERG/USD itself moves too).
  const rangeChangePct = useMemo(() => {
    if (displayCandles.length === 0) return null
    const latest = displayCandles[displayCandles.length - 1]
    let baseline = displayCandles[0]
    if (selectedRange.visibleDays > 0) {
      const cutoff = latest.time - selectedRange.visibleDays * 24 * 60 * 60
      baseline = displayCandles.find((c) => c.time >= cutoff) ?? displayCandles[0]
    }
    if (baseline.open <= 0) return null
    return ((latest.close - baseline.open) / baseline.open) * 100
  }, [displayCandles, selectedRange])

  const priceUsd = isErg ? (prices?.ergUsd ?? null) : (real?.priceUsd ?? listEntry?.priceUsd ?? null)
  const priceErg = isErg ? 1 : (real?.priceErg ?? listEntry?.priceErg ?? null)
  // Cumulative, unwindowed — Spectrum's API has no time-windowed volume
  // (see usePrices.ts). Labeled "Total Volume" below, never "24h".
  const volumeUsdTotal = isErg
    ? (prices?.dexVolumeUsdTotal ?? null)
    : (real?.volumeUsdTotal ?? listEntry?.volumeUsdTotal ?? null)
  const volumeErgTotal = isErg ? null : (real?.volumeErgTotal ?? listEntry?.volumeErgTotal ?? null)
  // Genuinely time-windowed, from our own trade ledger — only real for our
  // tracked tokens (null for ERG and any untracked token).
  const volume24hUsd = real?.volume24hUsd ?? null
  const volume24hErg = real?.volume24hErg ?? null
  const marketCapUsd = isErg ? (prices?.ergMarketData?.marketCapUsd ?? null) : (real?.marketCapUsd ?? null)
  // ERG's own market cap "in ERG" isn't a real concept (it'd just be its
  // own circulating supply) — only non-ERG tokens get an ERG-denominated
  // figure; the ERG page forces away from ERG mode anyway (see
  // effectiveCurrency below).
  const marketCapErg = isErg ? null : (real?.marketCapErg ?? null)

  useEffect(() => {
    if (!chartContainerRef.current || displayCandles.length === 0) return
    const container = chartContainerRef.current

    const chart = createChart(container, {
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: '#8B949E' },
      grid: { vertLines: { color: '#1a1f28' }, horzLines: { color: '#1a1f28' } },
      width: container.clientWidth,
      height: container.clientHeight,
      // timeVisible shows hour:minute on the axis once the visible range
      // is narrow enough to need it (5m/1h resolutions) — harmless no-op
      // for daily/weekly data, where the spacing never gets that tight.
      timeScale: { borderColor: '#242A33', timeVisible: true, secondsVisible: false },
      rightPriceScale: { borderColor: '#242A33' },
      crosshair: { mode: 0 },
      localization: { locale: 'en-US' },
    })
    chartRef.current = chart

    // The axis precision is fixed per series (lightweight-charts default
    // is 2 decimals), so it's picked from the smallest real price in the
    // visible data rather than per-candle like the OHLC legend below —
    // otherwise a cheap token's price rounds straight to 0.00/0.01 on the
    // Y-axis even though the legend already shows it correctly.
    let minPrice = Infinity
    for (const c of displayCandles) {
      // Bodies only: a single dust-trade wick (a real but meaningless
      // low) otherwise set the whole axis to 5+ decimals.
      for (const v of [c.open, c.close]) {
        if (v > 0 && v < minPrice) minPrice = v
      }
    }
    const precision = chartPricePrecision(Number.isFinite(minPrice) ? minPrice : 1, plotCurrency)

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#3FB950',
      downColor: '#F85149',
      borderVisible: false,
      wickUpColor: '#3FB950',
      wickDownColor: '#F85149',
      priceFormat: { type: 'price', precision, minMove: 1 / 10 ** precision },
    })
    candleSeries.setData(displayCandles.map((c) => ({ ...c, time: c.time as Time })))
    candleSeriesRef.current = candleSeries

    // Volume pane, TradingView-style — a second pane below price, same
    // time axis, bars colored to match that day's candle direction. Real
    // volume from our own trade ledger (Candle.volumeErg), not a guess.
    // ERG's own chart has no volume data (see ergCandles) — no empty pane.
    const volumeSeries = chart.addSeries(
      HistogramSeries,
      { color: '#3FB950', priceFormat: { type: 'volume' } },
      isErg ? 0 : 1, // pane index 1 — below the price pane (0)
    )
    if (isErg) volumeSeries.applyOptions({ visible: false, priceScaleId: 'erg-no-volume' })
    volumeSeries.setData(
      displayCandles.map((c) => ({
        time: c.time as Time,
        value: c.volumeErg,
        color: c.close >= c.open ? 'rgba(63, 185, 80, 0.5)' : 'rgba(248, 81, 73, 0.5)',
      })),
    )
    volumeSeriesRef.current = volumeSeries

    const panes = chart.panes()
    panes[0]?.setStretchFactor(3)
    panes[1]?.setStretchFactor(1)

    chart.timeScale().fitContent()

    // Floating OHLC/volume legend, updated as the crosshair moves — the
    // core piece of a TradingView-style chart that a bare candlestick
    // series doesn't give you on its own.
    const onCrosshairMove = (param: MouseEventParams<Time>) => {
      if (!param.time) {
        setCrosshairInfo(null)
        return
      }
      const bar = param.seriesData.get(candleSeries) as { open: number; high: number; low: number; close: number } | undefined
      const vol = param.seriesData.get(volumeSeries) as { value: number } | undefined
      if (!bar) {
        setCrosshairInfo(null)
        return
      }
      setCrosshairInfo({
        time: param.time as number,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volumeErg: vol?.value ?? 0,
      })
    }
    chart.subscribeCrosshairMove(onCrosshairMove)

    const onResize = () => chart.applyOptions({ width: container.clientWidth })
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      chart.unsubscribeCrosshairMove(onCrosshairMove)
      chart.remove()
      chartRef.current = null
      candleSeriesRef.current = null
      volumeSeriesRef.current = null
      setCrosshairInfo(null)
    }
  }, [displayCandles, isErg, plotCurrency])

  // Sets the chart's initial viewport for the selected range's
  // visibleDays — not what data exists, so scrolling/zooming out always
  // reaches everything further back at the current resolution. Separate
  // from the chart-creation effect above so switching between ranges that
  // share a resolution (90D/1Y/All all use '1w' — see RANGE_OPTIONS) only
  // moves the viewport instead of tearing down and rebuilding the whole
  // chart/series (which would also lose crosshair state). Switching to a
  // range with a *different* resolution does still change `candles`
  // (a real refetch), which re-runs the chart-creation effect too — that
  // one IS a full rebuild, correctly, since the underlying data changed.
  useEffect(() => {
    const chart = chartRef.current
    if (!chart || displayCandles.length === 0) return
    if (selectedRange.visibleDays === 0) {
      chart.timeScale().fitContent()
      return
    }
    const to = displayCandles[displayCandles.length - 1].time // Unix seconds
    const from = to - selectedRange.visibleDays * 24 * 60 * 60
    chart.timeScale().setVisibleRange({ from: from as Time, to: to as Time })
  }, [selectedRange, displayCandles])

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

  // Favorited by tokenId, not symbol (symbols aren't unique — see the
  // route comment above) — ERG has no real on-chain tokenId, so it falls
  // back to the literal 'ERG', which can never collide with a real
  // tokenId (those are 64-char hex).
  const favoriteKey = data.tokenId ?? data.symbol
  const active = isFavorite(favoriteKey)
  // ERG's own page forces away from ERG mode specifically (priced in
  // itself is meaningless — would silently show "1.0000 ERG" as ERG's own
  // headline price) — any other currency picked globally (USD/EUR/BTC)
  // still applies normally on this page.
  const effectiveCurrency = isErg && currency === 'ERG' ? 'USD' : currency
  const showErg = effectiveCurrency === 'ERG'
  // Each prefers the token's own real ERG-denominated field over
  // converting the USD figure through fx — see formatFiat's comment in
  // lib/tokens.ts for why.
  const displayPrice = showErg
    ? priceErg != null
      ? formatErgPrice(priceErg)
      : '—'
    : priceUsd != null
      ? formatFiat(priceUsd, effectiveCurrency, fx)
      : '—'
  const displayVolumeTotal = showErg
    ? volumeErgTotal != null
      ? formatCompactErg(volumeErgTotal)
      : '—'
    : volumeUsdTotal != null
      ? formatCompactFiat(volumeUsdTotal, effectiveCurrency, fx)
      : '—'
  const displayVolume24h = showErg
    ? volume24hErg != null
      ? formatCompactErg(volume24hErg)
      : '—'
    : volume24hUsd != null
      ? formatCompactFiat(volume24hUsd, effectiveCurrency, fx)
      : '—'

  return (
    <div className="px-3 py-4 md:px-6 md:py-6">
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
          <button
            onClick={() => {
              if (wallet.status === 'connected') toggleFavorite(favoriteKey)
              else wallet.connect()
            }}
            className="flex items-center gap-1.5 text-sm font-semibold px-3 py-2 rounded-md border border-ergo-chrome/20 hover:border-ergo-orange/40 transition-colors"
          >
            <Star size={14} className={active ? 'text-ergo-orange' : 'text-ergo-muted'} fill={active ? 'currentColor' : 'none'} />
            {active ? 'Favorited' : 'Add to favorites'}
          </button>
        </div>
      </div>

      {/* On xl the trades feed sits under the chart, beside the (taller)
      info/swap/holders column, instead of after both — it used to leave a
      ~400px empty gap under the chart. DOM order keeps phones reading
      chart → info → trades. */}
      <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-6 items-start">
        <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4 min-w-0 xl:col-start-1 xl:row-start-1">
          {hasChartData ? (
            <>
              {/* OHLC/volume legend — populated on crosshair hover, hidden
              otherwise (matches TradingView's own convention rather than
              showing a stale "latest bar" value that could be mistaken
              for live). Its own line, always reserved and never wrapping,
              so hovering doesn't push the chart up and down. */}
              <div className="font-mono text-xs text-ergo-muted h-5 mb-1 overflow-hidden whitespace-nowrap">
                {crosshairInfo && (
                  <span className="flex items-center gap-3">
                      <span>{formatCandleTime(crosshairInfo.time, selectedRange.resolution)}</span>
                      <span>
                        O <span className="text-ergo-text">{formatChartPrice(crosshairInfo.open)}</span>
                      </span>
                      <span>
                        H <span className="text-ergo-up">{formatChartPrice(crosshairInfo.high)}</span>
                      </span>
                      <span>
                        L <span className="text-ergo-down">{formatChartPrice(crosshairInfo.low)}</span>
                      </span>
                      <span>
                        C <span className="text-ergo-text">{formatChartPrice(crosshairInfo.close)}</span>
                      </span>
                      {!isErg && (
                        <span>
                          Vol <span className="text-ergo-text">{formatCompactErg(crosshairInfo.volumeErg)}</span>
                        </span>
                      )}
                    </span>
                  )}
              </div>
              <div className="flex items-center justify-between flex-wrap gap-2 mb-2">
                <div className="flex items-center flex-wrap justify-end gap-x-2 gap-y-1.5 ml-auto">
                  {rangeChangePct != null && <ChangeChip value={rangeChangePct} />}
                  {/* Chart-only currency toggle — see chartCurrency's own
                  comment for why this is separate from the header's
                  global currency selector. */}
                  {!isErg && (
                  <div className="flex rounded-md border border-ergo-chrome/20 overflow-hidden text-xs font-semibold">
                    {(['ERG', 'USD'] as const).map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setChartCurrency(c)}
                        className={`px-2 py-1 transition-colors ${
                          chartCurrency === c ? 'bg-ergo-orange text-white' : 'text-ergo-muted hover:text-ergo-text bg-ergo-raised'
                        }`}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                  )}
                  {(isErg ? ERG_RANGE_OPTIONS : RANGE_OPTIONS).map((opt) => (
                    <button
                      key={opt.label}
                      onClick={() => setSelectedRange(opt)}
                      className={`text-xs font-semibold px-2 py-1 rounded transition-colors ${
                        selectedRange.label === opt.label
                          ? 'bg-ergo-orange/15 text-ergo-orange'
                          : 'text-ergo-muted hover:text-ergo-text'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              {displayCandles.length > 0 ? (
                <>
                  <div ref={chartContainerRef} className="w-full h-[440px] sm:h-[600px] xl:h-[792px]" />
                  <p className="text-ergo-muted text-[0.65rem] text-center pt-1">
                    {isErg
                      ? 'Daily ERG/USD close, via CoinGecko — each bar opens at the previous day\'s close.'
                      : chartCurrency === 'USD'
                      ? 'Priced in USD — each candle converted using the real ERG/USD rate from its own day, not a single current rate.'
                      : 'Priced in ERG — built from real trades, still filling in as more history accumulates.'}
                  </p>
                </>
              ) : (
                // Only reachable in USD mode: real ERG history exists
                // (the outer candles.length > 0 gate passed) but none of
                // it falls within the last 365 days we have a real
                // ERG/USD rate for — see useErgUsdHistory's own comment.
                <div className="h-[440px] sm:h-[600px] xl:h-[792px] flex flex-col items-center justify-center gap-2 text-center px-6">
                  <p className="text-ergo-muted text-sm">No USD price data for this range yet.</p>
                  <p className="text-ergo-muted text-xs max-w-sm">
                    Real historical ERG/USD rates only go back about a year — this token's trade history is older
                    than that. Try ERG instead, or a shorter range.
                  </p>
                </div>
              )}
            </>
          ) : (
            <div className="h-[480px] sm:h-[640px] xl:h-[840px] flex items-center justify-center">
              <p className="text-ergo-muted text-sm">No historical price data yet for this token.</p>
            </div>
          )}
        </section>

        <div className="flex flex-col gap-6 xl:col-start-2 xl:row-start-1 xl:row-span-2">
          <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-5 flex flex-col gap-3">
            <h2 className="font-semibold text-sm pb-2.5 mb-0.5 border-b border-ergo-border">Token Info</h2>
            <div className="flex items-center justify-between text-sm">
              <span className="text-ergo-muted">Price</span>
              <span className="font-mono font-semibold">{displayPrice}</span>
            </div>
            {(['h1', 'h24', 'd7', 'm1'] as const).map((period) => {
              const changePct = periods?.[period]
              return (
                <div key={period} className="flex items-center justify-between text-sm">
                  <span className="text-ergo-muted">{{ h1: '1h', h24: '24h', d7: '7d', m1: '1m' }[period]}</span>
                  {changePct != null ? (
                    <ChangeChip value={changePct} />
                  ) : (
                    <span className="font-mono text-ergo-muted">—</span>
                  )}
                </div>
              )
            })}
            <div className="h-px bg-ergo-border my-1" />
            <div className="flex items-center justify-between text-sm">
              <span className="text-ergo-muted">24h Volume</span>
              <span className="font-mono font-semibold">{displayVolume24h}</span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-ergo-muted">Total Volume</span>
              <span className="font-mono font-semibold">{displayVolumeTotal}</span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-ergo-muted">Market Cap</span>
              <span className="font-mono font-semibold">
                {showErg
                  ? marketCapErg != null
                    ? formatCompactErg(marketCapErg)
                    : '—'
                  : marketCapUsd != null
                    ? formatCompactFiat(marketCapUsd, effectiveCurrency, fx)
                    : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-ergo-muted">Circulating Supply</span>
              <span className="font-mono font-semibold">
                {(() => {
                  const supply = isErg ? prices?.ergMarketData?.circulatingSupply : real?.circulatingSupply
                  return supply != null
                    ? `${supply.toLocaleString('en-US', { maximumFractionDigits: 0 })} ${data.symbol}`
                    : '—'
                })()}
              </span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-ergo-muted">Holders</span>
              <span className="font-mono font-semibold">
                {holders != null ? holders.toLocaleString('en-US') : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-ergo-muted" title="Declared at mint time, on-chain — the total that will ever exist, not what's currently circulating">
                Total Supply
              </span>
              <span className="font-mono font-semibold">
                {totalSupply != null
                  ? `${totalSupply.toLocaleString('en-US', { maximumFractionDigits: 0 })} ${data.symbol}`
                  : '—'}
              </span>
            </div>
            {real?.description && (
              <p className="text-ergo-muted text-xs leading-relaxed pt-1.5 mt-0.5 border-t border-ergo-border">
                {real.description}
              </p>
            )}
            {data.tokenId && (
              <a
                href={`/token/${data.tokenId}`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-center gap-1.5 text-xs text-ergo-muted hover:text-ergo-orange transition-colors pt-1.5 mt-1 border-t border-ergo-border"
              >
                View on Explorer <ExternalLink size={11} />
              </a>
            )}
          </section>

          {!isErg && data.tokenId && (
            <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-5 flex flex-col gap-3">
              <h2 className="font-semibold text-sm pb-2.5 mb-0.5 border-b border-ergo-border">Swap</h2>
              <ErrorBoundary
                fallback={
                  <p className="text-xs text-ergo-muted text-center py-4">
                    Swap is temporarily unavailable for this token.
                  </p>
                }
              >
                <Suspense fallback={<p className="text-xs text-ergo-muted text-center py-4">Loading swap…</p>}>
                  <SwapCard tokenId={data.tokenId} tokenSymbol={data.symbol} expectedPriceErg={priceErg} />
                </Suspense>
              </ErrorBoundary>
            </section>
          )}

          {!isErg && data.tokenId && <LockedSupply tokenId={data.tokenId} symbol={data.symbol} />}

          {/* ERG's holder distribution lives on Chain Metrics. */}
          {!isErg && (
          <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-5 flex flex-col gap-2">
            <h2 className="font-semibold text-sm pb-2.5 mb-0.5 border-b border-ergo-border">Top Holders</h2>
            {real?.topHolders?.length ? (
              real.topHolders.map((h, i) => {
                // Only meaningful for a P2PK holder — circulatingSupply
                // excludes contract-held balances (pools, vaults, bank
                // reserves), so dividing one of those by it can read well
                // over 100%. A contract holder still shows its amount,
                // just no percentage.
                const pct = h.isP2PK && real.circulatingSupply ? (h.amount / real.circulatingSupply) * 100 : null
                return (
                  <div key={h.address} className="flex items-center justify-between text-sm">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-ergo-muted text-xs font-mono w-4 flex-none">{i + 1}</span>
                      <a
                        href={`/address/${h.address}`}
                        target="_blank"
                        rel="noreferrer"
                        title={h.address}
                        className={
                          h.label
                            ? 'text-xs text-ergo-orange truncate hover:underline'
                            : 'font-mono text-xs truncate hover:text-ergo-orange transition-colors'
                        }
                      >
                        {h.label ?? truncateAddress(h.address)}
                      </a>
                    </div>
                    <div className="flex items-center gap-2 flex-none">
                      <span className="font-mono text-xs">
                        {h.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                      <span
                        className="text-ergo-muted text-xs w-10 text-right"
                        title={pct == null ? 'Contract-held — excluded from circulating supply, so not shown as a %' : undefined}
                      >
                        {pct != null ? `${pct.toFixed(1)}%` : '—'}
                      </span>
                    </div>
                  </div>
                )
              })
            ) : (
              <span className="text-ergo-muted text-xs">Holder data not available for this token.</span>
            )}
          </section>
          )}
        </div>

        {!isErg && (
          <div className="min-w-0 xl:col-start-1 xl:row-start-2">
            <TransactionsFeed tokenId={data.tokenId} symbol={data.symbol} />
          </div>
        )}
      </div>

      <footer className="pt-6 text-ergo-muted text-xs">
        {real || isErg || listEntry
          ? 'Price and volume are live from Spectrum Finance (ErgoDEX) + CoinGecko. '
          : 'No live price source found for this token yet. '}
        "Total Volume" is cumulative, not a 24h figure — Spectrum's API doesn't expose one. 24h Volume, historical
        chart, and period changes are built from our own real trade history and only available for tokens we
        actively track (every token with a real market, not a curated subset) — "—" or an empty chart means no
        data yet, not zero.
      </footer>
    </div>
  )
}
