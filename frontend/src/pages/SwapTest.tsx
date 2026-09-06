import { useState } from 'react'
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
  type NautilusWallet,
} from '../lib/spectrumSwap.ts'
import type { UnsignedErgoTx } from '@ergolabs/ergo-sdk'
import type { AmmPool } from '@ergolabs/ergo-dex-sdk'

// Isolated diagnostic page for the Spectrum swap integration — not linked
// from the nav, reached directly at /swap-test. Exists specifically
// because the swap code (heavy WASM dependency, brand new, already
// caused one whole-site outage) needs to be debugged somewhere that
// can't take the rest of the site down with it, and because there's no
// way to see the tester's browser console from here — every step below
// prints its own full error (message + stack) directly on the page
// instead, so it can just be copied back.
const RSN_TOKEN_ID = '8b08cdd5449a9592a9e79711d7d79249d7a03c535d17efaee83e216e80a44c4b'

type StepState = 'pending' | 'running' | 'ok' | 'error'

function StepRow({ label, state, detail }: { label: string; state: StepState; detail?: string }) {
  const color = state === 'ok' ? 'text-ergo-up' : state === 'error' ? 'text-ergo-down' : 'text-ergo-muted'
  const icon = state === 'ok' ? '✓' : state === 'error' ? '✗' : state === 'running' ? '…' : '○'
  return (
    <div className="flex flex-col gap-1">
      <div className={`flex items-center gap-2 font-mono text-sm ${color}`}>
        <span>{icon}</span>
        <span>{label}</span>
      </div>
      {detail && (
        <pre className="text-[0.7rem] bg-ergo-raised border border-ergo-border rounded p-2 overflow-x-auto whitespace-pre-wrap break-all text-ergo-text">
          {detail}
        </pre>
      )}
    </div>
  )
}

function errorDetail(err: unknown): string {
  if (err instanceof Error) return `${err.message}\n\n${err.stack ?? ''}`
  return String(err)
}

