import { Navigate, useSearchParams } from 'react-router-dom'
import { PoolHashratePanel } from '../components/PoolHashratePanel.tsx'
import { NetworkTab } from './chainMetrics/NetworkTab.tsx'
import { SupplyTab } from './chainMetrics/SupplyTab.tsx'
import { HoldersTab } from './chainMetrics/HoldersTab.tsx'
import { ActivityTab } from './chainMetrics/ActivityTab.tsx'
import { DexTab } from './chainMetrics/DexTab.tsx'
import { SigmaUsdTab } from './chainMetrics/SigmaUsdTab.tsx'
import { LivePanel } from './explorer/LivePanel.tsx'
import { ModeToggle } from '../components/explorer/Visual.tsx'

const TABS = [
  { key: 'network', label: 'Network' },
  { key: 'live', label: 'Live' },
  { key: 'pools', label: 'Mining Pools' },
  { key: 'supply', label: 'Supply' },
  { key: 'holders', label: 'Holders' },
  { key: 'activity', label: 'Activity' },
  { key: 'dex', label: 'DEX' },
  { key: 'sigmausd', label: 'SigmaUSD' },
] as const
type TabKey = (typeof TABS)[number]['key']

// Real, chain-wide statistics that don't belong to any one token. Each tab
// is its own component, mounted only while it's shown; their charts size
// themselves on mount (see MetricChart).
export function ChainMetrics() {
  // In the URL (?tab=supply) so a tab can be linked to and survives reload.
  const [searchParams, setSearchParams] = useSearchParams()
  const param = searchParams.get('tab')
  // Rosen Bridge used to be a tab here; it has its own page now.
  if (param === 'rosen') return <Navigate to="/rosen" replace />
  const tab: TabKey = TABS.some((t) => t.key === param) ? (param as TabKey) : 'network'
  const setTab = (key: TabKey) => setSearchParams(key === 'network' ? {} : { tab: key }, { replace: true })

  return (
    <div className="px-3 py-4 md:px-6 md:py-6">
      <div className="mb-1">
        <h1 className="text-xl font-bold tracking-tight">Chain Metrics</h1>
        <p className="text-ergo-muted text-sm mt-1 max-w-2xl">Real, chain-wide statistics that don't belong to any one token.</p>
      </div>

      <div className="flex items-center gap-1.5 my-4 overflow-x-auto [scrollbar-width:thin] -mx-3 px-3 md:mx-0 md:px-0">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`text-sm font-semibold px-3 py-1.5 rounded-md transition-colors whitespace-nowrap flex-none ${
              tab === t.key ? 'bg-ergo-orange/15 text-ergo-orange' : 'text-ergo-muted hover:text-ergo-text'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'network' && <NetworkTab />}
      {tab === 'live' && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <ModeToggle />
          </div>
          <LivePanel />
        </div>
      )}
      {tab === 'pools' && <PoolHashratePanel />}
      {tab === 'supply' && <SupplyTab />}
      {tab === 'holders' && <HoldersTab />}
      {tab === 'activity' && <ActivityTab />}
      {tab === 'dex' && <DexTab />}
      {tab === 'sigmausd' && <SigmaUsdTab />}
    </div>
  )
}
