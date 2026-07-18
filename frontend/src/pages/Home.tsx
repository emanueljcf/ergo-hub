import { useState } from 'react'
import { useWallet } from '../hooks/useWallet.tsx'

interface TickerStat {
  label: string
  value: string
  change?: 'up' | 'down'
}

interface TokenRow {
  rank: number
  symbol: string
  name: string
  color: string
  price: string
  change24h: number
  volume24h: string
  holders: string
  sparkline: string
}

const ticker: TickerStat[] = [
  { label: 'ERG', value: '$0.212' },
  { label: 'Market Cap', value: '$70.4M' },
  { label: '24h Volume', value: '$118K' },
  { label: 'Block Height', value: '1,412,988' },
  { label: 'Hashrate', value: '14.2 TH/s' },
  { label: 'Difficulty', value: '1.89 P' },
  { label: 'Mempool', value: '6 tx' },
  { label: 'Peers', value: '32 connected', change: 'up' },
]

const tabs = ['Trending', 'Top Gainers', 'Top Losers', 'New'] as const

const tokens: TokenRow[] = [
  {
    rank: 1,
    symbol: 'SigUSD',
    name: 'SigUSD',
    color: '#3B82F6',
    price: '$1.001',
    change24h: 0.1,
    volume24h: '$41,240',
    holders: '3,812',
    sparkline: '0,14 12,13 24,15 36,12 48,13 60,11 70,10',
  },
  {
    rank: 2,
    symbol: 'CMT',
    name: 'Comet',
    color: '#8B5CF6',
    price: '$0.0842',
    change24h: 18.6,
    volume24h: '$9,640',
    holders: '1,204',
    sparkline: '0,18 12,17 24,14 36,15 48,9 60,7 70,4',
  },
  {
    rank: 3,
    symbol: 'PAI',
    name: 'Paideia',
    color: '#10B981',
    price: '$0.0117',
    change24h: -2.3,
    volume24h: '$3,980',
    holders: '2,117',
    sparkline: '0,8 12,10 24,9 36,13 48,12 60,16 70,15',
  },
  {
    rank: 4,
    symbol: 'RSN',
    name: 'Rosen Bridge',
    color: '#EC4899',
    price: '$0.318',
    change24h: 5.7,
    volume24h: '$2,310',
    holders: '896',
    sparkline: '0,15 12,14 24,16 36,11 48,10 60,8 70,6',
  },
  {
    rank: 5,
    symbol: 'EXLE',
    name: 'EXLE',
    color: '#EAB308',
    price: '$0.441',
    change24h: -9.1,
    volume24h: '$1,870',
    holders: '512',
    sparkline: '0,6 12,9 24,8 36,12 48,14 60,17 70,19',
  },
]

function ChangeChip({ value }: { value: number }) {
  const isUp = value >= 0
  return (
    <span
      className={`font-mono text-xs font-bold px-1.5 py-0.5 rounded ${
        isUp ? 'text-ergo-up bg-ergo-up/10' : 'text-ergo-down bg-ergo-down/10'
      }`}
    >
      {isUp ? '▲' : '▼'} {Math.abs(value).toFixed(1)}%
    </span>
  )
}

function TokenIcon({ symbol, color }: { symbol: string; color: string }) {
  return (
    <span
      className="w-7 h-7 rounded-full flex items-center justify-center text-[0.62rem] font-bold text-ergo-dark flex-none"
      style={{ background: color }}
    >
      {symbol.slice(0, 3).toUpperCase()}
    </span>
  )
}

function Sparkline({ points, up }: { points: string; up: boolean }) {
  return (
    <svg width="70" height="24" viewBox="0 0 70 24">
      <polyline
        fill="none"
        stroke={up ? '#3FB950' : '#F85149'}
        strokeWidth="1.5"
        points={points}
      />
    </svg>
  )
}

