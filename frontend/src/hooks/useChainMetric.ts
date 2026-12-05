import { useEffect, useState } from 'react'
import { fetchJson } from '../lib/api.ts'
import { useRefreshKey } from '../lib/refresh.tsx'

// One Chain Metrics endpoint, fetched on mount and re-polled, for the
// tabs whose data the backend caches for a minute or more.
export function useChainMetric<T>(path: string, pollMs = 60_000): { data: T | null; error: boolean } {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState(false)

  const refresh = useRefreshKey()
  useEffect(() => {
    let cancelled = false
    const load = () =>
      fetchJson<T>(`/api/chain-metrics/${path}`)
        .then((d) => {
          if (cancelled) return
          setData(d)
          setError(false)
        })
        .catch(() => !cancelled && setError(true))
    load()
    const timer = setInterval(load, pollMs)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [path, pollMs, refresh])

  return { data, error }
}

// ---- Response shapes (routes/chainMetrics.ts) ----

export interface NetworkResponse {
  days: { date: string; blocks: number; blockTimeSec: number; difficulty: number; hashrateHs: number }[]
  current: {
    height: number | null
    difficulty: number | null
    hashrateHs: number | null
    blocks24h: number | null
    blockTime24hSec: number | null
    minerRewardErg: number | null
    emissionErg: number | null
  }
  progress: { height: number; tip: number | null }
}

export interface SupplyPoint {
  date: string
  emitted: number
  circulating: number
}

export interface SupplyResponse {
  height: number | null
  blockTimeSec: number
  maxSupply: number
  emitted: number | null
  circulating: number | null
  reemissionLocked: number | null
  emissionPerBlock: number | null
  reemissionChargePerBlock: number | null
  minerRewardPerBlock: number | null
  nextReduction: { height: number; etaMs: number | null; emissionAfter: number } | null
  emissionEnd: { height: number; etaMs: number | null }
  reemission: { total: number; endHeight: number; endEtaMs: number | null }
  holdings: { walletsErg: number; contractsErg: number } | null
  holdingsHistory: { date: string; walletsErg: number; contractsErg: number }[]
  history: SupplyPoint[]
  projection: SupplyPoint[]
}

export interface DistributionResponse {
  caughtUp: boolean
  tiers: { minErg: number; wallets: number; erg: number }[]
  walletsErg: number
  top10Erg: number
  top100Erg: number
  concentration: { date: string; top10Pct: number | null; top100Pct: number | null }[]
}

export interface ActivityResponse {
  days: { date: string; blocks: number; txs: number; feesErg: number; activeAddresses: number }[]
  progress: { height: number; nodeFullHeight: number | null; tip: number | null }
}

export interface DexResponse {
  // volumeErg includes bankVolumeErg (SigmaUSD bank mints/redeems).
  days: { date: string; volumeErg: number; bankVolumeErg: number; trades: number; traders: number }[]
  last24h: { volumeErg: number; bankVolumeErg: number; trades: number; traders: number }
  last7d: { volumeErg: number; bankVolumeErg: number; trades: number; traders: number }
  topTokens7d: { tokenId: string; symbol: string; volumeErg: number; trades: number; traders: number }[]
}

export interface SigmaUsdFlows {
  sigusdMinted: number
  sigusdRedeemed: number
  sigrsvMinted: number
  sigrsvRedeemed: number
  ergIn: number
  ergOut: number
  txs: number
}

export interface SigmaUsdResponse {
  state: {
    reservesErg: number
    sigusdCirculating: number
    sigrsvCirculating: number
    ergUsd: number
    sigusdPriceErg: number
    sigrsvPriceErg: number
    liabilitiesErg: number
    equityErg: number
    reserveRatioPct: number | null
    canMintSigUsd: boolean
    canRedeemSigRsv: boolean
    canMintSigRsv: boolean
    height: number
  } | null
  days: (SigmaUsdFlows & {
    date: string
    reservesErg: number
    sigusdCirculating: number
    sigrsvCirculating: number
    reserveRatioPct: number | null
  })[]
  last24h: SigmaUsdFlows
  last7d: SigmaUsdFlows
  rules: { minReserveRatioPct: number; maxReserveRatioPct: number }
}

export interface RosenSummary {
  events: number
  volumeErg: number
  inErg: number
  outErg: number
  feesErg: number
  users: number
}

export interface RosenEventView {
  date: string | null
  height: number
  fromChain: string
  toChain: string
  asset: string
  amount: number
  valueErg: number | null
  feesErg: number | null
  fromAddress: string
  toAddress: string
  sourceTxId: string
}

export interface RosenResponse {
  version: string
  tvl: {
    assets: {
      name: string
      ergoTokenId: string
      home: string | null
      kind: 'locked' | 'wrapped'
      amount: number
      valueErg: number | null
      chains: string[]
    }[]
    checkedAt: number
  } | null
  ergUsd: number | null
  allTime: RosenSummary
  last24h: RosenSummary
  last7d: RosenSummary
  last30d: RosenSummary
  days: { date: string; inErg: number; outErg: number; otherErg: number; events: number; feesErg: number }[]
  routes30d: { key: string; events: number; volumeErg: number }[]
  assets30d: { key: string; events: number; volumeErg: number }[]
  chainsAllTime: { key: string; events: number; volumeErg: number }[]
  recent: RosenEventView[]
  firstEventDate: string | null
  lastSyncAt: number | null
}
