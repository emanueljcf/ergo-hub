// Pure static metadata — no price/volume/market-cap/holder numbers here.
// Every number shown on the site comes from a live source (see usePrices,
// swaps.ts, tokenStats.ts); this registry only maps a hand-picked subset of
// symbols to a nicer display identity (name, color, real on-chain token
// id) for tokens worth a friendlier name than Spectrum's raw ticker (e.g.
// "Rosen Bridge" for RSN, "Comet" for CMT). Any tracked token not listed
// here still gets full real data and its raw ticker as the name (see
// findTokenById/colorForSymbol) — logos and category badges are handled
// separately (getTokenLogo/getTokenBadge below), independently of this
// curated list, since plenty of tokens deserve a badge without needing a
// hand-picked display name too.
export interface TokenRow {
  rank: number
  symbol: string
  name: string
  color: string
  /** On-chain token id — the only trustworthy key; tickers aren't unique on a permissionless DEX. */
  tokenId: string
}

export const tokens: TokenRow[] = [
  {
    rank: 1,
    symbol: 'SigUSD',
    name: 'SigUSD',
    color: '#3B82F6',
    tokenId: '03faf2cb329f2e90d6d23b58d91bbb6c046aa143261cc21f52fbe2824bfcbf04',
  },
  {
    rank: 2,
    symbol: 'CMT',
    name: 'Comet',
    color: '#8B5CF6',
    tokenId: '0cd8c9f416e5b1ca9f986a7f10a84191dfb85941619e49e53c0dc30ebf83324b',
  },
  {
    rank: 3,
    symbol: 'PAI',
    name: 'Paideia',
    color: '#10B981',
    tokenId: '1fd6e032e8476c4aa54c18c1a308dce83940e8f4a28f576440513ed7326ad489',
  },
  {
    rank: 4,
    symbol: 'RSN',
    name: 'Rosen Bridge',
    color: '#EC4899',
    tokenId: '8b08cdd5449a9592a9e79711d7d79249d7a03c535d17efaee83e216e80a44c4b',
  },
  {
    rank: 5,
    symbol: 'EXLE',
    name: 'EXLE',
    color: '#EAB308',
    tokenId: '007fd64d1ee54d78dd269c8930a38286caa28d3f29d27cadcb796418ab15c283',
  },
]

export function findTokenById(tokenId: string): TokenRow | undefined {
  return tokens.find((t) => t.tokenId === tokenId)
}

// Category badges, keyed by tokenId — a real category assigned by hand
// after checking what each project actually is, not a guess from the
// name. Deliberately separate from the curated `tokens` list above: a
// token can get a badge here without also needing a hand-picked display
// name/color (WALRUS, SPF, CRUX, etc. below all use their raw Spectrum
// ticker as-is). Reviewed and expanded 2026-09-07 — WALRUS was
// uncategorized despite being a real DAO; SPF (Spectrum Finance's own
// token) and MEW (Mew Finance) are the ecosystem's DEXes; QUACKS is a
// lending protocol; CRUX (CruxFinance) is accounting/analytics tooling,
// a category that didn't exist before; PEPERG/$BASS/BOBER are memecoins.
export const TOKEN_BADGES: Record<string, string> = {
  '03faf2cb329f2e90d6d23b58d91bbb6c046aa143261cc21f52fbe2824bfcbf04': 'Stablecoin', // SigUSD
  '0cd8c9f416e5b1ca9f986a7f10a84191dfb85941619e49e53c0dc30ebf83324b': 'Memecoin', // CMT / Comet
  '1fd6e032e8476c4aa54c18c1a308dce83940e8f4a28f576440513ed7326ad489': 'DAO', // PAI / Paideia
  '8b08cdd5449a9592a9e79711d7d79249d7a03c535d17efaee83e216e80a44c4b': 'Bridge', // RSN / Rosen Bridge
  '007fd64d1ee54d78dd269c8930a38286caa28d3f29d27cadcb796418ab15c283': 'Lending', // EXLE
  '59ee24951ce668f0ed32bdb2e2e5731b6c36128748a3b23c28407c5f8ccbf0f6': 'DAO', // WALRUS
  '9a06d9e545a41fd51eeffc5e20d818073bf820c635e2a9d922269913e0de369d': 'DEX', // SPF / Spectrum Finance
  '6c35aa395c7c75b0f67f7804d6930f0e11ef93c3387dc1faa86498d54af7962c': 'DEX', // MEW / Mew Finance
  '089990451bb430f05a85f4ef3bcb6ebf852b3d6ee68d86d78658b9ccef20074f': 'Lending', // QUACKS
  '00b42b41cb438c41d0139aa8432eb5eeb70d5a02d3df891f880d5fe08670c365': 'Accounting', // CRUX / CruxFinance
  '91289d5cefb9d78e3ea248d4e9c5b0e3c3de54f64bfae85c0070580961995262': 'Memecoin', // PEPERG
  'ba553573f83c61be880d79db0f4068177fa75ab7c250ce3543f7e7aeb471a9d2': 'Memecoin', // $BASS
  'b0b312cde931c8bbdac0dac5bfd8e2c03bf4611275dc967988c8d15bd5ec20e0': 'Memecoin', // BOBER
}

