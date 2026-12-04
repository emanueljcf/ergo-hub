import type { FastifyInstance } from 'fastify'
import { ExplorerClient, type AddressTxSummary } from '../ergo/explorerClient.js'
import { fallbackErgoClient } from '../ergo/fallbackClient.js'
import { getErgPriceUsd } from '../prices/coingecko.js'
import { getAddressLabel } from '../ergo/labels.js'
import { getTradesByWallet, type WalletTrade } from '../db/trades.js'
import { getNftActivity, type NftTrade } from '../nft/activity.js'

const explorer = new ExplorerClient()
const NANOERG_PER_ERG = 1_000_000_000

interface AggregatedToken {
  tokenId: string
  name: string
  rawAmount: number
  decimals: number
}

// Base58 alphabet only — also keeps the value from smuggling path segments
// into the Explorer URLs it's interpolated into. Upper bound covers long
// P2S contract addresses.
const ADDRESS_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{30,3500}$/
// Each address costs upstream Explorer requests, so an unbounded list is an
// amplification vector against a shared public API. High enough for a
// heavily-used wallet (the frontend sends every used address).
const MAX_ADDRESSES = 100

function parseAddresses(raw: string): string[] | null {
  const list = [...new Set(raw.split(',').map((a) => a.trim()).filter(Boolean))]
  if (list.length === 0 || list.length > MAX_ADDRESSES) return null
  return list.every((a) => ADDRESS_PATTERN.test(a)) ? list : null
}

// The wallet's NFT activity reads up to 100 transactions per address from
// the Explorer: kept 2 minutes per address set.
const nftActivityCache = new Map<string, { at: number; result: Promise<NftTrade[]> }>()
function nftActivityCached(addresses: string[]): Promise<NftTrade[]> {
  const key = [...addresses].sort().join(',')
  const hit = nftActivityCache.get(key)
  if (hit && Date.now() - hit.at < 120_000) return hit.result
  if (nftActivityCache.size > 200) nftActivityCache.clear()
  const result = getNftActivity(addresses).catch(() => [] as NftTrade[])
  nftActivityCache.set(key, { at: Date.now(), result })
  return result
}

export async function portfolioRoutes(app: FastifyInstance) {
  // :addresses accepts one address or several, comma-separated, so a whole
  // wallet (primary + secondary addresses) can be aggregated in one call.
  app.get<{ Params: { addresses: string } }>('/:addresses', async (req, reply) => {
    const addressList = parseAddresses(req.params.addresses)
    if (!addressList) return reply.code(400).send({ error: 'invalid address list' })

    const [balances, ergPriceUsd, oldestTxPerAddress] = await Promise.all([
      Promise.all(addressList.map((addr) => explorer.getAddressBalance(addr))),
      getErgPriceUsd().catch(() => null),
      // "Wallet age" — the earliest of all these addresses' own oldest
      // transaction. Best-effort per address: one address's history
      // failing to load (see fallbackClient.ts's getOldestAddressTx
      // comment on why that's not rare for a busy address) shouldn't
      // blank out the whole field if another address answers fine.
      Promise.all(addressList.map((addr) => fallbackErgoClient.getOldestAddressTx(addr).catch(() => null))),
    ])

    const walletSince = oldestTxPerAddress.reduce<number | null>((earliest, tx) => {
      if (!tx) return earliest
      return earliest == null || tx.timestamp < earliest ? tx.timestamp : earliest
    }, null)

    const nanoErgs = balances.reduce((sum, b) => sum + b.nanoErgs, 0)
    const ergAmount = nanoErgs / NANOERG_PER_ERG
    const ergValueUsd = ergPriceUsd != null ? ergAmount * ergPriceUsd : null

    const merged = new Map<string, AggregatedToken>()
    for (const balance of balances) {
      for (const t of balance.tokens ?? []) {
        const existing = merged.get(t.tokenId)
        if (existing) {
          existing.rawAmount += t.amount
        } else {
          merged.set(t.tokenId, {
            tokenId: t.tokenId,
            name: t.name ?? 'Unknown Token',
            rawAmount: t.amount,
            decimals: t.decimals,
          })
        }
      }
    }

    const tokens = Array.from(merged.values()).map((t) => ({
      tokenId: t.tokenId,
      name: t.name,
      amount: t.rawAmount / 10 ** t.decimals,
      decimals: t.decimals,
      // Heuristic: EIP-004 NFTs are minted with 0 decimals and a supply of 1.
      // decimals === 0 alone isn't enough — plenty of fungible meme tokens
      // use 0 decimals too. Reading the issuance box registers (R7-R9) would
      // be the precise way to do this but isn't wired up yet.
      isNft: t.decimals === 0 && t.rawAmount === 1,
    }))

    return {
      addresses: addressList,
      // Only meaningful for the single-address case (the hidden
      // per-address wallet view) — a multi-address portfolio has no one
      // address to label.
      addressLabel: addressList.length === 1 ? getAddressLabel(addressList[0]) : null,
      ergAmount,
      ergPriceUsd,
      ergValueUsd,
      totalValueUsd: ergValueUsd,
      walletSince,
      tokens: tokens.filter((t) => !t.isNft),
      nfts: tokens.filter((t) => t.isNft),
    }
  })

  app.get<{ Params: { addresses: string } }>('/:addresses/transactions', async (req, reply) => {
    const addressList = parseAddresses(req.params.addresses)
    if (!addressList) return reply.code(400).send({ error: 'invalid address list' })

    const perAddress = await Promise.all(
      addressList.map((addr) => explorer.getAddressTransactions(addr, 15).catch(() => [] as AddressTxSummary[])),
    )

    const merged = new Map<string, AddressTxSummary>()
    for (const txs of perAddress) for (const tx of txs) merged.set(tx.id, tx)

    // Real swap detail (what/how much/which token) for any of these
    // addresses' trades — same ledger TokenDetail's own trade feed reads,
    // so a wallet's history gets "0.05 ERG -> LIT" detail instead of a
    // bare txId. Also inserted into `merged` if Explorer's own (generic,
    // unfiltered) recent-transactions list didn't happen to include it —
    // same bug class just fixed for TokenDetail (swaps.ts, 2026-12-02): a
    // wallet with enough non-swap activity could otherwise crowd its own
    // real trades out of a plain top-15-by-recency list.
    const tradesByTxId = new Map<string, WalletTrade>()
    for (const addr of addressList) for (const t of getTradesByWallet(addr, 15)) tradesByTxId.set(t.txId, t)
    for (const [txId, trade] of tradesByTxId) {
      if (!merged.has(txId)) merged.set(txId, { id: txId, timestamp: trade.timestamp, numConfirmations: 1 })
    }

    // NFT market trades and mints (nft/activity.ts), same idea: they
    // carry their own detail and get in even if the plain list missed them.
    const nftByTxId = new Map<string, NftTrade>()
    for (const t of await nftActivityCached(addressList)) {
      if (!nftByTxId.has(t.txId)) nftByTxId.set(t.txId, t)
      if (!merged.has(t.txId)) merged.set(t.txId, { id: t.txId, timestamp: t.timestamp, numConfirmations: 1 })
    }

    const transactions = Array.from(merged.values())
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, 20)
      .map((tx) => ({ ...tx, trade: tradesByTxId.get(tx.id) ?? null, nft: nftByTxId.get(tx.id) ?? null }))

    return { transactions }
  })
}
