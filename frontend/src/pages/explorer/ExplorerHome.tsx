import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { AddressLink, ExplorerProblem, useExplorer } from '../../components/explorer/ExplorerParts.tsx'
import { ExplorerSearch } from '../../components/explorer/ExplorerSearch.tsx'
import { ModeToggle, usd } from '../../components/explorer/Visual.tsx'
import { usePrices } from '../../hooks/usePrices.ts'
import { useExplorerMode } from '../../hooks/useExplorerMode.ts'
import { EXPLORER_SITE_URL, useExplorerSite } from '../../hooks/useExplorerSite.tsx'
import { bytes, OFFICIAL_EXPLORER, timeAgo, type XBlockSummary } from '../../lib/explorer.ts'
import { LivePanel } from './LivePanel.tsx'

export { HIT_LABEL, hitPath } from '../../components/explorer/ExplorerSearch.tsx'

const PAGE = 20

export function ExplorerHome() {
  const site = useExplorerSite()
  const [mode] = useExplorerMode()
  return (
    <div className="px-3 py-4 md:px-6 md:py-6 space-y-5 max-w-6xl mx-auto">
      <section className={`rounded-2xl border border-ergo-border bg-gradient-to-br from-ergo-orange/10 via-ergo-raised to-ergo-dark ${site.standalone ? 'p-6 md:p-10' : 'p-4 md:p-6'} space-y-4`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className={`${site.standalone ? 'text-2xl md:text-4xl' : 'text-xl'} font-bold tracking-tight`}>The Ergo blockchain, explained</h1>
            <p className="text-ergo-muted text-sm mt-1 max-w-2xl">
              {mode === 'easy'
                ? 'Every transaction told in plain words: who sent what to whom. Switch to Advanced for every box, register and script.'
                : 'Every box, register, script and byte. Switch to Easy for transactions in plain words.'}
            </p>
          </div>
          <span className="flex items-center gap-3">
            {!site.standalone && (
              <a href={EXPLORER_SITE_URL} className="text-xs text-ergo-muted hover:text-ergo-orange">
                Open as its own site ↗
              </a>
            )}
            <ModeToggle page />
          </span>
        </div>
        <ExplorerSearch size="lg" />
        <ChainStats />
      </section>

      <LivePanel compact={mode === 'easy'} />

      {mode === 'advanced' && <BlocksTable />}
    </div>
  )
}

function ChainStats() {
  const { data: p } = usePrices()
  const m = p?.ergMarketData
  const hs = p?.nodeStats?.networkHashrateHs
  const items: [string, string][] = [
    ['ERG price', p?.ergUsd != null ? usd(p.ergUsd) : '—'],
    ['Market cap', m ? usd(m.marketCapUsd) : '—'],
    ['Circulating', m ? `${Math.round(m.circulatingSupply).toLocaleString()} ERG` : '—'],
    ['Network hashrate', hs ? (hs >= 1e12 ? `${(hs / 1e12).toFixed(2)} TH/s` : `${(hs / 1e9).toFixed(1)} GH/s`) : '—'],
  ]
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
      {items.map(([k, v]) => (
        <div key={k} className="rounded-xl bg-ergo-dark/40 border border-ergo-border/70 px-3 py-2">
          <div className="text-[11px] text-ergo-muted">{k}</div>
          <div className="font-semibold tabular-nums">{v}</div>
        </div>
      ))}
    </div>
  )
}

// Every block, newest first, paged.
export function BlocksTable() {
  const [page, setPage] = useState(0)
  const { data, error } = useExplorer<{ tip: number; items: XBlockSummary[] }>(`/blocks?offset=${page * PAGE}&limit=${PAGE}`, page === 0 ? 20_000 : undefined)
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">Blocks</h2>
        <span className="flex gap-1 text-xs">
          <button type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)} className="px-2 py-1 rounded border border-ergo-border disabled:opacity-40">
            Newer
          </button>
          <button type="button" onClick={() => setPage((p) => p + 1)} className="px-2 py-1 rounded border border-ergo-border">
            Older
          </button>
        </span>
      </div>
      {error && !data ? (
        <ExplorerProblem error={error} officialHref={`${OFFICIAL_EXPLORER}/blocks`} what="Block list" />
      ) : !data ? (
        <p className="text-sm text-ergo-muted flex items-center gap-2">
          <Loader2 size={14} className="animate-spin" /> Loading…
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-ergo-border bg-ergo-panel">
          <table className="w-full text-sm tabular-nums">
            <thead className="text-xs text-ergo-muted text-left">
              <tr>
                <th className="px-3 py-2 font-semibold">Height</th>
                <th className="px-3 py-2 font-semibold">Mined</th>
                <th className="px-3 py-2 font-semibold text-right">Txs</th>
                <th className="px-3 py-2 font-semibold text-right">Size</th>
                <th className="px-3 py-2 font-semibold">Miner</th>
                <th className="px-3 py-2 font-semibold">Block id</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((b) => (
                <tr key={b.id} className="border-t border-ergo-border/50">
                  <td className="px-3 py-2">
                    <Link to={`/block/${b.id}`} className="text-ergo-orange hover:underline font-mono">
                      {b.height.toLocaleString()}
                    </Link>
                  </td>
                  <td className="px-3 py-2 text-ergo-muted" title={new Date(b.timestamp).toLocaleString()}>
                    {timeAgo(b.timestamp)}
                  </td>
                  <td className="px-3 py-2 text-right">{b.txCount ?? '—'}</td>
                  <td className="px-3 py-2 text-right">{bytes(b.size)}</td>
                  <td className="px-3 py-2">{b.minerAddress ? <AddressLink address={b.minerAddress} label={b.minerName} /> : <span className="text-ergo-muted">—</span>}</td>
                  <td className="px-3 py-2 font-mono text-xs text-ergo-muted">{b.id.slice(0, 12)}…</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export function ExplorerBlocks() {
  return (
    <div className="px-3 py-4 md:px-6 md:py-6 space-y-4 max-w-6xl mx-auto">
      <h1 className="text-xl font-bold tracking-tight">Blocks</h1>
      <BlocksTable />
    </div>
  )
}

export function ExplorerMempool() {
  return (
    <div className="px-3 py-4 md:px-6 md:py-6 space-y-4 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Live</h1>
          <p className="text-sm text-ergo-muted">Transactions waiting for the next block, and the newest blocks. Refreshes every 5 seconds.</p>
        </div>
        <ModeToggle page />
      </div>
      <LivePanel />
    </div>
  )
}
