import { useState } from 'react'
import { storageGet, storageSet } from '../lib/storage.ts'
import { NavLink, useNavigate } from 'react-router-dom'
import { ErgoHubLogo } from './ErgoHubLogo.tsx'
import { RosenIcon } from './RosenIcon.tsx'
import { Gem, Sparkles, MessagesSquare, Gamepad2, Wallet, Loader2, LayoutGrid, Briefcase, Activity, Blocks, PanelLeftClose, PanelLeftOpen, LogOut } from 'lucide-react'
import { useWallet } from '../hooks/useWallet.tsx'
import { useCurrency } from '../hooks/useCurrency.tsx'
import { usePrices } from '../hooks/usePrices.ts'
import { truncateAddress } from '../lib/wallet.ts'
import { getWalletTier } from '../lib/walletTiers.ts'
import { formatFiat, formatCompactFiat, formatHashrate } from '../lib/tokens.ts'
import { CurrencySelector } from './CurrencySelector.tsx'
import { SearchBar } from './SearchBar.tsx'
import { RefreshablePage } from './RefreshButton.tsx'
import { RefreshScope } from '../lib/refresh.tsx'
import { StatusIndicator } from './StatusIndicator.tsx'

interface Props {
  children: React.ReactNode
}

// "Tokens" used to be a separate nav entry pointing at a "coming soon"
// stub page — removed via code review: the "Ecosystem" (/) page's Native
// Assets table already covers every tracked token with real data, so the
// stub was a dead end promising a feature that already shipped elsewhere.
const nav = [
  { to: '/', label: 'Ecosystem', icon: LayoutGrid },
  { to: '/portfolio', label: 'Portfolio', icon: Briefcase },
  // First entry in what's meant to be a growing category of chain-wide
  // stats that don't belong to any one token — real ERG holder counts/
  // history today (see backend prices/ergHolders.ts), more to follow.
  { to: '/chain-metrics', label: 'Chain Metrics', icon: Activity },
  { to: '/explorer', label: 'Explorer', icon: Blocks },
  { to: '/rosen', label: 'Rosen Bridge', icon: RosenIcon },
  { to: '/nfts', label: 'NFT Market', icon: Gem },
  { to: '/create', label: 'Create', icon: Sparkles },
  { to: '/chat', label: 'Chat', icon: MessagesSquare },
  { to: '/games', label: 'Games', icon: Gamepad2 },
]

