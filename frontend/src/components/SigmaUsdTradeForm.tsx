import { useEffect, useMemo, useState } from 'react'
import { ExternalLink, Loader2, ShieldCheck } from 'lucide-react'
import { useWallet } from '../hooks/useWallet.tsx'
import { fetchJson } from '../lib/api.ts'
import { describeWalletError, formatRawAmount, parseDecimalToRaw } from '../lib/spectrumSwap.ts'
import { addressToErgoTree, walletBalances, type WalletBox } from '../lib/rosenBridge.ts'
import {
  bankStateOf,
  buildBankTx,
  quote,
  SIGRSV_ID,
  SIGUSD_ID,
  TX_FEE,
  type Action,
  type BankBoxes,
  type Coin,
} from '../lib/sigmaUsd.ts'
import { useRefreshKey } from '../lib/refresh.tsx'

const COINS: Record<Coin, { label: string; decimals: number; tokenId: string }> = {
  sigusd: { label: 'SigUSD', decimals: 2, tokenId: SIGUSD_ID },
  sigrsv: { label: 'SigRSV', decimals: 0, tokenId: SIGRSV_ID },
}

type Step = { kind: 'idle' } | { kind: 'signing' } | { kind: 'done'; txId: string } | { kind: 'error'; message: string }

const ergFmt = (nano: bigint) => formatRawAmount(nano < 0n ? -nano : nano, 9, 4)

