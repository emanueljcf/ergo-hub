// SigmaUSD: the bank behind SigUSD (stablecoin) and SigRSV (reserve coin),
// for Chain Metrics' SigmaUSD tab.
//
// Now: read straight from the bank box (ERG reserves; R4 = SigUSD in
// circulation, in cents; R5 = SigRSV in circulation) and the ERG/USD
// oracle pool box (R4 = nanoERG per USD), then the bank contract's own
// formulas.
//
// History: rebuilt from our swap ledger's bank trades (sigmausd_bank_txs).
// Every bank transaction is a mint or redeem, so running totals of ERG and
// tokens in/out are the bank's own balances. Checked on 2026-12-04 against
// the live bank box: SigRSV in circulation matched exactly (5,567,340,988),
// SigUSD within 0.03%, reserves within 0.1%.
import { db } from '../db/database.js'
import { EXPLORER_URL } from '../ergo/explorerClient.js'
import { memoizeWithTtl } from '../util/memoize.js'

const BANK_NFT = '7d672d1def471720ca5782fd6473e47e796d9ac0c138d9911346f118b2f6d9d9'
const ORACLE_NFT = '011d3364de07e5a26f0c4eef0852cddb387039a921b7154ef3cab22c6eda887f'
const SIGUSD_ID = '03faf2cb329f2e90d6d23b58d91bbb6c046aa143261cc21f52fbe2824bfcbf04'
const SIGRSV_ID = '003bd19d0187117f130b62e1bcab0939929ff5c7709f843c5c4dd158949285d0'

// Bank contract rules (SigmaUSD v0.4).
const MIN_RESERVE_RATIO = 400 // % — below: no SigUSD minting, no SigRSV redeeming
const MAX_RESERVE_RATIO = 800 // % — above: no SigRSV minting
const SIGRSV_DEFAULT_PRICE_NANO = 1_000_000 // 0.001 ERG when there's no equity

interface Box {
  value: number
  settlementHeight: number
  additionalRegisters: Record<string, { renderedValue?: string }>
}

async function unspentBoxByToken(tokenId: string): Promise<Box> {
  let lastErr: unknown
  // The public Explorer often answers 503 while busy: retry with a pause.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 2000 * attempt))
    try {
      const res = await fetch(`${EXPLORER_URL}/api/v1/boxes/unspent/byTokenId/${tokenId}`, { signal: AbortSignal.timeout(60_000) })
      if (!res.ok) throw new Error(`Explorer ${res.status}`)
      const data = (await res.json()) as { items: Box[] }
      if (!data.items.length) throw new Error(`no unspent box holds ${tokenId}`)
      return data.items[0]
    } catch (err) {
      lastErr = err
    }
  }
  throw lastErr
}

const reg = (box: Box, r: string) => Number(box.additionalRegisters[r]?.renderedValue)

export interface BankState {
  reservesErg: number
  sigusdCirculating: number
  sigrsvCirculating: number
  ergUsd: number
  sigusdPriceErg: number
  sigrsvPriceErg: number
  liabilitiesErg: number
  equityErg: number
  reserveRatioPct: number | null
  canMintSigUsd: boolean
  canRedeemSigRsv: boolean
  canMintSigRsv: boolean
  height: number
}

// Pure, for tests: the bank contract's arithmetic.
export function bankState(reservesNano: number, circUsdCents: number, circRsv: number, nanoErgPerUsd: number): Omit<BankState, 'height'> {
  const nanoPerCent = nanoErgPerUsd / 100
  const owed = circUsdCents * nanoPerCent
  const liabilities = Math.min(owed, reservesNano)
  const equity = reservesNano - liabilities
  const reserveRatioPct = owed > 0 ? (reservesNano / owed) * 100 : null
  const rsvPriceNano = circRsv === 0 || equity <= 0 ? SIGRSV_DEFAULT_PRICE_NANO : equity / circRsv
  return {
    reservesErg: reservesNano / 1e9,
    sigusdCirculating: circUsdCents / 100,
    sigrsvCirculating: circRsv,
    ergUsd: 1e9 / nanoErgPerUsd,
    sigusdPriceErg: (nanoPerCent * 100) / 1e9,
    sigrsvPriceErg: rsvPriceNano / 1e9,
    liabilitiesErg: liabilities / 1e9,
    equityErg: equity / 1e9,
    reserveRatioPct,
    canMintSigUsd: reserveRatioPct == null || reserveRatioPct >= MIN_RESERVE_RATIO,
    canRedeemSigRsv: reserveRatioPct == null || reserveRatioPct >= MIN_RESERVE_RATIO,
    canMintSigRsv: reserveRatioPct == null || reserveRatioPct <= MAX_RESERVE_RATIO,
  }
}

