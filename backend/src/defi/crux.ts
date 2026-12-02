import { memoizeWithTtl } from '../util/memoize.js'
import { readErgTokenPools, type OnchainMarket } from './onchainPool.js'

// Crux (github.com/cruxfinance — same team as CruxFinance, the analytics
// tracker referenced elsewhere in this repo as a UX reference) has its own
// constant-product "full range" pools, genuinely distinct from Spectrum's.
// No public price API — read directly from the chain by template hash,
// confirmed in github.com/ergodex/contracts/contracts.json ("Full range
// pool (Crux), ERG/token", status "live", 2026-11-16) and validated live by
// ergo-arb-agent on 2026-11-30 — see that project's CLAUDE.md.
const FULL_RANGE_ERG_TOKEN_TEMPLATE_HASH = '26d184882ab88fce4b4b2149a75e9aef6bd5a515c89e7d76e6f29c1dbbca5632'

const TTL_MS = 60_000

export const getCruxMarkets: () => Promise<OnchainMarket[]> = memoizeWithTtl(
  () => readErgTokenPools(FULL_RANGE_ERG_TOKEN_TEMPLATE_HASH),
  TTL_MS,
  { staleOnError: true },
)
