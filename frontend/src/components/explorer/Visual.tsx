// Explorer visuals shared by both modes: address avatars, asset chips with
// their USD value, copy buttons, the Easy/Advanced switch, and the
// transaction's progress from sent to final.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Copy } from 'lucide-react'
import ergoLogo from '../../assets/ergo-logo.svg'
import { usePrices } from '../../hooks/usePrices.ts'
import { useExplorerMode, type ExplorerMode } from '../../hooks/useExplorerMode.ts'
import { useExplorerSite } from '../../hooks/useExplorerSite.tsx'
import { assetAmount, ergOf, shortId, timeAgo, type XAsset } from '../../lib/explorer.ts'
import { colorForSymbol, getTokenLogo } from '../../lib/tokens.ts'
import { NftImage } from '../NftImage.tsx'

// ---- avatars ----

function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

// A 5×5 mirrored pattern and a colour, both from the address: the same
// address always looks the same, so it can be recognised at a glance.
export function Identicon({ address, size = 32, contract = false }: { address: string; size?: number; contract?: boolean }) {
  let h = hash(address)
  const hue = h % 360
  const cells: [number, number][] = []
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < 3; x++) {
      h = Math.imul(h ^ (h >>> 13), 0x5bd1e995) >>> 0
      if (h & 1) {
        cells.push([x, y])
        if (x < 2) cells.push([4 - x, y])
      }
    }
  return (
    <svg width={size} height={size} viewBox="-1 -1 7 7" className={`flex-none ${contract ? 'rounded-md' : 'rounded-full'}`} style={{ background: `hsl(${hue} 45% 14%)` }} aria-hidden>
      {cells.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={`hsl(${hue} 70% 60%)`} />
      ))}
    </svg>
  )
}

export const isContractAddress = (a: string) => !/^9/.test(a)

// ---- money ----

// USD value of nanoERG or of a token amount, from our own prices (ERG from
// CoinGecko, tokens from their ERG markets). null when unknown.
export function useUsd() {
  const { data } = usePrices()
  const ergUsd = data?.ergUsd ?? null
  const erg = (nano: bigint): number | null => (ergUsd == null ? null : (Number(nano) / 1e9) * ergUsd)
  const token = (a: XAsset): number | null => {
    const p = data?.tokens?.[a.tokenId]?.priceErg
    if (ergUsd == null || p == null || a.decimals == null) return null
    return (Number(BigInt(a.amount) < 0n ? -BigInt(a.amount) : BigInt(a.amount)) / 10 ** a.decimals) * p * ergUsd
  }
  return { erg, token }
}

export const usd = (v: number | null) =>
  v == null ? '' : v >= 1 ? `$${v.toLocaleString('en-US', { maximumFractionDigits: 2 })}` : v >= 0.01 ? `$${v.toFixed(2)}` : v > 0 ? '<$0.01' : '$0'

const isNft = (a: XAsset) => a.amount === '1' && (a.decimals ?? 0) === 0

export function AssetIcon({ tokenId, name, size = 20 }: { tokenId: string | null; name: string | null; size?: number }) {
  const logo = tokenId ? getTokenLogo(tokenId) : ergoLogo
  if (logo) return <img src={logo} alt="" width={size} height={size} className="rounded-full flex-none" />
  const label = (name ?? '?').slice(0, 1).toUpperCase()
  return (
    <span className="rounded-full flex-none inline-flex items-center justify-center font-bold text-[10px] text-black" style={{ width: size, height: size, background: colorForSymbol(name ?? tokenId ?? '?') }}>
      {label}
    </span>
  )
}

