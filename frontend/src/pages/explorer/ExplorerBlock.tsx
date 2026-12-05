import { useEffect } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, ExternalLink, Loader2 } from 'lucide-react'
import { AddressLink, ExplorerProblem, TxRow, useExplorer } from '../../components/explorer/ExplorerParts.tsx'
import { bytes, fullDate, officialUrl, timeAgo, type XBlock } from '../../lib/explorer.ts'
import { Stat } from './ExplorerTx.tsx'

export function ExplorerBlock() {
  const { id = '' } = useParams()
  const valid = /^[0-9a-fA-F]{64}$/.test(id) || /^\d{1,9}$/.test(id)
  const { data: b, error } = useExplorer<XBlock>(valid ? `/block/${id.toLowerCase()}` : null)

  return (
    <div className="px-3 py-4 md:px-6 md:py-6 space-y-4 max-w-6xl">
      <div>
        <Link to="/explorer" className="text-xs text-ergo-muted hover:text-ergo-orange">
          ← Explorer
        </Link>
        <div className="flex items-center gap-2 mt-1">
          <h1 className="text-xl font-bold tracking-tight">Block {b ? b.height.toLocaleString() : /^\d+$/.test(id) ? Number(id).toLocaleString() : ''}</h1>
          {b && (
            <span className="flex gap-1">
              <Link to={`/block/${b.height - 1}`} className="p-1 rounded border border-ergo-border hover:border-ergo-orange/60" title="Previous block">
                <ChevronLeft size={14} />
              </Link>
              {b.nextId && (
                <Link to={`/block/${b.nextId}`} className="p-1 rounded border border-ergo-border hover:border-ergo-orange/60" title="Next block">
                  <ChevronRight size={14} />
                </Link>
              )}
            </span>
          )}
        </div>
        {b && <p className="font-mono text-xs text-ergo-muted break-all mt-1">{b.id}</p>}
      </div>

      {!valid ? (
        <p className="text-sm text-ergo-down">That isn’t a block id or height.</p>
      ) : error && !b ? (
        <ExplorerProblem error={error} officialHref={officialUrl.block(id)} what="Block" />
      ) : !b ? (
        <p className="text-sm text-ergo-muted flex items-center gap-2">
          <Loader2 size={14} className="animate-spin" /> Loading…
        </p>
      ) : (
        <>
          <BlockUrlById id={id} block={b} />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Stat label="Mined">
              {timeAgo(b.timestamp)}
              <span className="block text-xs text-ergo-muted font-normal">{fullDate(b.timestamp)}</span>
            </Stat>
            <Stat label="Transactions">{b.txs.length}</Stat>
            <Stat label="Size">{bytes(b.size)}</Stat>
            <Stat label="Confirmations">{b.confirmations.toLocaleString()}</Stat>
            <Stat label="Miner">{b.minerAddress ? <AddressLink address={b.minerAddress} label={b.minerName} /> : '—'}</Stat>
            <Stat label="Difficulty">{b.difficulty ? Number(b.difficulty).toExponential(3) : '—'}</Stat>
            <Stat label="Parent">
              {b.parentId ? (
                <Link className="font-mono text-ergo-orange hover:underline" to={`/block/${b.parentId}`}>
                  {b.parentId.slice(0, 12)}…
                </Link>
              ) : (
                '—'
              )}
            </Stat>
            <Stat label="Version / votes">
              {b.version ?? '—'} / <span className="font-mono">{b.votes ?? '—'}</span>
            </Stat>
          </div>

          <section className="rounded-md border border-ergo-border bg-ergo-panel px-3">
            <div className="divide-y divide-ergo-border/50">
              {b.txs.map((t) => (
                <TxRow key={t.id} tx={t} showTime={false} />
              ))}
            </div>
          </section>

          <a className="inline-flex items-center gap-1 text-xs text-ergo-muted hover:text-ergo-orange" href={officialUrl.block(b.id)} target="_blank" rel="noopener noreferrer">
            Also on the official explorer <ExternalLink size={11} />
          </a>
        </>
      )}
    </div>
  )
}

// /block/<height> becomes /block/<id>, so the link names one block for good
// (a height can change hands in a chain reorganization).
function BlockUrlById({ id, block }: { id: string; block: XBlock }) {
  const navigate = useNavigate()
  useEffect(() => {
    if (/^\d+$/.test(id) && block.confirmations > 10) navigate(`/block/${block.id}`, { replace: true })
  }, [id, block, navigate])
  return null
}

// /box/:id: a box is shown inside the transaction that created it.
export function ExplorerBox() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const valid = /^[0-9a-fA-F]{64}$/.test(id)
  const { data, error } = useExplorer<{ createdTxId: string | null }>(valid ? `/box/${id.toLowerCase()}` : null)
  useEffect(() => {
    if (data?.createdTxId) navigate(`/tx/${data.createdTxId}`, { replace: true })
  }, [data, navigate])
  return (
    <div className="px-3 py-4 md:px-6 md:py-6 max-w-3xl">
      {error ? (
        <ExplorerProblem error={error} officialHref={`https://explorer.ergoplatform.com/en/search?query=${id}`} what="Box" />
      ) : (
        <p className="text-sm text-ergo-muted flex items-center gap-2">
          <Loader2 size={14} className="animate-spin" /> Finding the transaction that made this box…
        </p>
      )}
    </div>
  )
}
