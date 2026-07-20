// Real token logos from spectrum-finance/token-logos (the ecosystem's
// de-facto icon registry, keyed by token id) — downloaded locally so we
// don't hotlink GitHub on every page view.
import sigUsdLogo from '../assets/tokens/SigUSD.svg'
import cmtLogo from '../assets/tokens/CMT.svg'
import paiLogo from '../assets/tokens/PAI.svg'
import rsnLogo from '../assets/tokens/RSN.svg'
import exleLogo from '../assets/tokens/EXLE.svg'

export interface PricePoint {
  changePct: number
  sparkline: string
}

export interface Periods {
  h1: PricePoint
  h24: PricePoint
  d7: PricePoint
  m1: PricePoint
}

export interface TokenRow {
  rank: number
  symbol: string
  name: string
  color: string
  logo?: string
  price: number
  periods: Periods
  volume24h: number
  marketCap: number
  holders: number
}

// Deterministic pseudo-random walk so mock sparklines look distinct without
// hand-authoring dozens of point strings.
export function genSparkline(seed: number, up: boolean): string {
  let x = seed * 7919 + 13
  let y = up ? 19 : 5
  const points: string[] = []
  for (let i = 0; i <= 7; i++) {
    x = (x * 9301 + 49297) % 233280
    const step = (x / 233280) * 3
    y += up ? -step : step
    y = Math.max(2, Math.min(22, y))
    points.push(`${i * 10},${y.toFixed(1)}`)
  }
  return points.join(' ')
}

export function periods(h1: number, h24: number, d7: number, m1: number, seed: number): Periods {
  return {
    h1: { changePct: h1, sparkline: genSparkline(seed + 1, h1 >= 0) },
    h24: { changePct: h24, sparkline: genSparkline(seed + 2, h24 >= 0) },
    d7: { changePct: d7, sparkline: genSparkline(seed + 3, d7 >= 0) },
    m1: { changePct: m1, sparkline: genSparkline(seed + 4, m1 >= 0) },
  }
}

export const tokens: TokenRow[] = [
  {
    rank: 1,
    symbol: 'SigUSD',
    name: 'SigUSD',
    color: '#3B82F6',
    logo: sigUsdLogo,
    price: 1.001,
    periods: periods(0.02, 0.1, -0.05, 0.3, 10),
    volume24h: 41240,
    marketCap: 9_600_000,
    holders: 3812,
  },
  {
    rank: 2,
    symbol: 'CMT',
    name: 'Comet',
    color: '#8B5CF6',
    logo: cmtLogo,
    price: 0.0842,
    periods: periods(1.4, 18.6, 34.2, 58.9, 20),
    volume24h: 9640,
    marketCap: 1_200_000,
    holders: 1204,
  },
  {
    rank: 3,
    symbol: 'PAI',
    name: 'Paideia',
    color: '#10B981',
    logo: paiLogo,
    price: 0.0117,
    periods: periods(-0.3, -2.3, -8.1, -15.4, 30),
    volume24h: 3980,
    marketCap: 780_000,
    holders: 2117,
  },
  {
    rank: 4,
    symbol: 'RSN',
    name: 'Rosen Bridge',
    color: '#EC4899',
    logo: rsnLogo,
    price: 0.318,
    periods: periods(0.6, 5.7, 11.2, 22.8, 40),
    volume24h: 2310,
    marketCap: 3_100_000,
    holders: 896,
  },
  {
    rank: 5,
    symbol: 'EXLE',
    name: 'EXLE',
    color: '#EAB308',
    logo: exleLogo,
    price: 0.441,
    periods: periods(-1.1, -9.1, -14.6, -19.2, 50),
    volume24h: 1870,
    marketCap: 2_400_000,
    holders: 512,
  },
]

export const erg = {
  symbol: 'ERG',
  name: 'Ergo',
  price: 0.212,
  periods: periods(0.3, 2.1, 6.4, 11.8, 0),
  volume24h: 118_000,
  marketCap: 70_400_000,
  holders: 312_406,
}

export function findToken(symbol: string): TokenRow | undefined {
  return tokens.find((t) => t.symbol.toLowerCase() === symbol.toLowerCase())
}

export function formatPrice(n: number): string {
  const decimals = n >= 1 ? 3 : n >= 0.1 ? 3 : n >= 0.01 ? 4 : 6
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`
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

export function formatCompactUsd(n: number): string {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(1)}B`
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`
  return `$${n.toLocaleString('en-US')}`
}

export interface Candle {
  time: string
  open: number
  high: number
  low: number
  close: number
}

// Deterministic mock OHLC history — replace with real Explorer/DEX data
// once a price source is wired up. Generates the walk at an arbitrary scale
// then rescales the whole series so the last candle's close lands exactly
// on `basePrice` — otherwise a random walk drifts away from the real
// current price shown in the header, and the chart looks disconnected
// from the number right next to it.
export function generateCandles(basePrice: number, seed: number, days = 90): Candle[] {
  let x = seed * 104729 + 7
  const next = () => {
    x = (x * 9301 + 49297) % 233280
    return x / 233280
  }

  let price = 1
  const raw: Candle[] = []
  const now = new Date()

  for (let i = days; i >= 0; i--) {
    const date = new Date(now)
    date.setDate(date.getDate() - i)

    const open = price
    const drift = (next() - 0.47) * 0.05
    price = Math.max(price * (1 + drift), 0.05)
    const close = price
    const wick = Math.max(open, close) * (0.005 + next() * 0.015)

    raw.push({
      time: date.toISOString().slice(0, 10),
      open,
      high: Math.max(open, close) + wick,
      low: Math.max(Math.min(open, close) - wick, 0.000001),
      close,
    })
  }

  const scale = basePrice / raw[raw.length - 1].close
  return raw.map((c) => ({
    time: c.time,
    open: Number((c.open * scale).toFixed(8)),
    high: Number((c.high * scale).toFixed(8)),
    low: Number((c.low * scale).toFixed(8)),
    close: Number((c.close * scale).toFixed(8)),
  }))
}
