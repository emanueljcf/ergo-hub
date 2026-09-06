import { useEffect, useMemo, useState } from 'react'
import { ArrowDown, Loader2, Settings2, ExternalLink } from 'lucide-react'
import type { AmmPool } from '@ergolabs/ergo-dex-sdk'
import { useWallet } from '../hooks/useWallet.tsx'
import {
  findPool,
  previewSwap,
  buildSwapTx,
  signSwapTx,
  submitSignedSwap,
  getPoolAssets,
  parseDecimalToRaw,
  formatRawAmount,
  DEFAULT_MAX_SLIPPAGE_PERCENT,
} from '../lib/spectrumSwap.ts'

interface Props {
  tokenId: string
  tokenSymbol: string
  // Our own independently-computed real price (from the trade ledger,
  // not Spectrum's own API) — passed through to findPool() purely as a
  // plausibility cross-check against the pool's live reserves before
  // ever quoting a swap against them. See spectrumSwap.ts's findPool()
  // for what this catches. Optional: null/undefined for an untracked
  // token just skips the extra check, it isn't itself a red flag.
  expectedPriceErg?: number | null
}

type PoolStatus = 'loading' | 'found' | 'none'
type SwapStatus = 'idle' | 'awaiting-signature' | 'submitting' | 'success' | 'error'

// Real swap execution against Spectrum's own pools — see spectrumSwap.ts
// for the full mechanism (client-side only, user's own wallet signs,
// Spectrum's existing bot network executes it exactly like any order
// placed on their own site). Replaces the earlier disabled "Coming soon"
// mock.
export function SwapCard({ tokenId, tokenSymbol, expectedPriceErg }: Props) {
  const wallet = useWallet()
  const [pool, setPool] = useState<AmmPool | null>(null)
  const [poolStatus, setPoolStatus] = useState<PoolStatus>('loading')
  const [poolError, setPoolError] = useState<string | null>(null)
  const [inputIsErg, setInputIsErg] = useState(true)
  const [inputText, setInputText] = useState('')
  const [maxSlippage, setMaxSlippage] = useState(DEFAULT_MAX_SLIPPAGE_PERCENT)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [status, setStatus] = useState<SwapStatus>('idle')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [txId, setTxId] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setPoolStatus('loading')
    setPool(null)
    setPoolError(null)
    findPool(tokenId, expectedPriceErg)
      .then((p) => {
        if (cancelled) return
        setPool(p ?? null)
        setPoolStatus(p ? 'found' : 'none')
      })
      .catch((err) => {
        if (cancelled) return
        // findPool() throwing (rather than just returning undefined) means
        // a real safety check failed — pool validation or the reserve
        // price cross-check, see spectrumSwap.ts — worth a distinct
        // message from the plain "no pool exists" case.
        setPoolStatus('none')
        setPoolError(err instanceof Error ? err.message : 'Pool safety check failed')
      })
    return () => {
      cancelled = true
    }
  }, [tokenId, expectedPriceErg])

  const { ergAsset, tokenAsset } = useMemo(
    () => (pool ? getPoolAssets(pool) : { ergAsset: null, tokenAsset: null }),
    [pool],
  )
  const inputAsset = inputIsErg ? ergAsset : tokenAsset
  const outputAsset = inputIsErg ? tokenAsset : ergAsset
  const inputDecimals = inputIsErg ? 9 : (tokenAsset?.decimals ?? 0)
  const outputDecimals = inputIsErg ? (tokenAsset?.decimals ?? 0) : 9

  const inputAmountRaw = useMemo(() => parseDecimalToRaw(inputText, inputDecimals), [inputText, inputDecimals])

  const preview = useMemo(() => {
    if (!pool || !inputAmountRaw || inputAmountRaw <= 0n) return null
    return previewSwap(pool, inputIsErg, inputAmountRaw, maxSlippage) ?? null
  }, [pool, inputIsErg, inputAmountRaw, maxSlippage])

  const flipDirection = () => {
    setInputIsErg((v) => !v)
    setInputText('')
    setStatus('idle')
    setErrorMessage(null)
  }

  const handleSwap = async () => {
    if (!pool || !inputAmountRaw || wallet.status !== 'connected') return
    setStatus('awaiting-signature')
    setErrorMessage(null)
    setTxId(null)
    try {
      const { tx, wallet: nautilusWallet } = await buildSwapTx({ pool, inputIsErg, inputAmountRaw, maxSlippagePercent: maxSlippage })
      const signed = await signSwapTx(tx, nautilusWallet)
      setStatus('submitting')
      const id = await submitSignedSwap(signed)
      setTxId(id)
      setStatus('success')
      setInputText('')
    } catch (err) {
      setStatus('error')
      setErrorMessage(err instanceof Error ? err.message : 'Swap failed')
    }
  }

  const busy = status === 'awaiting-signature' || status === 'submitting'

  let buttonLabel = 'Swap'
  if (wallet.status !== 'connected') buttonLabel = 'Connect wallet to swap'
  else if (poolStatus === 'loading') buttonLabel = 'Loading pool…'
  else if (poolStatus === 'none') buttonLabel = poolError ? 'Pool safety check failed' : 'No real pool for this token'
  else if (!inputAmountRaw) buttonLabel = 'Enter an amount'
  else if (status === 'awaiting-signature') buttonLabel = 'Confirm in wallet…'
  else if (status === 'submitting') buttonLabel = 'Submitting…'

  const canSwap = wallet.status === 'connected' && poolStatus === 'found' && !!inputAmountRaw && !busy

  return (
    <div className="flex flex-col gap-2">
      {/* Real, not a demo — see spectrumSwap.ts. Loud on purpose: this is
      new, moves real funds, and hasn't had the mileage the rest of the
      site has. */}
      <div className="text-[0.65rem] text-ergo-orange bg-ergo-orange/10 border border-ergo-orange/30 rounded px-2 py-1.5 leading-snug">
        Real swap via Spectrum's own pools, signed by your wallet — new and lightly tested. Start with a small amount.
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
            disabled={busy}
            onChange={(e) => {
              setInputText(e.target.value)
              setStatus('idle')
              setErrorMessage(null)
            }}
            className="w-full bg-transparent font-mono text-sm outline-none disabled:opacity-60"
          />
        </div>
        <div className="flex justify-center -my-2 relative z-10">
          <button
            type="button"
            onClick={flipDirection}
            disabled={busy}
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
            {preview && outputAsset ? formatRawAmount(preview.minOutputAmount, outputDecimals) : '0.0'}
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
              {outputAsset ? formatRawAmount(preview.outputAmount, outputDecimals) : '—'} {inputIsErg ? tokenSymbol : 'ERG'}
            </span>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => (wallet.status === 'connected' ? handleSwap() : wallet.connect())}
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

      <button
        type="button"
        onClick={() => setShowAdvanced((v) => !v)}
        className="flex items-center justify-center gap-1 text-[0.7rem] text-ergo-muted hover:text-ergo-text transition-colors"
      >
        <Settings2 size={11} /> {showAdvanced ? 'Hide' : 'Slippage'}
      </button>
      {showAdvanced && (
        <div className="flex items-center justify-between text-xs bg-ergo-raised border border-ergo-border rounded-md px-3 py-2">
          <span className="text-ergo-muted">Max slippage</span>
          <div className="flex items-center gap-1">
            {[1, 3, 5].map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => setMaxSlippage(pct)}
                className={`px-2 py-0.5 rounded font-mono ${
                  maxSlippage === pct ? 'bg-ergo-orange/15 text-ergo-orange' : 'text-ergo-muted hover:text-ergo-text'
                }`}
              >
                {pct}%
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
