import type { NftTraits } from '../lib/traits.ts'
import { useCallback, useEffect, useState } from 'react'
import { fetchJson } from '../lib/api.ts'
import { addressToErgoTree, type WalletBox } from '../lib/rosenBridge.ts'
import { pkOfTree } from '../lib/ergoTx.ts'
import type { FullMeta, MarketConfig, Wallet } from '../lib/nftMarket.ts'
import { useWallet } from './useWallet.tsx'
import { useRefreshKey } from '../lib/refresh.tsx'

export interface ListingMeta {
  name: string
  collection: string
  collectionId: string
  verified: boolean
  sensitive: boolean
  hasImage: boolean
  royaltyPerMille: number
}

export interface Listing {
  source: 'hub' | 'skyharbor'
  boxId: string
  nftId: string
  priceNano: string
  seller: string
  sellerPk: string | null
  reservedFor: string | null
  creationHeight: number
  meta: ListingMeta | null
}

export interface Offer {
  boxId: string
  nftId: string
  bidNano: string
  buyer: string
  buyerPk: string | null
  creationHeight: number
  meta: ListingMeta | null
}

export interface MarketData {
  syncedAt: number
  listings: Listing[]
  offers: Offer[]
}

// The marketplace snapshot (refreshed by the backend every 3 minutes; the
// page re-polls every minute).
export function useNftMarket() {
  const [data, setData] = useState<MarketData | null>(null)
  const [error, setError] = useState(false)
  const load = useCallback(
    () =>
      fetchJson<MarketData>('/api/nft/market')
        .then((d) => {
          setData(d)
          setError(false)
        })
        .catch(() => setError(true)),
    [],
  )
  const refresh = useRefreshKey()
  useEffect(() => {
    load()
    const t = setInterval(load, 60_000)
    return () => clearInterval(t)
  }, [load, refresh])
  return { data, error, reload: load }
}

let configPromise: Promise<MarketConfig> | null = null
export const getMarketConfig = () => (configPromise ??= fetchJson<MarketConfig>('/api/nft/config'))

export const getFullMeta = (tokenId: string) => fetchJson<FullMeta>(`/api/nft/meta/${tokenId}`)

// A box as it is right now; throws a readable error if it's gone.
export async function getFreshBox(boxId: string): Promise<WalletBox> {
  const res = await fetch(`/api/nft/box/${boxId}`, { cache: 'no-store' })
  if (res.status === 410) throw new Error('This was just sold, accepted or cancelled.')
  if (!res.ok) throw new Error('Couldn’t read this listing right now; try again in a moment.')
  return (await res.json()) as WalletBox
}

// The connected wallet's boxes and keys, read fresh for each transaction.
export async function loadWallet(): Promise<Wallet> {
  if (!window.ergo) throw new Error('Wallet not connected')
  const [utxos, address, height] = await Promise.all([window.ergo.get_utxos(), window.ergo.get_change_address(), window.ergo.get_current_height()])
  const changeErgoTree = addressToErgoTree(address)
  const pk = pkOfTree(changeErgoTree)
  if (!pk) throw new Error('This wallet’s address isn’t a regular key address.')
  return { utxos: utxos as WalletBox[], changeErgoTree, pk, height }
}

export async function signAndSubmit(unsigned: unknown): Promise<string> {
  if (!window.ergo) throw new Error('Wallet not connected')
  const signed = await window.ergo.sign_tx(unsigned)
  return window.ergo.submit_tx(signed)
}

// Token ids of everything the connected wallet holds exactly one of
// (NFT candidates; metadata confirms which are real NFTs).
export function useWalletSingles() {
  const wallet = useWallet()
  const [ids, setIds] = useState<string[] | null>(null)
  const [tick, setTick] = useState(0)
  const refresh = useRefreshKey()
  useEffect(() => {
    if (wallet.status !== 'connected' || !window.ergo) return setIds(null)
    window.ergo
      .get_utxos()
      .then((u) => {
        const totals = new Map<string, bigint>()
        for (const b of u as WalletBox[]) for (const a of b.assets) totals.set(a.tokenId, (totals.get(a.tokenId) ?? 0n) + BigInt(a.amount))
        setIds([...totals].filter(([, v]) => v === 1n).map(([id]) => id))
      })
      .catch(() => setIds([]))
  }, [wallet.status, wallet.address, tick, refresh])
  return { ids, refresh: () => setTick((t) => t + 1) }
}

export interface LightMeta {
  name: string
  description: string | null
  collection: string
  collectionId: string
  verified: boolean
  hasImage: boolean
  emission: string | number | null
  decimals: string | number | null
  royalties: { perMille: number }[]
  traits?: NftTraits | null
  explicit?: boolean
}

// Metadata for a set of tokens, polled until every one has loaded.
export function useLightMeta(ids: string[]) {
  const [meta, setMeta] = useState<Record<string, LightMeta>>({})
  const key = ids.join(',')
  const refresh = useRefreshKey()
  useEffect(() => {
    if (!ids.length) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    const load = async () => {
      const missing = ids.filter((id) => !meta[id])
      const next: Record<string, LightMeta> = {}
      for (let i = 0; i < missing.length; i += 100) {
        const chunk = missing.slice(i, i + 100)
        Object.assign(next, await fetchJson<Record<string, LightMeta>>(`/api/nft/meta?ids=${chunk.join(',')}`).catch(() => ({})))
      }
      if (cancelled) return
      setMeta((m) => ({ ...m, ...next }))
      if (Object.keys(next).length < missing.length) timer = setTimeout(load, 8000)
    }
    load()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, refresh])
  return meta
}

export interface CollectionSummary {
  id: string
  name: string
  verified: boolean
  listed: number
  floorNano: string
  coverNftId: string | null
  coverHasImage: boolean
}

export function useNftCollections() {
  const [data, setData] = useState<CollectionSummary[] | null>(null)
  const refresh = useRefreshKey()
  useEffect(() => {
    let cancelled = false
    const load = () => fetchJson<CollectionSummary[]>('/api/nft/collections').then((d) => !cancelled && setData(d)).catch(() => {})
    load()
    const t = setInterval(load, 60_000)
    return () => {
      cancelled = true
      clearInterval(t)
    }
  }, [refresh])
  return data
}

export interface NftTrade {
  txId: string
  timestamp: number
  nftId: string
  name: string | null
  priceNano: string
  role: 'bought' | 'sold' | 'listed' | 'repriced' | 'delisted' | 'offered' | 'offer-changed' | 'offer-withdrawn'
  venue: 'hub' | 'skyharbor'
}

// The connected wallet's recent NFT purchases and sales, from its own
// transactions (backend nft/activity.ts).
export function useNftActivity(addresses: string[], enabled: boolean) {
  const [data, setData] = useState<NftTrade[] | null>(null)
  const [error, setError] = useState(false)
  const key = addresses.slice(0, 10).join(',')
  const refresh = useRefreshKey()
  useEffect(() => {
    if (!enabled || !key) return
    let cancelled = false
    setError(false)
    fetchJson<NftTrade[]>(`/api/nft/activity/${key}`, { cache: 'no-store' })
      .then((d) => !cancelled && setData(d))
      .catch(() => !cancelled && setError(true))
    return () => {
      cancelled = true
    }
  }, [key, enabled, refresh])
  return { data, error }
}
