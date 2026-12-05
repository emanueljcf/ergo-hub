// An address in the explorer. Easy: what it holds, where its money first
// came from, and its history as sentences. Advanced: exact balances, its
// script, its unspent boxes, and every transaction with its balance change.
import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowDownLeft, ArrowUpRight, ExternalLink, Loader2, Repeat, Shuffle, Wallet } from 'lucide-react'
import { ExplorerProblem, TxRow, useExplorer } from '../../components/explorer/ExplorerParts.tsx'
import { BoxDetail } from '../../components/explorer/Advanced.tsx'
import { AssetChip, AssetIcon, CopyButton, Identicon, isContractAddress, ModeToggle, usd, useUsd } from '../../components/explorer/Visual.tsx'
import { NftImage } from '../../components/NftImage.tsx'
import { useExplorerMode } from '../../hooks/useExplorerMode.ts'
import { useExplorerSite } from '../../hooks/useExplorerSite.tsx'
import { assetAmount, ergOf, fullDate, officialUrl, shortId, timeAgo, type XAddressSummary, type XAsset, type XBox, type XTx } from '../../lib/explorer.ts'
import { activityOf, nameOf } from '../../lib/txStory.ts'

const PAGE = 20
const isNft = (a: XAsset) => a.amount === '1' && (a.decimals ?? 0) === 0

export function ExplorerAddress() {
  const { address = '' } = useParams()
  const site = useExplorerSite()
  const [mode] = useExplorerMode()
  const { data: s, error } = useExplorer<XAddressSummary>(`/address/${address}`, 60_000)
  const contract = isContractAddress(address)

  return (
    <div className="px-3 py-4 md:px-6 md:py-6 space-y-4 max-w-6xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Identicon address={address} size={52} contract={contract} />
          <div className="min-w-0">
            <Link to={site.home} className="text-xs text-ergo-muted hover:text-ergo-orange">
              ← Explorer
            </Link>
            <h1 className="text-xl font-bold tracking-tight">{s?.label ?? (contract ? 'Smart contract' : 'Wallet')}</h1>
            <p className="font-mono text-xs text-ergo-muted break-all">
              {address.length > 140 ? shortId(address, 50) : address} <CopyButton text={address} />
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <a href={site.hub(`/address/${address}`)} className="text-xs text-ergo-muted hover:text-ergo-orange inline-flex items-center gap-1">
            <Wallet size={12} /> Portfolio view
          </a>
          <ModeToggle page />
        </div>
      </div>

      {error && !s ? (
        <ExplorerProblem error={error} officialHref={officialUrl.address(address)} what="Address" />
      ) : !s ? (
        <p className="text-sm text-ergo-muted flex items-center gap-2">
          <Loader2 size={14} className="animate-spin" /> Loading… (busy addresses can take a while until our node has synced)
        </p>
      ) : mode === 'easy' ? (
        <EasyAddress s={s} />
      ) : (
        <AdvancedAddress s={s} />
      )}
    </div>
  )
}

// ---- easy ----

