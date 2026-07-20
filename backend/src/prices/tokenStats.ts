import { ExplorerClient } from '../ergo/explorerClient.js'

const explorer = new ExplorerClient()
const TTL_MS = 900_000 // 15min — heavier to compute (paginates box history), doesn't need to be second-fresh

export interface TokenStats {
  circulatingSupply: number
  holders: number
}

// Real Ergo token IDs for our tracked symbols — found via Spectrum's market
// data (the quoteId on each ERG-quoted pair), not guessed.
const TOKEN_IDS: Record<string, string> = {
  SigUSD: '03faf2cb329f2e90d6d23b58d91bbb6c046aa143261cc21f52fbe2824bfcbf04',
  CMT: '0cd8c9f416e5b1ca9f986a7f10a84191dfb85941619e49e53c0dc30ebf83324b',
  PAI: '1fd6e032e8476c4aa54c18c1a308dce83940e8f4a28f576440513ed7326ad489',
  RSN: '8b08cdd5449a9592a9e79711d7d79249d7a03c535d17efaee83e216e80a44c4b',
  EXLE: '007fd64d1ee54d78dd269c8930a38286caa28d3f29d27cadcb796418ab15c283',
}

// We tried emissionAmount from /tokens/{id} first — it's wrong for
// bank-issued tokens like SigUSD (a huge pre-allocated ceiling, not real
// supply; gave a $106B market cap for a token worth roughly $9-10M).
// Summing the amount actually sitting in every currently-unspent box is the
// correct circulating supply, and counting distinct addresses across those
// same boxes gives holders in the same pass. "Holders" here includes
// contract addresses (DEX pools, lending boxes) alongside regular wallets —
// same as most simple token trackers.
//
// Tokens are processed one at a time on purpose: each one already fans out
// several concurrent page requests internally (see
// ExplorerClient.getUnspentHoldersByTokenId), and running 5 tokens' worth
// of that at once — up to ~25 requests in flight — made the public API
// noticeably slower per-request instead of faster overall (measured: one
// token alone ~65s, all 5 "in parallel" ~234s). Sequential per-token beats
// over-parallelizing against someone else's rate limits.
async function computeStats(): Promise<Record<string, TokenStats>> {
  const data: Record<string, TokenStats> = {}

  for (const [symbol, tokenId] of Object.entries(TOKEN_IDS)) {
    try {
      const boxes = await explorer.getUnspentHoldersByTokenId(tokenId)
      if (boxes.length === 0) continue

      const decimals = boxes[0].decimals
      const circulatingSupply = boxes.reduce((sum, b) => sum + b.amount, 0) / 10 ** decimals
      const holders = new Set(boxes.map((b) => b.address)).size

      data[symbol] = { circulatingSupply, holders }
    } catch {
      // leave this symbol out of `data` — route falls back to mock
    }
  }

  return data
}

// This pages through thousands of boxes against a public API with several
// seconds of latency per request — a cold computation can take the better
// part of a minute. Nobody should have to wait that long for a page load,
// so this is stale-while-revalidate: once there's anything cached, callers
// always get an immediate answer, and a stale cache triggers a background
// refresh instead of blocking. Only the very first call after boot (no
// cache yet) has to wait — mitigated by warming it below at import time.
let cache: { data: Record<string, TokenStats>; ts: number } | null = null
let inFlight: Promise<Record<string, TokenStats>> | null = null

// Assignment happens synchronously before the first `await` inside
// computeStats() yields control, so concurrent callers within the same
// tick all see the same in-flight promise instead of each kicking off
// their own duplicate computation.
function startComputing(): Promise<Record<string, TokenStats>> {
  if (!inFlight) {
    inFlight = computeStats().finally(() => {
      inFlight = null
    })
    inFlight.then((data) => {
      cache = { data, ts: Date.now() }
    }).catch(() => {})
  }
  return inFlight
}

export async function getTokenStats(): Promise<Record<string, TokenStats>> {
  // Never block a request on the multi-minute computation — even on a cold
  // start (e.g. right after a dev-server restart wipes the cache), kick it
  // off in the background and return empty; callers fall back to mock
  // values until the first fill lands.
  if (!cache || Date.now() - cache.ts >= TTL_MS) startComputing()
  return cache?.data ?? {}
}

void getTokenStats().catch(() => {})
