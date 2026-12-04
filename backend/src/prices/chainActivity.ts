// Daily on-chain activity for Chain Metrics' Activity tab: transactions,
// fees paid and active addresses per day. Needs full blocks, so it can
// only go as far as the node's own fullHeight. While the node is still
// syncing, the history fills in behind it.
import { dayKey, getMetricProgress, recordActivityDay, recordBankTxs, type ActivityDay } from '../db/chainDaily.js'
import { fullBlocks, headersInRange, nodeHeights } from '../ergo/nodeBlocks.js'
import { CONFIRMATIONS } from './chainNetwork.js'

const BATCH = 200
const POLL_MS = 2 * 60_000

// The miner-fee contract: every transaction pays its fee into an output
// with exactly this ErgoTree. Confirmed against chain data (0.001 ERG fee
// outputs at heights 185,000–185,400).
const FEE_ERGO_TREE =
  '1005040004000e36100204a00b08cd0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798ea02d192a39a8cc7a701730073011001020402d19683030193a38cc7b2a57300000193c2b2a57301007473027303830108cdeeac93b1a57304'

// "SUSD Bank V2 NFT", held by the SigmaUSD bank box. Confirmed on the bank
// transaction 88cdc45e… (2021-05-10). See sigmausd_bank_txs in database.ts.
const SIGMAUSD_BANK_NFT = '7d672d1def471720ca5782fd6473e47e796d9ac0c138d9911346f118b2f6d9d9'

// A P2PK ErgoTree: one fixed shape, so a wallet address is recognizable
// without decoding it (same rule as prices/ergHolders.ts).
const P2PK_RE = /^0008cd[0-9a-f]{66}$/i

interface DayInProgress extends ActivityDay {
  addresses: Set<string>
}

let lastCheckedAt: number | null = null
export function getChainActivityLastCheckedAt(): number | null {
  return lastCheckedAt
}

// In memory only. A day's row is written when the first block of the next
// day arrives; until then (and after a restart, which resumes from the
// start of this day) it lives here.
let current: DayInProgress | null = null
let cursor: number | null = null

function newDay(date: string, height: number): DayInProgress {
  return { date, firstHeight: height, lastHeight: height, blocks: 0, txs: 0, feesNano: 0, activeAddresses: 0, addresses: new Set() }
}

async function syncOnce(): Promise<void> {
  const heights = await nodeHeights()
  if (!heights) return
  lastCheckedAt = Date.now()
  const target = Math.min(heights.fullHeight, heights.headersHeight - CONFIRMATIONS)
  if (cursor == null) cursor = getMetricProgress('activity')

  while (cursor < target) {
    const to = Math.min(cursor + BATCH, target)
    const headers = await headersInRange(cursor + 1, to)
    if (!headers) return
    const blocks = await fullBlocks(headers)
    if (!blocks) return

    // SigmaUSD bank transactions: each one outputs the new bank box, which
    // carries the bank NFT. Idempotent, so recorded per batch.
    const bankTxs: string[] = []
    for (const block of blocks) {
      for (const tx of block.blockTransactions.transactions) {
        if (tx.outputs.some((o) => o.assets?.some((a) => a.tokenId === SIGMAUSD_BANK_NFT))) bankTxs.push(tx.id)
      }
    }
    if (bankTxs.length) recordBankTxs(bankTxs)

    for (const block of blocks) {
      const { height, timestamp } = block.header
      const date = dayKey(timestamp)
      if (current && current.date !== date) {
        const { addresses, ...day } = current
        recordActivityDay({ ...day, activeAddresses: addresses.size })
        current = null
      }
      current ??= newDay(date, height)
      current.lastHeight = height
      current.blocks++
      for (const tx of block.blockTransactions.transactions) {
        current.txs++
        for (const out of tx.outputs) {
          if (out.ergoTree === FEE_ERGO_TREE) current.feesNano += out.value
          else if (P2PK_RE.test(out.ergoTree)) current.addresses.add(out.ergoTree)
        }
      }
    }
    cursor = to
  }
}

export async function chainActivitySyncLoop(): Promise<void> {
  for (;;) {
    try {
      await syncOnce()
    } catch (err) {
      // Start over from the last completed day, so the partial day in
      // memory is rebuilt from its first block instead of left half-counted.
      current = null
      cursor = null
      console.error('chain activity sync failed, retrying next cycle', err)
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
}