// ERG or a token, with its icon (an NFT shows its picture) and USD value.
export function AssetChip({ erg, asset, sign }: { erg?: bigint; asset?: XAsset; sign?: '+' | '−' }) {
  const { erg: ergUsd, token } = useUsd()
  const s = sign ?? ''
  if (erg != null)
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-white/5 border border-ergo-border pl-1 pr-2.5 py-0.5 text-sm">
        <AssetIcon tokenId={null} name="ERG" />
        <span className="font-mono font-semibold">
          {s}
          {ergOf(erg)}
        </span>
        <span className="text-ergo-muted text-xs">ERG</span>
        {ergUsd(erg) != null && <span className="text-ergo-muted text-xs">{usd(ergUsd(erg))}</span>}
      </span>
    )
  if (!asset) return null
  const nft = isNft(asset)
  return (
    <Link to={`/token/${asset.tokenId}`} className="inline-flex items-center gap-1.5 rounded-full bg-white/5 border border-ergo-border pl-1 pr-2.5 py-0.5 text-sm hover:border-ergo-orange/60 max-w-full">
      {nft ? <NftImage tokenId={asset.tokenId} name={asset.name ?? ''} className="w-5 h-5 rounded-full flex-none" /> : <AssetIcon tokenId={asset.tokenId} name={asset.name} />}
      {!nft && (
        <span className="font-mono font-semibold">
          {s}
          {assetAmount({ ...asset, amount: String(BigInt(asset.amount) < 0n ? -BigInt(asset.amount) : BigInt(asset.amount)) })}
        </span>
      )}
      <span className={`truncate ${nft ? 'font-semibold' : 'text-ergo-muted text-xs'}`}>{asset.name ?? shortId(asset.tokenId, 4)}</span>
      {!nft && token(asset) != null && <span className="text-ergo-muted text-xs">{usd(token(asset))}</span>}
    </Link>
  )
}

// ---- small tools ----

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      title="Copy"
      className="inline-flex items-center gap-1 text-ergo-muted hover:text-ergo-orange align-middle"
      onClick={() => {
        void navigator.clipboard?.writeText(text)
        setDone(true)
        setTimeout(() => setDone(false), 1200)
      }}
    >
      {done ? <Check size={12} className="text-ergo-up" /> : <Copy size={12} />}
      {label && <span className="text-xs">{label}</span>}
    </button>
  )
}

// `page`: the copy shown on a page; the standalone site has one in its
// header instead, so pages there don't repeat it.
export function ModeToggle({ className = '', page = false }: { className?: string; page?: boolean }) {
  const [mode, setMode] = useExplorerMode()
  const site = useExplorerSite()
  if (page && site.standalone) return null
  const btn = (m: ExplorerMode, text: string, hint: string) => (
    <button
      type="button"
      title={hint}
      onClick={() => setMode(m)}
      className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors ${mode === m ? 'bg-ergo-orange text-white' : 'text-ergo-muted hover:text-ergo-text'}`}
    >
      {text}
    </button>
  )
  return (
    <div className={`inline-flex items-center rounded-full border border-ergo-border bg-ergo-raised p-0.5 ${className}`} role="group" aria-label="Explorer mode">
      {btn('easy', 'Easy', 'What happened, in plain words')}
      {btn('advanced', 'Advanced', 'Every box, register and script')}
    </div>
  )
}

// Sent → in a block → final (10 confirmations: deep enough that no
// reorganization will undo it in practice).
export const FINAL_CONFIRMATIONS = 10

export function TxProgress({ pending, confirmations, timestamp, height }: { pending: boolean; confirmations: number; timestamp: number | null; height: number | null }) {
  const steps = [
    { title: 'Sent', detail: timestamp ? timeAgo(timestamp) : '', done: true },
    { title: pending ? 'Waiting for a block' : `In block ${height?.toLocaleString() ?? ''}`, detail: pending ? 'usually within 2 minutes' : `${confirmations} confirmation${confirmations === 1 ? '' : 's'}`, done: !pending },
    {
      title: 'Final',
      detail: confirmations >= FINAL_CONFIRMATIONS ? 'can’t be undone' : `after ${FINAL_CONFIRMATIONS} confirmations (~${Math.max(1, (FINAL_CONFIRMATIONS - confirmations) * 2)} min)`,
      done: confirmations >= FINAL_CONFIRMATIONS,
    },
  ]
  const current = steps.findIndex((s) => !s.done)
  return (
    <ol className="flex items-start gap-0 w-full">
      {steps.map((s, i) => (
        <li key={i} className="flex-1 min-w-0">
          <div className="flex items-center">
            <span
              className={`w-3 h-3 rounded-full flex-none ${s.done ? 'bg-ergo-up' : i === current ? 'bg-yellow-400 animate-pulse' : 'bg-ergo-border'}`}
            />
            {i < steps.length - 1 && <span className={`h-0.5 flex-1 mx-1 ${steps[i + 1].done ? 'bg-ergo-up' : 'bg-ergo-border'}`} />}
          </div>
          <div className={`text-xs font-semibold mt-1 ${s.done ? '' : 'text-ergo-muted'}`}>{s.title}</div>
          <div className="text-[11px] text-ergo-muted truncate">{s.detail}</div>
        </li>
      ))}
    </ol>
  )
}