const getBankState = memoizeWithTtl(
  async (): Promise<BankState> => {
    const [bank, oracle] = await Promise.all([unspentBoxByToken(BANK_NFT), unspentBoxByToken(ORACLE_NFT)])
    return { ...bankState(bank.value, reg(bank, 'R4'), reg(bank, 'R5'), reg(oracle, 'R4')), height: bank.settlementHeight }
  },
  2 * 60_000,
  { staleOnError: true },
)

const bankTradesStmt = db.prepare<
  [],
  { date: string; token_id: string; type: string; erg: number; tokens: number; n: number }
>(
  `SELECT date(t.timestamp / 1000, 'unixepoch') AS date, t.token_id, t.type,
          SUM(t.amount_erg) AS erg, SUM(t.amount_token) AS tokens, COUNT(*) AS n
   FROM trades t WHERE t.tx_id IN (SELECT tx_id FROM sigmausd_bank_txs)
   GROUP BY date, t.token_id, t.type ORDER BY date`,
)

const bankSinceStmt = db.prepare<{ since: number }, { token_id: string; type: string; erg: number; tokens: number; n: number }>(
  `SELECT token_id, type, SUM(amount_erg) AS erg, SUM(amount_token) AS tokens, COUNT(*) AS n
   FROM trades WHERE timestamp >= @since AND tx_id IN (SELECT tx_id FROM sigmausd_bank_txs)
   GROUP BY token_id, type`,
)

export interface BankDay {
  date: string
  reservesErg: number
  sigusdCirculating: number
  sigrsvCirculating: number
  // Approximate: from that day's average SigUSD mint/redeem price, carried
  // forward on days without one. That price includes the bank's fee, so
  // this runs ~2% off the contract's own figure.
  reserveRatioPct: number | null
  sigusdMinted: number
  sigusdRedeemed: number
  sigrsvMinted: number
  sigrsvRedeemed: number
  ergIn: number
  ergOut: number
  txs: number
}

interface Flows {
  sigusdMinted: number
  sigusdRedeemed: number
  sigrsvMinted: number
  sigrsvRedeemed: number
  ergIn: number
  ergOut: number
  txs: number
}

const emptyFlows = (): Flows => ({ sigusdMinted: 0, sigusdRedeemed: 0, sigrsvMinted: 0, sigrsvRedeemed: 0, ergIn: 0, ergOut: 0, txs: 0 })

// A ledger "buy" is the user receiving the token: a mint, paid in ERG into
// the bank. A "sell" is a redeem, ERG out of the bank.
function addFlow(f: Flows, tokenId: string, type: string, erg: number, tokens: number, n: number): void {
  const mint = type === 'buy'
  if (tokenId === SIGUSD_ID) mint ? (f.sigusdMinted += tokens) : (f.sigusdRedeemed += tokens)
  else if (tokenId === SIGRSV_ID) mint ? (f.sigrsvMinted += tokens) : (f.sigrsvRedeemed += tokens)
  else return
  mint ? (f.ergIn += erg) : (f.ergOut += erg)
  f.txs += n
}

const getBankHistory = memoizeWithTtl(async () => {
  const byDate = new Map<string, Flows & { usdPrice: number | null }>()
  for (const r of bankTradesStmt.all()) {
    let d = byDate.get(r.date)
    if (!d) byDate.set(r.date, (d = { ...emptyFlows(), usdPrice: null }))
    addFlow(d, r.token_id, r.type, r.erg, r.tokens, r.n)
    if (r.token_id === SIGUSD_ID && r.tokens > 0) {
      // Average of mint and redeem prices that day sits close to the oracle rate.
      d.usdPrice = d.usdPrice == null ? r.erg / r.tokens : (d.usdPrice + r.erg / r.tokens) / 2
    }
  }
  const days: BankDay[] = []
  let reserves = 0
  let usd = 0
  let rsv = 0
  let lastUsdPrice: number | null = null
  for (const [date, f] of byDate) {
    reserves += f.ergIn - f.ergOut
    usd += f.sigusdMinted - f.sigusdRedeemed
    rsv += f.sigrsvMinted - f.sigrsvRedeemed
    if (f.usdPrice != null) lastUsdPrice = f.usdPrice
    // Left blank while hardly any SigUSD exists: in the bank's first days
    // the ratio ran into the hundreds of thousands of percent.
    const owed = lastUsdPrice != null && usd >= 1_000 ? usd * lastUsdPrice : 0
    const { usdPrice: _, ...flows } = f
    days.push({
      date,
      reservesErg: reserves,
      sigusdCirculating: usd,
      sigrsvCirculating: rsv,
      reserveRatioPct: owed > 0 ? (reserves / owed) * 100 : null,
      ...flows,
    })
  }
  return days
}, 5 * 60_000)

