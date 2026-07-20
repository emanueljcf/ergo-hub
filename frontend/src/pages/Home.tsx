import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronUp, ChevronDown, Star } from 'lucide-react'
import { ChangeChip } from '../components/ChangeChip.tsx'
import { TokenIcon } from '../components/TokenIcon.tsx'
import { Sparkline } from '../components/Sparkline.tsx'
import { EcosystemSpotlight, type SpotlightProject } from '../components/EcosystemSpotlight.tsx'
import { useWallet } from '../hooks/useWallet.tsx'
import { useFavorites } from '../hooks/useFavorites.tsx'
import { usePrices } from '../hooks/usePrices.ts'
import { CurrencyToggle, type Currency } from '../components/CurrencyToggle.tsx'
import {
  tokens,
  erg,
  findTokenById,
  colorForSymbol,
  formatPrice,
  formatErgPrice,
  formatCompactUsd,
  formatCompactErg,
  type Periods,
  type PricePoint,
} from '../lib/tokens.ts'
import ergoLogo from '../assets/ergo-logo.svg'
import rosenImg from '../assets/spotlight/rosen.png'
import mewImg from '../assets/spotlight/mew.png'
import useLogo from '../assets/spotlight/use-logo.jpg'
import lithosLogo from '../assets/spotlight/lithos-logo.jpg'

const spotlightProjects: SpotlightProject[] = [
  {
    name: 'USE',
    tagline: 'Algorithmic stablecoin',
    url: 'https://docs.ergoplatform.com/eco/dexy/',
    logo: useLogo,
    gradient: 'bg-white',
    light: true,
  },
  {
    name: 'Rosen Bridge',
    tagline: 'Cross-chain asset bridge',
    url: 'https://rosen.tech',
    image: rosenImg,
    objectPosition: 'center',
    gradient: 'bg-gradient-to-br from-orange-600 to-rose-900',
  },
  {
    name: 'Lithos Protocol',
    tagline: 'Decentralized mining pools',
    url: 'https://lithos.work',
    logo: lithosLogo,
    gradient: 'bg-gradient-to-br from-purple-700 via-fuchsia-800 to-cyan-800',
  },
  {
    name: 'Mew Finance',
    tagline: 'Playful DeFi on Ergo',
    url: 'https://mewfinance.com',
    image: mewImg,
    objectPosition: 'center',
    gradient: 'bg-gradient-to-br from-fuchsia-700 to-indigo-900',
  },
]

const tabs = ['Trending', 'Top Gainers', 'Top Losers', 'New'] as const

// Shared so the ERG spotlight bar's columns line up with the table below it.
// Percentages (not px) so both stretch to fill the panel instead of hugging
// the left edge and leaving dead space on wide screens.
const COL = {
  star: '4%',
  rank: '4%',
  token: '20%',
  price: '9%',
  period: '9%',
  volume: '9%',
  marketCap: '9%',
  holders: '9%',
}

function FavoriteStar({ tokenId, tokenName }: { tokenId: string; tokenName: string }) {
  const wallet = useWallet()
  const { isFavorite, toggleFavorite } = useFavorites()
  const active = isFavorite(tokenId)

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        if (wallet.status === 'connected') {
          toggleFavorite(tokenId, tokenName)
        } else {
          wallet.connect()
        }
      }}
      title={wallet.status === 'connected' ? 'Toggle favorite' : 'Connect wallet to save favorites'}
      className="flex items-center justify-center w-full text-ergo-muted hover:text-ergo-orange transition-colors"
    >
      <Star size={15} className={active ? 'text-ergo-orange' : ''} fill={active ? 'currentColor' : 'none'} />
    </button>
  )
}

function PeriodCell({ point }: { point: PricePoint | null }) {
  if (!point) return <div className="text-center text-ergo-muted font-mono">—</div>
  return (
    <div className="flex flex-col items-center gap-1">
      <ChangeChip value={point.changePct} />
      <Sparkline points={point.sparkline} up={point.changePct >= 0} width={40} height={14} />
    </div>
  )
}

