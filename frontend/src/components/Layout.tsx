import { NavLink } from 'react-router-dom'
import { Wallet } from 'lucide-react'

interface Props {
  children: React.ReactNode
}

const nav = [
  { to: '/', label: 'Ecossistema' },
  { to: '/tokens', label: 'Tokens' },
  { to: '/portfolio', label: 'Portfólio' },
]

export function Layout({ children }: Props) {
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
        <button className="flex items-center gap-1.5 bg-ergo-orange hover:bg-ergo-orange/90 text-white text-sm font-semibold px-3.5 py-2 rounded-md transition-colors">
          <Wallet size={14} />
          Ligar carteira
        </button>
      </header>

      <main className="flex-1">{children}</main>
    </div>
  )
}
