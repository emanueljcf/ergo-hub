import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ChevronDown, ChevronRight, Download, ExternalLink, Loader2 } from 'lucide-react'
import { ExplorerProblem, TxDeltas, TxTags, useExplorer } from '../../components/explorer/ExplorerParts.tsx'
import { BoxDetail, TxSankey } from '../../components/explorer/Advanced.tsx'
import { TxFlow } from '../../components/explorer/TxFlow.tsx'
import { CopyButton, ModeToggle, TxProgress, usd, useUsd } from '../../components/explorer/Visual.tsx'
import { useExplorerMode } from '../../hooks/useExplorerMode.ts'
import { useExplorerSite } from '../../hooks/useExplorerSite.tsx'
import { bytes, ergOf, fullDate, officialUrl, shortId, timeAgo, type XTx } from '../../lib/explorer.ts'
import { storyOf } from '../../lib/txStory.ts'

export function ExplorerTx() {
  const { id = '' } = useParams()
  const site = useExplorerSite()
  const [mode] = useExplorerMode()
  const valid = /^[0-9a-fA-F]{64}$/.test(id)
  // Pending, or not found yet: keep asking until it's final.
  const { data: tx, error } = useExplorer<XTx>(valid ? `/tx/${id.toLowerCase()}` : null, 15_000, (t) => t.pending || t.confirmations <= 10)
  const settled = tx && !tx.pending && tx.confirmations > 10

  return (
    <div className="px-3 py-4 md:px-6 md:py-6 space-y-4 max-w-6xl">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <Link to={site.home} className="text-xs text-ergo-muted hover:text-ergo-orange">
            ← Explorer
          </Link>
          <h1 className="text-xl font-bold tracking-tight mt-1">Transaction</h1>
          <p className="font-mono text-xs text-ergo-muted break-all mt-1">
            {id} <CopyButton text={id} />
          </p>
        </div>
        <ModeToggle page />
      </div>

      {!valid ? (
        <p className="text-sm text-ergo-down">That isn’t a transaction id.</p>
      ) : error && !tx ? (
        <ExplorerProblem error={error} officialHref={officialUrl.tx(id)} what="Transaction" />
      ) : !tx ? (
        <p className="text-sm text-ergo-muted flex items-center gap-2">
          <Loader2 size={14} className="animate-spin" /> Loading…
        </p>
      ) : mode === 'easy' ? (
        <EasyTx tx={tx} />
      ) : (
        <AdvancedTx tx={tx} />
      )}

      {tx && (
        <div className="flex flex-wrap gap-4 text-xs text-ergo-muted">
          <a className="inline-flex items-center gap-1 hover:text-ergo-orange" href={officialUrl.tx(tx.id)} target="_blank" rel="noopener noreferrer">
            Also on the official explorer <ExternalLink size={11} />
          </a>
          {!settled && <span>This page refreshes on its own until the transaction is final.</span>}
        </div>
      )}
    </div>
  )
}

function EasyTx({ tx }: { tx: XTx }) {
  const story = useMemo(() => storyOf(tx), [tx])
  // The headline already names a marketplace action; otherwise show which contracts took part.
  const tags = tx.tags.filter((t) => t.kind === 'burn' || (!tx.action && t.kind === 'contract' && t.text !== 'Miner fee'))
  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-ergo-border bg-gradient-to-br from-ergo-raised to-ergo-dark p-4 md:p-6 space-y-5">
        <div>
          <div className="text-xs text-ergo-muted">{tx.pending ? `Sent ${timeAgo(tx.timestamp)}, waiting for a block` : `${timeAgo(tx.timestamp)} · ${fullDate(tx.timestamp)}`}</div>
          <h2 className="text-lg md:text-2xl font-bold leading-snug mt-1">{story.headline}</h2>
          {tags.length > 0 && (
            <div className="mt-2">
              <TxTags tags={tags} />
            </div>
          )}
        </div>
        <TxProgress pending={tx.pending} confirmations={tx.confirmations} timestamp={tx.timestamp} height={tx.height} />
        <TxFlow story={story} />
      </section>
      <p className="text-xs text-ergo-muted">
        Simplified: coins that came back to the sender as change are left out. Switch to <span className="text-ergo-text font-semibold">Advanced</span> to see every box this transaction
        used and made.
      </p>
    </div>
  )
}

