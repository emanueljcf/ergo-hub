import { useState } from 'react'
import { Flame, ArrowUpRight, ArrowDownRight } from 'lucide-react'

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

interface MiniToken {
  symbol: string
  pair: string
  color: string
  price: string
  change: number
  sparkline: string
}

const tabs = ['Trending', 'Top Gainers', 'Top Losers', 'New'] as const

const trending: MiniToken[] = [
  { symbol: 'CMT', pair: 'CMT/ERG', color: '#8B5CF6', price: '$0.0842', change: 18.6, sparkline: '0,18 12,17 24,14 36,15 48,9 60,7 70,4' },
  { symbol: 'SU', pair: 'SigUSD/ERG', color: '#3B82F6', price: '$1.001', change: 0.1, sparkline: '0,14 12,13 24,15 36,12 48,13 60,11 70,10' },
  { symbol: 'RSN', pair: 'RSN/ERG', color: '#EC4899', price: '$0.318', change: 5.7, sparkline: '0,15 12,14 24,16 36,11 48,10 60,8 70,6' },
]

const gainers: MiniToken[] = [
  { symbol: 'CMT', pair: 'CMT/ERG', color: '#8B5CF6', price: '$0.0842', change: 18.6, sparkline: '0,18 12,17 24,14 36,15 48,9 60,7 70,4' },
  { symbol: 'THZ', pair: 'THZ/ERG', color: '#F97316', price: '$0.0091', change: 12.4, sparkline: '0,17 12,16 24,15 36,13 48,10 60,8 70,5' },
  { symbol: 'RSN', pair: 'RSN/ERG', color: '#EC4899', price: '$0.318', change: 5.7, sparkline: '0,15 12,14 24,16 36,11 48,10 60,8 70,6' },
]

const losers: MiniToken[] = [
  { symbol: 'EXLE', pair: 'EXLE/ERG', color: '#EAB308', price: '$0.441', change: -9.1, sparkline: '0,6 12,9 24,8 36,12 48,14 60,17 70,19' },
  { symbol: 'PAI', pair: 'PAI/ERG', color: '#10B981', price: '$0.0117', change: -2.3, sparkline: '0,8 12,10 24,9 36,13 48,12 60,16 70,15' },
  { symbol: 'NET', pair: 'NET/ERG', color: '#06B6D4', price: '$0.0034', change: -1.6, sparkline: '0,9 12,11 24,10 36,12 48,13 60,14 70,16' },
]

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
    <svg width="60" height="22" viewBox="0 0 70 24" className="flex-none">
      <polyline fill="none" stroke={up ? '#3FB950' : '#F85149'} strokeWidth="1.5" points={points} />
    </svg>
  )
}

function MiniTokenPanel({
  title,
  icon: Icon,
  items,
}: {
  title: string
  icon: typeof Flame
  items: MiniToken[]
}) {
  return (
    <div className="bg-ergo-panel border border-ergo-border rounded-lg p-4 flex flex-col gap-3.5">
      <div className="flex items-center gap-1.5 text-sm font-semibold">
        <Icon size={14} className="text-ergo-orange" />
        {title}
      </div>
      <div className="flex flex-col gap-3">
        {items.map((item) => (
          <div key={item.pair} className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <TokenIcon symbol={item.symbol} color={item.color} />
              <div className="min-w-0">
                <div className="font-semibold text-sm truncate">{item.symbol}</div>
                <div className="text-ergo-muted text-xs font-mono truncate">{item.pair}</div>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-none">
              <div className="text-right">
                <div className="font-mono text-sm">{item.price}</div>
                <ChangeChip value={item.change} />
              </div>
              <Sparkline points={item.sparkline} up={item.change >= 0} />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function Home() {
  const [activeTab, setActiveTab] = useState<(typeof tabs)[number]>('Trending')

  return (
    <div className="px-6 py-6">
      <h1 className="text-xl font-bold tracking-tight">Today's Ergo Token Market</h1>
      <p className="text-ergo-muted text-sm mt-1 mb-6">
        $2.1M locked in ecosystem liquidity — up 1.4% since yesterday.
      </p>

      <div className="grid grid-cols-1 xl:grid-cols-[1fr_300px] gap-6 items-start">
        <div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 mb-6">
            <MiniTokenPanel title="Trending" icon={Flame} items={trending} />
            <MiniTokenPanel title="Top Gainers" icon={ArrowUpRight} items={gainers} />
            <MiniTokenPanel title="Top Losers" icon={ArrowDownRight} items={losers} />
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

      <footer className="pt-8 text-ergo-muted text-xs">
        Illustrative numbers — not yet wired to the Explorer API or CoinGecko.
      </footer>
    </div>
  )
}