function EasyAddress({ s }: { s: XAddressSummary }) {
  const { erg, token } = useUsd()
  const nfts = s.balance.tokens.filter(isNft)
  const fungible = s.balance.tokens.filter((t) => !isNft(t))
  const totalUsd = (erg(BigInt(s.balance.nanoErg)) ?? 0) + fungible.reduce((t, a) => t + (token(a) ?? 0), 0)
  const ergUsd = erg(BigInt(s.balance.nanoErg))
  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-ergo-border bg-gradient-to-br from-ergo-raised to-ergo-dark p-4 md:p-6 grid gap-5 md:grid-cols-[1.2fr_1fr]">
        <div>
          <div className="text-xs text-ergo-muted">Holds</div>
          <div className="text-3xl md:text-4xl font-bold font-mono mt-1">
            {ergOf(BigInt(s.balance.nanoErg), 4)} <span className="text-lg text-ergo-muted">ERG</span>
          </div>
          <div className="text-sm text-ergo-muted mt-1">
            {ergUsd != null && <>{usd(ergUsd)} in ERG</>}
            {fungible.length + nfts.length > 0 && (
              <>
                {' '}
                · {fungible.length} token{fungible.length === 1 ? '' : 's'}, {nfts.length} NFT{nfts.length === 1 ? '' : 's'}
              </>
            )}
            {totalUsd > 0 && ergUsd != null && totalUsd > ergUsd + 0.01 && <> · about {usd(totalUsd)} in all</>}
          </div>
          {s.pending && <div className="text-xs text-yellow-300 mt-1">Has pending transactions (not in a block yet)</div>}
        </div>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <Fact title="Active since">{s.first?.timestamp ? new Date(s.first.timestamp).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—'}</Fact>
          <Fact title="Last active">{s.last?.timestamp ? timeAgo(s.last.timestamp) : '—'}</Fact>
          <Fact title="Transactions">{s.txCount.toLocaleString()}</Fact>
          <Fact title="First funded by">
            {s.first?.fundedBy ? (
              <Link to={`/address/${s.first.fundedBy.address}`} className="inline-flex items-center gap-1.5 hover:text-ergo-orange min-w-0">
                <Identicon address={s.first.fundedBy.address} size={18} contract={isContractAddress(s.first.fundedBy.address)} />
                <span className="truncate">{nameOf(s.first.fundedBy)}</span>
              </Link>
            ) : (
              '—'
            )}
          </Fact>
        </div>
      </section>

      {fungible.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Tokens</h2>
          <div className="flex flex-wrap gap-2">
            {[...fungible]
              .sort((a, b) => (token(b) ?? 0) - (token(a) ?? 0))
              .slice(0, 40)
              .map((t) => (
                <AssetChip key={t.tokenId} asset={t} />
              ))}
            {fungible.length > 40 && <span className="text-xs text-ergo-muted self-center">+{fungible.length - 40} more (Advanced shows all)</span>}
          </div>
        </section>
      )}

      {nfts.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">NFTs ({nfts.length})</h2>
          <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-8 gap-2">
            {nfts.slice(0, 32).map((n) => (
              <Link key={n.tokenId} to={`/token/${n.tokenId}`} className="group min-w-0" title={n.name ?? n.tokenId}>
                <NftImage tokenId={n.tokenId} name={n.name ?? ''} className="w-full aspect-square rounded-lg" />
                <div className="text-[11px] truncate mt-0.5 group-hover:text-ergo-orange">{n.name ?? shortId(n.tokenId, 4)}</div>
              </Link>
            ))}
          </div>
          {nfts.length > 32 && <p className="text-xs text-ergo-muted">+{nfts.length - 32} more</p>}
        </section>
      )}

      <Activity address={s.address} />
    </div>
  )
}

function Fact({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-ergo-border bg-ergo-dark/40 p-3 min-w-0">
      <div className="text-[11px] text-ergo-muted">{title}</div>
      <div className="font-semibold mt-0.5 truncate">{children}</div>
    </div>
  )
}

const DIR_ICON = { in: ArrowDownLeft, out: ArrowUpRight, swap: Shuffle, self: Repeat, other: Repeat } as const
const DIR_STYLE = { in: 'bg-ergo-up/15 text-ergo-up', out: 'bg-ergo-down/15 text-ergo-down', swap: 'bg-sky-500/15 text-sky-300', self: 'bg-white/5 text-ergo-muted', other: 'bg-white/5 text-ergo-muted' } as const

