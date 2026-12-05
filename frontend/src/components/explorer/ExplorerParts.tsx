import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, ChevronRight, ExternalLink } from 'lucide-react'
import { assetAmount, ergOf, ExplorerError, explorerFetch, shortId, signedErg, type XBox, type XDelta, type XTag, type XTx } from '../../lib/explorer.ts'
import { useRefreshKey } from '../../lib/refresh.tsx'

// Fetches an /api/explorer path. A 404 is reported as "not found"; any
// other failure (our backend or both its sources down) sends the visitor to
// the official explorer's page after a short notice. `retryMs` re-asks on a
// timer (a transaction moving from the mempool into a block) for as long as
// `keepRetrying` says so.
export function useExplorer<T>(path: string | null, retryMs?: number, keepRetrying?: (d: T) => boolean) {
  const [data, setData] = useState<T | null>(null)
  const latest = useRef<T | null>(null)
  latest.current = data
  const keep = useRef(keepRetrying)
  keep.current = keepRetrying
  const [error, setError] = useState<ExplorerError | null>(null)
  const [tick, setTick] = useState(0)
  const refresh = useRefreshKey()
  useEffect(() => {
    if (!path) return
    let live = true
    // A server-side failure gets one more try before the page gives up
    // (and sends the visitor to the official explorer).
    const load = (retry: boolean): Promise<void> =>
      explorerFetch<T>(path)
        .then((d) => {
          if (!live) return
          setData(d)
          setError(null)
        })
        .catch((e: ExplorerError) => {
          if (!live) return
          if (retry && e.status !== 404 && e.status !== 400) return new Promise<void>((r) => setTimeout(r, 2_000)).then(() => (live ? load(false) : undefined))
          setError(e)
        })
    void load(true)
    return () => {
      live = false
    }
  }, [path, tick, refresh])
  useEffect(() => {
    setData(null)
    setError(null)
  }, [path])
  useEffect(() => {
    if (!retryMs) return
    const t = setInterval(() => {
      if (document.hidden) return
      if (latest.current != null && keep.current && !keep.current(latest.current)) return
      setTick((n) => n + 1)
    }, retryMs)
    return () => clearInterval(t)
  }, [retryMs])
  return { data, error, reload: () => setTick((n) => n + 1) }
}

export function ExplorerProblem({ error, officialHref, what }: { error: ExplorerError; officialHref: string; what: string }) {
  const notFound = error.status === 404 || error.status === 400
  useEffect(() => {
    if (notFound) return
    const t = setTimeout(() => window.location.replace(officialHref), 2500)
    return () => clearTimeout(t)
  }, [notFound, officialHref])
  return (
    <div className="rounded-md border border-ergo-border bg-ergo-panel p-4 text-sm space-y-2">
      {notFound ? (
        <p>
          {what} not found. If it was just sent, it may still be on its way into a block; this page checks again on its own.
        </p>
      ) : (
        <p>Our explorer can’t read this {what.toLowerCase()} right now. Taking you to the official Ergo explorer…</p>
      )}
      <a className="inline-flex items-center gap-1 text-ergo-orange hover:underline" href={officialHref} target="_blank" rel="noopener noreferrer">
        Open in the official explorer <ExternalLink size={12} />
      </a>
    </div>
  )
}

export function AddressLink({ address, label, full = false }: { address: string; label?: string | null; full?: boolean }) {
  return (
    <Link to={`/address/${address}`} className="font-mono text-ergo-orange hover:underline break-all" title={address}>
      {label ? <span className="font-sans font-semibold">{label}</span> : full ? address : shortId(address)}
    </Link>
  )
}

const TAG_STYLE: Record<XTag['kind'], string> = {
  reward: 'bg-yellow-500/15 text-yellow-300',
  fees: 'bg-yellow-500/15 text-yellow-300',
  swap: 'bg-sky-500/15 text-sky-300',
  mint: 'bg-ergo-up/15 text-ergo-up',
  burn: 'bg-ergo-down/15 text-ergo-down',
  sigmausd: 'bg-emerald-500/15 text-emerald-300',
  rosen: 'bg-violet-500/15 text-violet-300',
  nft: 'bg-pink-500/15 text-pink-300',
  contract: 'bg-white/5 text-ergo-muted',
}

export function TxTags({ tags, hideFee = true }: { tags: XTag[]; hideFee?: boolean }) {
  const shown = tags.filter((t) => !(hideFee && t.kind === 'contract' && t.text === 'Miner fee'))
  if (shown.length === 0) return null
  return (
    <span className="inline-flex flex-wrap gap-1">
      {shown.map((t, i) => (
        <span key={i} className={`text-[11px] font-semibold rounded px-1.5 py-0.5 ${TAG_STYLE[t.kind]}`}>
          {t.tokenId && (t.kind === 'mint' || t.kind === 'swap') ? (
            <Link to={`/token/${t.tokenId}`} className="hover:underline">
              {t.text}
            </Link>
          ) : (
            t.text
          )}
        </span>
      ))}
    </span>
  )
}

function Signed({ text }: { text: string }) {
  const cls = text.startsWith('+') ? 'text-ergo-up' : text.startsWith('−') ? 'text-ergo-down' : ''
  return <span className={`font-mono ${cls}`}>{text}</span>
}

