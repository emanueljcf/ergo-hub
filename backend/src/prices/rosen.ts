// Rosen Bridge on Ergo, for Chain Metrics' Rosen Bridge tab and its bridge
// form.
//
// - Config (lock address, fee config NFT, trigger addresses, token map) comes
//   from the latest rosen-bridge/contract release, the same files Rosen's own
//   guards and UI are built from.
// - Events: every bridge transfer, in any direction, is recorded on Ergo as
//   a trigger box (see data/rosenTriggers.ts); its R5 is the event.
// - TVL: what the Ergo lock and cold addresses hold. An Ergo-native asset
//   (ERG, RSN, SigUSD…) held there backs its wrapped copies on other chains;
//   a wrapped asset's (rsADA, rsBTC…) supply on Ergo is its emission minus
//   what's still held there.
// - Fees: Rosen's own minimum-fee package reading the on-chain fee config.
import { MinimumFeeBox, MinimumFeeExplorerNetwork, decodeRegister } from '@rosen-bridge/extended-minimum-fee'
import { db } from '../db/database.js'
import { getNetworkDays } from '../db/chainDaily.js'
import { EXPLORER_URL } from '../ergo/explorerClient.js'
import { addressToErgoTree } from '../ergo/address.js'
import { nodeHeights } from '../ergo/nodeBlocks.js'
import { ROSEN_TRIGGER_ADDRESSES } from '../data/rosenTriggers.js'
import { getLatestTokenPrices } from '../routes/prices.js'
import { memoizeWithTtl } from '../util/memoize.js'
import { findAsset, homeChain, parseTriggerR5, significantDecimals, toUnits, type TokenMapEntry } from './rosenEvents.js'

const RELEASES_URL = 'https://api.github.com/repos/rosen-bridge/contract/releases/latest'
const CONFIG_REFRESH_MS = 6 * 60 * 60_000
const SYNC_MS = 5 * 60_000
const PAGE = 500
const DAY_MS = 86_400_000

// Same as the official UI (networks/ergo/src/constants.ts).
export const ROSEN_ERGO_MIN_BOX_VALUE = 2_000_000n
export const ROSEN_ERGO_TX_FEE = 1_000_000n

interface RosenConfig {
  version: string
  lockAddress: string
  coldAddress: string
  minFeeNft: string
  triggerAddresses: { chain: string; address: string }[]
  tokens: TokenMapEntry[]
}

let config: RosenConfig | null = null

async function fetchJson<T>(url: string, timeoutMs = 60_000): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`${url} → ${res.status}`)
  return (await res.json()) as T
}

async function loadConfig(): Promise<RosenConfig> {
  const release = await fetchJson<{ tag_name: string; assets: { name: string; browser_download_url: string }[] }>(RELEASES_URL)
  const asset = (prefix: string) => release.assets.find((a) => a.name.startsWith(prefix))?.browser_download_url
  const contractsUrl = asset('contracts-public-launch')
  const tokensUrl = asset('tokensMap-public-launch')
  if (!contractsUrl || !tokensUrl) throw new Error(`release ${release.tag_name} has no public-launch files`)
  const contracts = await fetchJson<Record<string, { addresses?: Record<string, string> }> & { tokens: Record<string, string> }>(contractsUrl)
  const tokensMap = await fetchJson<{ tokens: TokenMapEntry[] }>(tokensUrl)
  const ergo = contracts.ergo?.addresses
  if (!ergo?.lock || !contracts.tokens?.MinFeeNFT) throw new Error('contracts file is missing the ergo lock address or MinFeeNFT')
  const triggerAddresses: RosenConfig['triggerAddresses'] = []
  for (const [chain, v] of Object.entries(contracts)) {
    const t = (v as { addresses?: Record<string, string> })?.addresses?.WatcherTriggerEvent
    if (t) triggerAddresses.push({ chain, address: t })
  }
  return {
    version: release.tag_name,
    lockAddress: ergo.lock,
    coldAddress: ergo.cold ?? '',
    minFeeNft: contracts.tokens.MinFeeNFT,
    triggerAddresses,
    tokens: tokensMap.tokens.filter((t) => t.ergo),
  }
}

async function ensureConfig(): Promise<RosenConfig | null> {
  if (!config) {
    try {
      config = await loadConfig()
    } catch (err) {
      console.error('rosen config load failed, retrying later', err)
    }
  }
  return config
}

// ---- Events ----