export function Layout({ children }: Props) {
  const navigate = useNavigate()
  const wallet = useWallet()
  const { currency } = useCurrency()
  const { data: prices } = usePrices()
  const [collapsed, setCollapsed] = useState(() => storageGet('ergo-hub:sidebar-collapsed') === '1')

  const fx = prices?.fxPerUsd ?? null
  // "ERG priced/valued in ERG" is a meaningless tautology (price is
  // always 1.0000, market cap just restates circulating supply) — these
  // two specific header stats fall back to USD when that's the globally-
  // selected currency, same reasoning as Home.tsx's ERG summary row and
  // TokenDetail.tsx's own ERG page.
  const ergCurrency = currency === 'ERG' ? 'USD' : currency
  const ergPriceLabel = prices?.ergUsd != null ? formatFiat(prices.ergUsd, ergCurrency, fx) : null
  const marketCapLabel =
    prices?.ergMarketData != null ? formatCompactFiat(prices.ergMarketData.marketCapUsd, ergCurrency, fx) : null
  const volumeLabel =
    prices?.dexVolumeUsd24h != null ? formatCompactFiat(prices.dexVolumeUsd24h, currency, fx) : null
  const cexVolumeLabel =
    prices?.ergMarketData?.cexVolumeUsd24h != null
      ? formatCompactFiat(prices.ergMarketData.cexVolumeUsd24h, currency, fx)
      : null
  const tvlLabel = prices?.tvlUsd != null ? formatCompactFiat(prices.tvlUsd, currency, fx) : null
  const hashrateLabel = prices?.nodeStats != null ? formatHashrate(prices.nodeStats.networkHashrateHs) : null
  const mempoolLabel = prices?.nodeStats?.mempoolTxs != null ? prices.nodeStats.mempoolTxs.toLocaleString('en-US') : null

  // Every figure here is real or absent — no period-change % yet for any of
  // them (needs price history we don't have until Phase B lands), so no
  // ChangeChip is rendered rather than a fabricated one.
  const headerStats: { label: string; value: string | null; title?: string }[] = [
    { label: 'ERG Price', value: ergPriceLabel },
    {
      label: '24h DEX Volume',
      value: volumeLabel,
      title: 'Real, from our own swap ledger: every pair on every DEX pool we detect plus SigmaUSD bank mints/redeems, each swap counted once.',
    },
    {
      label: '24h CEX Volume',
      value: cexVolumeLabel,
      title:
        prices?.ergMarketData != null
          ? `Real, via CoinGecko — summed across ${prices.ergMarketData.cexTickerCount} exchange/pair listings, our own Spectrum DEX volume excluded (see 24h DEX Volume)`
          : undefined,
    },
    { label: 'ERG Market Cap', value: marketCapLabel },
    { label: 'TVL', value: tvlLabel, title: 'Tracked pools only' },
    { label: 'Network Hashrate', value: hashrateLabel },
    { label: 'Mempool Txs', value: mempoolLabel },
  ]

  const toggleCollapsed = () => {
    setCollapsed((c) => {
      storageSet('ergo-hub:sidebar-collapsed', c ? '0' : '1')
      return !c
    })
  }

  return (
    <div className="min-h-screen flex bg-ergo-dark">
      <aside
        className={`hidden md:flex shrink-0 border-r border-ergo-border flex-col sticky top-0 h-screen transition-all ${
          collapsed ? 'w-16' : 'w-56'
        }`}
      >
        <div className={`flex items-center h-14 border-b border-ergo-border ${collapsed ? 'justify-center' : 'px-5'}`}>
          <ErgoHubLogo size={26} />
          {!collapsed && <span className="text-ergo-orange font-bold text-lg tracking-tight ml-2">Ergo Hub</span>}
        </div>

        <nav className={`flex flex-col gap-1 p-3 flex-1 ${collapsed ? 'items-center' : ''}`}>
          {nav.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              title={collapsed ? label : undefined}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-md text-sm font-medium transition-colors ${
                  collapsed ? 'w-10 h-10 justify-center' : 'px-3 py-2'
                } ${
                  isActive
                    ? 'bg-ergo-orange/10 text-ergo-orange'
                    : 'text-ergo-muted hover:text-ergo-text hover:bg-white/5'
                }`
              }
            >
              <Icon size={16} />
              {!collapsed && label}
            </NavLink>
          ))}
        </nav>

        <div className={`p-3 border-t border-ergo-border flex flex-col gap-1 ${collapsed ? 'items-center' : ''}`}>
          <StatusIndicator compact={collapsed} />
          <button
            onClick={toggleCollapsed}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="w-10 h-10 self-center flex items-center justify-center rounded-md text-ergo-muted hover:text-ergo-text hover:bg-white/5 transition-colors"
          >
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 shrink-0 border-b border-ergo-border flex items-center justify-between gap-3 md:gap-4 px-3 md:px-5 sticky top-0 z-40 bg-ergo-dark/95 backdrop-blur md:static md:bg-transparent md:backdrop-blur-none">
          <div className="md:hidden flex items-center flex-none -mr-2">
            <ErgoHubLogo size={24} className="flex-none" />
            <StatusIndicator compact />
          </div>
          {/* Scrolls sideways when the stats don't fit: a thin scrollbar
          appears only then, and the right-edge fade shows there's more
          instead of cutting a label mid-word. */}
          <div className="hidden md:flex items-center gap-4 overflow-x-auto min-w-0 pr-6 [scrollbar-width:thin] [scrollbar-color:#30363D_transparent] [mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)]">
            {headerStats.map((s) => (
              <div
                key={s.label}
                className="flex items-baseline gap-1.5 whitespace-nowrap flex-none text-sm"
                title={s.title}
              >
                <span className="text-ergo-muted text-xs">{s.label}</span>
                <span className="font-mono font-semibold">{s.value ?? '—'}</span>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-2 md:gap-3 flex-1 md:flex-none justify-end min-w-0">
            <CurrencySelector />
            <SearchBar markets={prices?.list ?? []} />
            {wallet.status === 'connected' && wallet.address ? (
              // A <button> can't nest inside this one (invalid HTML, the
              // same "<a> inside <a>" problem fixed elsewhere in this
              // app) — this is a div acting as the click target for "go
              // to portfolio", with the real logout button layered on top
              // of its right edge instead of inside it.
              <div
                role="button"
                tabIndex={0}
                onClick={() => navigate('/portfolio')}
                onKeyDown={(e) => e.key === 'Enter' && navigate('/portfolio')}
                title="View portfolio"
                className="relative flex items-center gap-1.5 bg-ergo-orange hover:bg-ergo-orange/90 text-white text-sm font-semibold pl-3.5 pr-5 py-2 rounded-md transition-colors font-mono cursor-pointer"
              >
                <Wallet size={14} />
                <span className="hidden sm:inline">{truncateAddress(wallet.address)}</span>
                {wallet.balanceErg && <span className="hidden lg:inline text-white/70">· {wallet.balanceErg} ERG</span>}
                {wallet.balanceErgNum != null && (
                  <span title={`${getWalletTier(wallet.balanceErgNum).name} tier`}>
                    {getWalletTier(wallet.balanceErgNum).emoji}
                  </span>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    wallet.disconnect()
                  }}
                  title="Disconnect wallet"
                  className="absolute top-0 bottom-0 right-0 w-4 flex items-center justify-center border-l border-white/30 text-white/70 hover:text-white transition-colors"
                >
                  <LogOut size={10} />
                </button>
              </div>
            ) : (
              <button
                onClick={() => wallet.connect()}
                aria-label="Connect wallet"
                disabled={wallet.status === 'connecting'}
                title={wallet.status === 'error' ? wallet.error : undefined}
                className="flex items-center gap-1.5 bg-ergo-orange hover:bg-ergo-orange/90 disabled:opacity-70 text-white text-sm font-semibold px-3.5 py-2 rounded-md transition-colors font-mono"
              >
                {wallet.status === 'connecting' ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    <span className="hidden sm:inline">Connecting…</span>
                  </>
                ) : (
                  <>
                    <Wallet size={14} />
                    <span className="hidden sm:inline">Connect Wallet</span>
                  </>
                )}
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 min-w-0 pb-16 md:pb-0">
          <RefreshScope>
            <RefreshablePage>{children}</RefreshablePage>
          </RefreshScope>
        </main>
      </div>

      {/* Phones: the sidebar would take most of a 390px screen, so the
      same nav moves to a bottom bar below md. */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-50 h-14 bg-ergo-panel/95 backdrop-blur border-t border-ergo-border flex">
        {nav.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) =>
              `flex-1 flex flex-col items-center justify-center gap-0.5 text-[0.65rem] font-medium transition-colors ${
                isActive ? 'text-ergo-orange' : 'text-ergo-muted'
              }`
            }
          >
            <Icon size={18} />
            {label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
