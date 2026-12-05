import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Search } from 'lucide-react'
import { useWallet } from '../hooks/useWallet.tsx'
import { usePrices } from '../hooks/usePrices.ts'
import { useLightMeta, useNftActivity, useNftCollections, useNftMarket, useWalletSingles, type Listing, type Offer } from '../hooks/useNftMarket.ts'
import { ExternalLink } from 'lucide-react'
import { VerifiedBadge } from '../components/VerifiedBadge.tsx'
import { FindNft } from '../components/FindNft.tsx'
import { DropsList } from '../components/DropsList.tsx'
import { useShowSensitive } from '../hooks/useShowSensitive.ts'
import { X } from 'lucide-react'
import { NftImage } from '../components/NftImage.tsx'
import { NftTradeModal } from '../components/NftTradeModal.tsx'
import { formatRawAmount } from '../lib/spectrumSwap.ts'

const TABS = [
  { key: 'market', label: 'Market' },
  { key: 'collections', label: 'Collections' },
  { key: 'drops', label: 'Drops' },
  { key: 'mine', label: 'My NFTs' },
  { key: 'offers', label: 'Offers' },
  { key: 'find', label: 'Find unlisted NFTs' },
] as const
type TabKey = (typeof TABS)[number]['key']

const SORTS = [
  { key: 'new', label: 'Newest' },
  { key: 'low', label: 'Price: low to high' },
  { key: 'high', label: 'Price: high to low' },
] as const
type SortKey = (typeof SORTS)[number]['key']

const ROLE_STYLE: Record<string, [string, string]> = {
  bought: ['Bought', 'text-ergo-up'],
  sold: ['Sold', 'text-ergo-orange'],
  listed: ['Listed', 'text-ergo-text'],
  repriced: ['Price changed', 'text-ergo-text'],
  delisted: ['Taken off sale', 'text-ergo-muted'],
  offered: ['Offer made', 'text-ergo-text'],
  'offer-changed': ['Offer changed', 'text-ergo-text'],
  'offer-withdrawn': ['Offer withdrawn', 'text-ergo-muted'],
  minted: ['Minted', 'text-ergo-orange'],
}

const erg = (nano: string) => formatRawAmount(BigInt(nano), 9, 2)
const PAGE = 48

function Card({ id, name, hasImage, sensitive = false, top, bottom, badge, onClick }: { id: string; name: string; hasImage: boolean; sensitive?: boolean; top?: React.ReactNode; bottom: React.ReactNode; badge?: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="group text-left bg-ergo-panel border border-ergo-chrome/20 rounded-lg overflow-hidden hover:border-ergo-orange/50 transition-colors">
      <div className="relative">
        <NftImage tokenId={id} name={name} hasImage={hasImage} sensitive={sensitive} className="w-full aspect-square" />
        {badge && <span className="absolute top-2 left-2 text-[0.6rem] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-black/70 text-ergo-text">{badge}</span>}
      </div>
      <div className="p-2.5">
        <div className="text-sm font-medium truncate group-hover:text-ergo-orange transition-colors">{name}</div>
        {top}
        <div className="mt-1">{bottom}</div>
      </div>
    </button>
  )
}