// One row of the Native Assets table — every ERG-quoted token on Spectrum,
// enriched with our curated metadata (logo/badge/periods/market cap/holders)
// when it's one of the tokens we track. Nulls mean "no real data" and render
// as "—" rather than fabricated numbers.
interface DisplayRow {
  tokenId: string
  symbol: string
  name: string
  color: string
  logo?: string
  badge?: string
  priceErg: number | null
  priceUsd: number | null
  volumeErg: number | null
  volumeUsd: number | null
  periods: Periods | null
  marketCapUsd: number | null
  holders: number | null
}

type SortKey = 'price' | 'h1' | 'h24' | 'd7' | 'm1' | 'volume24h' | 'marketCap' | 'holders'

function sortValue(t: DisplayRow, key: SortKey): number {
  switch (key) {
    case 'price':
      return t.priceUsd ?? -Infinity
    case 'volume24h':
      return t.volumeUsd ?? -Infinity
    case 'marketCap':
      return t.marketCapUsd ?? -Infinity
    case 'holders':
      return t.holders ?? -Infinity
    default:
      return t.periods?.[key].changePct ?? -Infinity
  }
}

function SortHeader({
  label,
  sortKey,
  width,
  activeKey,
  dir,
  onSort,
}: {
  label: string
  sortKey: SortKey
  width: string
  activeKey: SortKey | null
  dir: 'asc' | 'desc'
  onSort: (key: SortKey) => void
}) {
  const active = activeKey === sortKey
  return (
    <th className="py-2.5 border-b border-ergo-border" style={{ width }}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className="w-full flex items-center justify-center gap-1 text-ergo-muted text-xs uppercase tracking-wide hover:text-ergo-text transition-colors"
      >
        {label}
        <span className="flex flex-col -space-y-1.5">
          <ChevronUp size={10} className={active && dir === 'asc' ? 'text-ergo-orange' : 'text-ergo-border'} />
          <ChevronDown size={10} className={active && dir === 'desc' ? 'text-ergo-orange' : 'text-ergo-border'} />
        </span>
      </button>
    </th>
  )
}

