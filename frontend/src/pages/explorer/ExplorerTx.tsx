import { Link, useParams } from 'react-router-dom'
import { ExternalLink, Loader2 } from 'lucide-react'
import { BoxCard, ExplorerProblem, TxDeltas, TxTags, useExplorer } from '../../components/explorer/ExplorerParts.tsx'
import { bytes, ergOf, fullDate, officialUrl, timeAgo, type XTx } from '../../lib/explorer.ts'

export function ExplorerTx() {
  const { id = '' } = useParams()
  const valid = /^[0-9a-fA-F]{64}$/.test(id)
  // Pending, or not found yet: keep asking until it's in a block.
  const { data: tx, error } = useExplorer<XTx>(valid ? `/tx/${id.toLowerCase()}` : null, 15_000, (t) => t.pending || t.confirmations <= 10)
  const settled = tx && !tx.pending && tx.confirmations > 10

  return (
    <div className="px-3 py-4 md:px-6 md:py-6 space-y-4 max-w-6xl">
      <div>
        <Link to="/explorer" className="text-xs text-ergo-muted hover:text-ergo-orange">
          ← Explorer
        </Link>
        <h1 className="text-xl font-bold tracking-tight mt-1">Transaction</h1>
        <p className="font-mono text-xs text-ergo-muted break-all mt-1">{id}</p>
      </div>

      {!valid ? (
        <p className="text-sm text-ergo-down">That isn’t a transaction id.</p>
      ) : error && !tx ? (
        <ExplorerProblem error={error} officialHref={officialUrl.tx(id)} what="Transaction" />
      ) : !tx ? (
        <p className="text-sm text-ergo-muted flex items-center gap-2">
          <Loader2 size={14} className="animate-spin" /> Loading…
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Stat label="Status">
              {tx.pending ? (
                <span className="text-yellow-300">Pending (mempool)</span>
              ) : (
                <span className="text-ergo-up">
                  {tx.confirmations.toLocaleString()} confirmation{tx.confirmations === 1 ? '' : 's'}
                </span>
              )}
            </Stat>
            <Stat label={tx.pending ? 'Sent' : 'Block'}>
              {tx.pending ? (
                timeAgo(tx.timestamp)
              ) : (
                <Link className="text-ergo-orange hover:underline" to={`/block/${tx.blockId ?? tx.height}`}>
                  {tx.height?.toLocaleString()}
                </Link>
              )}
              <span className="block text-xs text-ergo-muted font-normal">{fullDate(tx.timestamp)}</span>
            </Stat>
            <Stat label="Fee">{ergOf(tx.fee, 6)} ERG</Stat>
            <Stat label="Size">{bytes(tx.size)}</Stat>
          </div>

          {tx.tags.length > 0 && (
            <div className="rounded-md border border-ergo-border bg-ergo-panel p-3">
              <TxTags tags={tx.tags} />
            </div>
          )}

          {tx.deltas.length > 0 && (
            <section className="rounded-md border border-ergo-border bg-ergo-panel p-3">
              <h2 className="text-sm font-semibold mb-1">Balance changes</h2>
              <TxDeltas deltas={tx.deltas} />
            </section>
          )}

          <div className="grid md:grid-cols-2 gap-4">
            <section className="space-y-2 min-w-0">
              <h2 className="text-sm font-semibold">Inputs ({tx.inputs.length})</h2>
              {tx.inputs.map((b) => (
                <BoxCard key={b.boxId} box={b} role="input" />
              ))}
              {tx.dataInputs.length > 0 && (
                <>
                  <h2 className="text-sm font-semibold pt-2">Data inputs ({tx.dataInputs.length})</h2>
                  {tx.dataInputs.map((b) => (
                    <BoxCard key={b.boxId} box={b} role="data" />
                  ))}
                </>
              )}
            </section>
            <section className="space-y-2 min-w-0">
              <h2 className="text-sm font-semibold">Outputs ({tx.outputs.length})</h2>
              {tx.outputs.map((b) => (
                <BoxCard key={b.boxId} box={b} role="output" />
              ))}
            </section>
          </div>

          <a className="inline-flex items-center gap-1 text-xs text-ergo-muted hover:text-ergo-orange" href={officialUrl.tx(tx.id)} target="_blank" rel="noopener noreferrer">
            Also on the official explorer <ExternalLink size={11} />
          </a>
          {!settled && <p className="text-xs text-ergo-muted">This page refreshes on its own until the transaction has 10 confirmations.</p>}
        </>
      )}
    </div>
  )
}

export function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-ergo-border bg-ergo-panel p-3 min-w-0">
      <div className="text-xs text-ergo-muted">{label}</div>
      <div className="text-sm font-semibold mt-0.5 break-words">{children}</div>
    </div>
  )
}
