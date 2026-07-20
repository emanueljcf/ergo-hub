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
  formatPrice,
  formatErgPrice,
  formatCompactUsd,
  formatCompactErg,
  type TokenRow,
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

function PeriodCell({ point }: { point: PricePoint }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <ChangeChip value={point.changePct} />
      <Sparkline points={point.sparkline} up={point.changePct >= 0} width={40} height={14} />
    </div>
  )
}

type SortKey = 'price' | 'h1' | 'h24' | 'd7' | 'm1' | 'volume24h' | 'marketCap' | 'holders'

function sortValue(t: TokenRow, key: SortKey): number {
  switch (key) {
    case 'price':
      return t.price
    case 'volume24h':
      return t.volume24h
    case 'marketCap':
      return t.marketCap
    case 'holders':
      return t.holders
    default:
      return t.periods[key].changePct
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
  const [sortKey, setSortKey] = useState<SortKey | null>(null)
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')

  const ergPrice = prices?.ergUsd ?? erg.price

  const renderPrice = (symbol: string, mockPrice: number) => {
    const real = prices?.tokens[symbol]
    if (currency === 'ERG') {
      return real ? formatErgPrice(real.priceErg) : '—'
    }
    return formatPrice(real?.priceUsd ?? mockPrice)
  }

  const renderVolume = (symbol: string, mockVolume: number) => {
    const real = prices?.tokens[symbol]
    if (currency === 'ERG') {
      return real ? formatCompactErg(real.volumeErg) : '—'
    }
    return formatCompactUsd(real?.volumeUsd ?? mockVolume)
  }

  const renderMarketCap = (symbol: string, mockMarketCap: number) => {
    const real = prices?.tokens[symbol]
    return formatCompactUsd(real?.marketCapUsd ?? mockMarketCap)
  }

  const renderHolders = (symbol: string, mockHolders: number) => {
    const real = prices?.tokens[symbol]
    return (real?.holders ?? mockHolders).toLocaleString('en-US')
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
    if (!sortKey) return tokens
    const sign = sortDir === 'asc' ? 1 : -1
    return [...tokens].sort((a, b) => (sortValue(a, sortKey) - sortValue(b, sortKey)) * sign)
  }, [sortKey, sortDir])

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
            <span className="text-ergo-muted text-xs">62 tokens tracked</span>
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
              {sortedTokens.map((t) => (
                <tr
                  key={t.symbol}
                  className="hover:bg-white/[0.025] cursor-pointer"
                  onClick={() => navigate(`/tokens/${t.symbol}`)}
                >
                  <td className="py-2.5 border-b border-ergo-border">
                    <FavoriteStar tokenId={t.symbol} tokenName={t.name} />
                  </td>
                  <td className="text-ergo-muted font-mono px-2 py-2.5 border-b border-ergo-border">{t.rank}</td>
                  <td className="pl-2.5 pr-4 py-2.5 border-b border-ergo-border">
                    <div className="flex items-center gap-2">
                      <TokenIcon symbol={t.symbol} color={t.color} logo={t.logo} />
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{t.name}</div>
                        <div className="text-ergo-muted text-xs font-mono truncate">{t.symbol}</div>
                      </div>
                    </div>
                  </td>
                  <td className="text-center font-mono py-2.5 border-b border-ergo-border">
                    {renderPrice(t.symbol, t.price)}
                  </td>
                  <td className="py-2.5 border-b border-ergo-border">
                    <PeriodCell point={t.periods.h1} />
                  </td>
                  <td className="py-2.5 border-b border-ergo-border">
                    <PeriodCell point={t.periods.h24} />
                  </td>
                  <td className="py-2.5 border-b border-ergo-border">
                    <PeriodCell point={t.periods.d7} />
                  </td>
                  <td className="py-2.5 border-b border-ergo-border">
                    <PeriodCell point={t.periods.m1} />
                  </td>
                  <td className="text-center font-mono py-2.5 border-b border-ergo-border">
                    {renderVolume(t.symbol, t.volume24h)}
                  </td>
                  <td className="text-center font-mono py-2.5 border-b border-ergo-border">
                    {renderMarketCap(t.symbol, t.marketCap)}
                  </td>
                  <td className="text-center font-mono py-2.5 border-b border-ergo-border">
                    {renderHolders(t.symbol, t.holders)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <footer className="pt-8 text-ergo-muted text-xs">
        Illustrative numbers — not yet wired to the Explorer API or CoinGecko.
      </footer>
    </div>
  )
}
