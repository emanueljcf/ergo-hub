import { useState } from 'react'
import { NavLink } from 'react-router-dom'
import { Wallet, Loader2, LayoutGrid, Coins, Briefcase, PanelLeftClose, PanelLeftOpen, Search } from 'lucide-react'
import { useWallet } from '../hooks/useWallet.tsx'
import { truncateAddress } from '../lib/wallet.ts'
import { ChangeChip } from './ChangeChip.tsx'

interface Props {
  children: React.ReactNode
}

const nav = [
  { to: '/', label: 'Ecosystem', icon: LayoutGrid },
  { to: '/tokens', label: 'Tokens', icon: Coins },
  { to: '/portfolio', label: 'Portfolio', icon: Briefcase },
]

const topStats = [
  { label: 'ERG Price', value: '$0.212', changePct: 2.1 },
  { label: '24h Volume', value: '$118K', changePct: 52.5 },
  { label: 'Market Cap', value: '$70.4M', changePct: 1.8 },
  { label: 'TVL', value: '$2.1M', changePct: -0.6 },
  { label: 'Network Hashrate', value: '14.2 TH/s', changePct: 0.9 },
  { label: 'Mempool Txs', value: '6', changePct: -12.3 },
]

export function Layout({ children }: Props) {
  const wallet = useWallet()
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('ergo-hub:sidebar-collapsed') === '1')

  const toggleCollapsed = () => {
    setCollapsed((c) => {
      localStorage.setItem('ergo-hub:sidebar-collapsed', c ? '0' : '1')
      return !c
    })
  }

  const handleWalletClick = () => {
    if (wallet.status === 'connected') {
      wallet.disconnect()
    } else {
      wallet.connect()
    }
  }

  return (
    <div className="min-h-screen flex bg-ergo-dark">
      <aside
        className={`shrink-0 border-r border-ergo-border flex flex-col sticky top-0 h-screen transition-all ${
          collapsed ? 'w-16' : 'w-56'
        }`}
      >
        <div className={`flex items-center h-14 border-b border-ergo-border ${collapsed ? 'justify-center' : 'px-5'}`}>
          <span className="text-ergo-orange font-bold text-lg tracking-tight">🔶</span>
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

        <div className="p-3 border-t border-ergo-border flex justify-center">
          <button
            onClick={toggleCollapsed}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="w-10 h-10 flex items-center justify-center rounded-md text-ergo-muted hover:text-ergo-text hover:bg-white/5 transition-colors"
          >
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 shrink-0 border-b border-ergo-border flex items-center justify-between gap-4 px-5">
          <div className="flex items-center gap-4 overflow-x-auto">
            {topStats.map((s) => (
              <div key={s.label} className="flex items-baseline gap-1.5 whitespace-nowrap flex-none text-sm">
                <span className="text-ergo-muted text-xs">{s.label}</span>
                <span className="font-mono font-semibold">{s.value}</span>
                <ChangeChip value={s.changePct} />
              </div>
            ))}
          </div>

          <div className="flex items-center gap-3 flex-none">
            <div className="hidden md:flex items-center gap-2 bg-ergo-panel border border-ergo-border rounded-md px-3 py-1.5 text-sm text-ergo-muted w-64">
              <Search size={14} />
              <span className="truncate">Search a token or address…</span>
            </div>
            <button
              onClick={handleWalletClick}
              disabled={wallet.status === 'connecting'}
              title={wallet.status === 'error' ? wallet.error : undefined}
              className="flex items-center gap-1.5 bg-ergo-orange hover:bg-ergo-orange/90 disabled:opacity-70 text-white text-sm font-semibold px-3.5 py-2 rounded-md transition-colors font-mono"
            >
              {wallet.status === 'connecting' ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  Connecting…
                </>
              ) : wallet.status === 'connected' && wallet.address ? (
                <>
                  <Wallet size={14} />
                  {truncateAddress(wallet.address)}
                  {wallet.balanceErg && <span className="text-white/70">· {wallet.balanceErg} ERG</span>}
                </>
              ) : (
                <>
                  <Wallet size={14} />
                  Connect Wallet
                </>
              )}
            </button>
          </div>
        </header>

        <main className="flex-1 min-w-0">{children}</main>
      </div>
    </div>
  )
}
