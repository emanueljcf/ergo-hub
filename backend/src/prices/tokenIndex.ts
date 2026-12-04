// Every token ever minted (name, supply, decimals) in token_index, for the
// NFT market's "Find NFT": searched locally, by any part of the name,
// instead of through the public Explorer (prefix-only, ~10s a search).
// Walks full blocks from genesis like the activity walker, with its own
// progress, so it covers history the other walkers had already passed.
import { getMetricProgress, recordMintedTokens, type MintedToken } from '../db/chainDaily.js'
import { fullBlocks, headersInRange, nodeHeights, type NodeFullBlock } from '../ergo/nodeBlocks.js'
import { CONFIRMATIONS } from './chainNetwork.js'

const BATCH = 200
const POLL_MS = 2 * 60_000

// A serialized Coll[Byte] register (0e + VLQ length + bytes) as UTF-8 text.
export function collByteText(hex: string | undefined): string | null {
  if (!hex || !hex.startsWith('0e')) return null
  let i = 2
  let len = 0
  let shift = 0
  for (;;) {
    const b = parseInt(hex.slice(i, i + 2), 16)
    if (Number.isNaN(b)) return null
    i += 2
    len |= (b & 0x7f) << shift
    shift += 7
    if (!(b & 0x80)) break
  }
  const body = hex.slice(i, i + len * 2)
  if (body.length !== len * 2) return null
  return Buffer.from(body, 'hex').toString('utf8').replace(/\u0000/g, '').trim()
}

// Tokens minted in these blocks: a token's id is its minting transaction's
// first input box id; EIP-4 puts its name in R4 and decimals (as text) in R6.
export function mintedIn(blocks: NodeFullBlock[]): MintedToken[] {
  const minted: MintedToken[] = []
  for (const block of blocks) {
    for (const tx of block.blockTransactions.transactions) {
      const id = tx.inputs[0]?.boxId
      let emission = 0
      let regs: Record<string, string> | undefined
      for (const o of tx.outputs) {
        for (const a of o.assets ?? []) {
          if (a.tokenId !== id) continue
          emission += a.amount
          regs ??= o.additionalRegisters
        }
      }
      if (id && emission > 0) {
        minted.push({
          tokenId: id,
          name: collByteText(regs?.R4) ?? '',
          emission,
          decimals: Number(collByteText(regs?.R6) ?? 0) || 0,
          height: block.header.height,
        })
      }
    }
  }
  return minted
}

let caughtUp = false
// True once the index covers the chain up to (nearly) the tip.
export const tokenIndexReady = () => caughtUp

async function syncOnce(): Promise<void> {
  const heights = await nodeHeights()
  if (!heights) return
  const target = Math.min(heights.fullHeight, heights.headersHeight - CONFIRMATIONS)
  let done = getMetricProgress('tokens')
  caughtUp = heights.headersHeight - done < 50 && heights.fullHeight >= heights.headersHeight - 20
  while (done < target) {
    const to = Math.min(done + BATCH, target)
    const headers = await headersInRange(done + 1, to)
    if (!headers) return
    const blocks = await fullBlocks(headers)
    if (!blocks) return
    recordMintedTokens(mintedIn(blocks), to)
    done = to
  }
  caughtUp = heights.headersHeight - done < 50 && heights.fullHeight >= heights.headersHeight - 20
}

export async function tokenIndexSyncLoop(): Promise<void> {
  for (;;) {
    try {
      await syncOnce()
    } catch (err) {
      console.error('token index sync failed, retrying next cycle', err)
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
}