function AdvancedTx({ tx }: { tx: XTx }) {
  const [raw, setRaw] = useState(false)
  const { erg } = useUsd()
  const tip = tx.height != null ? tx.height + tx.confirmations - 1 : null
  const totalIn = tx.inputs.reduce((t, b) => t + BigInt(b.value), 0n)
  const totalOut = tx.outputs.reduce((t, b) => t + BigInt(b.value), 0n)
  const inAddrs = new Set(tx.inputs.map((b) => b.address))
  const json = useMemo(() => JSON.stringify(tx, null, 2), [tx])
  const download = () => {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `ergo-tx-${tx.id}.json`
    a.click()
    URL.revokeObjectURL(url)
  }
  return (
    <div className="space-y-4">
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
          {tx.timestamp != null && <span className="block text-[11px] text-ergo-muted font-normal font-mono">{new Date(tx.timestamp).toISOString().replace('.000Z', 'Z')} · {tx.timestamp}</span>}
        </Stat>
        <Stat label="Fee">
          {ergOf(tx.fee, 9)} ERG <span className="text-xs text-ergo-muted font-normal">{usd(erg(BigInt(tx.fee)))}</span>
          {tx.size ? <span className="block text-xs text-ergo-muted font-normal">{Math.round(Number(tx.fee) / tx.size).toLocaleString()} nanoERG/byte</span> : null}
        </Stat>
        <Stat label="Size">{bytes(tx.size)}</Stat>
        <Stat label="Inputs → outputs">
          {tx.inputs.length} → {tx.outputs.length}
          {tx.dataInputs.length > 0 && <span className="text-xs text-ergo-muted font-normal"> · {tx.dataInputs.length} data</span>}
        </Stat>
        <Stat label="ERG in">{ergOf(totalIn, 4)}</Stat>
        <Stat label="ERG out">{ergOf(totalOut, 4)}</Stat>
        <Stat label="Tokens moved">{new Set(tx.outputs.flatMap((o) => o.assets.map((a) => a.tokenId))).size}</Stat>
      </div>

      {tx.tags.length > 0 && (
        <div className="rounded-md border border-ergo-border bg-ergo-panel p-3">
          <TxTags tags={tx.tags} hideFee={false} />
        </div>
      )}

      {tx.deltas.length > 0 && (
        <section className="rounded-md border border-ergo-border bg-ergo-panel p-3">
          <h2 className="text-sm font-semibold mb-1">Net balance change per address</h2>
          <TxDeltas deltas={tx.deltas} />
        </section>
      )}
      {tx.partial && <p className="text-xs text-ergo-muted">Some inputs came without their tokens from the data source, so balance changes aren’t shown for this answer.</p>}

      <section className="rounded-md border border-ergo-border bg-ergo-panel p-3">
        <h2 className="text-sm font-semibold mb-2">ERG flow, box by box</h2>
        <TxSankey inputs={tx.inputs} outputs={tx.outputs} />
        <p className="text-[11px] text-ergo-muted mt-1">
          Inputs’ ERG poured into outputs in order (a UTXO transaction doesn’t say which input paid which output). Click a box to jump to it.
        </p>
      </section>

      <div className="grid md:grid-cols-2 gap-4">
        <section className="space-y-2 min-w-0">
          <h2 className="text-sm font-semibold">Inputs ({tx.inputs.length})</h2>
          {tx.inputs.map((b, i) => (
            <BoxDetail key={b.boxId} box={b} role="input" index={i} tip={tip} />
          ))}
          {tx.dataInputs.length > 0 && (
            <>
              <h2 className="text-sm font-semibold pt-2">Data inputs ({tx.dataInputs.length})</h2>
              <p className="text-[11px] text-ergo-muted">Read by the contracts, not spent.</p>
              {tx.dataInputs.map((b, i) => (
                <BoxDetail key={b.boxId} box={b} role="data" index={i} tip={tip} />
              ))}
            </>
          )}
        </section>
        <section className="space-y-2 min-w-0">
          <h2 className="text-sm font-semibold">Outputs ({tx.outputs.length})</h2>
          {tx.outputs.map((b, i) => (
            <BoxDetail key={b.boxId} box={b} role="output" index={i} tip={tip} change={inAddrs.has(b.address)} />
          ))}
        </section>
      </div>

      <section className="rounded-md border border-ergo-border bg-ergo-panel p-3 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => setRaw((r) => !r)} className="inline-flex items-center gap-0.5 font-semibold hover:text-ergo-orange">
            {raw ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Raw data (JSON)
          </button>
          <button type="button" onClick={download} className="inline-flex items-center gap-1 text-ergo-muted hover:text-ergo-orange">
            <Download size={12} /> Download
          </button>
          <CopyButton text={json} label="Copy" />
          <span className="text-ergo-muted">tx {shortId(tx.id, 6)}</span>
        </div>
        {raw && <pre className="mt-2 max-h-[32rem] overflow-auto bg-ergo-dark/70 rounded p-2 font-mono text-[11px]">{json}</pre>}
      </section>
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
