import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronUp, ChevronDown, Star } from 'lucide-react'
import { ChangeChip } from '../components/ChangeChip.tsx'
import { TokenIcon } from '../components/TokenIcon.tsx'
import { EcosystemSpotlight, type SpotlightProject } from '../components/EcosystemSpotlight.tsx'
import { useWallet } from '../hooks/useWallet.tsx'
import { useFavorites } from '../hooks/useFavorites.tsx'
import { usePrices, type PeriodChanges, type TokenPrice } from '../hooks/usePrices.ts'
import { useErgHolders, ergHoldersCaughtUp, ergHoldersIsStale } from '../hooks/useErgHolders.ts'
import { useCurrency } from '../hooks/useCurrency.tsx'
import {
  tokens,
  findTokenById,
  colorForSymbol,
  getTokenLogo,
  getTokenBadge,
  formatErgPrice,
  formatCompactErg,
  formatFiat,
  formatCompactFiat,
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

// 'All' is every real-market token, unfiltered. 'Spam off' hides tokens
// with fewer than MIN_TRADES_FOR_FILTER real lifetime trades — the
// user's own name for this, deliberately not "Curated"/"Legit": it
// doesn't claim what's left is safe (a token can clear 50 trades and
// still be a rug), just that the obvious zero/single-digit-trade spam is
// gone. Verified Rosen assets (see 'Rosen' below) are exempt from this
// threshold even if quiet — being a real, verified bridge asset is its
// own signal, independent of trade volume. 'Rosen' filters down to real
// Rosen Bridge assets only — RSN itself plus every token actually
// wrapped into Ergo by the bridge (see the backend's rosenAssets.ts for
// how that's verified, not just "starts with rs").
const tabs = ['Spam off', 'Rosen', 'All'] as const
const MIN_TRADES_FOR_FILTER = 50

// Hand-picked additions to 'Spam off', on top of the trade-count
// threshold — a real gap the threshold alone can't close: NETA (25k+
// trades) and eTOSI (1.7k+ trades) both clear MIN_TRADES_FOR_FILTER by a
// wide margin, and the plain "ADA" ticker here (tokenId below) isn't the
// real Rosen-bridged asset — that's rsADA, a completely different
// tokenId already covered by the Rosen tab — so a real trade count is no
// guarantee something belongs, the same lesson the Rosen registry check
// already taught for names. User-identified 2026-09-07.
const MANUALLY_EXCLUDED_TOKEN_IDS = new Set([
  '472c3d4ecaa08fb7392ff041ee2e6af75f4a558810a74b28600549d5392810e8', // NETA
  '94180232cc0d91447178a0a995e2c14c57fbf03b06d5d87d5f79226094f52ffc', // eTOSI
  '944f72c571f7e894fe75fe5b351cdc67ea2fa6daa538321d72f759d551b1d147', // "ADA" (not rsADA — an unrelated/impostor token)
])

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

// The ERG summary row shows a 5th period column (1Y) that the Native
// Assets table below doesn't have — narrower than COL.period (9%) so the
// extra column fits without widening the row or triggering horizontal
// scroll: 5 x 7.2% covers the same total space 4 x 9% used to.
const ERG_PERIOD_WIDTH = '7.2%'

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

function PeriodCell({ changePct }: { changePct: number | null }) {
  if (changePct == null) return <div className="text-center text-ergo-muted font-mono">—</div>
  return (
    <div className="flex items-center justify-center">
      <ChangeChip value={changePct} />
    </div>
  )
}

// Shown in place of real rows while the first `/api/prices` fetch is still
// in flight — see `pricesLoading` above. A pulsing placeholder reads as
// "loading" at a glance; the old behavior (rendering the 5 hand-picked
// tokens with every number as "—") read as real, if sparse, data.
function SkeletonRow() {
  const bar = (w: string) => <div className={`h-3 ${w} mx-auto rounded bg-ergo-chrome/10 animate-pulse`} />
  return (
    <tr className="border-b border-ergo-border">
      <td className="py-2.5" />
      <td className="px-2 py-2.5">{bar('w-4')}</td>
      <td className="pl-2.5 pr-4 py-2.5">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-full bg-ergo-chrome/10 animate-pulse flex-none" />
          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="h-3 w-24 rounded bg-ergo-chrome/10 animate-pulse" />
            <div className="h-2.5 w-10 rounded bg-ergo-chrome/10 animate-pulse" />
          </div>
        </div>
      </td>
      <td className="py-2.5">{bar('w-14')}</td>
      <td className="py-2.5">{bar('w-10')}</td>
      <td className="py-2.5">{bar('w-10')}</td>
      <td className="py-2.5">{bar('w-10')}</td>
      <td className="py-2.5">{bar('w-10')}</td>
      <td className="py-2.5">{bar('w-14')}</td>
      <td className="py-2.5">{bar('w-14')}</td>
      <td className="py-2.5">{bar('w-10')}</td>
    </tr>
  )
}

// One row of the Native Assets table — every ERG-quoted token on Spectrum,
// enriched with our tracked-token metadata (logo/badge/periods/market
// cap/holders): every token with a real market gets tracked, no curated
// subset. Nulls mean "no real data" and render as "—" rather than
// fabricated numbers.
interface DisplayRow {
  tokenId: string
  symbol: string
  name: string
  color: string
  logo?: string
  badge?: string
  priceErg: number | null
  priceUsd: number | null
  // Genuinely time-windowed, from our own trade ledger — only real for our
  // tracked tokens (null for the rest, shown as "—", not a guess).
  volume24hErg: number | null
  volume24hUsd: number | null
  periods: PeriodChanges | null
  marketCapUsd: number | null
  marketCapErg: number | null
  holders: number | null
  // Real lifetime trade count from the ledger — powers the "50+ Trades"
  // filter tab. 0 (not null) for a token we have no real stats for yet.
  tradeCount: number
}

type SortKey = 'price' | 'h1' | 'h24' | 'd7' | 'm1' | 'volume24h' | 'marketCap' | 'holders'

function sortValue(t: DisplayRow, key: SortKey): number {
  switch (key) {
    case 'price':
      return t.priceUsd ?? -Infinity
    case 'volume24h':
      return t.volume24hUsd ?? -Infinity
    case 'marketCap':
      return t.marketCapUsd ?? -Infinity
    case 'holders':
      return t.holders ?? -Infinity
    default:
      return t.periods?.[key] ?? -Infinity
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
  const { data: prices, loading: pricesLoading } = usePrices()
  const { data: ergHolders } = useErgHolders()
  // Single global choice (USD/EUR/BTC/ERG), picked in the header's
  // CurrencySelector — previously ERG-vs-fiat was a second, separate
  // toggle local to this page (CurrencyToggle, since removed).
  const { currency } = useCurrency()
  const [activeTab, setActiveTab] = useState<(typeof tabs)[number]>('Spam off')
  // Set by clicking a badge on any row — filters the table down to that
  // category, independent of (ANDed with) whichever tab above is active.
  // Click the same badge again (or the ✕ chip near the tabs) to clear it.
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null)
  const rosenAssetTokenIds = useMemo(() => new Set(prices?.rosenAssetTokenIds ?? []), [prices?.rosenAssetTokenIds])
  const [sortKey, setSortKey] = useState<SortKey>('volume24h')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')

  const fx = prices?.fxPerUsd ?? null
  const ergPrice = prices?.ergUsd ?? null

  // Keyed by tokenId, not the response's display-symbol keys — see
  // TokenPrice.tokenId's comment for why (a hand-picked "friendly" symbol
  // can differ from Spectrum's actual ticker).
  const statsByTokenId = useMemo(() => {
    const map = new Map<string, TokenPrice>()
    if (prices?.tokens) for (const t of Object.values(prices.tokens)) map.set(t.tokenId, t)
    return map
  }, [prices?.tokens])

  const rows = useMemo<DisplayRow[]>(() => {
    if (prices?.list?.length) {
      return prices.list.map((entry) => {
        const tracked = findTokenById(entry.tokenId)
        const stats = statsByTokenId.get(entry.tokenId)
        return {
          tokenId: entry.tokenId,
          symbol: tracked?.symbol ?? entry.symbol,
          name: tracked?.name ?? entry.symbol,
          color: tracked?.color ?? colorForSymbol(entry.symbol),
          logo: getTokenLogo(entry.tokenId),
          badge: getTokenBadge(entry.tokenId),
          priceErg: entry.priceErg,
          priceUsd: entry.priceUsd,
          volume24hErg: stats?.volume24hErg ?? null,
          volume24hUsd: stats?.volume24hUsd ?? null,
          periods: stats?.periods ?? null,
          marketCapUsd: stats?.marketCapUsd ?? null,
          marketCapErg: stats?.marketCapErg ?? null,
          holders: stats?.holders ?? null,
          tradeCount: stats?.tradeCount ?? 0,
        }
      })
    }

    // The first fetch is still in flight — render nothing here; the table
    // shows skeleton rows instead (see `pricesLoading` below) rather than
    // this static 5-token placeholder, which used to render unconditionally
    // during this exact window on every page load (a real reported bug).
    if (pricesLoading) return []

    // Fetch settled and genuinely came back empty/failed — still show the
    // hand-picked identity (logo/name/badge) so the page isn't blank, but
    // every number is "—", not a guess.
    return tokens.map((t) => ({
      tokenId: t.tokenId,
      symbol: t.symbol,
      name: t.name,
      color: t.color,
      logo: getTokenLogo(t.tokenId),
      badge: getTokenBadge(t.tokenId),
      priceErg: null,
      priceUsd: null,
      volume24hErg: null,
      volume24hUsd: null,
      periods: null,
      marketCapUsd: null,
      marketCapErg: null,
      holders: null,
      tradeCount: 0,
    }))
  }, [prices, statsByTokenId, pricesLoading])

  // Each prefers the token's own real ERG-denominated field over
  // converting the USD figure through fx — see formatFiat's comment in
  // lib/tokens.ts for why.
  const renderPrice = (row: DisplayRow) => {
    if (currency === 'ERG') return row.priceErg != null ? formatErgPrice(row.priceErg) : '—'
    return row.priceUsd != null ? formatFiat(row.priceUsd, currency, fx) : '—'
  }

  const renderVolume = (row: DisplayRow) => {
    if (currency === 'ERG') return row.volume24hErg != null ? formatCompactErg(row.volume24hErg) : '—'
    return row.volume24hUsd != null ? formatCompactFiat(row.volume24hUsd, currency, fx) : '—'
  }

  // Found via a real bug: Market Cap always rendered the USD figure
  // regardless of the ERG/fiat toggle — the ERG-denominated figure
  // (marketCapErg) simply didn't exist on the backend yet.
  const renderMarketCap = (row: DisplayRow) => {
    if (currency === 'ERG') return row.marketCapErg != null ? formatCompactErg(row.marketCapErg) : '—'
    return row.marketCapUsd != null ? formatCompactFiat(row.marketCapUsd, currency, fx) : '—'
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
    let filtered = rows
    if (activeTab === 'Rosen') {
      filtered = filtered.filter((r) => rosenAssetTokenIds.has(r.tokenId))
    } else if (activeTab === 'Spam off') {
      // Verified Rosen assets are exempt from the threshold — see the
      // `tabs` comment above for why a real bridge asset with real
      // volume shouldn't disappear just because it's traded less often.
      // MANUALLY_EXCLUDED_TOKEN_IDS applies regardless of trade count or
      // Rosen status — a high trade count doesn't guarantee legitimacy
      // any more than a name does.
      filtered = filtered.filter(
        (r) =>
          !MANUALLY_EXCLUDED_TOKEN_IDS.has(r.tokenId) &&
          (r.tradeCount >= MIN_TRADES_FOR_FILTER || rosenAssetTokenIds.has(r.tokenId)),
      )
    }
    if (categoryFilter) filtered = filtered.filter((r) => r.badge === categoryFilter)
    const sign = sortDir === 'asc' ? 1 : -1
    return [...filtered].sort((a, b) => (sortValue(a, sortKey) - sortValue(b, sortKey)) * sign)
  }, [rows, sortKey, sortDir, activeTab, rosenAssetTokenIds, categoryFilter])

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
            {/* "ERG priced in ERG" is a meaningless tautology (always
            1.0000) — falls back to USD specifically for this one figure
            when that's the globally-selected currency, same reasoning as
            TokenDetail.tsx's own ERG page. */}
            <span className="font-mono font-bold">
              {ergPrice != null ? formatFiat(ergPrice, currency === 'ERG' ? 'USD' : currency, fx) : '—'}
            </span>
          </div>
          {/* Real % change from CoinGecko's own market data (see
          ErgMarketData.periods) — ERG isn't one of our own tracked tokens,
          so this doesn't come from our trade ledger the way the table
          below's period columns do. A 5th column (1Y) alongside the usual
          4 that the Native Assets table below has, so ERG_PERIOD_WIDTH is
          narrower than COL.period rather than reusing it — kept local to
          this row instead of widening COL itself, which the table below
          also uses and has no matching 1Y column for. */}
          {(
            [
              ['1h', prices?.ergMarketData?.periods.h1],
              ['24h', prices?.ergMarketData?.periods.h24],
              ['7d', prices?.ergMarketData?.periods.d7],
              ['1m', prices?.ergMarketData?.periods.m1],
              ['1y', prices?.ergMarketData?.periods.y1],
            ] as const
          ).map(([label, changePct]) => (
            <div key={label} className="flex flex-col items-center gap-0.5" style={{ width: ERG_PERIOD_WIDTH }}>
              <span className="text-ergo-muted text-[0.65rem] uppercase tracking-wider">{label}</span>
              <PeriodCell changePct={changePct ?? null} />
            </div>
          ))}
          <div className="flex flex-col items-center gap-0.5" style={{ width: COL.volume }}>
            <span className="text-ergo-muted text-[0.65rem] uppercase tracking-wider">24h Volume</span>
            <span className="font-mono font-semibold text-[0.7rem]" title="DEX: real, from our own trade ledger — every token we actively track">
              DEX{' '}
              {prices?.dexVolumeUsd24h != null ? formatCompactFiat(prices.dexVolumeUsd24h, currency, fx) : '—'}
            </span>
            <span
              className="font-mono font-semibold text-[0.7rem]"
              title={
                prices?.ergMarketData != null
                  ? `Real, via CoinGecko — summed across ${prices.ergMarketData.cexTickerCount} exchange/pair listings, our own Spectrum DEX volume excluded (see DEX above)`
                  : undefined
              }
            >
              CEX{' '}
              {prices?.ergMarketData?.cexVolumeUsd24h != null
                ? formatCompactFiat(prices.ergMarketData.cexVolumeUsd24h, currency, fx)
                : '—'}
            </span>
          </div>
          <div className="flex flex-col items-center gap-0.5" style={{ width: COL.marketCap }}>
            <span className="text-ergo-muted text-[0.65rem] uppercase tracking-wider">Market Cap</span>
            {/* Same reasoning as the Price cell above: "ERG's market cap
            priced in ERG" just restates circulating supply, not a useful
            figure — falls back to USD specifically for this one stat when
            that's the globally-selected currency. */}
            <span className="font-mono font-semibold">
              {prices?.ergMarketData != null
                ? formatCompactFiat(prices.ergMarketData.marketCapUsd, currency === 'ERG' ? 'USD' : currency, fx)
                : '—'}
            </span>
          </div>
          <div className="flex flex-col items-center gap-0.5 pr-4.5" style={{ width: COL.holders }}>
            <span className="text-ergo-muted text-[0.65rem] uppercase tracking-wider">Holders</span>
            {(() => {
              // Real figure, but the genesis-to-tip replay must have
              // actually caught up before it reflects "now" rather than
              // understating the true total (see useErgHolders.ts) — and
              // even once caught up, a dead sync loop (e.g. the ~50-day
              // server outage from 2026-09) would keep serving a frozen
              // number forever with nothing to say so, hence the
              // separate staleness check.
              if (ergHolders == null) return <span className="font-mono font-semibold">—</span>
              const stale = ergHoldersIsStale(ergHolders.backfill)
              const caughtUp = ergHoldersCaughtUp(ergHolders.backfill)
              if (stale) {
                return (
                  <span
                    className="font-mono font-semibold text-ergo-down"
                    title="Backend hasn't checked in with the node recently — this figure may be stale, not just still catching up."
                  >
                    {ergHolders.current.totalHolders.toLocaleString('en-US')}⚠
                  </span>
                )
              }
              if (!caughtUp) {
                return (
                  <span
                    className="font-mono font-semibold text-ergo-muted"
                    title="Still reconstructing ERG's holder history from genesis — this understates the real current total until the replay reaches the chain tip. See Chain Metrics for progress."
                  >
                    syncing…
                  </span>
                )
              }
              return (
                <span
                  className="font-mono font-semibold"
                  title="Distinct P2PK addresses with a positive ERG balance, as of the current chain tip. Not a unique-user count — one exchange can be one address holding many users' funds."
                >
                  {ergHolders.current.totalHolders.toLocaleString('en-US')}
                </span>
              )
            })()}
          </div>
        </div>
      </section>

      <div className="flex items-center gap-2 px-1 mb-3">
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
        {/* Set by clicking a badge on any row below — an orthogonal filter
        on top of whichever tab is active, so it needs its own visible,
        clearable indicator rather than living silently in the tab row. */}
        {categoryFilter && (
          <button
            type="button"
            onClick={() => setCategoryFilter(null)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border border-ergo-orange/30 bg-ergo-orange/10 text-ergo-orange transition-colors hover:bg-ergo-orange/15"
          >
            {categoryFilter} <span className="text-ergo-orange/70">✕</span>
          </button>
        )}
      </div>

      <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg">
        <div className="flex items-center justify-between px-7 py-2.5 border-b border-ergo-border">
          <h2 className="font-semibold text-sm">Native Assets</h2>
          <span className="text-ergo-muted text-xs">
            {pricesLoading ? 'Loading…' : `${sortedTokens.length} token${sortedTokens.length === 1 ? '' : 's'} tracked`}
          </span>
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
              {pricesLoading
                ? Array.from({ length: 8 }, (_, i) => <SkeletonRow key={i} />)
                : sortedTokens.map((t, i) => (
                <tr
                  key={t.tokenId}
                  className="hover:bg-white/[0.025] cursor-pointer"
                  onClick={() => navigate(`/tokens/${encodeURIComponent(t.tokenId)}`)}
                >
                  <td className="py-2.5 border-b border-ergo-border">
                    <FavoriteStar tokenId={t.tokenId} tokenName={t.name} />
                  </td>
                  <td className="text-ergo-muted font-mono px-2 py-2.5 border-b border-ergo-border">{i + 1}</td>
                  <td className="pl-2.5 pr-4 py-2.5 border-b border-ergo-border">
                    <div className="flex items-center gap-2">
                      <TokenIcon symbol={t.symbol} color={t.color} logo={t.logo} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-semibold truncate">{t.name}</span>
                          {t.badge && (
                            <button
                              type="button"
                              onClick={(e) => {
                                // Row itself navigates to the token on
                                // click — this needs to win instead.
                                e.stopPropagation()
                                setCategoryFilter((c) => (c === t.badge ? null : (t.badge ?? null)))
                              }}
                              title={`Show ${t.badge} tokens`}
                              className={`inline-flex items-center justify-center h-[13px] px-1.5 font-mono text-[0.6rem] leading-none font-bold rounded-full uppercase tracking-wide flex-none border transition-all ${
                                categoryFilter === t.badge
                                  ? 'text-ergo-orange bg-ergo-orange/15 border-ergo-orange/40'
                                  : 'text-ergo-muted bg-ergo-raised border-ergo-chrome/20 hover:text-ergo-orange hover:border-ergo-orange/40 hover:shadow-[0_0_6px_1px_rgba(255,87,34,0.45)]'
                              }`}
                            >
                              {/* items-center alone centers the LINE BOX
                              (exactly font-size tall, since leading-none),
                              not the actual glyph ink — measured directly
                              (Playwright) with the label as a bare text
                              node: 0.70px above it, 1.30px below, out of
                              2px total slack in a 13px-tall pill. This
                              span-level nudge (not on the button itself —
                              transforming the button moves its text along
                              with it, so it never affects the ink's
                              position relative to the button's own edges)
                              splits the difference to land the ink
                              equidistant top/bottom. */}
                              <span className="translate-y-[0.3px]">{t.badge}</span>
                            </button>
                          )}
                        </div>
                        <div className="text-ergo-muted text-xs font-mono truncate">{t.symbol}</div>
                      </div>
                    </div>
                  </td>
                  <td className="text-center font-mono py-2.5 border-b border-ergo-border">{renderPrice(t)}</td>
                  <td className="py-2.5 border-b border-ergo-border">
                    <PeriodCell changePct={t.periods?.h1 ?? null} />
                  </td>
                  <td className="py-2.5 border-b border-ergo-border">
                    <PeriodCell changePct={t.periods?.h24 ?? null} />
                  </td>
                  <td className="py-2.5 border-b border-ergo-border">
                    <PeriodCell changePct={t.periods?.d7 ?? null} />
                  </td>
                  <td className="py-2.5 border-b border-ergo-border">
                    <PeriodCell changePct={t.periods?.m1 ?? null} />
                  </td>
                  <td className="text-center font-mono py-2.5 border-b border-ergo-border">{renderVolume(t)}</td>
                  <td className="text-center font-mono py-2.5 border-b border-ergo-border">{renderMarketCap(t)}</td>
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
        Prices are live from Spectrum Finance + CoinGecko. 24h Volume, market cap, holders, and period changes are
        computed from our own real trade history for every token we actively track (every real market, not a
        curated subset — Spectrum's API doesn't expose a real time-windowed volume, so we build it ourselves) — "—"
        means no data yet (a token just added, or still backfilling), not zero.
      </footer>
    </div>
  )
}
