import { useState } from 'react'
import { ExternalLink, Loader2 } from 'lucide-react'
import { ExplorerProblem, TxRow, useExplorer } from './ExplorerParts.tsx'
import { officialUrl, type XTx } from '../../lib/explorer.ts'

const PAGE = 20

// Every transaction of one address, newest first, each described with
// what it did and this address's own balance change.
export function AddressTxs({ address }: { address: string }) {
  const [page, setPage] = useState(0)
  const { data, error } = useExplorer<{ total: number; items: XTx[]; pending: XTx[] }>(
    `/address/${address}/txs?offset=${page * PAGE}&limit=${PAGE}`,
    page === 0 ? 30_000 : undefined,
  )
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1

  return (
    <section className="rounded-md border border-ergo-border bg-ergo-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-ergo-border">
        <h2 className="text-base font-semibold">All transactions{data ? ` (${data.total.toLocaleString()})` : ''}</h2>
        <span className="flex items-center gap-2 text-xs">
          <a className="inline-flex items-center gap-1 text-ergo-muted hover:text-ergo-orange" href={officialUrl.address(address)} target="_blank" rel="noopener noreferrer">
            Official explorer <ExternalLink size={11} />
          </a>
          <button type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)} className="px-2 py-1 rounded border border-ergo-border disabled:opacity-40">
            Newer
          </button>
          <span className="text-ergo-muted">
            {page + 1} / {pages}
          </span>
          <button type="button" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)} className="px-2 py-1 rounded border border-ergo-border disabled:opacity-40">
            Older
          </button>
        </span>
      </div>
      <div className="px-4">
        {error && !data ? (
          <div className="py-3">
            <ExplorerProblem error={error} officialHref={officialUrl.address(address)} what="Address" />
          </div>
        ) : !data ? (
          <p className="py-3 text-sm text-ergo-muted flex items-center gap-2">
            <Loader2 size={14} className="animate-spin" /> Loading…
          </p>
        ) : data.items.length === 0 && data.pending.length === 0 ? (
          <p className="py-3 text-sm text-ergo-muted">No transactions.</p>
        ) : (
          <div className="divide-y divide-ergo-border/50">
            {page === 0 && data.pending.map((t) => <TxRow key={t.id} tx={t} focus={address} />)}
            {data.items.map((t) => (
              <TxRow key={t.id} tx={t} focus={address} />
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