export function TxDeltas({ deltas }: { deltas: XDelta[] }) {
  if (deltas.length === 0) return null
  return (
    <div className="divide-y divide-ergo-border/50">
      {deltas.map((d) => (
        <div key={d.address} className="py-2 flex flex-wrap items-start gap-x-4 gap-y-1 text-sm">
          <span className="min-w-0 flex-1">
            <AddressLink address={d.address} label={d.label} />
          </span>
          <span className="flex flex-col items-end gap-0.5 tabular-nums">
            {d.erg !== '0' && (
              <span>
                <Signed text={signedErg(d.erg)} /> ERG
              </span>
            )}
            {d.tokens.map((t) => (
              <span key={t.tokenId}>
                <Signed text={assetAmount(t, true)} />{' '}
                <Link to={`/token/${t.tokenId}`} className="hover:text-ergo-orange">
                  {t.name ?? shortId(t.tokenId, 6)}
                </Link>
              </span>
            ))}
          </span>
        </div>
      ))}
    </div>
  )
}

export function BoxCard({ box, role }: { box: XBox; role: 'input' | 'output' | 'data' }) {
  const [open, setOpen] = useState(false)
  const unresolved = role !== 'output' && box.address === '' // pending input not looked up
  return (
    <div className="rounded-md border border-ergo-border p-2.5 text-xs space-y-1.5 min-w-0">
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0">{unresolved ? <span className="font-mono text-ergo-muted">{shortId(box.boxId)}</span> : <AddressLink address={box.address} label={box.label} />}</span>
        <span className="font-mono font-semibold whitespace-nowrap">{unresolved ? '' : `${ergOf(box.value)} ERG`}</span>
      </div>
      {box.assets.length > 0 && (
        <div className="space-y-0.5">
          {box.assets.map((a, i) => (
            <div key={`${a.tokenId}-${i}`} className="flex justify-between gap-2">
              <Link to={`/token/${a.tokenId}`} className="truncate hover:text-ergo-orange" title={a.tokenId}>
                {a.name ?? shortId(a.tokenId, 6)}
              </Link>
              <span className="font-mono">{assetAmount(a)}</span>
            </div>
          ))}
        </div>
      )}
      <button type="button" onClick={() => setOpen((o) => !o)} className="inline-flex items-center gap-0.5 text-ergo-muted hover:text-ergo-text">
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />} Box details{box.registers.length > 0 ? ` · ${box.registers.length} registers` : ''}
      </button>
      {open && (
        <div className="space-y-1 text-ergo-muted">
          <div>
            Box <span className="font-mono break-all text-ergo-text">{box.boxId}</span>
          </div>
          {box.creationHeight != null && <div>Created at height {box.creationHeight}</div>}
          {role !== 'output' && box.createdTxId && (
            <div>
              Created by <Link className="font-mono text-ergo-orange hover:underline" to={`/tx/${box.createdTxId}`}>{shortId(box.createdTxId)}</Link>
            </div>
          )}
          {role === 'output' && (
            <div>
              {box.spentTxId ? (
                <>
                  Spent by <Link className="font-mono text-ergo-orange hover:underline" to={`/tx/${box.spentTxId}`}>{shortId(box.spentTxId)}</Link>
                </>
              ) : (
                'Unspent'
              )}
            </div>
          )}
          {box.registers.map((r) => (
            <div key={r.key} className="rounded bg-ergo-dark/60 p-1.5">
              <div>
                <span className="font-semibold text-ergo-text">{r.key}</span> {r.type && <span className="font-mono">{r.type}</span>}
              </div>
              {r.text != null && <div className="text-ergo-text break-all">“{r.text}”</div>}
              <div className="font-mono break-all">{r.value ?? r.hex}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// One line per transaction, for block and address lists. On an address
// page, `focus` shows that address's own change.
export function TxRow({ tx, focus, showTime = true }: { tx: XTx; focus?: string; showTime?: boolean }) {
  const own = focus ? tx.deltas.find((d) => d.address === focus) : undefined
  const out = tx.outputs.reduce((t, o) => t + BigInt(o.value), 0n) - BigInt(tx.fee)
  return (
    <div className="py-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      <Link to={`/tx/${tx.id}`} className="font-mono text-ergo-orange hover:underline">
        {shortId(tx.id, 6)}
      </Link>
      {showTime && (
        <span className="text-xs text-ergo-muted whitespace-nowrap">{tx.pending ? 'pending' : tx.timestamp ? new Date(tx.timestamp).toLocaleString() : ''}</span>
      )}
      <span className="flex-1 min-w-0">
        <TxTags tags={tx.tags} />
      </span>
      <span className="tabular-nums text-right text-xs">
        {own ? (
          <span className="flex flex-col items-end">
            {own.erg !== '0' && (
              <span>
                <Signed text={signedErg(own.erg)} /> ERG
              </span>
            )}
            {own.tokens.slice(0, 3).map((t) => (
              <span key={t.tokenId}>
                <Signed text={assetAmount(t, true)} /> {t.name ?? shortId(t.tokenId, 4)}
              </span>
            ))}
            {own.tokens.length > 3 && <span className="text-ergo-muted">+{own.tokens.length - 3} more tokens</span>}
          </span>
        ) : (
          <span className="font-mono">{ergOf(out, 2)} ERG</span>
        )}
      </span>
    </div>
  )
}