export function getTokenBadge(tokenId: string | undefined): string | undefined {
  return tokenId ? TOKEN_BADGES[tokenId] : undefined
}

// Every real logo spectrum-finance/token-logos publishes, keyed by
// tokenId — see scripts/fetch-token-logos.mjs, which downloads them into
// assets/token-logos/ (re-run it to pick up newly-added ones; nothing
// here needs to change when it finds more). import.meta.glob resolves
// each file to its final bundled asset URL at build time, so this covers
// any tracked token that repo has an icon for, not just the 5 curated
// ones above — previously only those 5 (hand-downloaded one at a time)
// ever got a real logo; everything else fell back to the plain initials
// circle regardless of whether a real logo existed upstream.
// .webp entries are upstream SVGs that embedded multi-MB rasters (up to
// 3MB for a 44px icon), pre-rendered to 128px — see the fetch script.
const logoModules = import.meta.glob('../assets/token-logos/*.{svg,webp}', {
  eager: true,
  import: 'default',
}) as Record<string, string>
const logosByTokenId = new Map<string, string>(
  Object.entries(logoModules).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1, path.lastIndexOf('.')), url]),
)

export function getTokenLogo(tokenId: string | undefined): string | undefined {
  return tokenId ? logosByTokenId.get(tokenId) : undefined
}

// No red/orange here on purpose — ERG itself is always '#FF5722'
// (ergo-orange) and always present wherever these fallback colors show up
// (the Wallet Summary donut, token icon circles), so a fallback token
// landing on red or orange was visually indistinguishable from ERG at a
// glance. Found live: MEW hashed to '#EF4444', a red close enough to
// ergo-orange on a thin ring slice to look like the same color.
const FALLBACK_COLORS = ['#3B82F6', '#8B5CF6', '#10B981', '#EC4899', '#EAB308', '#14B8A6', '#06B6D4', '#6366F1']

// Stable per-symbol color for tokens we don't curate, so the fallback
// initials-circle doesn't look identical for every unknown token.
export function colorForSymbol(symbol: string): string {
  let hash = 0
  for (const ch of symbol) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  return FALLBACK_COLORS[hash % FALLBACK_COLORS.length]
}

// Decimal places the price chart's Y-axis should use for a given price
// magnitude/currency — mirrors formatErgPrice/formatFiat's own decimals
// logic. lightweight-charts' axis precision is fixed per series rather
// than recomputed per label like those two, so without this it defaults
// to 2 and rounds any sub-cent token price straight to 0.00/0.01, hiding
// all real price action on the axis (though the OHLC legend, which calls
// formatErgPrice/formatFiat directly, already showed it correctly).
// About 4 significant digits at the smallest price in view — fixed
// per-currency steps gave a 1–12 ERG axis six decimals ("12.000000").
export function chartPricePrecision(n: number, _currency: DisplayCurrency): number {
  if (!(n > 0)) return 2
  return Math.min(12, Math.max(2, 3 - Math.floor(Math.log10(n))))
}

