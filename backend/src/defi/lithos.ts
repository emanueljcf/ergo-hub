import { memoizeWithTtl } from '../util/memoize.js'
import { readErgTokenPools, type OnchainMarket } from './onchainPool.js'

// Lithos (github.com/Lithos-Protocol/Lithos-Client) — an Ergo DEX with its
// own pools, no public price API. Read directly from the chain by template
// hash instead, confirmed in github.com/ergodex/contracts/contracts.json
// ("Lithos pool, ERG/token", status "live", 2026-11-16) and validated live
// against real Lithos pool boxes by ergo-arb-agent on 2026-11-30 — see that
// project's CLAUDE.md for the investigation this was ported from.
const ERG_TOKEN_TEMPLATE_HASH = '76fb608217788427bc0ee0c4f7319982b618d98857ba5c1c8753b2c12ee4c139'

// On-chain state changes slowly compared to Spectrum's own API poll (a new
// trade needs a confirmed block); a short TTL just avoids re-reading every
// pool box (+ a token-info lookup each) on every tokenSelection/prices
// refresh tick.
const TTL_MS = 60_000

export const getLithosMarkets: () => Promise<OnchainMarket[]> = memoizeWithTtl(
  () => readErgTokenPools(ERG_TOKEN_TEMPLATE_HASH),
  TTL_MS,
  { staleOnError: true },
)
