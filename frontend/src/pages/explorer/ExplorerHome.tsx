import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Loader2, Search } from 'lucide-react'
import { AddressLink, ExplorerProblem, useExplorer } from '../../components/explorer/ExplorerParts.tsx'
import { bytes, explorerFetch, OFFICIAL_EXPLORER, timeAgo, type SearchHit, type XBlockSummary } from '../../lib/explorer.ts'
import { LivePanel } from './LivePanel.tsx'

const PAGE = 20

export function hitPath(h: SearchHit): string {
  return h.kind === 'tx' ? `/tx/${h.id}` : h.kind === 'block' ? `/block/${h.id}` : h.kind === 'token' ? `/token/${h.id}` : h.kind === 'box' ? `/box/${h.id}` : `/address/${h.id}`
}

export const HIT_LABEL: Record<SearchHit['kind'], string> = { tx: 'Transaction', block: 'Block', token: 'Token', box: 'Box', address: 'Address' }

export function ExplorerHome() {
  const navigate = useNavigate()
  const [page, setPage] = useState(0)
  const { data, error } = useExplorer<{ tip: number; items: XBlockSummary[] }>(`/blocks?offset=${page * PAGE}&limit=${PAGE}`, page === 0 ? 20_000 : undefined)
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<SearchHit[] | null>(null)
  const [searching, setSearching] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const query = q.trim()
    if (!query) return
    setSearching(true)
    setHits(null)
    try {
      const found = await explorerFetch<SearchHit[]>(`/search?q=${encodeURIComponent(query)}`)
      if (found.length === 1) navigate(hitPath(found[0]))
      else setHits(found)
    } catch {
      window.location.assign(`${OFFICIAL_EXPLORER}/search?query=${encodeURIComponent(query)}`)
    } finally {
      setSearching(false)
    }
  }

  return (
    <div className="px-3 py-4 md:px-6 md:py-6 space-y-5 max-w-6xl">
      <div>
        <h1 className="text-xl font-bold tracking-tight">Explorer</h1>
        <p className="text-ergo-muted text-sm mt-1">Blocks, transactions and addresses, each transaction described in plain words.</p>
      </div>

      <form onSubmit={submit} className="flex gap-2">
        <div className="flex-1 flex items-center gap-2 bg-ergo-panel border border-ergo-border rounded-md px-3 py-2 focus-within:border-ergo-orange/40">
          <Search size={15} className="text-ergo-muted" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Transaction id, block id or height, address, token id or box id"
            className="w-full bg-transparent outline-none text-sm placeholder:text-ergo-muted"
          />
        </div>
        <button type="submit" disabled={searching} className="rounded-md bg-ergo-orange text-white font-semibold text-sm px-4 hover:brightness-110 disabled:opacity-50">
          {searching ? <Loader2 size={14} className="animate-spin" /> : 'Search'}
        </button>
      </form>
      {hits && (
        <div className="rounded-md border border-ergo-border bg-ergo-panel p-3 text-sm space-y-1">
          {hits.length === 0 ? (
            <p className="text-ergo-muted">Nothing on chain matches that.</p>
          ) : (
            hits.map((h) => (
              <Link key={`${h.kind}${h.id}`} to={hitPath(h)} className="block text-ergo-orange hover:underline">
                {HIT_LABEL[h.kind]} <span className="font-mono">{h.id.slice(0, 16)}…</span>
              </Link>
            ))
          )}
        </div>
      )}

      <LivePanel compact />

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
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