// Mint or redeem SigUSD/SigRSV straight against the SigmaUSD bank contract,
// signed in the visitor's own wallet (lib/sigmaUsd.ts builds the
// transaction). Only the protocol's own 2% fee and the network fee; this
// site adds none.
export function SigmaUsdTradeForm() {
  const wallet = useWallet()
  const [coin, setCoin] = useState<Coin>('sigusd')
  const [action, setAction] = useState<Action>('redeem')
  const [amountText, setAmountText] = useState('')
  const [boxes, setBoxes] = useState<BankBoxes | null>(null)
  const [boxesError, setBoxesError] = useState(false)
  const [utxos, setUtxos] = useState<WalletBox[] | null>(null)
  const [step, setStep] = useState<Step>({ kind: 'idle' })

  const loadBoxes = () =>
    fetchJson<BankBoxes>('/api/chain-metrics/sigmausd/boxes', { cache: 'no-store' })
      .then((b) => {
        setBoxes(b)
        setBoxesError(false)
        return b
      })
      .catch(() => {
        setBoxesError(true)
        return null
      })

  const refresh = useRefreshKey()
  useEffect(() => {
    loadBoxes()
    const t = setInterval(loadBoxes, 60_000)
    return () => clearInterval(t)
  }, [refresh])

  useEffect(() => {
    if (wallet.status !== 'connected' || !window.ergo) return setUtxos(null)
    window.ergo
      .get_utxos()
      .then((u) => setUtxos(u as WalletBox[]))
      .catch(() => setUtxos([]))
  }, [wallet.status, wallet.address, step.kind])

  const c = COINS[coin]
  const amount = amountText ? parseDecimalToRaw(amountText, c.decimals) : null
  const state = useMemo(() => (boxes ? bankStateOf(boxes) : null), [boxes])
  const q = state && amount != null && amount > 0n ? quote(state, coin, action, amount) : null
  const balances = utxos ? walletBalances(utxos) : null
  const coinBalance = balances?.get(c.tokenId) ?? 0n
  const ergBalance = balances?.get('erg') ?? 0n

  // Whether each action is open at all right now (1 unit as a probe).
  const open = (k: Coin, a: Action) => (state ? quote(state, k, a, 1n).allowed : true)

  let problem: string | null = null
  if (amountText && amount == null) problem = `Enter a valid amount (up to ${c.decimals} decimals).`
  else if (q && !q.allowed) problem = q.reason
  else if (q && balances && action === 'redeem' && amount! > coinBalance) problem = `You hold ${formatRawAmount(coinBalance, c.decimals, c.decimals)} ${c.label}.`
  else if (q && balances && action === 'mint' && q.reserveDelta + TX_FEE + 1_000_000n > ergBalance) problem = 'Not enough ERG in this wallet.'

  const ready = wallet.status === 'connected' && !!q && q.allowed && !problem && step.kind !== 'signing'

  async function submit() {
    if (!ready || !window.ergo || !utxos || amount == null) return
    setStep({ kind: 'signing' })
    try {
      // Fresh bank box right before signing: it changes with every mint or
      // redeem anyone makes, and a stale one makes the transaction invalid.
      const fresh = await loadBoxes()
      if (!fresh) throw new Error('Couldn’t read the SigmaUSD bank right now.')
      const fq = quote(bankStateOf(fresh), coin, action, amount)
      if (!fq.allowed) throw new Error(fq.reason ?? 'Not allowed right now.')
      const address = await window.ergo.get_change_address()
      const unsigned = buildBankTx({
        boxes: fresh,
        coin,
        quote: fq,
        utxos,
        changeErgoTree: addressToErgoTree(address),
        height: await window.ergo.get_current_height(),
      })
      const signed = await window.ergo.sign_tx(unsigned)
      const txId = await window.ergo.submit_tx(signed)
      setStep({ kind: 'done', txId })
      setAmountText('')
    } catch (err) {
      setStep({ kind: 'error', message: describeWalletError(err, 'The transaction wasn’t sent.') })
    }
  }

  const tab = (on: boolean) =>
    `flex-1 text-xs font-semibold py-1.5 rounded-md transition-colors ${on ? 'bg-ergo-orange/15 text-ergo-orange' : 'text-ergo-muted hover:text-ergo-text'}`
  const input = 'w-full bg-ergo-dark border border-ergo-border rounded-md px-3 py-2 text-sm font-mono focus:outline-none focus:border-ergo-orange/60'

  return (
    <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4">
      <h2 className="font-semibold text-sm mb-3">Mint or redeem</h2>
      <div className="flex gap-1 mb-2">
        {(['sigusd', 'sigrsv'] as Coin[]).map((k) => (
          <button key={k} type="button" className={tab(coin === k)} onClick={() => setCoin(k)}>
            {COINS[k].label}
          </button>
        ))}
      </div>
      <div className="flex gap-1 mb-3">
        {(['mint', 'redeem'] as Action[]).map((a) => (
          <button key={a} type="button" className={tab(action === a)} onClick={() => setAction(a)}>
            {a === 'mint' ? 'Mint' : 'Redeem'}
            {!open(coin, a) && <span className="ml-1 text-ergo-down">· closed</span>}
          </button>
        ))}
      </div>

      {boxesError && !boxes ? (
        <p className="text-ergo-down text-sm py-4">Couldn’t read the SigmaUSD bank right now.</p>
      ) : (
        <div className="flex flex-col gap-3">
          <label className="text-xs text-ergo-muted flex flex-col gap-1">
            <span className="flex justify-between">
              {action === 'mint' ? `${c.label} to mint` : `${c.label} to redeem`}
              {action === 'redeem' && balances && (
                <button type="button" className="text-ergo-orange hover:underline" onClick={() => setAmountText(formatRawAmount(coinBalance, c.decimals, c.decimals))}>
                  Max {formatRawAmount(coinBalance, c.decimals, c.decimals)}
                </button>
              )}
            </span>
            <input className={input} inputMode="decimal" placeholder="0" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
          </label>

          <div className="rounded-md bg-ergo-dark/60 border border-ergo-border/60 p-3 text-xs flex flex-col gap-1.5">
            <Row label={`${c.label} price`} value={state ? `${ergFmt(quote(state, coin, 'mint', c.decimals === 2 ? 100n : 1n).baseErg)} ERG` : '…'} />
            <Row label="Protocol fee (2%)" value={q ? `${ergFmt(q.protocolFee)} ERG` : '—'} />
            <Row label="Network fee" value={`${ergFmt(TX_FEE)} ERG`} />
            <Row label="Reserve ratio after" value={q?.reserveRatioAfter != null ? `${q.reserveRatioAfter}%` : '—'} />
            <div className="border-t border-ergo-border/60 my-0.5" />
            <Row
              label={action === 'mint' ? 'You pay' : 'You receive'}
              value={q ? `${ergFmt(action === 'mint' ? q.reserveDelta + TX_FEE : -q.reserveDelta - TX_FEE)} ERG` : '—'}
              strong
            />
          </div>

          {problem && <p className="text-ergo-down text-xs">{problem}</p>}
          {boxes?.bankIsPending && <p className="text-ergo-muted text-[0.7rem]">Another mint or redeem is pending; this one will follow it.</p>}

          <button
            type="button"
            onClick={() => (wallet.status === 'connected' ? submit() : wallet.connect())}
            disabled={wallet.status === 'connected' && !ready}
            className="flex items-center justify-center gap-2 rounded-md bg-ergo-orange text-white font-semibold text-sm py-2.5 disabled:opacity-40 disabled:cursor-not-allowed hover:brightness-110 transition"
          >
            {step.kind === 'signing' && <Loader2 size={15} className="animate-spin" />}
            {wallet.status !== 'connected' ? 'Connect wallet' : step.kind === 'signing' ? 'Waiting for your wallet…' : action === 'mint' ? `Mint ${c.label}` : `Redeem ${c.label}`}
          </button>

          {step.kind === 'done' && (
            <div className="text-xs text-ergo-up flex flex-col gap-1">
              <span className="flex items-center gap-1.5">
                <ShieldCheck size={14} /> Sent. It settles in the next block or two.
              </span>
              <a href={`/tx/${step.txId}`} target="_blank" rel="noopener noreferrer" className="text-ergo-orange hover:underline flex items-center gap-1">
                View transaction <ExternalLink size={11} />
              </a>
            </div>
          )}
          {step.kind === 'error' && <p className="text-ergo-down text-xs">{step.message}</p>}

          <p className="text-ergo-muted text-[0.7rem] leading-relaxed">
            Trades directly with the SigmaUSD bank contract; your wallet signs it. If someone else trades in the same block,
            your transaction may be rejected; just try again. This site adds no fee.
          </p>
        </div>
      )}
    </section>
  )
}

function Row({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-ergo-muted">{label}</span>
      <span className={`font-mono text-right ${strong ? 'text-ergo-text font-semibold' : ''}`}>{value}</span>
    </div>
  )
}