export function Home() {
  const [activeTab, setActiveTab] = useState<(typeof tabs)[number]>('Trending')
  const wallet = useWallet()

  return (
    <div>
      <div className="bg-[#10151c] border-b border-ergo-border px-6 py-2.5 flex gap-8 overflow-x-auto text-sm">
        {ticker.map((item) => (
          <div key={item.label} className="flex items-baseline gap-1.5 whitespace-nowrap flex-none">
            <span className="text-ergo-muted text-xs">{item.label}</span>
            <span className={`font-mono font-semibold ${item.change === 'up' ? 'text-ergo-up' : ''}`}>
              {item.value}
            </span>
          </div>
        ))}
      </div>

      <div className="max-w-6xl mx-auto px-6 py-7 grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6 items-start">
        <div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 mb-6">
            <div className="bg-ergo-panel border border-ergo-border rounded-lg p-4 flex flex-col gap-2">
              <span className="text-ergo-muted text-xs uppercase tracking-wider">Top Gainer · 24h</span>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <TokenIcon symbol="CMT" color="#8B5CF6" />
                  <div>
                    <div className="font-semibold text-sm">Comet</div>
                    <div className="text-ergo-muted text-xs font-mono">CMT/ERG</div>
                  </div>
                </div>
                <ChangeChip value={18.6} />
              </div>
            </div>
            <div className="bg-ergo-panel border border-ergo-border rounded-lg p-4 flex flex-col gap-2">
              <span className="text-ergo-muted text-xs uppercase tracking-wider">Top Loser · 24h</span>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <TokenIcon symbol="EXL" color="#EAB308" />
                  <div>
                    <div className="font-semibold text-sm">EXLE</div>
                    <div className="text-ergo-muted text-xs font-mono">EXLE/ERG</div>
                  </div>
                </div>
                <ChangeChip value={-9.1} />
              </div>
            </div>
            <div className="bg-ergo-panel border border-ergo-border rounded-lg p-4 flex flex-col gap-2">
              <span className="text-ergo-muted text-xs uppercase tracking-wider">Most Traded · 24h</span>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <TokenIcon symbol="SU" color="#3B82F6" />
                  <div>
                    <div className="font-semibold text-sm">SigUSD</div>
                    <div className="text-ergo-muted text-xs font-mono">SigUSD/ERG</div>
                  </div>
                </div>
                <span className="font-mono text-xs font-bold px-1.5 py-0.5 rounded text-ergo-orange bg-ergo-orange/10">
                  $41.2K
                </span>
              </div>
            </div>
          </div>

          <section className="bg-ergo-panel border border-ergo-border rounded-lg">
            <div className="flex items-center justify-between px-4.5 py-3.5 border-b border-ergo-border">
              <h2 className="font-semibold text-sm">Ecosystem Tokens</h2>
              <span className="text-ergo-muted text-xs">62 tokens tracked</span>
            </div>
            <div className="flex gap-4 px-4.5 pt-2.5">
              {tabs.map((tab) => (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className={`pb-2 text-sm font-semibold border-b-2 transition-colors ${
                    activeTab === tab
                      ? 'text-ergo-text border-ergo-orange'
                      : 'text-ergo-muted border-transparent hover:text-ergo-text'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[620px]">
                <thead>
                  <tr className="text-ergo-muted text-xs uppercase tracking-wide">
                    <th className="text-left font-medium px-4.5 py-2.5 border-b border-ergo-border">#</th>
                    <th className="text-left font-medium px-4.5 py-2.5 border-b border-ergo-border">Token</th>
                    <th className="text-right font-medium px-4.5 py-2.5 border-b border-ergo-border">Price</th>
                    <th className="text-right font-medium px-4.5 py-2.5 border-b border-ergo-border">24h</th>
                    <th className="text-right font-medium px-4.5 py-2.5 border-b border-ergo-border">7d</th>
                    <th className="text-right font-medium px-4.5 py-2.5 border-b border-ergo-border">24h Volume</th>
                    <th className="text-right font-medium px-4.5 py-2.5 border-b border-ergo-border">Holders</th>
                  </tr>
                </thead>
                <tbody>
                  {tokens.map((t) => (
                    <tr key={t.symbol} className="hover:bg-white/[0.025] cursor-pointer">
                      <td className="text-ergo-muted font-mono px-4.5 py-2.5 border-b border-ergo-border">
                        {t.rank}
                      </td>
                      <td className="px-4.5 py-2.5 border-b border-ergo-border">
                        <div className="flex items-center gap-2">
                          <TokenIcon symbol={t.symbol} color={t.color} />
                          <div>
                            <div className="font-semibold">{t.name}</div>
                            <div className="text-ergo-muted text-xs font-mono">{t.symbol}</div>
                          </div>
                        </div>
                      </td>
                      <td className="text-right font-mono px-4.5 py-2.5 border-b border-ergo-border">{t.price}</td>
                      <td className="text-right px-4.5 py-2.5 border-b border-ergo-border">
                        <ChangeChip value={t.change24h} />
                      </td>
                      <td className="text-right px-4.5 py-2.5 border-b border-ergo-border">
                        <Sparkline points={t.sparkline} up={t.change24h >= 0} />
                      </td>
                      <td className="text-right font-mono px-4.5 py-2.5 border-b border-ergo-border">
                        {t.volume24h}
                      </td>
                      <td className="text-right font-mono px-4.5 py-2.5 border-b border-ergo-border">
                        {t.holders}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <div className="flex flex-col gap-6">
          <section className="bg-ergo-panel border border-ergo-border rounded-lg p-4.5 flex flex-col gap-3">
            <h3 className="font-semibold text-sm">Your Portfolio</h3>
            <p className="text-ergo-muted text-sm leading-relaxed">
              Connect Nautilus Wallet (EIP-12) or paste a public address to see balances, total value, and
              history on a dedicated page.
            </p>
            <button
              onClick={() => wallet.connect()}
              disabled={wallet.status === 'connecting' || wallet.status === 'connected'}
              className="border border-ergo-orange/35 bg-ergo-orange/10 text-ergo-orange text-sm font-semibold py-2 rounded-md disabled:opacity-60"
            >
              {wallet.status === 'connected' ? 'Wallet Connected' : 'Connect Wallet'}
            </button>
          </section>

          <section className="bg-ergo-panel border border-ergo-border rounded-lg p-4.5 flex flex-col gap-3">
            <h3 className="font-semibold text-sm">Network Pulse</h3>
            <div className="flex items-center justify-between text-sm">
              <span className="text-ergo-muted">Node</span>
              <span className="font-mono font-semibold text-ergo-up">syncing</span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-ergo-muted">Height</span>
              <span className="font-mono font-semibold">1,412,988</span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-ergo-muted">Connected Peers</span>
              <span className="font-mono font-semibold">32</span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-ergo-muted">Network Hashrate</span>
              <span className="font-mono font-semibold">14.2 TH/s</span>
            </div>
          </section>

          <section className="bg-ergo-panel border border-ergo-border rounded-lg p-4.5 flex flex-col gap-3">
            <h3 className="font-semibold text-sm">New Tokens · 24h</h3>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <TokenIcon symbol="THZ" color="#F97316" />
                <div>
                  <div className="font-semibold text-sm">Terahertz</div>
                  <div className="text-ergo-muted text-xs font-mono">minted 6h ago</div>
                </div>
              </div>
              <span className="font-mono text-xs font-bold px-1.5 py-0.5 rounded text-ergo-orange bg-ergo-orange/10">
                new
              </span>
            </div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <TokenIcon symbol="NET" color="#06B6D4" />
                <div>
                  <div className="font-semibold text-sm">Neta</div>
                  <div className="text-ergo-muted text-xs font-mono">minted 19h ago</div>
                </div>
              </div>
              <span className="font-mono text-xs font-bold px-1.5 py-0.5 rounded text-ergo-orange bg-ergo-orange/10">
                new
              </span>
            </div>
          </section>
        </div>
      </div>

      <footer className="max-w-6xl mx-auto px-6 pb-10 text-ergo-muted text-xs">
        Illustrative numbers — not yet wired to the Explorer API or CoinGecko.
      </footer>
    </div>
  )
}