const SUBSCRIPT_DIGITS = '₀₁₂₃₄₅₆₇₈₉'

// Below 0.0001 a fixed-decimals format either rounds to "0.00000000" (a
// real, tradeable price shown as zero) or becomes an unreadable run of
// zeros. Collapses the leading zeros into a subscript count instead —
// 0.0000000523 -> "0.0₇523", the convention DEX screeners use — keeping
// 4 significant digits.
function formatTinyAmount(n: number): string | null {
  if (!(n > 0 && n < 0.0001)) return null
  let zeros = -Math.floor(Math.log10(n)) - 1 // zeros between "0." and the first significant digit
  let scaled = Math.round(n * 10 ** (zeros + 4))
  if (scaled >= 10_000) {
    // rounding carried into a new digit (0.000099999 -> 0.0001000)
    zeros -= 1
    scaled = Math.round(scaled / 10)
  }
  if (zeros < 4) return null
  const digits = scaled.toString().replace(/0+$/, '') || '0'
  const sub = String(zeros).split('').map((d) => SUBSCRIPT_DIGITS[Number(d)]).join('')
  return `0.0${sub}${digits}`
}

export function formatErgPrice(n: number): string {
  const tiny = formatTinyAmount(n)
  if (tiny) return `${tiny} ERG`
  // Fewer decimals as the integer part grows, so a wrapped-BTC price
  // ("250,000 ERG") stays one table-cell wide instead of "250,000.0000".
  const decimals = n >= 10_000 ? 0 : n >= 1_000 ? 2 : n >= 1 ? 4 : n >= 0.01 ? 6 : 8
  return `${n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })} ERG`
}

