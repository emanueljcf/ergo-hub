import { NftTraitsView } from './NftTraits.tsx'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { X, ExternalLink, Loader2, ShieldCheck } from 'lucide-react'
import { useWallet } from '../hooks/useWallet.tsx'
import { usePrices } from '../hooks/usePrices.ts'
import { getFreshBox, getFullMeta, getMarketConfig, loadWallet, signAndSubmit, type Listing, type Offer } from '../hooks/useNftMarket.ts'
import { NftImage } from './NftImage.tsx'
import { VerifiedBadge } from './VerifiedBadge.tsx'
import { describeWalletError, formatRawAmount, parseDecimalToRaw } from '../lib/spectrumSwap.ts'
import { addressToErgoTree, type WalletBox } from '../lib/rosenBridge.ts'
import {
  acceptOfferTx,
  buyHubTx,
  buySkyHarborTx,
  cancelListingTx,
  cancelOfferTx,
  listTx,
  makeOfferTx,
  royaltyTotal,
  skyHarborCosts,
  type FullMeta,
} from '../lib/nftMarket.ts'

const erg = (nano: bigint | string) => formatRawAmount(BigInt(nano), 9, 4)
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`

type Step = { kind: 'idle' } | { kind: 'busy'; what: string } | { kind: 'done'; txId: string; what: string } | { kind: 'error'; message: string }

interface Props {
  nftId: string
  listings: Listing[] // every listing of this NFT (normally one)
  offers: Offer[] // every open offer on it
  ownedByMe: boolean // in the connected wallet right now
  onClose: () => void
  // Called after a transaction is sent, with the contract boxes it spent,
  // so the page can hide them before the market index catches up.
  onDone: (spentBoxIds: string[]) => void
}

// One NFT, and everything that can be done with it from here: buy, make or
// change an offer, and, for its owner, list / re-price / cancel, accept an
// offer, or answer one with a counter-offer (a sale reserved for that
// bidder at the owner's price). Every action is a transaction the wallet
// signs; see lib/nftMarket.ts.
export function NftTradeModal({ nftId, listings, offers, ownedByMe, onClose, onDone }: Props) {
  const wallet = useWallet()
  const navigate = useNavigate()
  const { data: prices } = usePrices()
  const ergUsd = prices?.ergUsd ?? null
  const [meta, setMeta] = useState<FullMeta | null>(null)
  const [metaError, setMetaError] = useState(false)
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  const [priceText, setPriceText] = useState('')
  const [bidText, setBidText] = useState('')
  const [counterFor, setCounterFor] = useState<Offer | null>(null)
  const [counterText, setCounterText] = useState('')

  useEffect(() => {
    getFullMeta(nftId).then(setMeta).catch(() => setMetaError(true))
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [nftId, onClose])

  const mine = useMemo(() => new Set(wallet.addresses ?? (wallet.address ? [wallet.address] : [])), [wallet.addresses, wallet.address])
  const publicListing = listings.find((l) => !l.reservedFor)
  const myListing = listings.find((l) => l.source === 'hub' && mine.has(l.seller))
  const reservedForMe = listings.find((l) => l.reservedFor && mine.has(l.reservedFor))
  const myOffer = offers.find((o) => mine.has(o.buyer))
  const sortedOffers = [...offers].sort((a, b) => Number(BigInt(b.bidNano) - BigInt(a.bidNano)))
  const isOwner = ownedByMe || !!myListing
  const onSkyHarbor = listings.some((l) => l.source === 'skyharbor')
  const royaltyPm = meta?.royalties.reduce((s, r) => s + r.perMille, 0) ?? 0
  const usd = (nano: string | bigint) => (ergUsd != null ? ` ≈ $${((Number(nano) / 1e9) * ergUsd).toFixed(2)}` : '')

  async function run(what: string, build: () => Promise<unknown>, spends: string[] = []) {
    if (wallet.status !== 'connected') return wallet.connect()
    setStep({ kind: 'busy', what })
    try {
      const txId = await signAndSubmit(await build())
      setStep({ kind: 'done', txId, what })
      onDone(spends)
    } catch (err) {
      setStep({ kind: 'error', message: describeWalletError(err, 'The transaction wasn’t sent.') })
    }
  }

  const needMeta = () => {
    if (!meta) throw new Error('Still loading this NFT’s details.')
    return meta
  }

  const buy = (l: Listing) =>
    run('Buying', async () => {
      const [cfg, w, box] = await Promise.all([getMarketConfig(), loadWallet(), getFreshBox(l.boxId)])
      const m = needMeta()
      const sellerTree = addressToErgoTree(l.seller)
      if (l.source === 'skyharbor')
        return buySkyHarborTx({ cfg, wallet: w, saleBox: box, nftId, price: BigInt(l.priceNano), sellerTree, issuerR4: m.issuerR4, issuerErgoTree: m.issuerErgoTree })
      return buyHubTx({ wallet: w, saleBox: box, nftId, price: BigInt(l.priceNano), sellerTree, royalties: m.royalties })
    }, [l.boxId])

  const list = (price: bigint, reservedFor: Offer | null) =>
    run(reservedFor ? 'Sending counter-offer' : myListing ? 'Updating price' : 'Listing', async () => {
      const [cfg, w] = await Promise.all([getMarketConfig(), loadWallet()])
      const replace = myListing ? await getFreshBox(myListing.boxId) : null
      return listTx({ cfg, wallet: w, nftId, price, meta: needMeta(), reservedTree: reservedFor ? addressToErgoTree(reservedFor.buyer) : null, replace })
    }, myListing ? [myListing.boxId] : [])

  const cancelListing = () =>
    run('Cancelling listing', async () => cancelListingTx({ wallet: await loadWallet(), saleBox: await getFreshBox(myListing!.boxId) }), [myListing!.boxId])

  const offer = (bid: bigint) =>
    run(myOffer ? 'Changing your offer' : 'Making an offer', async () => {
      const [cfg, w] = await Promise.all([getMarketConfig(), loadWallet()])
      const replace = myOffer ? await getFreshBox(myOffer.boxId) : null
      return makeOfferTx({ cfg, wallet: w, nftId, bid, meta: needMeta(), replace })
    }, myOffer ? [myOffer.boxId] : [])

  const cancelOffer = () => run('Withdrawing your offer', async () => cancelOfferTx({ wallet: await loadWallet(), offerBox: await getFreshBox(myOffer!.boxId) }), [myOffer!.boxId])

  const accept = (o: Offer) =>
    run('Accepting offer', async () => {
      const [w, offerBox] = await Promise.all([loadWallet(), getFreshBox(o.boxId)])
      const listingBox: WalletBox | null = myListing ? await getFreshBox(myListing.boxId) : null
      return acceptOfferTx({ wallet: w, offerBox, nftId, buyerTree: addressToErgoTree(o.buyer), royalties: needMeta().royalties, listingBox })
    }, [o.boxId, ...(myListing ? [myListing.boxId] : [])])

  const price = priceText ? parseDecimalToRaw(priceText, 9) : null
  const bid = bidText ? parseDecimalToRaw(bidText, 9) : null
  const counter = counterText ? parseDecimalToRaw(counterText, 9) : null
  const busy = step.kind === 'busy'
  const input = 'w-full bg-ergo-dark border border-ergo-border rounded-md px-3 py-2 text-sm font-mono focus:outline-none focus:border-ergo-orange/60'
  const btn = 'rounded-md font-semibold text-sm px-3 py-2 transition disabled:opacity-40 disabled:cursor-not-allowed'
  const primary = `${btn} bg-ergo-orange text-white hover:brightness-110`
  const secondary = `${btn} border border-ergo-border text-ergo-text hover:bg-white/5`

  const breakdown = (l: Listing) => {
    const p = BigInt(l.priceNano)
    if (l.source === 'skyharbor') {
      const c = skyHarborCosts(p, meta?.issuerR4 ?? null)
      return `Seller ${erg(c.seller)} · SkyHarbor fee ${erg(c.service)}${c.royaltyPaid ? ` · royalty ${erg(c.royalty)}` : ''}`
    }
    return meta && meta.royalties.length ? `Seller ${erg(p - royaltyTotal(p, meta.royalties))} · creator royalty ${erg(royaltyTotal(p, meta.royalties))}` : 'No marketplace fee'
  }

  return (
    <div className="fixed inset-0 z-[100] bg-black/70 flex items-center justify-center p-3" onClick={onClose} role="dialog" aria-modal="true">
      <div className="bg-ergo-panel border border-ergo-border rounded-xl w-full max-w-3xl max-h-[92vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-ergo-border">
          <div className="min-w-0">
            <h2 className="font-semibold truncate">{meta?.name ?? listings[0]?.meta?.name ?? offers[0]?.meta?.name ?? 'NFT'}</h2>
            {meta?.collectionRef && (
              <div className="flex items-center gap-1 text-ergo-muted text-xs min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    onClose()
                    navigate(`/nfts?c=${encodeURIComponent(meta.collectionRef!.id)}`)
                  }}
                  className="truncate hover:text-ergo-orange hover:underline"
                  title="See this collection"
                >
                  {meta.collectionRef.name}
                </button>
                {meta.collectionRef.verified ? <VerifiedBadge size={13} /> : <span className="text-[0.65rem]">· unverified</span>}
              </div>
            )}
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-md hover:bg-white/5 text-ergo-muted" aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="grid md:grid-cols-2 gap-4 p-4">
          <div>
            <NftImage
              tokenId={nftId}
              name={meta?.name ?? 'NFT'}
              hasImage={meta ? !!meta.image : true}
              sensitive={(listings[0]?.meta ?? offers[0]?.meta)?.sensitive ?? false}
              className="w-full aspect-square rounded-lg"
            />
            <div className="text-xs text-ergo-muted mt-2 space-y-1">
              <div>Creator royalty: {meta ? `${(royaltyPm / 10).toFixed(1)}%` : '…'}</div>
              {meta?.minter && (
                <div>
                  Minted by{' '}
                  <a href={`/address/${meta.minter}`} target="_blank" rel="noopener noreferrer" className="font-mono hover:text-ergo-orange">
                    {meta.minterIsContract ? 'a minting contract' : short(meta.minter)}
                  </a>
                </div>
              )}
              <a href={`/token/${nftId}`} target="_blank" rel="noopener noreferrer" className="hover:text-ergo-orange inline-flex items-center gap-1 font-mono">
                {short(nftId)} <ExternalLink size={10} />
              </a>
              {meta?.description && <p className="text-ergo-muted leading-relaxed line-clamp-4">{meta.description}</p>}
              {meta && <NftTraitsView traits={meta.traits} rarity={meta.rarity} explicit={meta.explicit} />}
              {metaError && <p className="text-ergo-down">Couldn’t load this NFT’s details; trading needs them.</p>}
            </div>
          </div>

          <div className="flex flex-col gap-4 text-sm">
            {/* Buying */}
            {reservedForMe && (
              <section className="rounded-lg border border-ergo-orange/40 bg-ergo-orange/5 p-3">
                <div className="text-xs text-ergo-orange font-semibold mb-1">Counter-offer to you</div>
                <div className="font-mono text-lg">{erg(reservedForMe.priceNano)} ERG<span className="text-ergo-muted text-xs">{usd(reservedForMe.priceNano)}</span></div>
                <div className="text-ergo-muted text-xs mb-2">{breakdown(reservedForMe)}</div>
                <button type="button" disabled={busy || !meta} className={`${primary} w-full`} onClick={() => buy(reservedForMe)}>
                  Accept and buy
                </button>
              </section>
            )}
            {publicListing && !mine.has(publicListing.seller) && (
              <section className="rounded-lg border border-ergo-border p-3">
                <div className="flex justify-between text-xs text-ergo-muted mb-1">
                  <span>Price</span>
                  <span>{publicListing.source === 'skyharbor' ? 'Listed on SkyHarbor' : 'Listed on Ergo Hub'}</span>
                </div>
                <div className="font-mono text-lg">{erg(publicListing.priceNano)} ERG<span className="text-ergo-muted text-xs">{usd(publicListing.priceNano)}</span></div>
                <div className="text-ergo-muted text-xs mb-2">{breakdown(publicListing)}</div>
                <button type="button" disabled={busy || !meta} className={`${primary} w-full`} onClick={() => buy(publicListing)}>
                  {wallet.status === 'connected' ? 'Buy now' : 'Connect wallet to buy'}
                </button>
              </section>
            )}

            {/* Offering. Not for NFTs listed on SkyHarbor: accepting an offer
                means delivering the NFT, which their contract only releases
                to the seller in a transaction of at most 3 outputs, too few
                for a delivery plus royalties. */}
            {!isOwner && onSkyHarbor && !myOffer && (
              <section className="rounded-lg border border-ergo-border/60 p-3 opacity-60" aria-disabled="true">
                <div className="text-xs text-ergo-muted mb-1">Make an offer</div>
                <div className="flex gap-2">
                  <input className={input} disabled placeholder="ERG" />
                  <button type="button" disabled className={primary}>
                    Offer
                  </button>
                </div>
                <p className="text-ergo-muted text-[0.7rem] mt-2">
                  Offers and counter-offers aren’t available for NFTs listed on SkyHarbor: their listings can only be bought at
                  the listed price. If the owner moves it to Ergo Hub, offers open up.
                </p>
              </section>
            )}
            {!isOwner && (!onSkyHarbor || myOffer) && (
              <section className="rounded-lg border border-ergo-border p-3">
                <div className="text-xs text-ergo-muted mb-1">{myOffer ? `Your offer: ${erg(myOffer.bidNano)} ERG` : 'Make an offer'}</div>
                <div className="flex gap-2">
                  <input className={input} inputMode="decimal" placeholder="ERG" value={bidText} onChange={(e) => setBidText(e.target.value)} />
                  <button type="button" disabled={busy || !meta || !bid || onSkyHarbor} className={primary} onClick={() => bid && offer(bid)}>
                    {myOffer ? 'Change' : 'Offer'}
                  </button>
                </div>
                {myOffer && (
                  <button type="button" disabled={busy} className="text-xs text-ergo-muted hover:text-ergo-down mt-2" onClick={cancelOffer}>
                    Withdraw my offer
                  </button>
                )}
                <p className="text-ergo-muted text-[0.7rem] mt-2">
                  Your ERG waits in the offer contract until the owner accepts or you withdraw it. The owner can also answer with
                  a counter-offer, which shows up here.
                </p>
              </section>
            )}

            {/* Owning */}
            {isOwner && (
              <section className="rounded-lg border border-ergo-border p-3">
                <div className="text-xs text-ergo-muted mb-1">
                  {myListing ? `Listed for ${erg(myListing.priceNano)} ERG${myListing.reservedFor ? ` (reserved for ${short(myListing.reservedFor)})` : ''}` : 'List for sale'}
                </div>
                <div className="flex gap-2">
                  <input className={input} inputMode="decimal" placeholder="Price in ERG" value={priceText} onChange={(e) => setPriceText(e.target.value)} />
                  <button type="button" disabled={busy || !meta || !price} className={primary} onClick={() => price && list(price, null)}>
                    {myListing ? 'Update' : 'List'}
                  </button>
                </div>
                {price != null && meta && (
                  <div className="text-ergo-muted text-[0.7rem] mt-1">
                    You receive {erg(price - royaltyTotal(price, meta.royalties))} ERG{meta.royalties.length ? ` after the creator’s ${(royaltyPm / 10).toFixed(1)}%` : ''}; no marketplace fee.
                  </div>
                )}
                {myListing && (
                  <button type="button" disabled={busy} className="text-xs text-ergo-muted hover:text-ergo-down mt-2" onClick={cancelListing}>
                    Take it off sale
                  </button>
                )}
                {!myListing && listings.some((l) => l.source === 'skyharbor' && mine.has(l.seller)) && (
                  <p className="text-ergo-muted text-[0.7rem] mt-2">It’s listed on SkyHarbor; manage that listing there.</p>
                )}
              </section>
            )}

            {/* Offers on this NFT */}
            <section>
              <div className="text-xs text-ergo-muted mb-1.5">Offers ({offers.length})</div>
              {sortedOffers.length === 0 ? (
                <p className="text-ergo-muted text-xs">No offers yet.</p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {sortedOffers.map((o) => (
                    <li key={o.boxId} className="rounded-md bg-ergo-dark/60 border border-ergo-border/60 px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono">{erg(o.bidNano)} ERG</span>
                        <span className="text-ergo-muted text-xs font-mono">{mine.has(o.buyer) ? 'you' : short(o.buyer)}</span>
                      </div>
                      {isOwner && !mine.has(o.buyer) && (
                        <div className="flex gap-2 mt-2">
                          <button type="button" disabled={busy || !meta} className={`${primary} flex-1 py-1.5`} onClick={() => accept(o)}>
                            Accept
                          </button>
                          <button type="button" disabled={busy} className={`${secondary} flex-1 py-1.5`} onClick={() => setCounterFor(counterFor?.boxId === o.boxId ? null : o)}>
                            Counter
                          </button>
                        </div>
                      )}
                      {counterFor?.boxId === o.boxId && (
                        <div className="flex gap-2 mt-2">
                          <input className={input} inputMode="decimal" placeholder="Your price, ERG" value={counterText} onChange={(e) => setCounterText(e.target.value)} />
                          <button type="button" disabled={busy || !meta || !counter} className={primary} onClick={() => counter && list(counter, o)}>
                            Send
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {isOwner && offers.length > 0 && (
                <p className="text-ergo-muted text-[0.7rem] mt-2">
                  A counter-offer re-lists the NFT at your price, reserved for that bidder only (it replaces a public listing).
                  They can buy it, or change their offer.
                </p>
              )}
            </section>

            {step.kind === 'busy' && (
              <p className="text-xs text-ergo-muted flex items-center gap-2">
                <Loader2 size={13} className="animate-spin" /> {step.what}: confirm in your wallet…
              </p>
            )}
            {step.kind === 'done' && (
              <div className="text-xs text-ergo-up flex flex-col gap-1">
                <span className="flex items-center gap-1.5">
                  <ShieldCheck size={14} /> {step.what}: sent. It shows here once confirmed (a few minutes).
                </span>
                <a href={`/tx/${step.txId}`} target="_blank" rel="noopener noreferrer" className="text-ergo-orange hover:underline inline-flex items-center gap-1">
                  View transaction <ExternalLink size={11} />
                </a>
              </div>
            )}
            {step.kind === 'error' && <p className="text-ergo-down text-xs">{step.message}</p>}
          </div>
        </div>
      </div>
    </div>
  )
}
