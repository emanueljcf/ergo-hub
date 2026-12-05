import { useEffect, useMemo, useState } from 'react'
import { ArrowDown, Loader2, ExternalLink, ShieldCheck } from 'lucide-react'
import type { UnsignedErgoTx } from '@ergolabs/ergo-sdk'
import { useWallet } from '../hooks/useWallet.tsx'
import { truncateAddress } from '../lib/wallet.ts'
import {
  signSwapTx,
  submitSignedSwap,
  parseDecimalToRaw,
  formatRawAmount,
  describeWalletError,
  DEFAULT_MAX_SLIPPAGE_PERCENT,
  type NautilusWallet,
  type SwapConfirmation,
} from '../lib/spectrumSwap.ts'
import { findLithosPool, previewLithosSwap, buildLithosSwapTx, type LithosPool } from '../lib/lithosSwap.ts'

interface Props {
  tokenId: string
  tokenSymbol: string
  // Our own independently-computed real price (from the trade ledger) —
  // passed through to findLithosPool() purely as a plausibility
  // cross-check against the pool's live reserves before ever quoting a
  // swap against them. See lithosSwap.ts's findLithosPool() for what
  // this catches. Optional: null/undefined for an untracked token just
  // skips the extra check, it isn't itself a red flag.
  expectedPriceErg?: number | null
}

type PoolStatus = 'loading' | 'found' | 'none'
type SwapStatus = 'idle' | 'building' | 'reviewing' | 'awaiting-signature' | 'submitting' | 'success' | 'error'