export function Home() {
  const navigate = useNavigate()
  const prices = usePrices()
  const [currency, setCurrency] = useState<Currency>('USD')
  const [activeTab, setActiveTab] = useState<(typeof tabs)[number]>('Trending')
  const [sortKey, setSortKey] = useState<SortKey>('volume24h')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')

  const ergPrice = prices?.ergUsd ?? erg.price

  const rows = useMemo<DisplayRow[]>(() => {
    if (prices?.list?.length) {
      return prices.list.map((entry) => {
        const tracked = findTokenById(entry.tokenId)
        const stats = tracked ? prices.tokens[tracked.symbol] : undefined
        return {
          tokenId: entry.tokenId,
          symbol: tracked?.symbol ?? entry.symbol,
          name: tracked?.name ?? entry.symbol,
          color: tracked?.color ?? colorForSymbol(entry.symbol),
          logo: tracked?.logo,
          badge: tracked?.badge,
          priceErg: entry.priceErg,
          priceUsd: entry.priceUsd,
          volumeErg: entry.volumeErg,
          volumeUsd: entry.volumeUsd,
          periods: tracked?.periods ?? null,
          marketCapUsd: stats?.marketCapUsd ?? null,
          holders: stats?.holders ?? null,
        }
      })
    }

    // API unavailable — fall back to the curated mock list so the page
    // still renders something.
    return tokens.map((t) => ({
      tokenId: t.tokenId ?? t.symbol,
      symbol: t.symbol,
      name: t.name,
      color: t.color,
      logo: t.logo,
      badge: t.badge,
      priceErg: null,
      priceUsd: t.price,
      volumeErg: null,
      volumeUsd: t.volume24h,
      periods: t.periods,
      marketCapUsd: t.marketCap,
      holders: t.holders,
    }))
  }, [prices])

  const renderPrice = (row: DisplayRow) => {
    if (currency === 'ERG') return row.priceErg != null ? formatErgPrice(row.priceErg) : '—'
    return row.priceUsd != null ? formatPrice(row.priceUsd) : '—'
  }

  const renderVolume = (row: DisplayRow) => {
    if (currency === 'ERG') return row.volumeErg != null ? formatCompactErg(row.volumeErg) : '—'
    return row.volumeUsd != null ? formatCompactUsd(row.volumeUsd) : '—'
  }

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortKey(key)
      setSortDir('desc')
    }
  }

  const sortedTokens = useMemo(() => {
    const sign = sortDir === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => (sortValue(a, sortKey) - sortValue(b, sortKey)) * sign)
  }, [rows, sortKey, sortDir])

  return (
    <div className="px-6 py-6">
      <EcosystemSpotlight projects={spotlightProjects} />

      <section
        className="bg-ergo-panel border border-ergo-orange/30 rounded-lg py-4 mb-8 overflow-x-auto cursor-pointer"
        onClick={() => navigate('/tokens/ERG')}
      >
        <div className="flex items-center" style={{ minWidth: 900 }}>
          <div
            className="flex items-center gap-3 pl-7"
            style={{ width: `calc(${COL.star} + ${COL.rank} + ${COL.token})` }}
          >
            <span className="w-11 h-11 rounded-full bg-ergo-orange flex items-center justify-center p-2 flex-none">
              <img src={ergoLogo} alt="Ergo" className="w-full h-full" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-semibold">Ergo</span>
                <span className="text-ergo-muted text-xs font-mono">ERG</span>
              </div>
              <span className="font-mono text-[0.7rem] font-bold px-2 py-1 rounded text-ergo-orange bg-ergo-orange/10 uppercase tracking-wide inline-block mt-1">
                L1 Asset
              </span>
            </div>
          </div>

          <div className="flex flex-col items-center gap-0.5" style={{ width: COL.price }}>
            <span className="text-ergo-muted text-[0.65rem] uppercase tracking-wider">Price</span>
            <span className="font-mono font-bold">{formatPrice(ergPrice)}</span>
          </div>
          <div className="flex flex-col items-center gap-0.5" style={{ width: COL.period }}>
            <span className="text-ergo-muted text-[0.65rem] uppercase tracking-wider">1h</span>
            <PeriodCell point={erg.periods.h1} />
          </div>
          <div className="flex flex-col items-center gap-0.5" style={{ width: COL.period }}>
            <span className="text-ergo-muted text-[0.65rem] uppercase tracking-wider">24h</span>
            <PeriodCell point={erg.periods.h24} />
          </div>
          <div className="flex flex-col items-center gap-0.5" style={{ width: COL.period }}>
            <span className="text-ergo-muted text-[0.65rem] uppercase tracking-wider">7d</span>
            <PeriodCell point={erg.periods.d7} />
          </div>
          <div className="flex flex-col items-center gap-0.5" style={{ width: COL.period }}>
            <span className="text-ergo-muted text-[0.65rem] uppercase tracking-wider">1m</span>
            <PeriodCell point={erg.periods.m1} />
          </div>
          <div className="flex flex-col items-center gap-0.5" style={{ width: COL.volume }}>
            <span className="text-ergo-muted text-[0.65rem] uppercase tracking-wider">24h Volume</span>
            <span className="font-mono font-semibold">{formatCompactUsd(erg.volume24h)}</span>
          </div>
          <div className="flex flex-col items-center gap-0.5" style={{ width: COL.marketCap }}>
            <span className="text-ergo-muted text-[0.65rem] uppercase tracking-wider">Market Cap</span>
            <span className="font-mono font-semibold">{formatCompactUsd(erg.marketCap)}</span>
          </div>
          <div className="flex flex-col items-center gap-0.5 pr-4.5" style={{ width: COL.holders }}>
            <span className="text-ergo-muted text-[0.65rem] uppercase tracking-wider">Holders</span>
            <span className="font-mono font-semibold">{erg.holders.toLocaleString('en-US')}</span>
          </div>
        </div>
      </section>

      <div className="flex gap-2 px-1 mb-3">
        {tabs.map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
              activeTab === tab
                ? 'text-ergo-orange border-ergo-orange/30 bg-ergo-orange/10'
                : 'text-ergo-muted border-ergo-chrome/20 bg-ergo-raised hover:text-ergo-text'
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg">
        <div className="flex items-center justify-between px-7 py-2.5 border-b border-ergo-border">
          <h2 className="font-semibold text-sm">Native Assets</h2>
          <div className="flex items-center gap-3">
            <span className="text-ergo-muted text-xs">{rows.length} tokens tracked</span>
            <CurrencyToggle value={currency} onChange={setCurrency} />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm table-fixed" style={{ minWidth: 900 }}>
            <thead>
              <tr className="text-ergo-muted text-xs uppercase tracking-wide">
                <th className="px-2 py-2.5 border-b border-ergo-border" style={{ width: COL.star }}></th>
                <th className="text-left font-medium px-2 py-2.5 border-b border-ergo-border" style={{ width: COL.rank }}>
                  #
                </th>
                <th className="text-left font-medium pl-2.5 pr-4 py-2.5 border-b border-ergo-border" style={{ width: COL.token }}>
                  Token
                </th>
                <SortHeader label="Price" sortKey="price" width={COL.price} activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                <SortHeader label="1h" sortKey="h1" width={COL.period} activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                <SortHeader label="24h" sortKey="h24" width={COL.period} activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                <SortHeader label="7d" sortKey="d7" width={COL.period} activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                <SortHeader label="1m" sortKey="m1" width={COL.period} activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                <SortHeader label="24h Volume" sortKey="volume24h" width={COL.volume} activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                <SortHeader label="Market Cap" sortKey="marketCap" width={COL.marketCap} activeKey={sortKey} dir={sortDir} onSort={handleSort} />
                <SortHeader label="Holders" sortKey="holders" width={COL.holders} activeKey={sortKey} dir={sortDir} onSort={handleSort} />
              </tr>
            </thead>
            <tbody>
              {sortedTokens.map((t, i) => (
                <tr
                  key={t.tokenId}
                  className="hover:bg-white/[0.025] cursor-pointer"
                  onClick={() => navigate(`/tokens/${encodeURIComponent(t.symbol)}`)}
                >
                  <td className="py-2.5 border-b border-ergo-border">
                    <FavoriteStar tokenId={t.symbol} tokenName={t.name} />
                  </td>
                  <td className="text-ergo-muted font-mono px-2 py-2.5 border-b border-ergo-border">{i + 1}</td>
                  <td className="pl-2.5 pr-4 py-2.5 border-b border-ergo-border">
                    <div className="flex items-center gap-2">
                      <TokenIcon symbol={t.symbol} color={t.color} logo={t.logo} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-semibold truncate">{t.name}</span>
                          {t.badge && (
                            <span className="font-mono text-[0.6rem] font-bold px-1.5 py-0.5 rounded text-ergo-muted bg-ergo-raised border border-ergo-chrome/20 uppercase tracking-wide flex-none">
                              {t.badge}
                            </span>
                          )}
                        </div>
                        <div className="text-ergo-muted text-xs font-mono truncate">{t.symbol}</div>
                      </div>
                    </div>
                  </td>
                  <td className="text-center font-mono py-2.5 border-b border-ergo-border">{renderPrice(t)}</td>
                  <td className="py-2.5 border-b border-ergo-border">
                    <PeriodCell point={t.periods?.h1 ?? null} />
                  </td>
                  <td className="py-2.5 border-b border-ergo-border">
                    <PeriodCell point={t.periods?.h24 ?? null} />
                  </td>
                  <td className="py-2.5 border-b border-ergo-border">
                    <PeriodCell point={t.periods?.d7 ?? null} />
                  </td>
                  <td className="py-2.5 border-b border-ergo-border">
                    <PeriodCell point={t.periods?.m1 ?? null} />
                  </td>
                  <td className="text-center font-mono py-2.5 border-b border-ergo-border">{renderVolume(t)}</td>
                  <td className="text-center font-mono py-2.5 border-b border-ergo-border">
                    {t.marketCapUsd != null ? formatCompactUsd(t.marketCapUsd) : '—'}
                  </td>
                  <td className="text-center font-mono py-2.5 border-b border-ergo-border">
                    {t.holders != null ? t.holders.toLocaleString('en-US') : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <footer className="pt-8 text-ergo-muted text-xs">
        Prices and volume are live from Spectrum Finance + CoinGecko. Period changes, market cap, and holders are
        only available for curated tokens — "—" means no data yet, not zero.
      </footer>
    </div>
  )
}