export function SwapTest() {
  const wallet = useWallet()
  const [tokenId, setTokenId] = useState(RSN_TOKEN_ID)

  const [poolState, setPoolState] = useState<StepState>('pending')
  const [poolDetail, setPoolDetail] = useState<string | undefined>()
  const [pool, setPool] = useState<AmmPool | null>(null)

  const [previewState, setPreviewState] = useState<StepState>('pending')
  const [previewDetail, setPreviewDetail] = useState<string | undefined>()
  const [inputText, setInputText] = useState('1')

  const [buildState, setBuildState] = useState<StepState>('pending')
  const [buildDetail, setBuildDetail] = useState<string | undefined>()
  const [builtTx, setBuiltTx] = useState<{ tx: UnsignedErgoTx; wallet: NautilusWallet } | null>(null)

  const [swapState, setSwapState] = useState<StepState>('pending')
  const [swapDetail, setSwapDetail] = useState<string | undefined>()

  const runFindPool = async () => {
    setPoolState('running')
    setPoolDetail(undefined)
    setPool(null)
    try {
      const p = await findPool(tokenId)
      if (!p) {
        setPoolState('error')
        setPoolDetail('No pool found for this token id — either it has no real ERG-quoted Spectrum pool, or the token id is wrong.')
        return
      }
      setPool(p)
      setPoolState('ok')
      const { ergAsset, tokenAsset } = getPoolAssets(p)
      setPoolDetail(
        `poolId: ${p.id}\nergAsset: ${ergAsset.id} (decimals ${ergAsset.decimals})\ntokenAsset: ${tokenAsset.id} (decimals ${tokenAsset.decimals ?? 'unknown'})\npoolFeeNum: ${p.feeNum}\nreserves x: ${p.x.amount}  y: ${p.y.amount}`,
      )
    } catch (err) {
      setPoolState('error')
      setPoolDetail(errorDetail(err))
    }
  }

  const runPreview = () => {
    if (!pool) return
    setPreviewState('running')
    try {
      const { tokenAsset } = getPoolAssets(pool)
      const raw = parseDecimalToRaw(inputText, 9)
      if (!raw) throw new Error(`Could not parse "${inputText}" as a decimal ERG amount`)
      const preview = previewSwap(pool, true, raw, DEFAULT_MAX_SLIPPAGE_PERCENT)
      if (!preview) throw new Error('previewSwap returned null — amount too small or invalid')
      setPreviewState('ok')
      setPreviewDetail(
        `input: ${inputText} ERG\nexpected output: ${formatRawAmount(preview.outputAmount, tokenAsset.decimals ?? 0)}\nmin output (after ${DEFAULT_MAX_SLIPPAGE_PERCENT}% slippage): ${formatRawAmount(preview.minOutputAmount, tokenAsset.decimals ?? 0)}\nprice impact: ${preview.priceImpactPercent.toFixed(2)}%`,
      )
    } catch (err) {
      setPreviewState('error')
      setPreviewDetail(errorDetail(err))
    }
  }

  // Split from signing/submitting — found necessary while debugging a
  // real Nautilus failure with no usable error message: this shows the
  // exact unsigned transaction (input/output counts, values, ergoTree
  // lengths) *before* it's ever sent to the wallet, since the wallet's
  // own error gave no clue which part it didn't like.
  const runBuild = async () => {
    if (!pool) return
    setBuildState('running')
    setBuildDetail(undefined)
    setBuiltTx(null)
    setSwapState('pending')
    setSwapDetail(undefined)
    try {
      const raw = parseDecimalToRaw(inputText, 9)
      if (!raw) throw new Error('Invalid input amount')
      const built = await buildSwapTx({ pool, inputIsErg: true, inputAmountRaw: raw })
      setBuiltTx(built)
      setBuildState('ok')
      const { tx } = built
      setBuildDetail(
        `inputs: ${tx.inputs.length}\noutputs: ${tx.outputs.length}\n\n` +
          tx.outputs
            .map(
              (o, i) =>
                `output[${i}]: value=${o.value} ergoTreeLen=${o.ergoTree.length} assets=${o.assets.length} registers=${Object.keys(o.additionalRegisters).join(',') || 'none'}`,
            )
            .join('\n') +
          '\n\nfull JSON:\n' +
          JSON.stringify(tx, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2),
      )
    } catch (err) {
      setBuildState('error')
      setBuildDetail(errorDetail(err))
    }
  }

  const runSignAndSubmit = async () => {
    if (!builtTx) return
    setSwapState('running')
    setSwapDetail('Requesting signature — check your wallet extension…')
    try {
      const signed = await signSwapTx(builtTx.tx, builtTx.wallet)
      setSwapDetail('Signed. Submitting…')
      const id = await submitSignedSwap(signed)
      setSwapState('ok')
      setSwapDetail(`Submitted! txId: ${id}\nhttps://explorer.ergoplatform.com/en/transactions/${id}`)
    } catch (err) {
      setSwapState('error')
      setSwapDetail(errorDetail(err))
    }
  }

  return (
    <div className="px-6 py-6 max-w-2xl mx-auto flex flex-col gap-5">
      <div>
        <h1 className="text-lg font-bold">Swap diagnostic</h1>
        <p className="text-ergo-muted text-sm">
          Isolated test page for the Spectrum swap integration — not linked from navigation. Every step shows its
          real error inline, in full, so it can be copied straight back for debugging.
        </p>
      </div>

      <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4 flex flex-col gap-2">
        <h2 className="font-semibold text-sm">1. Wallet</h2>
        <StepRow
          label={`status: ${wallet.status}${wallet.address ? ` (${wallet.address})` : ''}`}
          state={wallet.status === 'connected' ? 'ok' : wallet.status === 'error' ? 'error' : 'pending'}
          detail={wallet.error}
        />
        {wallet.status !== 'connected' && (
          <button
            onClick={() => wallet.connect()}
            className="self-start text-sm font-semibold px-3 py-1.5 rounded-md bg-ergo-orange text-white"
          >
            Connect wallet
          </button>
        )}
      </section>

      <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4 flex flex-col gap-2">
        <h2 className="font-semibold text-sm">2. Find real Spectrum pool (WASM loads here)</h2>
        <input
          value={tokenId}
          onChange={(e) => setTokenId(e.target.value)}
          className="font-mono text-xs bg-ergo-raised border border-ergo-border rounded px-2 py-1.5"
          placeholder="token id"
        />
        <button
          onClick={runFindPool}
          className="self-start text-sm font-semibold px-3 py-1.5 rounded-md bg-ergo-orange text-white"
        >
          Find pool
        </button>
        <StepRow label={`pool lookup: ${poolState}`} state={poolState} detail={poolDetail} />
      </section>

      {pool && (
        <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4 flex flex-col gap-2">
          <h2 className="font-semibold text-sm">3. Preview (no wallet needed)</h2>
          <div className="flex items-center gap-2">
            <input
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              className="font-mono text-xs bg-ergo-raised border border-ergo-border rounded px-2 py-1.5 w-24"
            />
            <span className="text-xs text-ergo-muted">ERG in</span>
            <button
              onClick={runPreview}
              className="text-sm font-semibold px-3 py-1.5 rounded-md bg-ergo-orange text-white"
            >
              Preview
            </button>
          </div>
          <StepRow label={`preview: ${previewState}`} state={previewState} detail={previewDetail} />
        </section>
      )}

      {pool && wallet.status === 'connected' && (
        <section className="bg-ergo-panel border border-ergo-orange/40 rounded-lg p-4 flex flex-col gap-2">
          <h2 className="font-semibold text-sm text-ergo-orange">4. Build transaction (no signing yet)</h2>
          <button
            onClick={runBuild}
            className="self-start text-sm font-semibold px-3 py-1.5 rounded-md bg-ergo-orange text-white"
          >
            Build swap transaction
          </button>
          <StepRow label={`build: ${buildState}`} state={buildState} detail={buildDetail} />
        </section>
      )}

      {builtTx && (
        <section className="bg-ergo-panel border border-ergo-orange/40 rounded-lg p-4 flex flex-col gap-2">
          <h2 className="font-semibold text-sm text-ergo-orange">5. Sign & submit — moves real funds</h2>
          <button
            onClick={runSignAndSubmit}
            className="self-start text-sm font-semibold px-3 py-1.5 rounded-md bg-ergo-orange text-white"
          >
            Sign & submit real swap
          </button>
          <StepRow label={`swap: ${swapState}`} state={swapState} detail={swapDetail} />
        </section>
      )}
    </div>
  )
}