// Real swap execution against LithosDex's own ERG/token pools — see
// lithosSwap.ts for the full mechanism (client-side only, user's own
// wallet signs; unlike the Spectrum Finance path this replaced, there is
// no off-chain order-matching bot to depend on — the trader's own
// transaction spends the pool box directly in one atomic step). Two
// steps on purpose: "Swap" below only builds the transaction (already
// checked by lithosSwap.ts's own contract re-verification); nothing is
// sent to the wallet for signing until the user reviews that exact
// transaction's plain-text summary and hits "Confirm & sign" — see
// docs/deferred-later.md #3.
export function SwapCard({ tokenId, tokenSymbol, expectedPriceErg }: Props) {
  const wallet = useWallet()
  const [pool, setPool] = useState<LithosPool | null>(null)
  const [poolStatus, setPoolStatus] = useState<PoolStatus>('loading')
  const [poolError, setPoolError] = useState<string | null>(null)
  const [inputIsErg, setInputIsErg] = useState(true)
  const [inputText, setInputText] = useState('')
  const [maxSlippage, setMaxSlippage] = useState(DEFAULT_MAX_SLIPPAGE_PERCENT)
  // Raw text for the custom slippage input — kept separate from
  // maxSlippage (the number actually used for quoting/building) so a
  // mid-edit value like "2." or "" doesn't snap back or get coerced to 0
  // on every keystroke.
  const [slippageText, setSlippageText] = useState(String(DEFAULT_MAX_SLIPPAGE_PERCENT))
  const [status, setStatus] = useState<SwapStatus>('idle')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [txId, setTxId] = useState<string | null>(null)
  // Set once the real transaction is built (and already passed
  // lithosSwap.ts's own contract re-verification) — holds it until the
  // user explicitly reviews and confirms, rather than signing the
  // instant it's built. See docs/deferred-later.md #3.
  const [pendingSwap, setPendingSwap] = useState<{ tx: UnsignedErgoTx; wallet: NautilusWallet; confirmation: SwapConfirmation } | null>(
    null,
  )

  useEffect(() => {
    let cancelled = false
    setPoolStatus('loading')
    setPool(null)
    setPoolError(null)
    findLithosPool(tokenId, expectedPriceErg)
      .then((p) => {
        if (cancelled) return
        setPool(p ?? null)
        setPoolStatus(p ? 'found' : 'none')
      })
      .catch((err) => {
        if (cancelled) return
        // findLithosPool() throwing (rather than just returning undefined)
        // means a real safety check failed — the deployment check or the
        // reserve price cross-check, see lithosSwap.ts — worth a distinct
        // message from the plain "no pool exists" case.
        setPoolStatus('none')
        setPoolError(err instanceof Error ? err.message : 'Pool safety check failed')
      })
    return () => {
      cancelled = true
    }
  }, [tokenId, expectedPriceErg])

  const inputDecimals = inputIsErg ? 9 : (pool?.tokenDecimals ?? 0)
  const outputDecimals = inputIsErg ? (pool?.tokenDecimals ?? 0) : 9

  const inputAmountRaw = useMemo(() => parseDecimalToRaw(inputText, inputDecimals), [inputText, inputDecimals])

  const preview = useMemo(() => {
    if (!pool || !inputAmountRaw || inputAmountRaw <= 0n) return null
    return previewLithosSwap(pool, inputIsErg ? 'erg' : 'token', inputAmountRaw, maxSlippage) ?? null
  }, [pool, inputIsErg, inputAmountRaw, maxSlippage])

  const flipDirection = () => {
    setInputIsErg((v) => !v)
    setInputText('')
    setStatus('idle')
    setErrorMessage(null)
    setPendingSwap(null)
  }

  const applySlippageText = (text: string) => {
    setSlippageText(text)
    const n = Number(text)
    if (Number.isFinite(n) && n > 0 && n <= 50) setMaxSlippage(n)
  }

  // Step 1: build the real transaction (already validated by
  // lithosSwap.ts's own contract re-verification) and stop — the wallet
  // is NOT asked to sign yet. Lets the review panel below show the user
  // exactly what that validation confirmed, in plain text, before they
  // commit.
  const handleBuildSwap = async () => {
    if (!pool || !inputAmountRaw || wallet.status !== 'connected') return
    setStatus('building')
    setErrorMessage(null)
    setTxId(null)
    try {
      const built = await buildLithosSwapTx({ pool, inputSide: inputIsErg ? 'erg' : 'token', inputAmountRaw, maxSlippagePercent: maxSlippage })
      setPendingSwap(built)
      setStatus('reviewing')
    } catch (err) {
      console.error('ergo-hub: swap build failed', err)
      setStatus('error')
      setErrorMessage(describeWalletError(err, 'Could not build swap transaction'))
    }
  }

  const handleCancelReview = () => {
    setPendingSwap(null)
    setStatus('idle')
  }

  // Step 2: only reachable from the review panel — signs and submits
  // exactly the transaction that was just shown to the user.
  const handleConfirmSwap = async () => {
    if (!pendingSwap) return
    setStatus('awaiting-signature')
    setErrorMessage(null)
    try {
      const signed = await signSwapTx(pendingSwap.tx, pendingSwap.wallet)
      setStatus('submitting')
      const id = await submitSignedSwap(signed)
      setTxId(id)
      setStatus('success')
      setInputText('')
      setPendingSwap(null)
    } catch (err) {
      console.error('ergo-hub: swap sign/submit failed', err)
      setStatus('error')
      setErrorMessage(describeWalletError(err, 'Swap failed'))
      setPendingSwap(null)
    }
  }

  const busy = status === 'building' || status === 'awaiting-signature' || status === 'submitting'
  // Stays visible through 'awaiting-signature'/'submitting' too (not just
  // 'reviewing') so the panel doesn't vanish the instant Confirm is
  // clicked — pendingSwap is only ever cleared on cancel/success/error.
  const reviewing = pendingSwap != null && status !== 'idle' && status !== 'success' && status !== 'error'

  let buttonLabel = 'Swap'
  if (wallet.status !== 'connected') buttonLabel = 'Connect wallet to swap'
  else if (poolStatus === 'loading') buttonLabel = 'Loading pool…'
  else if (poolStatus === 'none') buttonLabel = poolError ? 'Pool safety check failed' : 'No real pool for this token'
  else if (!inputAmountRaw) buttonLabel = 'Enter an amount'
  else if (status === 'building') buttonLabel = 'Preparing transaction…'

  const canSwap = wallet.status === 'connected' && poolStatus === 'found' && !!inputAmountRaw && !busy && !reviewing

  return (
    <div className="flex flex-col gap-2">
      {/* Real, not a demo — see lithosSwap.ts. Loud on purpose: this is
      new, moves real funds, and hasn't had the mileage the rest of the
      site has. */}
      <div className="text-[0.65rem] text-ergo-orange bg-ergo-orange/10 border border-ergo-orange/30 rounded px-2 py-1.5 leading-snug">
        Real swap via LithosDex pools, signed by your wallet — new and lightly tested. Start with a small amount.
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="bg-ergo-raised border border-ergo-border rounded-md px-3 py-2.5">
          <div className="flex items-center justify-between text-xs text-ergo-muted mb-1">
            <span>You pay</span>
            {wallet.status === 'connected' && <span>{inputIsErg ? 'ERG' : tokenSymbol}</span>}
          </div>
          <input
            type="text"
            inputMode="decimal"
            placeholder="0.0"
            value={inputText}
            disabled={busy || reviewing}
            onChange={(e) => {
              setInputText(e.target.value)
              setStatus('idle')
              setErrorMessage(null)
              setPendingSwap(null)
            }}
            className="w-full bg-transparent font-mono text-sm outline-none disabled:opacity-60"
          />
        </div>
        <div className="flex justify-center -my-2 relative z-10">
          <button
            type="button"
            onClick={flipDirection}
            disabled={busy || reviewing}
            title="Flip direction"
            className="w-6 h-6 rounded-full bg-ergo-panel border border-ergo-border flex items-center justify-center hover:border-ergo-orange/40 transition-colors disabled:opacity-60"
          >
            <ArrowDown size={12} className="text-ergo-muted" />
          </button>
        </div>
        <div className="bg-ergo-raised border border-ergo-border rounded-md px-3 py-2.5">
          <div className="flex items-center justify-between text-xs text-ergo-muted mb-1">
            <span>You receive (min., after slippage)</span>
            <span>{inputIsErg ? tokenSymbol : 'ERG'}</span>
          </div>
          <div className="font-mono text-sm">
            {preview && pool ? formatRawAmount(preview.minOutputAmount, outputDecimals) : '0.0'}
          </div>
        </div>
      </div>

      {preview && (
        <div className="flex flex-col gap-0.5 text-[0.7rem] text-ergo-muted px-0.5">
          <div className="flex justify-between">
            <span>Price impact</span>
            <span className={preview.priceImpactPercent > 5 ? 'text-ergo-down' : ''}>{preview.priceImpactPercent.toFixed(2)}%</span>
          </div>
          <div className="flex justify-between">
            <span>Expected output</span>
            <span>
              {pool ? formatRawAmount(preview.outputAmount, outputDecimals) : '—'} {inputIsErg ? tokenSymbol : 'ERG'}
            </span>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between text-xs bg-ergo-raised border border-ergo-border rounded-md px-3 py-2">
        <span className="text-ergo-muted">Slippage tolerance</span>
        <div className="flex items-center gap-1">
          {[1, 3, 5].map((pct) => (
            <button
              key={pct}
              type="button"
              disabled={busy || reviewing}
              onClick={() => applySlippageText(String(pct))}
              className={`px-2 py-0.5 rounded font-mono disabled:opacity-60 ${
                maxSlippage === pct ? 'bg-ergo-orange/15 text-ergo-orange' : 'text-ergo-muted hover:text-ergo-text'
              }`}
            >
              {pct}%
            </button>
          ))}
          <div className="flex items-center gap-0.5 ml-0.5">
            <input
              type="text"
              inputMode="decimal"
              value={slippageText}
              disabled={busy || reviewing}
              onChange={(e) => applySlippageText(e.target.value)}
              className="w-10 bg-ergo-panel border border-ergo-border rounded px-1 py-0.5 font-mono text-right outline-none focus:border-ergo-orange/50 disabled:opacity-60"
            />
            <span className="text-ergo-muted">%</span>
          </div>
        </div>
      </div>

      {reviewing && pendingSwap && pool && (
        <div className="flex flex-col gap-1.5 text-xs bg-ergo-raised border border-ergo-orange/30 rounded-md px-3 py-2.5">
          <div className="flex items-center gap-1.5 text-ergo-orange font-semibold">
            <ShieldCheck size={13} />
            <span>Review before signing</span>
          </div>
          <div className="flex justify-between">
            <span className="text-ergo-muted">You pay</span>
            <span className="font-mono">
              {formatRawAmount(pendingSwap.confirmation.inputAmountRaw, inputDecimals)} {inputIsErg ? 'ERG' : tokenSymbol}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-ergo-muted">Minimum received</span>
            <span className="font-mono">
              {formatRawAmount(pendingSwap.confirmation.minOutputAmountRaw, outputDecimals)} {inputIsErg ? tokenSymbol : 'ERG'}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-ergo-muted">Output + refund go to</span>
            <span className="font-mono" title={pendingSwap.confirmation.recipientAddress}>
              {truncateAddress(pendingSwap.confirmation.recipientAddress)}
            </span>
          </div>
          <p className="text-ergo-muted leading-snug">
            Re-read from the exact transaction about to be signed, not just the preview above — confirms it only pays out to
            your own connected wallet.
          </p>
          <div className="flex gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={handleCancelReview}
              disabled={busy}
              className="flex-1 text-xs font-semibold py-1.5 rounded-md bg-ergo-panel text-ergo-muted border border-ergo-border hover:text-ergo-text transition-colors disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmSwap}
              disabled={busy}
              className="flex-1 flex items-center justify-center gap-1.5 text-xs font-semibold py-1.5 rounded-md bg-ergo-orange hover:bg-ergo-orange/90 text-white transition-colors disabled:opacity-60"
            >
              {busy && <Loader2 size={12} className="animate-spin" />}
              {status === 'awaiting-signature' ? 'Confirm in wallet…' : status === 'submitting' ? 'Submitting…' : 'Confirm & sign'}
            </button>
          </div>
        </div>
      )}

      {!reviewing && (
        <button
          type="button"
          onClick={() => (wallet.status === 'connected' ? handleBuildSwap() : wallet.connect())}
          disabled={wallet.status === 'connected' && !canSwap}
          className={`w-full flex items-center justify-center gap-1.5 text-sm font-semibold py-2 rounded-md transition-colors ${
            wallet.status === 'connected' && !canSwap
              ? 'bg-ergo-raised text-ergo-muted border border-ergo-border cursor-not-allowed'
              : 'bg-ergo-orange hover:bg-ergo-orange/90 text-white'
          }`}
        >
          {busy && <Loader2 size={14} className="animate-spin" />}
          {buttonLabel}
        </button>
      )}

      {status === 'success' && txId && (
        <a
          href={`https://explorer.ergoplatform.com/en/transactions/${txId}`}
          target="_blank"
          rel="noreferrer"
          className="flex items-center justify-center gap-1.5 text-xs text-ergo-up hover:underline"
        >
          Swap submitted — view on Explorer <ExternalLink size={11} />
        </a>
      )}
      {status === 'error' && errorMessage && <p className="text-xs text-ergo-down text-center break-words">{errorMessage}</p>}
      {poolError && <p className="text-xs text-ergo-down text-center break-words">{poolError}</p>}

    </div>
  )
}
