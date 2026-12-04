import { NodeClient } from '../ergo/nodeClient.js'
import { nodeIndexHealthy } from '../ergo/fallbackClient.js'

const NANOERG_PER_ERG = 1_000_000_000

export interface OnchainMarket {
  tokenId: string
  symbol: string
  priceErg: number
  // The pool's own ERG reserve, not a trade-volume figure — see the module
  // docstring below. Used as a liquidity proxy (ranking, dedup, the
  // MIN_ERG_LIQUIDITY gate), the same role Spectrum's own volumeErg field
  // plays elsewhere despite being a different real-world quantity.
  liquidityErg: number
}

// Generic reader for a simple "ERG/token" AMM pool box, identified by
// template hash (the contract's "shape" — every pool of one DEX's design
// shares it, whatever pair it trades) rather than a public price API.
// Ported from ergo-arb-agent's ergo_agent/defi/onchain_pool.py, which
// confirmed this layout live against 3 real implementations (Spectrum V2,
// Crux full-range, Lithos) on 2026-11-30 — see that project's CLAUDE.md for
// the investigation. This is what makes it possible to track DEXs with no
// public API at all (Crux, Lithos): their template hashes are published
// and kept current by ErgoDEX (github.com/ergodex/contracts/contracts.json)
// purely so non-ErgoDEX code can recognize their pool boxes.
//
// Box shape (confirmed live against real boxes from all 3 DEXs above):
//   box.value       = ERG reserve, in nanoERG
//   box.assets[0]   = the pool's identity NFT (amount === 1, always)
//   box.assets[1,2] = the traded token's reserve + the pool's own internal
//                      LP/share token — order varies by DEX (Spectrum/Crux:
//                      [LP token (~9.2e18), traded token]; Lithos: [traded
//                      token, LP/share token (~1e15)]), so this never
//                      assumes a fixed order: whichever of the two has the
//                      much larger amount is the internal LP token, the
//                      other is the traded reserve. A heuristic confirmed
//                      against 3 real samples, not a documented guarantee
//                      from each DEX — revisit if a pool ever shows up with
//                      comparably-sized reserves on both sides.
//
// Price is pure AMM math (ERG reserve / token reserve) — no registers, no
// ErgoTree parsing, unlike the oracle pool's R4 (see tokenMeta.ts/sigma
// decoding elsewhere in the Ergo projects on this machine).
const node = new NodeClient()

export async function readErgTokenPools(templateHash: string): Promise<OnchainMarket[]> {
  // Only the local node can list boxes by template (the public Explorer's
  // equivalent returns nothing for these pools). While its index lags the
  // chain (e.g. a resync) it would answer "no pools" without any error, so
  // fail instead: callers keep their last good answer (staleOnError).
  if (!(await nodeIndexHealthy())) throw new Error('node index not caught up; pools by template unavailable')
  const boxes = await node.getUnspentBoxesByTemplateHash(templateHash)
  const markets: OnchainMarket[] = []

  for (const box of boxes) {
    const assets = box.assets ?? []
    if (assets.length !== 3) continue // expect NFT + exactly 2 reserves

    const [nft, a, b] = assets
    if (nft.amount !== 1) continue

    const traded = a.amount >= b.amount ? b : a

    const ergReserveRaw = box.value ?? 0
    const tokenId = traded.tokenId
    const tokenReserveRaw = traded.amount ?? 0
    if (!tokenId || ergReserveRaw <= 0 || tokenReserveRaw <= 0) continue

    let info
    try {
      info = await node.getTokenInfo(tokenId)
    } catch {
      continue // token metadata unreachable — skip rather than guess a symbol
    }

    const ergReserve = ergReserveRaw / NANOERG_PER_ERG
    const tokenReserve = tokenReserveRaw / 10 ** (info.decimals ?? 0)
    if (ergReserve <= 0 || tokenReserve <= 0) continue

    markets.push({
      tokenId,
      symbol: (info.name || tokenId.slice(0, 8)).trim(),
      priceErg: ergReserve / tokenReserve,
      liquidityErg: ergReserve,
    })
  }

  return markets
}
