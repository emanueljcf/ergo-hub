import { getAllErgMarkets as getSpectrumMarkets } from './spectrum.js'
import { getLithosMarkets } from '../defi/lithos.js'
import { getCruxMarkets } from '../defi/crux.js'
import { nodeIndexHealthy } from '../ergo/fallbackClient.js'
import { getTrackedTokens } from '../db/trackedTokens.js'
import { marketsFromLedger } from './ledgerPools.js'

// Merges every DEX this project knows how to read into one ERG-quoted
// market list. Spectrum has a public price API (spectrum.ts); Lithos and
// Crux don't, so they're read directly from the chain by template hash
// instead (defi/lithos.ts, defi/crux.ts — ported from ergo-arb-agent's
// on-chain pool reader, see that project's CLAUDE.md). This is the single
// place token discovery (tokenSelection.ts) and the public prices payload
// (routes/prices.ts) both read from, so neither one depends on Spectrum
// alone — the thing that silently capped this project to Spectrum-only
// listings before (e.g. Lithos's own LIT token has no Spectrum pool at
// all, so it never showed up here despite being tracked/read by the
// sibling ergo-arb-agent project for weeks).
export interface ErgMarket {
  tokenId: string
  symbol: string
  priceErg: number
  // Spectrum: real (if unwindowed, see spectrum.ts) cumulative trade
  // volume. Lithos/Crux: the pool's own ERG reserve — a liquidity proxy,
  // not trade volume (see defi/onchainPool.ts) — reused as this field
  // anyway because every consumer here (dedup-by-most-liquid, ranking,
  // the new liquidity gate below) only ever wants "how much does this
  // market's own number suggest we trust it", and both quantities answer
  // that the same way.
  volumeErg: number
  // 'ledger': a Lithos/Crux pool recovered from our own trade ledger while
  // the node can't list pools (prices/ledgerPools.ts).
  source: 'spectrum' | 'lithos' | 'crux' | 'ledger'
}

// A token can show up on 2+ DEXs (e.g. CYPX trades on both Spectrum and
// Lithos — the first real cross-DEX pair ergo-arb-agent's research found).
// Keep the one with the most ERG behind it, same rule Spectrum's own
// per-pair dedup already used before this merge (spectrum.ts) — now
// applied across sources too instead of only within one.
export async function getAllMarkets(): Promise<ErgMarket[]> {
  const [spectrum, lithos, crux] = await Promise.all([
    getSpectrumMarkets()
      .then((ms) => ms.map((m) => ({ ...m, source: 'spectrum' as const })))
      .catch(() => [] as ErgMarket[]),
    getLithosMarkets()
      .then((ms) => ms.map((m) => ({ tokenId: m.tokenId, symbol: m.symbol, priceErg: m.priceErg, volumeErg: m.liquidityErg, source: 'lithos' as const })))
      .catch(() => [] as ErgMarket[]),
    getCruxMarkets()
      .then((ms) => ms.map((m) => ({ tokenId: m.tokenId, symbol: m.symbol, priceErg: m.priceErg, volumeErg: m.liquidityErg, source: 'crux' as const })))
      .catch(() => [] as ErgMarket[]),
  ])

  const byToken = new Map<string, ErgMarket>()
  for (const m of [...spectrum, ...lithos, ...crux]) {
    const existing = byToken.get(m.tokenId)
    if (!existing || m.volumeErg > existing.volumeErg) byToken.set(m.tokenId, m)
  }

  // Node resyncing: Lithos/Crux pools can't be listed, so tracked tokens
  // left without any market get their pool from their latest trade.
  if (!(await nodeIndexHealthy())) {
    const missing = getTrackedTokens().filter((t) => !byToken.has(t.tokenId))
    for (const m of await marketsFromLedger(missing).catch(() => [])) {
      byToken.set(m.tokenId, { tokenId: m.tokenId, symbol: m.symbol, priceErg: m.priceErg, volumeErg: m.liquidityErg, source: 'ledger' })
    }
  }

  return Array.from(byToken.values()).sort((a, b) => b.volumeErg - a.volumeErg)
}

// DEXs whose `volumeErg` above is a real pool reserve, not trade volume —
// mirrors ergo-arb-agent's registry.RESERVE_BACKED_DEXES. Not consumed yet
// in this repo (no slippage/TVL model for these sources here), but kept
// alongside the data it describes so whoever builds that next doesn't have
// to re-derive which sources this applies to.
export const RESERVE_BACKED_SOURCES = new Set<ErgMarket['source']>(['lithos', 'crux', 'ledger'])