const insertEventStmt = db.prepare(
  `INSERT OR IGNORE INTO rosen_events (from_chain, source_tx_id, box_id, height, to_chain, from_address, to_address,
     amount, bridge_fee, network_fee, source_token, target_token)
   VALUES (@fromChain, @sourceTxId, @boxId, @height, @toChain, @fromAddress, @toAddress,
     @amount, @bridgeFee, @networkFee, @sourceToken, @targetToken)`,
)
const getCountStmt = db.prepare<{ address: string }, { boxes: number }>('SELECT boxes FROM rosen_trigger_counts WHERE address = @address')
const setCountStmt = db.prepare(
  `INSERT INTO rosen_trigger_counts (address, boxes) VALUES (@address, @boxes)
   ON CONFLICT (address) DO UPDATE SET boxes = @boxes`,
)

interface ExplorerBox {
  boxId: string
  settlementHeight: number
  additionalRegisters: Record<string, { renderedValue?: string }>
}

const insertBoxes = db.transaction((boxes: ExplorerBox[]) => {
  for (const b of boxes) {
    const r5 = b.additionalRegisters.R5?.renderedValue
    const e = r5 ? parseTriggerR5(r5) : null
    if (!e) continue
    insertEventStmt.run({
      ...e,
      boxId: b.boxId,
      height: b.settlementHeight,
      amount: e.amount.toString(),
      bridgeFee: e.bridgeFee.toString(),
      networkFee: e.networkFee.toString(),
    })
  }
})

let lastSyncAt: number | null = null
export function getRosenLastSyncAt(): number | null {
  return lastSyncAt
}

async function syncTriggerAddress(address: string): Promise<void> {
  const url = (offset: number, limit: number) => `${EXPLORER_URL}/api/v1/boxes/byAddress/${address}?offset=${offset}&limit=${limit}`
  const { total } = await fetchJson<{ total: number }>(url(0, 1), 120_000)
  if (total === (getCountStmt.get({ address })?.boxes ?? -1)) return
  // The Explorer's ordering here isn't consistent across addresses, so a
  // changed address is re-read whole; events dedupe on (chain, source tx).
  // The busiest address holds ~2,500 boxes, so that's at most 5 pages.
  for (let offset = 0; offset < total; offset += PAGE) {
    const page = await fetchJson<{ items: ExplorerBox[] }>(url(offset, PAGE), 120_000)
    insertBoxes(page.items)
  }
  setCountStmt.run({ address, boxes: total })
}

async function syncOnce(): Promise<void> {
  const cfg = await ensureConfig()
  const addresses = new Set([...ROSEN_TRIGGER_ADDRESSES, ...(cfg?.triggerAddresses ?? [])].map((t) => t.address))
  for (const address of addresses) {
    try {
      await syncTriggerAddress(address)
    } catch (err) {
      console.error(`rosen trigger sync failed for ${address.slice(0, 16)}…, retrying next cycle`, err)
    }
  }
  lastSyncAt = Date.now()
}

export async function rosenSyncLoop(): Promise<void> {
  let lastConfigAt = 0
  for (;;) {
    if (Date.now() - lastConfigAt > CONFIG_REFRESH_MS) {
      try {
        config = await loadConfig()
        lastConfigAt = Date.now()
      } catch (err) {
        console.error('rosen config refresh failed, keeping the previous one', err)
      }
    }
    try {
      await syncOnce()
    } catch (err) {
      console.error('rosen sync failed', err)
    }
    await new Promise((resolve) => setTimeout(resolve, SYNC_MS))
  }
}

// ---- Valuation ----

interface Priced {
  erg: (ergoTokenId: string, amount: number) => number | null
  ergUsd: number | null
}

function pricing(): Priced {
  const p = getLatestTokenPrices()
  return {
    ergUsd: p?.ergUsd ?? null,
    erg: (id, amount) => {
      if (id === 'erg') return amount
      const price = p?.priceErgByTokenId.get(id)
      return price != null ? amount * price : null
    },
  }
}

// Height → UTC date, from the Network tab's per-day block ranges.
function heightToDate(): (h: number) => string | null {
  const days = getNetworkDays()
  return (h) => {
    let lo = 0
    let hi = days.length - 1
    let found: string | null = null
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (days[mid].first_height <= h) {
        found = days[mid].date
        lo = mid + 1
      } else hi = mid - 1
    }
    return found
  }
}

interface EventRow {
  from_chain: string
  source_tx_id: string
  height: number
  to_chain: string
  from_address: string
  to_address: string
  amount: string
  bridge_fee: string
  network_fee: string
  source_token: string
  target_token: string
}

const allEventsStmt = db.prepare<[], EventRow>(
  `SELECT from_chain, source_tx_id, height, to_chain, from_address, to_address, amount, bridge_fee, network_fee,
          source_token, target_token
   FROM rosen_events ORDER BY height ASC`,
)