function flowsSince(since: number): Flows {
  const f = emptyFlows()
  for (const r of bankSinceStmt.all({ since })) addFlow(f, r.token_id, r.type, r.erg, r.tokens, r.n)
  return f
}

// The Explorer can take 20s+ per box lookup. Requests get the last known
// state right away (null only before the very first lookup finishes); the
// memoized fetch keeps refreshing it in the background.
let lastState: BankState | null = null
export function refreshSigmaUsdState(): void {
  getBankState()
    .then((s) => (lastState = s))
    .catch(() => {})
}

export async function getSigmaUsd() {
  const now = Date.now()
  refreshSigmaUsdState()
  return {
    state: lastState,
    days: await getBankHistory(),
    last24h: flowsSince(now - 86_400_000),
    last7d: flowsSince(now - 7 * 86_400_000),
    rules: { minReserveRatioPct: MIN_RESERVE_RATIO, maxReserveRatioPct: MAX_RESERVE_RATIO },
  }
}

// ---- For building mint/redeem transactions in the browser ----

interface ExplorerFullBox {
  boxId: string
  transactionId: string
  index: number
  value: number
  ergoTree: string
  creationHeight: number
  address?: string
  assets: { tokenId: string; amount: number }[]
  additionalRegisters: Record<string, string | { serializedValue: string }>
}

interface MempoolTx {
  id: string
  inputs: { boxId: string }[]
  outputs: ExplorerFullBox[]
}

// EIP-12 box shape, registers as serialized hex, amounts as strings.
function toEip12(b: ExplorerFullBox) {
  const regs: Record<string, string> = {}
  for (const [k, v] of Object.entries(b.additionalRegisters ?? {})) regs[k] = typeof v === 'string' ? v : v.serializedValue
  return {
    boxId: b.boxId,
    transactionId: b.transactionId,
    index: b.index,
    value: String(b.value),
    ergoTree: b.ergoTree,
    creationHeight: b.creationHeight,
    assets: b.assets.map((a) => ({ tokenId: a.tokenId, amount: String(a.amount) })),
    additionalRegisters: regs,
  }
}

// The bank box a new transaction must spend, and the oracle box it must
// read. There is only one bank box, so if someone else's mint/redeem is
// already in the mempool, ours has to spend *that* transaction's output
// instead (as the official UI does), or it would be rejected as a double
// spend. Fetched fresh for every build: never cached.
let lastGoodBoxes: { at: number; value: Awaited<ReturnType<typeof fetchBankBoxesForTx>> } | null = null

// If the Explorer is down for a moment, the last result from the past two
// minutes is still worth building on: if the bank moved since, the
// contract rejects the transaction and the visitor simply retries.
export async function getBankBoxesForTx() {
  try {
    const value = await fetchBankBoxesForTx()
    lastGoodBoxes = { at: Date.now(), value }
    return value
  } catch (err) {
    if (lastGoodBoxes && Date.now() - lastGoodBoxes.at < 2 * 60_000) return lastGoodBoxes.value
    throw err
  }
}

async function fetchBankBoxesForTx() {
  const [bank, oracle] = (await Promise.all([unspentBoxByToken(BANK_NFT), unspentBoxByToken(ORACLE_NFT)])) as unknown as [
    ExplorerFullBox,
    ExplorerFullBox,
  ]
  let current = bank
  try {
    const res = await fetch(`${EXPLORER_URL}/api/v1/mempool/transactions/byAddress/${bank.address}`, { signal: AbortSignal.timeout(30_000) })
    if (res.ok) {
      const pending = ((await res.json()) as { items: MempoolTx[] }).items
      for (let hops = 0; hops < 20; hops++) {
        const next = pending.find((t) => t.inputs.some((i) => i.boxId === current.boxId))
        const out = next?.outputs.find((o) => o.assets.some((a) => a.tokenId === BANK_NFT))
        if (!next || !out) break
        current = { ...out, transactionId: next.id }
      }
    }
  } catch {
    // No mempool view: use the confirmed box; a clash fails at submit.
  }
  const rate = reg(oracle as unknown as Box, 'R4')
  return {
    bank: toEip12(current),
    bankIsPending: current.boxId !== bank.boxId,
    oracleBoxId: oracle.boxId,
    nanoErgPerUsd: String(rate),
  }
}
