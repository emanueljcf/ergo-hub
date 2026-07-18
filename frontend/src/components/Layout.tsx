import { NavLink } from 'react-router-dom'
import { Wallet, Loader2 } from 'lucide-react'
import { useWallet } from '../hooks/useWallet.tsx'
import { truncateAddress } from '../lib/wallet.ts'

interface Props {
  children: React.ReactNode
}

const nav = [
  { to: '/', label: 'Ecosystem' },
  { to: '/tokens', label: 'Tokens' },
  { to: '/portfolio', label: 'Portfolio' },
]

export function Layout({ children }: Props) {
  const wallet = useWallet()

  const handleClick = () => {
    if (wallet.status === 'connected') {
      wallet.disconnect()
    } else {
      wallet.connect()
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header className="bg-ergo-panel border-b border-ergo-border px-6 py-3 flex items-center justify-between sticky top-0 z-10">
        <div className="flex items-center gap-6">
          <span className="text-ergo-orange font-bold text-lg tracking-tight flex items-center gap-2">
            🔶 Ergo Hub
          </span>
          <nav className="flex gap-1">
            {nav.map(({ to, label }) => (
              <NavLink
                key={to}
                to={to}
                end={to === '/'}
                className={({ isActive }) =>
                  `px-3 py-1.5 rounded text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-ergo-orange/10 text-ergo-orange'
                      : 'text-ergo-muted hover:text-ergo-text hover:bg-white/5'
                  }`
                }
              >
                {label}
              </NavLink>
            ))}
          </nav>
        </div>
        <button
          onClick={handleClick}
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
      </header>

      <main className="flex-1">{children}</main>
    </div>
  )
}