// The NFT marketplace (sidebar → NFT Market). Browse and buy listings from
// this site and from SkyHarbor; list your own NFTs, make offers, and answer
// offers with counter-offers. Every action is a transaction your wallet
// signs (lib/nftMarket.ts); this site holds nothing and charges no fee.
export function NftMarket() {
  const wallet = useWallet()
  const { data: prices } = usePrices()
  const ergUsd = prices?.ergUsd ?? null
  const { data, error, reload } = useNftMarket()
  const singles = useWalletSingles()
  const [params, setParams] = useSearchParams()
  const tab: TabKey = TABS.some((t) => t.key === params.get('tab')) ? (params.get('tab') as TabKey) : 'market'
  const setTab = (k: TabKey) => setParams(k === 'market' ? {} : { tab: k }, { replace: true })
  // ?c=<collection id>: the Market tab showing one collection only.
  const collectionFilter = params.get('c')
  const showCollection = (id: string | null) => setParams(id ? { c: id } : {}, { replace: false })
  const collections = useNftCollections()
  const [verifiedOnly, setVerifiedOnly] = useState(false)
  const [showSensitive, setShowSensitive] = useShowSensitive()
  const [query, setQuery] = useState('')
  const [findQuery, setFindQuery] = useState('')
  const [sort, setSort] = useState<SortKey>('new')
  const [source, setSource] = useState<'all' | 'hub' | 'skyharbor'>('all')
  const [shown, setShown] = useState(PAGE)
  const [open, setOpen] = useState<string | null>(null)

  const mine = useMemo(() => new Set(wallet.addresses ?? (wallet.address ? [wallet.address] : [])), [wallet.addresses, wallet.address])
  // Boxes this browser just spent (bought, cancelled, accepted…): hidden at
  // once instead of lingering until the market index next syncs (it only
  // sees a spend once the transaction is in a block, then every 3 minutes).
  const [spent, setSpent] = useState<Set<string>>(() => new Set())
  const listings = (data?.listings ?? []).filter((l) => !spent.has(l.boxId))
  const offers = (data?.offers ?? []).filter((o) => !spent.has(o.boxId))
  const [mineView, setMineView] = useState<'owned' | 'activity'>('owned')
  const activity = useNftActivity([...mine], tab === 'mine' && mineView === 'activity' && wallet.status === 'connected')
  const byNft = useMemo(() => {
    const m = new Map<string, { listings: Listing[]; offers: Offer[] }>()
    const get = (id: string) => m.get(id) ?? (m.set(id, { listings: [], offers: [] }), m.get(id)!)
    for (const l of listings) get(l.nftId).listings.push(l)
    for (const o of offers) get(o.nftId).offers.push(o)
    return m
  }, [listings, offers])

  // Market: public listings, plus counter-offers reserved for this wallet.
  const market = useMemo(() => {
    const q = query.trim().toLowerCase()
    let list = listings.filter((l) => !l.reservedFor || mine.has(l.reservedFor))
    if (collectionFilter) list = list.filter((l) => l.meta?.collectionId === collectionFilter)
    if (verifiedOnly) list = list.filter((l) => l.meta?.verified)
    if (source !== 'all') list = list.filter((l) => l.source === source)
    if (q) list = list.filter((l) => (l.meta?.name ?? '').toLowerCase().includes(q) || (l.meta?.collection ?? '').toLowerCase().includes(q) || l.nftId.startsWith(q))
    const price = (l: Listing) => BigInt(l.priceNano)
    if (sort === 'low') list = [...list].sort((a, b) => (price(a) < price(b) ? -1 : 1))
    else if (sort === 'high') list = [...list].sort((a, b) => (price(a) > price(b) ? -1 : 1))
    else list = [...list].sort((a, b) => b.creationHeight - a.creationHeight)
    return list
  }, [listings, mine, query, sort, source, collectionFilter, verifiedOnly])

  // Names and images for the cards on screen load first (the backend fills
  // the rest of the market's metadata in the background).
  const visibleIds = useMemo(() => market.slice(0, shown).filter((l) => !l.meta).map((l) => l.nftId), [market, shown])
  const visibleMeta = useLightMeta(visibleIds)

  // Mine: NFTs in the wallet (single tokens that are real NFTs), plus our
  // listings, whose NFT sits in the sale contract instead.
  const walletMeta = useLightMeta(singles.ids ?? [])
  const myNftIds = useMemo(() => {
    const inWallet = (singles.ids ?? []).filter((id) => {
      const m = walletMeta[id]
      return m && Number(m.emission) === 1 && Number(m.decimals) === 0
    })
    const listed = listings.filter((l) => mine.has(l.seller)).map((l) => l.nftId)
    return [...new Set([...listed, ...inWallet])]
  }, [singles.ids, walletMeta, listings, mine])

  const received = offers.filter((o) => myNftIds.includes(o.nftId) && !mine.has(o.buyer))
  const made = offers.filter((o) => mine.has(o.buyer))
  const countersToMe = listings.filter((l) => l.reservedFor && mine.has(l.reservedFor))

  const nameOf = (id: string) => byNft.get(id)?.listings[0]?.meta?.name ?? byNft.get(id)?.offers[0]?.meta?.name ?? walletMeta[id]?.name ?? `${id.slice(0, 8)}…`
  const sensitiveOf = (id: string) => byNft.get(id)?.listings[0]?.meta?.sensitive ?? byNft.get(id)?.offers[0]?.meta?.sensitive ?? false
  const hasImageOf = (id: string) => byNft.get(id)?.listings[0]?.meta?.hasImage ?? byNft.get(id)?.offers[0]?.meta?.hasImage ?? walletMeta[id]?.hasImage ?? true

  const pill = (on: boolean) => `text-xs font-semibold px-2.5 py-1 rounded-full transition-colors ${on ? 'bg-ergo-orange/15 text-ergo-orange' : 'text-ergo-muted hover:text-ergo-text'}`
  const needWallet = wallet.status !== 'connected' && (tab === 'mine' || tab === 'offers')

  return (
    <div className="px-3 py-4 md:px-6 md:py-6">
      <h1 className="text-xl font-bold tracking-tight">NFT Market</h1>
      <p className="text-ergo-muted text-sm mt-1 max-w-3xl">
        Buy, sell and make offers on Ergo NFTs, including every listing on SkyHarbor. Trades settle on-chain between wallets:
        this site holds nothing and charges no fee; creators get their royalties.
      </p>

      <div className="flex items-center gap-1.5 my-4">
        {TABS.map((t) => (
          <button key={t.key} type="button" onClick={() => setTab(t.key)} className={`text-sm font-semibold px-3 py-1.5 rounded-md transition-colors ${tab === t.key ? 'bg-ergo-orange/15 text-ergo-orange' : 'text-ergo-muted hover:text-ergo-text'}`}>
            {t.label}
            {t.key === 'offers' && received.length + countersToMe.length > 0 && <span className="ml-1.5 text-[0.65rem] bg-ergo-orange text-white rounded-full px-1.5">{received.length + countersToMe.length}</span>}
          </button>
        ))}
      </div>

      {error && !data && tab !== 'drops' && tab !== 'find' && <p className="text-ergo-down text-sm">Couldn’t load the market right now.</p>}
      {!data && !error && tab !== 'drops' && tab !== 'find' && <p className="text-ergo-muted text-sm">Loading the market…</p>}
      {needWallet && (
        <div className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-6 text-center">
          <p className="text-ergo-muted text-sm mb-3">Connect your wallet to see your NFTs and offers.</p>
          <button type="button" onClick={() => wallet.connect()} className="rounded-md bg-ergo-orange text-white font-semibold text-sm px-4 py-2 hover:brightness-110">
            Connect wallet
          </button>
        </div>
      )}

      {data && tab === 'market' && (
        <>
          {collectionFilter && (
            <div className="flex items-center gap-2 mb-3">
              <span className="text-ergo-muted text-sm">Collection:</span>
              <span className="font-semibold">{collections?.find((c) => c.id === collectionFilter)?.name ?? listings.find((l) => l.meta?.collectionId === collectionFilter)?.meta?.collection ?? '…'}</span>
              {(collections?.find((c) => c.id === collectionFilter)?.verified ?? false) && <VerifiedBadge size={16} />}
              <button type="button" onClick={() => showCollection(null)} className="ml-1 p-1 rounded hover:bg-white/5 text-ergo-muted" aria-label="Show all collections">
                <X size={14} />
              </button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3 mb-4">
            <label className="relative flex-1 min-w-[200px] max-w-md">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ergo-muted" />
              <input value={query} onChange={(e) => { setQuery(e.target.value); setShown(PAGE) }} placeholder="Search listings by name, collection or token id" className="w-full bg-ergo-panel border border-ergo-border rounded-md pl-8 pr-3 py-2 text-sm focus:outline-none focus:border-ergo-orange/60" />
            </label>
            <div className="flex gap-1">
              {(['all', 'hub', 'skyharbor'] as const).map((s) => (
                <button key={s} type="button" className={pill(source === s)} onClick={() => setSource(s)}>
                  {s === 'all' ? 'All' : s === 'hub' ? 'Ergo Hub' : 'SkyHarbor'}
                </button>
              ))}
            </div>
            <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className="bg-ergo-panel border border-ergo-border rounded-md px-2 py-1.5 text-xs">
              {SORTS.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
            <button type="button" className={pill(verifiedOnly)} onClick={() => setVerifiedOnly((v) => !v)}>
              Verified only
            </button>
            <button type="button" className={pill(showSensitive)} onClick={() => setShowSensitive(!showSensitive)} title="Images detected as nudity are blurred unless this is on">
              Show sensitive
            </button>
            <span className="text-ergo-muted text-xs">{market.length.toLocaleString('en-US')} listed</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3">
            {market.slice(0, shown).map((l) => (
              <Card
                key={l.boxId}
                id={l.nftId}
                name={l.meta?.name ?? visibleMeta[l.nftId]?.name ?? `${l.nftId.slice(0, 8)}…`}
                hasImage={l.meta?.hasImage ?? visibleMeta[l.nftId]?.hasImage ?? true}
                sensitive={l.meta?.sensitive ?? false}
                badge={l.reservedFor ? 'Counter-offer' : l.source === 'skyharbor' ? 'SkyHarbor' : undefined}
                top={
                  (l.meta?.collection ?? visibleMeta[l.nftId]?.collection) ? (
                    <div className="flex items-center gap-1 text-ergo-muted text-[0.7rem] min-w-0">
                      <span className="truncate">{l.meta?.collection ?? visibleMeta[l.nftId]?.collection}</span>
                      {(l.meta?.verified ?? visibleMeta[l.nftId]?.verified) && <VerifiedBadge size={12} />}
                    </div>
                  ) : null
                }
                bottom={
                  <div className="flex items-baseline justify-between gap-1">
                    <span className="font-mono text-sm">{erg(l.priceNano)} ERG</span>
                    {ergUsd != null && <span className="text-ergo-muted text-[0.65rem]">${((Number(l.priceNano) / 1e9) * ergUsd).toFixed(2)}</span>}
                  </div>
                }
                onClick={() => setOpen(l.nftId)}
              />
            ))}
          </div>
          {market.length > shown && (
            <div className="text-center mt-5">
              <button type="button" onClick={() => setShown((n) => n + PAGE)} className="rounded-md border border-ergo-border px-4 py-2 text-sm hover:bg-white/5">
                Show more
              </button>
            </div>
          )}
        </>
      )}

      {tab === 'drops' && <DropsList />}

      {tab === 'find' && (
        <>
          <p className="text-ergo-muted text-sm mb-3 max-w-3xl">
            Any NFT on chain, listed or not: search by name or paste a token id. Each result shows its collection; open it to make an offer, or follow the arrow to the
            token on the chain explorer.
          </p>
          <label className="relative block max-w-md mb-4">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ergo-muted" />
            <input autoFocus value={findQuery} onChange={(e) => setFindQuery(e.target.value)} placeholder="NFT name or token id (3+ characters)" className="w-full bg-ergo-panel border border-ergo-border rounded-md pl-8 pr-3 py-2 text-sm focus:outline-none focus:border-ergo-orange/60" />
          </label>
          <FindNft query={findQuery} onOpen={(id) => setOpen(id)} onCollection={(id) => showCollection(id)} />
        </>
      )}

      {tab === 'collections' && (
        <>
          <div className="flex items-center gap-3 mb-4">
            <button type="button" className={pill(verifiedOnly)} onClick={() => setVerifiedOnly((v) => !v)}>
              Verified only
            </button>
            <span className="text-ergo-muted text-xs">Collections with NFTs for sale right now</span>
          </div>
          {!collections ? (
            <p className="text-ergo-muted text-sm">Loading collections…</p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3">
              {collections
                .filter((c) => (verifiedOnly ? c.verified : c.listed >= 2 || c.verified))
                .map((c) => (
                  <Card
                    key={c.id}
                    id={c.coverNftId ?? ''}
                    name={c.name}
                    hasImage={!!c.coverNftId && c.coverHasImage}
                    sensitive={!!c.coverNftId && sensitiveOf(c.coverNftId)}
                    top={c.verified ? <div className="flex items-center gap-1 text-[0.7rem] text-ergo-orange"><VerifiedBadge size={12} /> Verified</div> : null}
                    bottom={
                      <div className="flex items-baseline justify-between gap-1 text-xs">
                        <span className="text-ergo-muted">Floor <span className="font-mono text-ergo-text">{erg(c.floorNano)} ERG</span></span>
                        <span className="text-ergo-muted">{c.listed} listed</span>
                      </div>
                    }
                    onClick={() => showCollection(c.id)}
                  />
                ))}
            </div>
          )}
          <p className="text-ergo-muted text-[0.7rem] mt-4 max-w-3xl">
            A collection is the NFTs sharing a base name (minus their numbering) that were minted from the same address, so a
            copycat using a known name shows up separately. Verified collections are checked by this site and can span several
            minting addresses. Single listings are left out here; they’re all in Market.
          </p>
        </>
      )}

      {data && tab === 'mine' && wallet.status === 'connected' && (
        <>
          <div className="flex gap-1 mb-4">
            <button type="button" className={pill(mineView === 'owned')} onClick={() => setMineView('owned')}>
              Owned
            </button>
            <button type="button" className={pill(mineView === 'activity')} onClick={() => setMineView('activity')}>
              Activity
            </button>
          </div>
          {mineView === 'activity' ? (
            activity.error ? (
              <p className="text-ergo-down text-sm">Couldn’t load your activity right now.</p>
            ) : !activity.data ? (
              <p className="text-ergo-muted text-sm">Reading your recent transactions…</p>
            ) : activity.data.length === 0 ? (
              <p className="text-ergo-muted text-sm">No NFT trades in this wallet’s recent transactions.</p>
            ) : (
              <div className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-ergo-muted text-xs uppercase tracking-wider">
                      <th className="text-left font-medium p-3">NFT</th>
                      <th className="text-left font-medium p-3">Action</th>
                      <th className="text-right font-medium p-3">Price</th>
                      <th className="text-left font-medium p-3">Where</th>
                      <th className="text-right font-medium p-3">When</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activity.data.map((t) => (
                      <tr key={`${t.txId}:${t.nftId}`} className="border-t border-ergo-border/60">
                        <td className="p-3">
                          <button type="button" onClick={() => setOpen(t.nftId)} className="flex items-center gap-2.5 text-left hover:text-ergo-orange">
                            <NftImage tokenId={t.nftId} name={t.name ?? nameOf(t.nftId)} sensitive={sensitiveOf(t.nftId)} className="w-10 h-10 rounded flex-none" />
                            <span className="truncate max-w-[220px]">{t.name ?? nameOf(t.nftId)}</span>
                          </button>
                        </td>
                        <td className="p-3">
                          <span className={ROLE_STYLE[t.role][1]}>{ROLE_STYLE[t.role][0]}</span>
                        </td>
                        <td className="p-3 text-right font-mono">{erg(t.priceNano)} ERG</td>
                        <td className="p-3 text-ergo-muted text-xs">{t.venue === 'skyharbor' ? 'SkyHarbor' : 'Ergo Hub'}</td>
                        <td className="p-3 text-right text-xs">
                          <a href={`https://explorer.ergoplatform.com/en/transactions/${t.txId}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-ergo-muted hover:text-ergo-orange">
                            {new Date(t.timestamp).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} <ExternalLink size={10} />
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : null}
          {mineView === 'owned' && (<>
          {singles.ids == null ? (
            <p className="text-ergo-muted text-sm">Reading your wallet…</p>
          ) : myNftIds.length === 0 ? (
            <p className="text-ergo-muted text-sm">No NFTs in this wallet yet.</p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3">
              {myNftIds.map((id) => {
                const l = byNft.get(id)?.listings.find((x) => mine.has(x.seller))
                const nOffers = byNft.get(id)?.offers.length ?? 0
                return (
                  <Card
                    key={id}
                    id={id}
                    name={nameOf(id)}
                    hasImage={hasImageOf(id)}
                    sensitive={sensitiveOf(id)}
                    badge={l ? (l.reservedFor ? 'Counter-offer' : l.source === 'skyharbor' ? 'On SkyHarbor' : 'Listed') : undefined}
                    bottom={
                      <div className="text-xs text-ergo-muted">
                        {l ? <span className="font-mono text-ergo-text">{erg(l.priceNano)} ERG</span> : 'Not listed'}
                        {nOffers > 0 && <span className="text-ergo-orange"> · {nOffers} offer{nOffers > 1 ? 's' : ''}</span>}
                      </div>
                    }
                    onClick={() => setOpen(id)}
                  />
                )
              })}
            </div>
          )}
          </>)}
        </>
      )}

      {data && tab === 'offers' && wallet.status === 'connected' && (
        <div className="grid gap-4 lg:grid-cols-3">
          {[
            { title: 'Received', empty: 'No offers on your NFTs yet.', rows: received.map((o) => ({ id: o.nftId, key: o.boxId, line: `${erg(o.bidNano)} ERG offered` })) },
            { title: 'Counter-offers to you', empty: 'None right now.', rows: countersToMe.map((l) => ({ id: l.nftId, key: l.boxId, line: `${erg(l.priceNano)} ERG asked` })) },
            { title: 'Your offers', empty: 'You haven’t made any offers.', rows: made.map((o) => ({ id: o.nftId, key: o.boxId, line: `${erg(o.bidNano)} ERG offered` })) },
          ].map((s) => (
            <section key={s.title} className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-3">
              <h2 className="font-semibold text-sm mb-2">{s.title}</h2>
              {s.rows.length === 0 ? (
                <p className="text-ergo-muted text-xs py-2">{s.empty}</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {s.rows.map((r) => (
                    <li key={r.key}>
                      <button type="button" onClick={() => setOpen(r.id)} className="w-full flex items-center gap-3 rounded-md p-1.5 hover:bg-white/5 text-left">
                        <NftImage tokenId={r.id} name={nameOf(r.id)} hasImage={hasImageOf(r.id)} sensitive={sensitiveOf(r.id)} className="w-12 h-12 rounded" />
                        <div className="min-w-0">
                          <div className="text-sm truncate">{nameOf(r.id)}</div>
                          <div className="text-xs text-ergo-muted font-mono">{r.line}</div>
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}

      {open && (
        <NftTradeModal
          nftId={open}
          listings={byNft.get(open)?.listings ?? []}
          offers={byNft.get(open)?.offers ?? []}
          ownedByMe={(singles.ids ?? []).includes(open)}
          onClose={() => setOpen(null)}
          onDone={(boxIds) => {
            setSpent((s) => new Set([...s, ...boxIds]))
            singles.refresh()
            setTimeout(reload, 5000)
          }}
        />
      )}
    </div>
  )
}
