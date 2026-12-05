import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, ExternalLink, Loader2, ShieldCheck } from 'lucide-react'
import { useWallet } from '../hooks/useWallet.tsx'
import { fetchJson } from '../lib/api.ts'
import { describeWalletError, formatRawAmount, parseDecimalToRaw } from '../lib/spectrumSwap.ts'
import {
  addressToErgoTree,
  buildLockTx,
  chainLabel,
  checkDestination,
  computeFees,
  maxTransfer,
  walletBalances,
  type BridgeConfig,
  type BridgeFeeConfig,
  type WalletBox,
} from '../lib/rosenBridge.ts'
import { useRefreshKey } from '../lib/refresh.tsx'

type Step = { kind: 'idle' } | { kind: 'signing' } | { kind: 'done'; txId: string } | { kind: 'error'; message: string }

// Bridge out of Ergo through Rosen, signed in the visitor's own wallet. The
// transaction is built here, in the browser, the same way the official
// Rosen app builds it (see lib/rosenBridge.ts); our backend only supplies
// Rosen's public config and the current on-chain fees.
export function RosenBridgeForm() {
  const wallet = useWallet()
  const [config, setConfig] = useState<BridgeConfig | null>(null)
  const [utxos, setUtxos] = useState<WalletBox[] | null>(null)
  const [tokenId, setTokenId] = useState('erg')
  const [toChain, setToChain] = useState('cardano')
  const [amountText, setAmountText] = useState('')
  const [toAddress, setToAddress] = useState('')
  const [fees, setFees] = useState<BridgeFeeConfig | null>(null)
  const [feeError, setFeeError] = useState<string | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [step, setStep] = useState<Step>({ kind: 'idle' })

  const refresh = useRefreshKey()
  useEffect(() => {
    fetchJson<BridgeConfig | null>('/api/chain-metrics/rosen/bridge-config').then(setConfig).catch(() => setConfig(null))
  }, [refresh])

  useEffect(() => {
    if (wallet.status !== 'connected' || !window.ergo) return setUtxos(null)
    window.ergo
      .get_utxos()
      .then((u) => setUtxos(u as WalletBox[]))
      .catch(() => setUtxos([]))
  }, [wallet.status, wallet.address, step.kind])

  const balances = useMemo(() => (utxos ? walletBalances(utxos) : null), [utxos])
  // Assets this wallet holds that Rosen can bridge; everything Rosen
  // supports when no wallet is connected yet.
  const tokens = useMemo(() => {
    const all = config?.tokens.filter((t) => t.targets.length > 0) ?? []
    return balances ? all.filter((t) => (balances.get(t.ergoTokenId) ?? 0n) > 0n) : all
  }, [config, balances])
  const token = tokens.find((t) => t.ergoTokenId === tokenId) ?? tokens[0]
  const targets = token?.targets ?? []
  const target = targets.find((t) => t.chain === toChain) ?? targets[0]

  useEffect(() => {
    if (token && token.ergoTokenId !== tokenId) setTokenId(token.ergoTokenId)
  }, [token, tokenId])
  useEffect(() => {
    if (target && target.chain !== toChain) setToChain(target.chain)
  }, [target, toChain])

  useEffect(() => {
    setFees(null)
    setFeeError(null)
    if (!token || !target) return
    let cancelled = false
    fetchJson<BridgeFeeConfig>(`/api/chain-metrics/rosen/fees?tokenId=${token.ergoTokenId}&toChain=${target.chain}`)
      .then((f) => !cancelled && setFees(f))
      .catch(() => !cancelled && setFeeError('Couldn’t load Rosen’s fees for this route right now.'))
    return () => {
      cancelled = true
    }
  }, [token, target, refresh])

  const decimals = token?.decimals ?? 0
  const amount = amountText ? parseDecimalToRaw(amountText, decimals) : null
  const balance = token && balances ? (balances.get(token.ergoTokenId) ?? 0n) : null
  const max = token && config && balance != null ? maxTransfer(token.ergoTokenId, balance, config) : null
  const quote = amount != null && fees ? computeFees(amount, fees) : null
  const addressProblem = toAddress && target ? checkDestination(target.chain, toAddress) : null
  const fmt = (v: bigint) => formatRawAmount(v, decimals, Math.min(decimals, 6))

  let problem: string | null = null
  if (wallet.status === 'connected' && tokens.length === 0 && config) problem = 'This wallet holds nothing Rosen can bridge.'
  else if (amountText && amount == null) problem = `Enter a valid amount (up to ${decimals} decimals).`
  else if (amount != null && max != null && amount > max) problem = `More than you can send (max ${fmt(max)} ${token?.name}).`
  else if (quote && amount != null && amount < quote.minTransfer) problem = `Below the minimum for this route: ${fmt(quote.minTransfer)} ${token?.name}.`
  else if (addressProblem) problem = addressProblem

  const ready =
    wallet.status === 'connected' && !!config && !!token && !!target && !!fees && !!quote && amount != null && amount > 0n &&
    !!toAddress.trim() && !problem && confirmed && step.kind !== 'signing'

  async function submit() {
    if (!ready || !config || !token || !target || !quote || amount == null || !window.ergo || !utxos) return
    setStep({ kind: 'signing' })
    try {
      const fromAddress = await window.ergo.get_change_address()
      const height = await window.ergo.get_current_height()
      const unsigned = buildLockTx({
        config,
        tokenId: token.ergoTokenId,
        amount,
        toChain: target.chain,
        toAddress,
        bridgeFee: quote.bridgeFee,
        networkFee: quote.networkFee,
        fromAddress,
        changeErgoTree: addressToErgoTree(fromAddress),
        utxos,
        height,
      })
      const signed = await window.ergo.sign_tx(unsigned)
      const txId = await window.ergo.submit_tx(signed)
      setStep({ kind: 'done', txId })
      setAmountText('')
      setConfirmed(false)
    } catch (err) {
      setStep({ kind: 'error', message: describeWalletError(err, 'The transfer wasn’t sent.') })
    }
  }

  const input = 'w-full bg-ergo-dark border border-ergo-border rounded-md px-3 py-2 text-sm focus:outline-none focus:border-ergo-orange/60'

  return (
    <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4">
      <div className="flex items-center justify-between gap-2 mb-3">
        <h2 className="font-semibold text-sm">Bridge from Ergo</h2>
        <span className="text-ergo-muted text-[0.7rem]">via Rosen Bridge {config ? `v${config.version}` : ''}</span>
      </div>

      {!config ? (
        <p className="text-ergo-muted text-sm py-6 text-center">Loading Rosen’s configuration…</p>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
            <label className="text-xs text-ergo-muted flex flex-col gap-1 min-w-0">
              Asset
              <select className={input} value={token?.ergoTokenId ?? ''} onChange={(e) => setTokenId(e.target.value)}>
                {tokens.map((t) => (
                  <option key={t.ergoTokenId} value={t.ergoTokenId}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <ArrowRight size={16} className="text-ergo-muted mb-2.5" />
            <label className="text-xs text-ergo-muted flex flex-col gap-1 min-w-0">
              To
              <select className={input} value={target?.chain ?? ''} onChange={(e) => setToChain(e.target.value)}>
                {targets.map((t) => (
                  <option key={t.chain} value={t.chain}>
                    {chainLabel(t.chain)} ({t.name})
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="text-xs text-ergo-muted flex flex-col gap-1">
            <span className="flex justify-between">
              Amount
              {max != null && (
                <button type="button" className="text-ergo-orange hover:underline" onClick={() => setAmountText(formatRawAmount(max, decimals, decimals).replace(/,/g, ''))}>
                  Max {fmt(max)}
                </button>
              )}
            </span>
            <input className={`${input} font-mono`} inputMode="decimal" placeholder="0.0" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
          </label>

          <label className="text-xs text-ergo-muted flex flex-col gap-1">
            Destination address on {target ? chainLabel(target.chain) : '…'}
            <input className={`${input} font-mono text-xs`} placeholder="Paste the receiving address" value={toAddress} onChange={(e) => setToAddress(e.target.value)} spellCheck={false} />
          </label>

          <div className="rounded-md bg-ergo-dark/60 border border-ergo-border/60 p-3 text-xs flex flex-col gap-1.5">
            {feeError ? (
              <span className="text-ergo-down">{feeError}</span>
            ) : !fees ? (
              <span className="text-ergo-muted">Loading fees…</span>
            ) : (
              <>
                <Row label="Bridge fee" value={quote ? `${fmt(quote.bridgeFee)} ${token?.name}` : `${(Number(fees.feeRatio) / Number(fees.feeRatioDivisor)) * 100}%, min ${fmt(BigInt(fees.bridgeFee))} ${token?.name}`} />
                <Row label={`${target ? chainLabel(target.chain) : ''} network fee`} value={`${fmt(BigInt(fees.networkFee))} ${token?.name}`} />
                <Row label="Ergo transaction fee" value="0.001 ERG" />
                <div className="border-t border-ergo-border/60 my-0.5" />
                <Row
                  label="You receive"
                  value={quote && quote.receive > 0n ? `${fmt(quote.receive)} ${target?.name}` : '—'}
                  strong
                />
              </>
            )}
          </div>

          {problem && amountText && <p className="text-ergo-down text-xs">{problem}</p>}
          {problem && !amountText && wallet.status === 'connected' && tokens.length === 0 && <p className="text-ergo-muted text-xs">{problem}</p>}

          <label className="flex items-start gap-2 text-xs text-ergo-muted cursor-pointer">
            <input type="checkbox" className="mt-0.5 accent-ergo-orange" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            I’ve checked the destination address is mine and on {target ? chainLabel(target.chain) : 'the right chain'}. Bridge transfers can’t be reversed.
          </label>

          <button
            type="button"
            onClick={() => (wallet.status === 'connected' ? submit() : wallet.connect())}
            disabled={wallet.status === 'connected' && !ready}
            className="flex items-center justify-center gap-2 rounded-md bg-ergo-orange text-white font-semibold text-sm py-2.5 disabled:opacity-40 disabled:cursor-not-allowed hover:brightness-110 transition"
          >
            {step.kind === 'signing' && <Loader2 size={15} className="animate-spin" />}
            {wallet.status !== 'connected' ? 'Connect wallet' : step.kind === 'signing' ? 'Waiting for your wallet…' : 'Bridge'}
          </button>

          {step.kind === 'done' && (
            <div className="text-xs text-ergo-up flex flex-col gap-1">
              <span className="flex items-center gap-1.5">
                <ShieldCheck size={14} /> Sent. Rosen’s watchers pick it up after the Ergo transaction confirms; the transfer
                usually completes within an hour.
              </span>
              <a href={`/tx/${step.txId}`} target="_blank" rel="noopener noreferrer" className="text-ergo-orange hover:underline flex items-center gap-1">
                View transaction <ExternalLink size={11} />
              </a>
            </div>
          )}
          {step.kind === 'error' && <p className="text-ergo-down text-xs">{step.message}</p>}

          <p className="text-ergo-muted text-[0.7rem] leading-relaxed">
            Your wallet signs the transaction; this site never holds your funds or keys. Fees are Rosen’s own, read from its
            on-chain fee config; this site adds none. To bridge <em>into</em> Ergo, use a wallet on the other chain at{' '}
            <a href="https://app.rosen.tech" target="_blank" rel="noopener noreferrer" className="text-ergo-orange hover:underline">
              app.rosen.tech
            </a>
            .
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
