import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Shuffle, LayoutGrid } from 'lucide-react'
import { fetchJson } from '../lib/api.ts'
import { formatRawAmount } from '../lib/spectrumSwap.ts'
import { useRefreshKey } from '../lib/refresh.tsx'

interface DropSummary {
  collectionId: string
  name: string | null
  mode: 'pick' | 'random'
  price: string
  left: number
  start: number
  end: number
}

// NFT Market → Drops: every open collection drop (Create → Collection).
export function DropsList() {
  const [drops, setDrops] = useState<DropSummary[] | null>(null)
  const refresh = useRefreshKey()
  useEffect(() => {
    fetchJson<DropSummary[]>('/api/mint/drops').then(setDrops).catch(() => setDrops([]))
  }, [refresh])
  if (!drops) return <p className="text-ergo-muted text-sm">Loading drops…</p>
  if (drops.length === 0)
    return (
      <p className="text-ergo-muted text-sm">
        No open drops right now. <Link to="/create" className="text-ergo-orange hover:underline">Create a collection</Link> to start one.
      </p>
    )
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {drops.map((d) => (
        <Link key={d.collectionId} to={`/drop/${d.collectionId}`} className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4 hover:border-ergo-orange/50 transition-colors">
          <div className="font-semibold truncate">{d.name ?? `${d.collectionId.slice(0, 10)}…`}</div>
          <div className="flex items-center gap-1.5 text-xs text-ergo-muted mt-1">
            {d.mode === 'random' ? <Shuffle size={12} /> : <LayoutGrid size={12} />}
            {d.mode === 'random' ? 'Random mint' : 'Buyer chooses'} · {d.left.toLocaleString('en-US')} left
          </div>
          <div className="font-mono text-sm mt-2">{formatRawAmount(BigInt(d.price), 9, 3)} ERG</div>
        </Link>
      ))}
    </div>
  )
}