interface ValuedEvent {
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

function valueEvents(cfg: RosenConfig): ValuedEvent[] {
  const price = pricing()
  const dateOf = heightToDate()
  return allEventsStmt.all().map((r) => {
    const asset = findAsset(cfg.tokens, r.from_chain, r.source_token)
    const src = asset?.[r.from_chain]
    const decimals = asset ? significantDecimals(asset) : 0
    const amount = asset ? toUnits(BigInt(r.amount), decimals) : 0
    const fees = asset ? toUnits(BigInt(r.bridge_fee) + BigInt(r.network_fee), decimals) : 0
    const ergoId = asset?.ergo?.tokenId
    return {
      date: dateOf(r.height),
      height: r.height,
      fromChain: r.from_chain,
      toChain: r.to_chain,
      asset: asset?.ergo?.name ?? src?.name ?? r.source_token.slice(0, 12),
      amount,
      valueErg: ergoId ? price.erg(ergoId, amount) : null,
      feesErg: ergoId ? price.erg(ergoId, fees) : null,
      fromAddress: r.from_address,
      toAddress: r.to_address,
      sourceTxId: r.source_tx_id,
    }
  })
}

// ---- TVL ----

interface Balance {
  nanoErgs: number
  tokens: { tokenId: string; amount: number }[]
}

const emissionCache = new Map<string, number>()

async function emissionOf(tokenId: string): Promise<number | null> {
  const hit = emissionCache.get(tokenId)
  if (hit != null) return hit
  try {
    const t = await fetchJson<{ emissionAmount: number }>(`${EXPLORER_URL}/api/v1/tokens/${tokenId}`)
    emissionCache.set(tokenId, t.emissionAmount)
    return t.emissionAmount
  } catch {
    return null
  }
}

const getTvl = memoizeWithTtl(
  async () => {
    const cfg = await ensureConfig()
    if (!cfg) throw new Error('no rosen config')
    const held = new Map<string, number>()
    for (const addr of [cfg.lockAddress, cfg.coldAddress].filter(Boolean)) {
      const b = await fetchJson<Balance>(`${EXPLORER_URL}/api/v1/addresses/${addr}/balance/confirmed`, 120_000)
      held.set('erg', (held.get('erg') ?? 0) + b.nanoErgs)
      for (const t of b.tokens) held.set(t.tokenId, (held.get(t.tokenId) ?? 0) + t.amount)
    }
    // Amounts only: valued per request in getRosenMetrics, so a snapshot
    // taken before prices load (right after a restart) isn't cached unvalued.
    const assets: {
      name: string
      ergoTokenId: string
      home: string | null
      kind: 'locked' | 'wrapped'
      amount: number
      chains: string[]
    }[] = []
    for (const t of cfg.tokens) {
      const e = t.ergo
      const raw = held.get(e.tokenId) ?? 0
      let amountRaw: number
      let kind: 'locked' | 'wrapped'
      if (e.residency === 'native') {
        kind = 'locked'
        amountRaw = raw
      } else {
        const emission = await emissionOf(e.tokenId)
        if (emission == null) continue
        kind = 'wrapped'
        amountRaw = Math.max(0, emission - raw)
      }
      const amount = amountRaw / 10 ** e.decimals
      if (amount <= 0) continue
      assets.push({
        name: e.name,
        ergoTokenId: e.tokenId,
        home: homeChain(t),
        kind,
        amount,
        chains: Object.keys(t),
      })
    }
    return { assets, checkedAt: Date.now() }
  },
  10 * 60_000,
  { staleOnError: true },
)

// ---- Summary for the tab ----

export const getRosenMetrics = memoizeWithTtl(async () => {
  const cfg = await ensureConfig()
  if (!cfg) return null
  // Not cached until prices exist: every value here is in ERG.
  if (!getLatestTokenPrices()) throw new Error('prices not loaded yet')
  const events = valueEvents(cfg)
  const price = pricing()
  const rawTvl = await getTvl().catch(() => null)
  const tvl = rawTvl && {
    checkedAt: rawTvl.checkedAt,
    assets: rawTvl.assets
      .map((a) => ({ ...a, valueErg: price.erg(a.ergoTokenId, a.amount) }))
      .sort((a, b) => (b.valueErg ?? -1) - (a.valueErg ?? -1)),
  }
  const tip = (await nodeHeights())?.headersHeight ?? null
  const now = Date.now()

  const dayMap = new Map<string, { date: string; inErg: number; outErg: number; otherErg: number; events: number; feesErg: number }>()
  for (const e of events) {
    if (!e.date) continue
    let d = dayMap.get(e.date)
    if (!d) dayMap.set(e.date, (d = { date: e.date, inErg: 0, outErg: 0, otherErg: 0, events: 0, feesErg: 0 }))
    d.events++
    d.feesErg += e.feesErg ?? 0
    const v = e.valueErg ?? 0
    if (e.toChain === 'ergo') d.inErg += v
    else if (e.fromChain === 'ergo') d.outErg += v
    else d.otherErg += v
  }

  const since = (days: number) => {
    const cutoff = new Date(now - days * DAY_MS).toISOString().slice(0, 10)
    return events.filter((e) => e.date != null && e.date >= cutoff)
  }
  const summarize = (list: ValuedEvent[]) => ({
    events: list.length,
    volumeErg: list.reduce((s, e) => s + (e.valueErg ?? 0), 0),
    inErg: list.filter((e) => e.toChain === 'ergo').reduce((s, e) => s + (e.valueErg ?? 0), 0),
    outErg: list.filter((e) => e.fromChain === 'ergo').reduce((s, e) => s + (e.valueErg ?? 0), 0),
    feesErg: list.reduce((s, e) => s + (e.feesErg ?? 0), 0),
    users: new Set(list.map((e) => e.fromAddress)).size,
  })

  const groupBy = <K extends string>(list: ValuedEvent[], key: (e: ValuedEvent) => K) => {
    const m = new Map<K, { key: K; events: number; volumeErg: number }>()
    for (const e of list) {
      const k = key(e)
      const g = m.get(k) ?? { key: k, events: 0, volumeErg: 0 }
      g.events++
      g.volumeErg += e.valueErg ?? 0
      m.set(k, g)
    }
    return [...m.values()].sort((a, b) => b.volumeErg - a.volumeErg)
  }
  const last30 = since(30)

  return {
    version: cfg.version,
    tvl,
    ergUsd: price.ergUsd,
    allTime: summarize(events),
    // ~720 blocks a day at the 120s target.
    last24h: summarize(events.filter((e) => tip != null && e.height >= tip - 720)),
    last7d: summarize(since(7)),
    last30d: summarize(last30),
    days: [...dayMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
    routes30d: groupBy(last30, (e) => `${e.fromChain}→${e.toChain}`),
    assets30d: groupBy(last30, (e) => e.asset),
    chainsAllTime: groupBy(events, (e) => (e.toChain === 'ergo' ? e.fromChain : e.toChain)),
    recent: events.slice(-25).reverse(),
    firstEventDate: events.find((e) => e.date)?.date ?? null,
    lastSyncAt,
  }
}, 2 * 60_000)

// ---- Bridge form ----

export async function getBridgeConfig() {
  const cfg = await ensureConfig()
  if (!cfg) return null
  const lockErgoTree = addressToErgoTree(cfg.lockAddress)
  if (!lockErgoTree) return null
  return {
    version: cfg.version,
    lockAddress: cfg.lockAddress,
    lockErgoTree,
    minBoxValue: ROSEN_ERGO_MIN_BOX_VALUE.toString(),
    txFee: ROSEN_ERGO_TX_FEE.toString(),
    tokens: cfg.tokens.map((t) => ({
      ergoTokenId: t.ergo.tokenId,
      name: t.ergo.name,
      decimals: t.ergo.decimals,
      targets: Object.keys(t)
        .filter((c) => c !== 'ergo')
        .map((c) => ({ chain: c, name: t[c].name })),
    })),
  }
}

const feeBoxes = new Map<string, { box: MinimumFeeBox; at: number }>()

// The fees a lock from Ergo would pay now, in the token's Ergo units, the
// way the official UI computes them (useTransactionFees.tsx): bridge fee =
// max(minimum bridge fee, amount × feeRatio ÷ feeRatioDivisor).
export async function getBridgeFees(ergoTokenId: string, toChain: string) {
  const cfg = await ensureConfig()
  if (!cfg) throw new Error('Rosen config not loaded yet')
  let entry = feeBoxes.get(ergoTokenId)
  if (!entry || Date.now() - entry.at > 2 * 60_000) {
    const box = new MinimumFeeBox(ergoTokenId, cfg.minFeeNft, new MinimumFeeExplorerNetwork(EXPLORER_URL), decodeRegister)
    if (!(await box.fetchBox())) throw new Error('Fee config box not found')
    entry = { box, at: Date.now() }
    feeBoxes.set(ergoTokenId, entry)
  }
  // The fee config is height-dependent, so this must be the real tip: the
  // node's headersHeight (current even while it syncs blocks), else the
  // Explorer's.
  const height =
    (await nodeHeights())?.headersHeight ||
    (await fetchJson<{ height: number }>(`${EXPLORER_URL}/api/v1/networkState`)).height
  const f = entry.box.getFee('ergo', height, toChain)
  return {
    bridgeFee: f.bridgeFee.toString(),
    networkFee: f.networkFee.toString(),
    feeRatio: f.feeRatio.toString(),
    feeRatioDivisor: f.feeRatioDivisor.toString(),
    height,
  }
}
