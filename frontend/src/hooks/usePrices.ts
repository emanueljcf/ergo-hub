import { useEffect, useSyncExternalStore } from 'react'
import { fetchJson } from '../lib/api.ts'
import { useRefreshKey } from '../lib/refresh.tsx'
import type { FxRates } from '../lib/tokens.ts'

export interface HolderEntry {
  address: string
  amount: number
  label: string | null
  // Only a P2PK holder's amount is part of circulatingSupply — a
  // contract's % of supply is meaningless (can read well over 100%) and
  // shouldn't be computed/shown. See backend's tokenStats.ts for why.
  isP2PK: boolean
}

// Real % change computed from actual trade prices in our own ledger (see
// backend db/trades.ts) — null means no trade far enough back exists yet,
// not zero.
export interface PeriodChanges {
  h1: number | null
  h24: number | null
  d7: number | null
  m1: number | null
}

export interface TokenPrice {
  // The reliable join key — the response's own top-level key is a display
  // symbol, and ticker symbols aren't unique on a permissionless DEX (a
  // hand-picked "friendly" symbol can also just differ from Spectrum's raw
  // ticker, e.g. our "CMT" vs Spectrum's "COMET" — a real bug this field
  // fixed: stats were being looked up by the wrong key for exactly that
  // token). Always match a token across `tokens`/`list` by tokenId.
  tokenId: string
  priceErg: number
  priceUsd: number | null
  // Cumulative, unwindowed — NOT 24h (Spectrum's field has no time window;
  // confirmed by testing). Kept for reference/sorting, but label it "Total
  // Volume" wherever it's shown, never "24h".
  volumeErgTotal: number
  volumeUsdTotal: number | null
  // Genuinely time-windowed, built from our own real trade ledger — only
  // non-null for our tracked tokens (see backend db/trackedTokens.ts).
  volume24hErg: number | null
  volume24hUsd: number | null
  marketCapUsd: number | null
  // Same figure, ERG-denominated — needed so the site's ERG/fiat toggle
  // actually changes what Market Cap shows instead of always rendering
  // the USD figure regardless of which currency is selected.
  marketCapErg: number | null
  holders: number | null
  circulatingSupply: number | null
  topHolders: HolderEntry[]
  periods: PeriodChanges | null
  // Real on-chain EIP-004 registration data — set once at mint, never
  // changes afterward. null until the token registration box has been
  // fetched (see backend prices/tokenMeta.ts), or if it never registered
  // a description.
  description: string | null
  totalSupply: number | null
  // Real lifetime trade count from our own ledger — powers the "50+
  // Trades" filter tab. A count of real trades, not a volume threshold:
  // a spam/rug token can still show real ERG volume from a handful of
  // large trades.
  tradeCount: number
}

export interface MarketListEntry {
  tokenId: string
  symbol: string
  priceErg: number
  priceUsd: number | null
  // Cumulative, unwindowed — see TokenPrice.volumeErgTotal above.
  volumeErgTotal: number
  volumeUsdTotal: number | null
}

export interface ErgMarketData {
  circulatingSupply: number
  totalSupply: number
  marketCapUsd: number
  // Real 24h volume summed across the centralized exchanges CoinGecko
  // tracks for ERG (our own Spectrum/DEX volume excluded — that's
  // dexVolumeUsd24h below, from our own trade ledger). null means
  // CoinGecko returned no ticker data at all, not a real zero.
  cexVolumeUsd24h: number | null
  // How many exchange/pair rows the sum above came from — real
  // transparency about coverage, not a claim of completeness.
  cexTickerCount: number
  // Real % price change from CoinGecko's own market data — ERG isn't one
  // of our own tracked tokens (it's what everything else is priced in,
  // not traded "against itself"), so this doesn't come from our trade
  // ledger like TokenPrice.periods does. null only if that specific
  // field was missing from CoinGecko's response.
  periods: { h1: number | null; h24: number | null; d7: number | null; m1: number | null; y1: number | null }
}

export interface NodeStats {
  mempoolTxs: number | null
  networkHashrateHs: number
}

export interface PricesResponse {
  ergUsd: number | null
  fxPerUsd: FxRates | null
  tokens: Record<string, TokenPrice>
  list: MarketListEntry[]
  dexVolumeUsdTotal: number | null
  dexVolumeUsd24h: number | null
  tvlUsd: number | null
  ergMarketData: ErgMarketData | null
  nodeStats: NodeStats | null
  // Real Rosen Bridge assets — RSN itself plus every token actually
  // wrapped into Ergo by the bridge (rsADA, rsBTC, rsFIRO, rsHOSKY, …),
  // sourced from rosen-bridge/contract's own token registry, not a "rs"
  // ticker-prefix guess. Powers Home.tsx's "rsAssets" filter tab.
  rosenAssetTokenIds: string[]
}

// `loading` distinguishes "first fetch still in flight" from "fetch
// settled and there's genuinely nothing" — the backend now answers this
// route in ~10-30ms (see routes/prices.ts's background-refresh loop), but
// a request/render round trip is never exactly 0ms. Without this,
// Home.tsx couldn't tell those two states apart and fell back to
// rendering its static 5-token placeholder list during that brief window
// on every single page load — a real, reported bug (looked like "only 5
// tokens, then a few seconds later the real ~180" even after the backend
// fix made the actual wait imperceptible).
//
// One shared store, not one fetch per caller: ~8 components on a page call
// usePrices(), and each used to fetch the whole /api/prices payload itself
// — once, on mount, and never again, so a tab left open showed prices
// frozen at load time. Now: one request shared by every subscriber,
// refreshed every POLL_MS while anything is subscribed (the backend
// rebuilds the snapshot every 15s; see routes/prices.ts).
const POLL_MS = 30_000

let shared: { data: PricesResponse | null; loading: boolean } = { data: null, loading: true }
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | null = null
let inFlight = false

function emit(next: typeof shared) {
  shared = next
  for (const l of listeners) l()
}

function load() {
  if (inFlight) return
  inFlight = true
  fetchJson<PricesResponse>('/api/prices')
    .then((data) => emit({ data, loading: false }))
    // Keep the last good snapshot on a failed refresh.
    .catch(() => shared.loading && emit({ ...shared, loading: false }))
    .finally(() => (inFlight = false))
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (listeners.size === 1) {
    load()
    timer = setInterval(load, POLL_MS)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && timer) {
      clearInterval(timer)
      timer = null
    }
  }
}

export function usePrices(): { data: PricesResponse | null; loading: boolean } {
  // A page's refresh button (lib/refresh.tsx): fetch again now. Outside a
  // page (header, footer) the key never changes.
  const key = useRefreshKey()
  useEffect(() => {
    if (key > 0) load()
  }, [key])
  return useSyncExternalStore(subscribe, () => shared)
}
