import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ExternalLink, Loader2, Shuffle } from 'lucide-react'
import { fetchJson } from '../lib/api.ts'
import { formatRawAmount } from '../lib/spectrumSwap.ts'
import { useWallet } from '../hooks/useWallet.tsx'
import { loadWallet, signAndSubmit } from '../hooks/useNftMarket.ts'
import { closeDropTx, DropTree, itemLeaf, mintPickTx, requestTx, type DropBox, type DropItem } from '../lib/collection.ts'
import type { MintConfig } from '../lib/mint.ts'
import { pkOfTree } from '../lib/ergoTx.ts'
import { addressToErgoTree, type WalletBox } from '../lib/rosenBridge.ts'
import { heightToDate, useChainHeight } from '../components/TokenLocks.tsx'
import { NftImage } from '../components/NftImage.tsx'
import type { NftTraits } from '../lib/traits.ts'
import { useRefreshKey } from '../lib/refresh.tsx'

interface Detail {
  collectionId: string
  name: string | null
  description: string | null
  itemsUri: string | null
  royalties: { ergoTree: string; perMille: number; address: string }[]
  state: { root: string; payoutTree: string; creatorPk: string; params: { price: string; mode: 'pick' | 'random'; left: number; start: number; end: number } }
  payoutAddress: string
  box: WalletBox
  items: DropItem[] | null
  order: number[] | null
  total: number | null
  explicit?: boolean
  banner?: string | null
  socials?: { name: string; url: string }[]
  itemTraits?: (NftTraits | null)[] | null
  rarity?: ({ rank: number; score: number } | null)[] | null
}

type Req = { boxId: string; status: 'pending' | 'fulfilled' | 'refunded' | 'unknown'; nftId?: string; refundableAt?: number }

const erg = (nano: bigint | string) => formatRawAmount(BigInt(nano), 9, 3)
const fmtDate = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const mediaSrc = (url: string) => (/^(ipfs:\/\/|https:\/\/arweave\.net\/)/.test(url) ? `/api/mint/media?uri=${encodeURIComponent(url)}` : null)
const REQUESTS_KEY = 'ergohub.dropRequests'