function Activity({ address }: { address: string }) {
  const [page, setPage] = useState(0)
  const { data, error } = useExplorer<{ total: number; items: XTx[]; pending: XTx[] }>(`/address/${address}/txs?offset=${page * PAGE}&limit=${PAGE}`, page === 0 ? 30_000 : undefined)
  const txs = useMemo(() => (data ? [...(page === 0 ? data.pending : []), ...data.items] : []), [data, page])
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1
  // Who this address deals with most, on this page.
  const top = useMemo(() => {
    const m = new Map<string, { address: string; label: string | null; n: number }>()
    for (const t of txs) for (const c of activityOf(t, address).counterparties) m.set(c.address, { ...c, n: (m.get(c.address)?.n ?? 0) + 1 })
    return [...m.values()].sort((a, b) => b.n - a.n).slice(0, 6)
  }, [txs, address])

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_16rem]">
      <section className="rounded-xl border border-ergo-border bg-ergo-panel">
        <div className="flex items-center justify-between px-4 py-3 border-b border-ergo-border">
          <h2 className="text-sm font-semibold">History</h2>
          <Pager page={page} pages={pages} setPage={setPage} />
        </div>
        {error && !data ? (
          <div className="p-3">
            <ExplorerProblem error={error} officialHref={officialUrl.address(address)} what="Address" />
          </div>
        ) : !data ? (
          <p className="p-4 text-sm text-ergo-muted flex items-center gap-2">
            <Loader2 size={14} className="animate-spin" /> Loading the history…
          </p>
        ) : txs.length === 0 ? (
          <p className="p-4 text-sm text-ergo-muted">Nothing yet.</p>
        ) : (
          <ul className="divide-y divide-ergo-border/50">
            {txs.map((t) => {
              const a = activityOf(t, address)
              const Icon = DIR_ICON[a.direction]
              return (
                <li key={t.id}>
                  <Link to={`/tx/${t.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-white/[0.03]">
                    <span className={`w-9 h-9 rounded-full flex-none flex items-center justify-center ${DIR_STYLE[a.direction]}`}>
                      <Icon size={16} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm truncate">{a.text}</span>
                      <span className="block text-[11px] text-ergo-muted">{t.pending ? 'pending' : `${timeAgo(t.timestamp)} · ${fullDate(t.timestamp)}`}</span>
                    </span>
                    <span className="text-right text-sm font-mono whitespace-nowrap">
                      {a.gotErg > 0n && <span className="block text-ergo-up">+{ergOf(a.gotErg, 3)} ERG</span>}
                      {a.gaveErg > 0n && <span className="block text-ergo-down">−{ergOf(a.gaveErg, 3)} ERG</span>}
                      {a.gotErg === 0n && a.gaveErg === 0n && (a.gotTokens[0] ?? a.gaveTokens[0]) && (
                        <span className={`block ${a.gotTokens[0] ? 'text-ergo-up' : 'text-ergo-down'}`}>
                          {a.gotTokens[0] ? '+' : '−'}
                          {assetAmount((a.gotTokens[0] ?? a.gaveTokens[0])!)} {(a.gotTokens[0] ?? a.gaveTokens[0])!.name ?? 'tokens'}
                        </span>
                      )}
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </section>
      <aside className="space-y-2">
        <h2 className="text-sm font-semibold">Deals most with</h2>
        {top.length === 0 ? (
          <p className="text-xs text-ergo-muted">—</p>
        ) : (
          top.map((c) => (
            <Link key={c.address} to={`/address/${c.address}`} className="flex items-center gap-2 rounded-lg border border-ergo-border p-2 hover:border-ergo-orange/60 min-w-0">
              <Identicon address={c.address} size={24} contract={isContractAddress(c.address)} />
              <span className="text-sm truncate flex-1">{nameOf(c)}</span>
              <span className="text-xs text-ergo-muted">{c.n}×</span>
            </Link>
          ))
        )}
        <p className="text-[11px] text-ergo-muted">From the transactions on this page of the history.</p>
      </aside>
    </div>
  )
}

function Pager({ page, pages, setPage }: { page: number; pages: number; setPage: (f: (p: number) => number) => void }) {
  return (
    <span className="flex items-center gap-2 text-xs">
      <button type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)} className="px-2 py-1 rounded border border-ergo-border disabled:opacity-40">
        Newer
      </button>
      <span className="text-ergo-muted">
        {page + 1} / {pages.toLocaleString()}
      </span>
      <button type="button" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)} className="px-2 py-1 rounded border border-ergo-border disabled:opacity-40">
        Older
      </button>
    </span>
  )
}

// ---- advanced ----

function AdvancedAddress({ s }: { s: XAddressSummary }) {
  const [tab, setTab] = useState<'txs' | 'boxes' | 'tokens' | 'script'>('txs')
  const { erg, token } = useUsd()
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
        <Box2 label="Balance">
          <span className="font-mono">{ergOf(BigInt(s.balance.nanoErg), 9)} ERG</span>
          <span className="block text-xs text-ergo-muted">
            {s.balance.nanoErg} nanoERG · {usd(erg(BigInt(s.balance.nanoErg)))}
          </span>
        </Box2>
        <Box2 label="Type">
          {s.type}
          <span className="block text-xs text-ergo-muted">{s.type === 'P2PK' ? 'a wallet key' : s.type === 'P2SH' ? 'pay to script hash' : `contract, ${s.ergoTree.length / 2} bytes`}</span>
        </Box2>
        <Box2 label="Transactions">{s.txCount.toLocaleString()}</Box2>
        <Box2 label="Tokens held">{s.balance.tokens.length.toLocaleString()}</Box2>
        <Box2 label="First transaction">
          {s.first ? (
            <Link to={`/tx/${s.first.txId}`} className="font-mono text-ergo-orange hover:underline">
              {shortId(s.first.txId, 6)}
            </Link>
          ) : (
            '—'
          )}
          {s.first?.height != null && <span className="block text-xs text-ergo-muted">height {s.first.height.toLocaleString()} · {fullDate(s.first.timestamp)}</span>}
        </Box2>
        <Box2 label="Funded by">
          {s.first?.fundedBy ? (
            <Link to={`/address/${s.first.fundedBy.address}`} className="font-mono text-ergo-orange hover:underline break-all">
              {s.first.fundedBy.label ?? shortId(s.first.fundedBy.address, 6)}
            </Link>
          ) : (
            '—'
          )}
        </Box2>
        <Box2 label="Last transaction">
          {s.last ? (
            <Link to={`/tx/${s.last.txId}`} className="font-mono text-ergo-orange hover:underline">
              {shortId(s.last.txId, 6)}
            </Link>
          ) : (
            '—'
          )}
          {s.last?.timestamp != null && <span className="block text-xs text-ergo-muted">{timeAgo(s.last.timestamp)}</span>}
        </Box2>
        <Box2 label="Pending (mempool)">{s.pending ? `${ergOf(BigInt(s.pending.nanoErg), 4)} ERG` : 'none'}</Box2>
      </div>

      <div className="flex gap-1 border-b border-ergo-border">
        {(
          [
            ['txs', 'Transactions'],
            ['boxes', 'Unspent boxes'],
            ['tokens', `Tokens (${s.balance.tokens.length})`],
            ['script', 'Script'],
          ] as const
        ).map(([k, t]) => (
          <button key={k} type="button" onClick={() => setTab(k)} className={`px-3 py-2 text-sm border-b-2 -mb-px ${tab === k ? 'border-ergo-orange text-ergo-text' : 'border-transparent text-ergo-muted hover:text-ergo-text'}`}>
            {t}
          </button>
        ))}
      </div>

      {tab === 'txs' && <AdvancedTxs address={s.address} />}
      {tab === 'boxes' && <UnspentBoxes address={s.address} />}
      {tab === 'tokens' && (
        <section className="rounded-md border border-ergo-border overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-ergo-muted text-left">
              <tr>
                <th className="px-3 py-2">Token</th>
                <th className="px-3 py-2">Id</th>
                <th className="px-3 py-2 text-right">Amount</th>
                <th className="px-3 py-2 text-right">Raw</th>
                <th className="px-3 py-2 text-right">Value</th>
              </tr>
            </thead>
            <tbody>
              {s.balance.tokens.map((t) => (
                <tr key={t.tokenId} className="border-t border-ergo-border/50">
                  <td className="px-3 py-1.5">
                    <Link to={`/token/${t.tokenId}`} className="inline-flex items-center gap-2 hover:text-ergo-orange">
                      <AssetIcon tokenId={t.tokenId} name={t.name} size={16} /> {t.name ?? '—'}
                    </Link>
                  </td>
                  <td className="px-3 py-1.5 font-mono text-xs text-ergo-muted">
                    {shortId(t.tokenId, 6)} <CopyButton text={t.tokenId} />
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono">{assetAmount(t, false, t.decimals ?? 0)}</td>
                  <td className="px-3 py-1.5 text-right font-mono text-xs text-ergo-muted">{t.amount}</td>
                  <td className="px-3 py-1.5 text-right text-xs">{usd(token(t))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {tab === 'script' && (
        <section className="rounded-md border border-ergo-border p-3 text-xs space-y-2">
          <div>
            ErgoTree ({s.ergoTree.length / 2} bytes) <CopyButton text={s.ergoTree} />
          </div>
          <div className="font-mono bg-ergo-dark/70 rounded p-2 break-all max-h-64 overflow-auto">{s.ergoTree}</div>
          <p className="text-ergo-muted">Open any of its boxes (Unspent boxes) and choose “Script” to see the header, constants and template hash.</p>
        </section>
      )}
    </div>
  )
}

function Box2({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-ergo-border bg-ergo-panel p-3 min-w-0">
      <div className="text-xs text-ergo-muted">{label}</div>
      <div className="font-semibold mt-0.5 break-words">{children}</div>
    </div>
  )
}

function AdvancedTxs({ address }: { address: string }) {
  const [page, setPage] = useState(0)
  const [dir, setDir] = useState<'all' | 'in' | 'out'>('all')
  const { data, error } = useExplorer<{ total: number; items: XTx[]; pending: XTx[] }>(`/address/${address}/txs?offset=${page * PAGE}&limit=${PAGE}`, page === 0 ? 30_000 : undefined)
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1
  const txs = data ? [...(page === 0 ? data.pending : []), ...data.items] : []
  const shown = txs.filter((t) => {
    if (dir === 'all') return true
    const d = t.deltas.find((x) => x.address === address)
    if (!d) return false
    const e = BigInt(d.erg)
    return dir === 'in' ? e > 0n || d.tokens.some((x) => BigInt(x.amount) > 0n) : e < 0n
  })
  return (
    <section className="rounded-md border border-ergo-border bg-ergo-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-ergo-border">
        <span className="flex gap-1 text-xs">
          {(['all', 'in', 'out'] as const).map((d) => (
            <button key={d} type="button" onClick={() => setDir(d)} className={`px-2 py-1 rounded ${dir === d ? 'bg-ergo-orange/15 text-ergo-orange' : 'text-ergo-muted hover:text-ergo-text'}`}>
              {d === 'all' ? 'All' : d === 'in' ? 'Incoming' : 'Outgoing'}
            </button>
          ))}
        </span>
        <span className="flex items-center gap-3">
          <a className="inline-flex items-center gap-1 text-xs text-ergo-muted hover:text-ergo-orange" href={officialUrl.address(address)} target="_blank" rel="noopener noreferrer">
            Official explorer <ExternalLink size={11} />
          </a>
          <Pager page={page} pages={pages} setPage={setPage} />
        </span>
      </div>
      <div className="px-3">
        {error && !data ? (
          <div className="py-3">
            <ExplorerProblem error={error} officialHref={officialUrl.address(address)} what="Address" />
          </div>
        ) : !data ? (
          <p className="py-3 text-sm text-ergo-muted flex items-center gap-2">
            <Loader2 size={14} className="animate-spin" /> Loading…
          </p>
        ) : shown.length === 0 ? (
          <p className="py-3 text-sm text-ergo-muted">None on this page.</p>
        ) : (
          <div className="divide-y divide-ergo-border/50">
            {shown.map((t) => (
              <div key={t.id}>
                <TxRow tx={t} focus={address} />
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}

function UnspentBoxes({ address }: { address: string }) {
  const [page, setPage] = useState(0)
  const { data, error } = useExplorer<{ total: number; items: XBox[] }>(`/address/${address}/boxes?offset=${page * PAGE}&limit=${PAGE}`)
  const { data: tip } = useExplorer<{ tip: number }>('/blocks?limit=1')
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-xs text-ergo-muted">{data ? `${data.total.toLocaleString()} unspent box${data.total === 1 ? '' : 'es'}: the coins this address can spend, as they sit on chain.` : ''}</p>
        <Pager page={page} pages={pages} setPage={setPage} />
      </div>
      {error && !data ? (
        <ExplorerProblem error={error} officialHref={officialUrl.address(address)} what="Address" />
      ) : !data ? (
        <p className="text-sm text-ergo-muted flex items-center gap-2">
          <Loader2 size={14} className="animate-spin" /> Loading…
        </p>
      ) : (
        <div className="grid md:grid-cols-2 gap-3">
          {data.items.map((b, i) => (
            <BoxDetail key={b.boxId} box={b} role="output" index={page * PAGE + i} tip={tip?.tip ?? null} />
          ))}
        </div>
      )}
    </section>
  )
}

