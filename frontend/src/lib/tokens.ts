// Pure static metadata — no price/volume/market-cap/holder numbers here.
// Every number shown on the site comes from a live source (see usePrices,
// swaps.ts, tokenStats.ts); this registry only maps a hand-picked subset of
// symbols to a nicer display identity (name, color, category badge, real
// on-chain token id) for tokens worth a friendlier name than Spectrum's
// raw ticker (e.g. "Rosen Bridge" for RSN, "Comet" for CMT). Any tracked
// token not listed here still gets full real data and its raw ticker as
// the name (see findTokenById/colorForSymbol) — logos are handled
// separately by getTokenLogo below, independently of this curated list.
export interface TokenRow {
  rank: number
  symbol: string
  name: string
  color: string
  /** Crypto-lingo category chip (Stablecoin, Memecoin, DAO, …) shown next to the name. */
  badge?: string
  /** On-chain token id — the only trustworthy key; tickers aren't unique on a permissionless DEX. */
  tokenId: string
}

export const tokens: TokenRow[] = [
  {
    rank: 1,
    symbol: 'SigUSD',
    name: 'SigUSD',
    color: '#3B82F6',
    badge: 'Stablecoin',
    tokenId: '03faf2cb329f2e90d6d23b58d91bbb6c046aa143261cc21f52fbe2824bfcbf04',
  },
  {
    rank: 2,
    symbol: 'CMT',
    name: 'Comet',
    color: '#8B5CF6',
    badge: 'Memecoin',
    tokenId: '0cd8c9f416e5b1ca9f986a7f10a84191dfb85941619e49e53c0dc30ebf83324b',
  },
  {
    rank: 3,
    symbol: 'PAI',
    name: 'Paideia',
    color: '#10B981',
    badge: 'DAO',
    tokenId: '1fd6e032e8476c4aa54c18c1a308dce83940e8f4a28f576440513ed7326ad489',
  },
  {
    rank: 4,
    symbol: 'RSN',
    name: 'Rosen Bridge',
    color: '#EC4899',
    badge: 'Bridge',
    tokenId: '8b08cdd5449a9592a9e79711d7d79249d7a03c535d17efaee83e216e80a44c4b',
  },
  {
    rank: 5,
    symbol: 'EXLE',
    name: 'EXLE',
    color: '#EAB308',
    badge: 'Lending',
    tokenId: '007fd64d1ee54d78dd269c8930a38286caa28d3f29d27cadcb796418ab15c283',
  },
]

export function findTokenById(tokenId: string): TokenRow | undefined {
  return tokens.find((t) => t.tokenId === tokenId)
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
const logoModules = import.meta.glob('../assets/token-logos/*.svg', { eager: true, import: 'default' }) as Record<
  string,
  string
>
const logosByTokenId = new Map<string, string>(
  Object.entries(logoModules).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1, -'.svg'.length), url]),
)

export function getTokenLogo(tokenId: string | undefined): string | undefined {
  return tokenId ? logosByTokenId.get(tokenId) : undefined
}

const FALLBACK_COLORS = ['#3B82F6', '#8B5CF6', '#10B981', '#EC4899', '#EAB308', '#F97316', '#06B6D4', '#EF4444']

// Stable per-symbol color for tokens we don't curate, so the fallback
// initials-circle doesn't look identical for every unknown token.
export function colorForSymbol(symbol: string): string {
  let hash = 0
  for (const ch of symbol) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  return FALLBACK_COLORS[hash % FALLBACK_COLORS.length]
}

export function formatErgPrice(n: number): string {
  const decimals = n >= 1 ? 4 : n >= 0.01 ? 6 : 8
  return `${n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })} ERG`
}

export function formatCompactErg(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B ERG`
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M ERG`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K ERG`
  return `${n.toLocaleString('en-US')} ERG`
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