// A collection drop: buy at random or pick an item (backend nft/contracts/drop.es).
export function Drop() {
  const { collectionId = '' } = useParams()
  const wallet = useWallet()
  const now = useChainHeight()
  const [d, setD] = useState<Detail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [config, setConfig] = useState<MintConfig | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string; txId?: string } | null>(null)
  const [requests, setRequests] = useState<Req[]>(() => {
    try {
      return (JSON.parse(localStorage.getItem(REQUESTS_KEY) ?? '{}') as Record<string, Req[]>)[collectionId] ?? []
    } catch {
      return []
    }
  })

  const load = useCallback(() => {
    fetchJson<Detail>(`/api/mint/drops/${collectionId}`)
      .then(setD)
      .catch(() => setError('This drop isn’t open (or isn’t confirmed yet). New drops appear about 2 minutes after opening.'))
  }, [collectionId])
  const refresh = useRefreshKey()
  useEffect(() => {
    load()
    fetchJson<MintConfig>('/api/mint/config').then(setConfig).catch(() => null)
    const t = setInterval(load, 60_000)
    return () => clearInterval(t)
  }, [load, refresh])

  // This browser's random-mint requests, followed until they resolve.
  useEffect(() => {
    try {
      const all = JSON.parse(localStorage.getItem(REQUESTS_KEY) ?? '{}') as Record<string, Req[]>
      all[collectionId] = requests
      localStorage.setItem(REQUESTS_KEY, JSON.stringify(all))
    } catch {
      /* storage unavailable: requests just aren't remembered */
    }
    if (!requests.some((r) => r.status === 'pending' || r.status === 'unknown')) return
    const t = setInterval(async () => {
      const next = await Promise.all(
        requests.map(async (r) => (r.status === 'pending' || r.status === 'unknown' ? { ...r, ...(await fetchJson<Omit<Req, 'boxId'>>(`/api/mint/requests/${r.boxId}`).catch(() => ({}))) } : r)),
      )
      setRequests(next)
      if (next.some((r, i) => r.status === 'fulfilled' && requests[i].status !== 'fulfilled')) load()
    }, 15_000)
    return () => clearInterval(t)
  }, [requests, collectionId, load, refresh])

  const drop: DropBox | null = useMemo(
    () => (d ? { ...d.box, state: { ...d.state, params: { ...d.state.params, price: BigInt(d.state.params.price) } } } : null),
    [d],
  )
  const tree = useMemo(() => (d?.items && d.order ? new DropTree(d.order.map((i) => itemLeaf(d.items![i]))) : null), [d])

  if (error) return <div className="px-3 py-6 md:px-6 text-ergo-muted text-sm">{error}</div>
  if (!d || !drop) return <div className="px-3 py-6 md:px-6 text-ergo-muted text-sm flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Loading the drop…</div>

  const p = d.state.params
  const notYet = now != null && now < p.start
  const over = now != null && p.end >= 0 && now > p.end
  const soldOut = p.left === 0
  const isCreator = wallet.status === 'connected' && (wallet.addresses ?? [wallet.address]).some((a) => {
    try {
      return a && pkOfTree(addressToErgoTree(a)) === d.state.creatorPk
    } catch {
      return false
    }
  })
  const royalty = d.royalties.reduce((t, r) => t + r.perMille, 0) / 10
  const canBuy = !notYet && !over && !soldOut && !!config && !busy

  async function run(label: string, f: () => Promise<{ text: string; txId?: string } | void>) {
    setMsg(null)
    setBusy(label)
    try {
      const r = await f()
      if (r) setMsg({ ok: true, ...r })
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(null)
    }
  }

  const mintRandom = () =>
    run('random', async () => {
      const w = await loadWallet()
      const signed = (await window.ergo!.sign_tx(requestTx({ wallet: w, requestErgoTree: config!.request.ergoTree, dropErgoTree: d.box.ergoTree, collectionId: d.collectionId, price: drop.state.params.price }))) as { id: string; outputs: { boxId: string }[] }
      await window.ergo!.submit_tx(signed)
      setRequests((rs) => [{ boxId: signed.outputs[0].boxId, status: 'pending' }, ...rs])
      return { text: 'Request sent. Your NFT is drawn from the block after the one that includes it; this page shows it when it arrives (usually 2–6 minutes).', txId: signed.id }
    })

  const mintPick = (position: number) =>
    run(`pick-${position}`, async () => {
      const w = await loadWallet()
      const item = d.items![d.order![position]]
      const { tx } = mintPickTx({ wallet: w, drop, tree: tree!, position, item })
      const txId = await signAndSubmit(tx)
      return { text: `Minted “${item.name}”. It reaches your wallet once the transaction is in a block. If someone else took this item first, the transaction just fails; pick again.`, txId }
    })

  const close = () =>
    run('close', async () => {
      const txId = await signAndSubmit(closeDropTx({ wallet: await loadWallet(), drop }))
      return { text: 'Drop closed; the collection token is back in your wallet.', txId }
    })

  return (
    <div className="px-3 py-4 md:px-6 md:py-6 space-y-5">
      <div>
        <Link to="/nfts?tab=drops" className="text-xs text-ergo-muted hover:text-ergo-orange">← Drops</Link>
        {d.banner && mediaSrc(d.banner) && <img src={mediaSrc(d.banner)!} alt="" className={`w-full max-h-56 object-cover rounded-lg mt-2 bg-ergo-raised ${d.explicit ? 'blur-xl' : ''}`} />}
        <h1 className="text-xl font-bold tracking-tight mt-1 flex items-center gap-2">
          {d.name ?? 'Collection drop'}
          {d.explicit && <span className="rounded px-1.5 py-0.5 bg-ergo-down/15 text-ergo-down text-xs font-semibold">Explicit</span>}
        </h1>
        {d.description && <p className="text-ergo-muted text-sm mt-1 max-w-3xl whitespace-pre-line">{d.description}</p>}
        {d.socials && d.socials.length > 0 && (
          <div className="flex flex-wrap gap-3 mt-1.5 text-xs">
            {d.socials.map((x) => (
              <a key={x.name} href={x.url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-ergo-muted hover:text-ergo-orange capitalize">
                {x.name} <ExternalLink size={10} />
              </a>
            ))}
          </div>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['Price', `${erg(p.price)} ERG`],
          ['Left', d.total != null ? `${p.left.toLocaleString('en-US')} of ${d.total.toLocaleString('en-US')}` : p.left.toLocaleString('en-US')],
          ['Mint', p.mode === 'random' ? 'Random' : 'Buyer chooses'],
          ['Royalty', `${royalty}% on resales`],
        ].map(([k, v]) => (
          <div key={k} className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-3">
            <div className="text-xs text-ergo-muted">{k}</div>
            <div className="font-semibold mt-0.5">{v}</div>
          </div>
        ))}
      </div>
      <p className="text-xs text-ergo-muted">
        {notYet && now != null ? `Opens ~${fmtDate(heightToDate(p.start, now))}. ` : ''}
        {p.end >= 0 && now != null ? `${over ? 'Closed' : 'Closes'} ~${fmtDate(heightToDate(p.end, now))}. ` : ''}
        Sales go to{' '}
        <Link to={`/address/${d.payoutAddress}`} className="font-mono text-ergo-orange hover:underline" title={d.payoutAddress}>
          {d.payoutAddress.slice(0, 8)}…{d.payoutAddress.slice(-4)}
        </Link>
        .{' '}
        {d.itemsUri && (
          <>
            Item list published at <span className="font-mono">{d.itemsUri.slice(0, 22)}…</span> and fixed on chain: the creator can’t change it.
          </>
        )}
      </p>

      {msg && (
        <div className={`rounded-md border p-3 text-sm ${msg.ok ? 'border-ergo-up/40 bg-ergo-up/10' : 'border-ergo-down/40 bg-ergo-down/10 text-ergo-down'}`}>
          {msg.text}{' '}
          {msg.txId && (
            <a className="inline-flex items-center gap-1 text-ergo-orange hover:underline" href={`/tx/${msg.txId}`} target="_blank" rel="noopener noreferrer">
              Transaction <ExternalLink size={11} />
            </a>
          )}
        </div>
      )}

      {p.mode === 'random' ? (
        <div className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4 max-w-xl space-y-3">
          <button
            type="button"
            disabled={wallet.status === 'connected' && !canBuy}
            onClick={wallet.status === 'connected' ? mintRandom : () => wallet.connect()}
            className="w-full rounded-md bg-ergo-orange text-white font-semibold text-sm px-4 py-2.5 hover:brightness-110 disabled:opacity-40 inline-flex items-center justify-center gap-2"
          >
            <Shuffle size={15} />
            {wallet.status !== 'connected' ? 'Connect wallet' : soldOut ? 'Sold out' : notYet ? 'Not open yet' : over ? 'Closed' : busy === 'random' ? 'Waiting for your wallet…' : `Mint 1 at random · ${erg(p.price)} ERG`}
          </button>
          <p className="text-xs text-ergo-muted">
            You pay {erg(p.price)} ERG plus ~0.002 ERG of fees. Your item is drawn from the hash of the block after the one that includes your request: nobody, not
            the creator nor Ergo Hub, can choose or know it in advance. If it isn’t delivered within ~30 blocks (about an hour), you can take your ERG back.
          </p>
          {requests.length > 0 && (
            <ul className="space-y-2">
              {requests.map((r) => (
                <li key={r.boxId} className="flex items-center gap-3 rounded-md bg-ergo-dark/60 p-2 text-sm">
                  {r.status === 'fulfilled' && r.nftId ? (
                    <>
                      <NftImage tokenId={r.nftId} name="Your NFT" className="w-12 h-12 rounded flex-none" />
                      <span className="flex-1">Delivered to your wallet.</span>
                      <a className="text-ergo-orange text-xs" href={`/token/${r.nftId}`} target="_blank" rel="noopener noreferrer">
                        View
                      </a>
                    </>
                  ) : r.status === 'refunded' ? (
                    <span className="text-ergo-muted">Refunded to your wallet.</span>
                  ) : (
                    <span className="flex items-center gap-2 text-ergo-muted">
                      <Loader2 size={13} className="animate-spin" /> Waiting for the draw…
                      {r.refundableAt != null && now != null && now >= r.refundableAt && ' Taking long: a refund to your wallet is sent automatically.'}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : d.items && d.order ? (
        <div>
          <p className="text-sm text-ergo-muted mb-2">Pick an item: {erg(p.price)} ERG each.</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6 gap-3">
            {d.order.map((itemIndex, position) => {
              const it = d.items![itemIndex]
              const src = mediaSrc(it.url)
              const rank = d.rarity?.[itemIndex]
              const traits = d.itemTraits?.[itemIndex]
              const tip = traits ? [...traits.properties.map((t) => `${t.key}: ${t.value}`), ...[...traits.levels, ...traits.stats].map((t) => `${t.key}: ${t.value}/${t.max}`)].join('\n') : undefined
              return (
                <button
                  key={itemIndex}
                  type="button"
                  disabled={wallet.status === 'connected' && !canBuy}
                  onClick={wallet.status === 'connected' ? () => mintPick(position) : () => wallet.connect()}
                  title={tip}
                  className="group text-left bg-ergo-panel border border-ergo-chrome/20 rounded-lg overflow-hidden hover:border-ergo-orange/50 disabled:opacity-50"
                >
                  {src && it.kind === 'image' ? (
                    <img src={src} alt={it.name} loading="lazy" className={`w-full aspect-square object-cover bg-ergo-raised ${d.explicit ? 'blur-xl' : ''}`} />
                  ) : (
                    <div className="w-full aspect-square bg-ergo-raised" />
                  )}
                  <div className="p-2 text-sm">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate group-hover:text-ergo-orange flex-1">{it.name}</span>
                      {rank && <span className="text-[10px] font-semibold text-ergo-orange flex-none" title="Rarity rank within this collection">#{rank.rank}</span>}
                    </div>
                    <div className="text-xs text-ergo-muted">{busy === `pick-${position}` ? 'Waiting for your wallet…' : `Mint · ${erg(p.price)} ERG`}</div>
                  </div>
                </button>
              )
            })}
          </div>
        </div>
      ) : (
        <p className="text-sm text-ergo-muted">This drop’s item list couldn’t be matched to the chain, so it can’t be minted from here.</p>
      )}

      {isCreator && (
        <div className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4 max-w-xl">
          <p className="text-sm font-semibold">You created this drop</p>
          <p className="text-xs text-ergo-muted mt-1">Closing it stops all sales for good and returns the collection token to your wallet. Pending random requests are refunded.</p>
          <button type="button" disabled={!!busy} onClick={close} className="mt-3 rounded-md border border-ergo-down/50 text-ergo-down text-sm font-semibold px-3 py-1.5 hover:bg-ergo-down/10 disabled:opacity-40">
            {busy === 'close' ? 'Waiting for your wallet…' : 'Close the drop'}
          </button>
        </div>
      )}
    </div>
  )
}
