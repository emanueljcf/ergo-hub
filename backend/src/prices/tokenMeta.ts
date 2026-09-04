import { ExplorerClient, type TokenRegistrationInfo } from '../ergo/explorerClient.js'
import { getTrackedTokenIds } from '../db/trackedTokens.js'
import { ensureTrackedTokensSelected } from './tokenSelection.js'

const explorer = new ExplorerClient()

export interface TokenMeta {
  name: string | null
  description: string | null
  emissionAmount: number
}

// Registration data (name/description/decimals/declared total supply) is
// set once at mint time and never changes afterward, so this is fetched
// once per tracked token and kept in memory for the process lifetime — no
// polling, no TTL, no staleness to manage.
const cache = new Map<string, TokenMeta>()

export function getTokenMeta(): Record<string, TokenMeta> {
  const data: Record<string, TokenMeta> = {}
  for (const symbol of Object.keys(getTrackedTokenIds())) {
    const meta = cache.get(symbol)
    if (meta) data[symbol] = meta
  }
  return data
}

// Loops forever instead of running once — found via code review: this
// used to be a single pass with no retry, unlike its two siblings
// (bootstrapAllTrackedTokensLoop, backfillTrackedTokensLoop), which both
// already needed this exact fix for the same reason (a token whose fetch
// failed, or one tracked after the single pass completed, stayed missing
// description/totalSupply for the rest of the process's life). Same
// dual-delay shape: short retry while any token still needs fetching, a
// longer idle recheck once everything's caught up (for tokens added later
// by the 30-min tracked-token resync).
const META_RETRY_DELAY_MS = 10 * 60 * 1000
const META_IDLE_RECHECK_DELAY_MS = 30 * 60 * 1000

async function loadAllTokenMetaLoop(): Promise<void> {
  await ensureTrackedTokensSelected()
  for (;;) {
    let anyStillWorking = false

    for (const [symbol, tokenId] of Object.entries(getTrackedTokenIds())) {
      if (cache.has(symbol)) continue
      try {
        const info: TokenRegistrationInfo = await explorer.getTokenInfo(tokenId)
        cache.set(symbol, {
          name: info.name,
          description: info.description,
          emissionAmount: info.emissionAmount / 10 ** info.decimals,
        })
      } catch {
        anyStillWorking = true // best-effort — retried next cycle rather than abandoned
      }
    }

    await new Promise((resolve) =>
      setTimeout(resolve, anyStillWorking ? META_RETRY_DELAY_MS : META_IDLE_RECHECK_DELAY_MS),
    )
  }
}

void loadAllTokenMetaLoop()