export function formatCompactErg(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B ERG`
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M ERG`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K ERG`
  // A real but tiny amount used to round to "0 ERG", indistinguishable
  // from none; and three decimals on hundreds ("673.911 ERG") was noise.
  if (n > 0 && n < 0.001) return '<0.001 ERG'
  return `${n.toLocaleString('en-US', { maximumFractionDigits: n >= 100 ? 1 : n >= 1 ? 2 : 3 })} ERG`
}

// Global display currency, picked once in the header's CurrencySelector
// and used everywhere on the site — previously USD/EUR/BTC lived here
// while ERG-vs-fiat was a second, separate per-page toggle
// (CurrencyToggle, since removed); now it's one flat choice. BTC needs
// its own decimal/compacting rules since even a $100K market cap is a
// tiny fraction of one coin; ERG is handled by delegating to
// formatErgPrice/formatCompactErg below rather than a $-style symbol.
export type DisplayCurrency = 'USD' | 'EUR' | 'BTC' | 'ERG'
export type FxRates = Record<DisplayCurrency, number>

const CURRENCY_SYMBOL: Record<DisplayCurrency, string> = { USD: '$', EUR: '€', BTC: '₿', ERG: '' }

export function convertFromUsd(usdAmount: number, currency: DisplayCurrency, fx: FxRates | null): number {
  if (currency === 'USD' || !fx) return usdAmount
  return usdAmount * fx[currency]
}

// For a given token/pool figure that already has its own real
// ERG-denominated field (priceErg, volumeErgTotal, marketCapErg, …),
// prefer that over converting the USD figure through fx — it comes
// straight from the trade ledger rather than a derived rate, and stays
// real even in the rare case the ERG/USD rate fetch itself failed (see
// callers in TokenDetail.tsx/Home.tsx). formatFiat/formatCompactFiat
// below still handle 'ERG' correctly on their own for the site-wide
// aggregate figures that have no such dedicated field (e.g. TVL).
export function formatFiat(usdAmount: number, currency: DisplayCurrency, fx: FxRates | null): string {
  const amount = convertFromUsd(usdAmount, currency, fx)
  if (currency === 'ERG') return formatErgPrice(amount)
  const symbol = CURRENCY_SYMBOL[currency]
  const tiny = formatTinyAmount(amount)
  if (tiny) return `${symbol}${tiny}`
  const decimals =
    currency === 'BTC'
      ? amount >= 1
        ? 4
        : amount >= 0.001
          ? 6
          : 8
      : amount >= 0.1
        ? 3
        : amount >= 0.01
          ? 4
          : 6
  return `${symbol}${amount.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`
}

export function formatCompactFiat(usdAmount: number, currency: DisplayCurrency, fx: FxRates | null): string {
  const amount = convertFromUsd(usdAmount, currency, fx)
  if (currency === 'ERG') return formatCompactErg(amount)
  const symbol = CURRENCY_SYMBOL[currency]
  if (currency === 'BTC') {
    if (amount >= 1_000) return `${symbol}${(amount / 1_000).toFixed(2)}K`
    if (amount >= 1) return `${symbol}${amount.toFixed(3)}`
    return `${symbol}${amount.toFixed(6)}`
  }
  if (amount >= 1_000_000_000) return `${symbol}${(amount / 1_000_000_000).toFixed(1)}B`
  if (amount >= 1_000_000) return `${symbol}${(amount / 1_000_000).toFixed(1)}M`
  if (amount >= 1_000) return `${symbol}${(amount / 1_000).toFixed(1)}K`
  return `${symbol}${amount.toLocaleString('en-US')}`
}

export function formatHashrate(hashesPerSecond: number): string {
  const units = ['H/s', 'KH/s', 'MH/s', 'GH/s', 'TH/s', 'PH/s']
  let value = hashesPerSecond
  let i = 0
  while (value >= 1000 && i < units.length - 1) {
    value /= 1000
    i++
  }
  return `${value.toFixed(2)} ${units[i]}`
}

// Real OHLC candle shape, produced once Phase B's trade ledger has enough
// history to bucket into bars — no mock generator here anymore.
export interface Candle {
  // Unix seconds, UTC — the bucket's start instant. Numeric across every
  // resolution (5m/1h/1d/1w) so lightweight-charts can plot all of them
  // the same way; see backend history.ts's Candle for the full reasoning.
  time: number
  open: number
  high: number
  low: number
  close: number
  volumeErg: number
}

// Mirrors backend history.ts's CandleResolution — kept in sync manually
// since the frontend has no shared-types package with the backend.
export type CandleResolution = '5m' | '1h' | '1d' | '1w' | '1mo' | '1y'

// Converts real ERG-denominated candles to USD using the REAL exchange
// rate from each candle's own UTC calendar day (dailyRates, from
// useErgUsdHistory) — not today's rate applied to the whole chart, which
// would badly distort the shape (ERG/USD moved from ~$0.82 to ~$0.26 over
// the last year alone). Intraday resolutions (5m/1h) share their day's
// single daily rate — CoinGecko's free tier only gives daily granularity,
// so every candle within one day uses that day's rate.
//
// A candle whose day has no known real rate (older than the ~365-day
// window ergHistory.ts can fetch) is dropped entirely rather than shown
// with a guessed conversion — matches this project's "real data or
// nothing" rule elsewhere. volumeErg is left as-is (ERG amount) — volume
// is a token-native quantity, not a price, so there's nothing to convert.
export function convertCandlesToUsd(candles: Candle[], dailyRates: Record<string, number>): Candle[] {
  const result: Candle[] = []
  for (const c of candles) {
    const dayKey = new Date(c.time * 1000).toISOString().slice(0, 10)
    const rate = dailyRates[dayKey]
    if (rate == null) continue
    result.push({ time: c.time, open: c.open * rate, high: c.high * rate, low: c.low * rate, close: c.close * rate, volumeErg: c.volumeErg })
  }
  return result
}
