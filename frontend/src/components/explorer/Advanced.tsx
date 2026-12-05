// Advanced mode: everything about a transaction's boxes. A flow diagram of
// ERG from input boxes to output boxes, then each box in full: address and
// its kind, value, tokens, every register decoded, the ErgoTree with its
// constants and template hash, where it came from and where it went, and
// how far it is from storage rent.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, ChevronRight, Loader2 } from 'lucide-react'
import { assetAmount, ergOf, isFeeAddress, shortId, type XBox, type XScript } from '../../lib/explorer.ts'
import { nameOf } from '../../lib/txStory.ts'
import { AssetIcon, CopyButton, Identicon, isContractAddress, usd, useUsd } from './Visual.tsx'

// ---- flow diagram ----

const W = 1000
const COL_IN = 300
const COL_OUT = 690
const BAR = 12
const GAP = 8

function hue(address: string): number {
  let h = 0
  for (let i = 0; i < address.length; i++) h = (h * 31 + address.charCodeAt(i)) >>> 0
  return h % 360
}

// UTXO transactions don't say which input paid which output: like other
// explorers, the inputs' ERG is laid out in order and poured into the
// outputs in order, so each band's width is to scale.
export function TxSankey({ inputs, outputs }: { inputs: XBox[]; outputs: XBox[] }) {
  const ins = inputs.filter((b) => b.address)
  if (ins.length === 0 || outputs.length === 0) return null
  const totalIn = ins.reduce((t, b) => t + Number(b.value), 0)
  const totalOut = outputs.reduce((t, b) => t + Number(b.value), 0)
  const total = Math.max(totalIn, totalOut, 1)
  const rows = Math.max(ins.length, outputs.length)
  // Every box gets room for its label; the rest of the height is shared by value.
  const MIN = 18
  const usable = Math.max(120, Math.min(480, rows * 30))
  const H = usable + rows * (MIN + GAP) + 20
  const scale = (v: number) => MIN + (v / total) * usable

  const layout = (boxes: XBox[]) => {
    let y = 10
    return boxes.map((b) => {
      const h = scale(Number(b.value))
      const r = { b, y, h }
      y += h + GAP
      return r
    })
  }
  const L = layout(ins)
  const R = layout(outputs)
  const changeAddrs = new Set(ins.map((b) => b.address))

  // Pour inputs into outputs in order.
  const bands: { d: string; color: string; title: string }[] = []
  let i = 0
  let j = 0
  let leftIn = Number(L[0]?.b.value ?? 0)
  let leftOut = Number(R[0]?.b.value ?? 0)
  const offIn = L.map(() => 0)
  const offOut = R.map(() => 0)
  while (i < L.length && j < R.length) {
    const v = Math.min(leftIn, leftOut)
    if (v > 0) {
      const hIn = (v / Number(L[i].b.value || 1)) * L[i].h
      const hOut = (v / Number(R[j].b.value || 1)) * R[j].h
      const y0 = L[i].y + offIn[i]
      const y1 = R[j].y + offOut[j]
      const x0 = COL_IN + BAR
      const x1 = COL_OUT
      const mx = (x0 + x1) / 2
      bands.push({
        d: `M${x0},${y0} C${mx},${y0} ${mx},${y1} ${x1},${y1} L${x1},${y1 + hOut} C${mx},${y1 + hOut} ${mx},${y0 + hIn} ${x0},${y0 + hIn} Z`,
        color: `hsl(${hue(L[i].b.address)} 70% 55%)`,
        title: `${ergOf(BigInt(Math.round(v)))} ERG: input #${i} → output #${j}`,
      })
      offIn[i] += hIn
      offOut[j] += hOut
    }
    leftIn -= v
    leftOut -= v
    if (leftIn <= 0) {
      i++
      leftIn = Number(L[i]?.b.value ?? 0)
    }
    if (leftOut <= 0) {
      j++
      leftOut = Number(R[j]?.b.value ?? 0)
    }
  }

  const label = (b: XBox) => (isFeeAddress(b.address) ? 'Miner fee' : nameOf({ address: b.address, label: b.label ?? null }))
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="How ERG flowed from input boxes to output boxes">
      {bands.map((b, k) => (
        <path key={k} d={b.d} fill={b.color} fillOpacity={0.28} stroke={b.color} strokeOpacity={0.5} strokeWidth={0.5}>
          <title>{b.title}</title>
        </path>
      ))}
      {L.map((r, k) => (
        <a key={`i${k}`} href={`#box-${r.b.boxId}`}>
          <rect x={COL_IN} y={r.y} width={BAR} height={r.h} rx={2} fill={`hsl(${hue(r.b.address)} 70% 55%)`} />
          <text x={COL_IN - 8} y={r.y + r.h / 2} textAnchor="end" dominantBaseline="middle" fontSize="13" fill="#C9D1D9">
            <tspan fill="#8B949E">#{k} </tspan>
            {label(r.b)} · {ergOf(BigInt(r.b.value), 3)} ERG{r.b.assets.length ? ` +${r.b.assets.length}` : ''}
          </text>
        </a>
      ))}
      {R.map((r, k) => {
        const fee = isFeeAddress(r.b.address)
        const change = changeAddrs.has(r.b.address)
        return (
          <a key={`o${k}`} href={`#box-${r.b.boxId}`}>
            <rect x={COL_OUT} y={r.y} width={BAR} height={r.h} rx={2} fill={fee ? '#D29922' : `hsl(${hue(r.b.address)} 70% 55%)`} />
            <text x={COL_OUT + BAR + 8} y={r.y + r.h / 2} dominantBaseline="middle" fontSize="13" fill="#C9D1D9">
              <tspan fill="#8B949E">#{k} </tspan>
              {label(r.b)} · {ergOf(BigInt(r.b.value), 3)} ERG{r.b.assets.length ? ` +${r.b.assets.length}` : ''}
              {change && !fee ? <tspan fill="#8B949E"> (change)</tspan> : null}
            </text>
          </a>
        )
      })}
    </svg>
  )
}

// ---- one box, in full ----

const STORAGE_PERIOD = 1_051_200 // blocks (~4 years): after this a box can be charged storage rent

function kindOf(b: XBox): string {
  if (isFeeAddress(b.address)) return 'Miner fee'
  if (b.address.startsWith('9')) return 'P2PK wallet'
  if (b.address.startsWith('8')) return 'P2SH'
  return 'P2S contract'
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] gap-2 py-1 border-t border-ergo-border/40 first:border-t-0">
      <span className="text-ergo-muted">{k}</span>
      <span className="min-w-0 break-all">{children}</span>
    </div>
  )
}

function ScriptPanel({ tree }: { tree: string }) {
  const [info, setInfo] = useState<XScript | null>(null)
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle')
  const load = () => {
    setState('loading')
    fetch('/api/explorer/script', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ergoTree: tree }) })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: XScript) => (setInfo(d), setState('idle')))
      .catch(() => setState('error'))
  }
  return (
    <div className="space-y-1.5">
      <div className="font-mono text-[11px] bg-ergo-dark/70 rounded p-2 max-h-28 overflow-auto break-all">
        {tree} <CopyButton text={tree} />
      </div>
      {!info && (
        <button type="button" onClick={load} disabled={state === 'loading'} className="text-ergo-orange hover:underline inline-flex items-center gap-1">
          {state === 'loading' && <Loader2 size={11} className="animate-spin" />} Inspect the script (header, constants, template)
        </button>
      )}
      {state === 'error' && <span className="text-ergo-down"> Couldn’t read this script.</span>}
      {info && (
        <div className="rounded bg-ergo-dark/50 p-2 space-y-1">
          <div>
            {info.kind} · ErgoTree v{info.version} · {info.size.toLocaleString()} bytes{info.constantSegregation ? ' · constants segregated' : ''}
            {info.hasSize ? ' · size in header' : ''}
          </div>
          {info.templateHash && (
            <div>
              Template hash <span className="font-mono">{shortId(info.templateHash, 10)}</span> <CopyButton text={info.templateHash} />
              <span className="text-ergo-muted"> (same for every box of this contract, whatever its parameters)</span>
            </div>
          )}
          {info.constants.length > 0 && (
            <div className="space-y-0.5">
              <div className="text-ergo-muted">Constants ({info.constants.length})</div>
              {info.constants.map((c) => (
                <div key={c.key} className="font-mono text-[11px] break-all">
                  <span className="text-ergo-muted">{c.key}</span> <span className="text-sky-300">{c.type}</span> {c.text != null ? `“${c.text}”` : (c.value ?? c.hex)}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export function BoxDetail({ box, role, index, tip, change }: { box: XBox; role: 'input' | 'output' | 'data'; index: number; tip: number | null; change?: boolean }) {
  const [showScript, setShowScript] = useState(false)
  const { erg, token } = useUsd()
  const unresolved = role !== 'output' && box.address === ''
  const age = tip != null && box.creationHeight != null ? tip - box.creationHeight : null
  const roleText = role === 'input' ? 'Input' : role === 'data' ? 'Data input' : 'Output'
  return (
    <div id={`box-${box.boxId}`} className="rounded-lg border border-ergo-border bg-ergo-raised/40 p-3 text-xs space-y-2 min-w-0 scroll-mt-20 target:border-ergo-orange">
      <div className="flex items-start gap-2">
        {!unresolved && <Identicon address={box.address} size={28} contract={isContractAddress(box.address)} />}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-ergo-muted">#{index}</span>
            <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] uppercase tracking-wide">{roleText}</span>
            {!unresolved && <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-ergo-muted">{kindOf(box)}</span>}
            {change && <span className="rounded bg-sky-500/15 text-sky-300 px-1.5 py-0.5 text-[10px]">Change</span>}
            {role === 'output' && (box.spentTxId ? <span className="rounded bg-white/5 text-ergo-muted px-1.5 py-0.5 text-[10px]">Spent</span> : <span className="rounded bg-ergo-up/15 text-ergo-up px-1.5 py-0.5 text-[10px]">Unspent</span>)}
          </div>
          {unresolved ? (
            <span className="font-mono text-ergo-muted">{shortId(box.boxId)}</span>
          ) : (
            <Link to={`/address/${box.address}`} className="block font-semibold hover:text-ergo-orange truncate" title={box.address}>
              {isFeeAddress(box.address) ? 'Miner fee' : nameOf({ address: box.address, label: box.label ?? null })}
            </Link>
          )}
        </div>
        {!unresolved && (
          <div className="text-right whitespace-nowrap">
            <div className="font-mono font-semibold text-sm">{ergOf(BigInt(box.value), 9)} ERG</div>
            <div className="text-ergo-muted">{usd(erg(BigInt(box.value)))}</div>
          </div>
        )}
      </div>

      {box.assets.length > 0 && (
        <div className="rounded bg-ergo-dark/40 p-2 space-y-1">
          {box.assets.map((a, k) => (
            <div key={`${a.tokenId}-${k}`} className="flex items-center gap-2">
              <AssetIcon tokenId={a.tokenId} name={a.name} size={16} />
              <Link to={`/token/${a.tokenId}`} className="truncate hover:text-ergo-orange flex-1 min-w-0" title={a.tokenId}>
                {a.name ?? shortId(a.tokenId, 6)} <span className="font-mono text-ergo-muted">{shortId(a.tokenId, 4)}</span>
              </Link>
              <span className="font-mono">{assetAmount(a, false, a.decimals ?? 0)}</span>
              <span className="text-ergo-muted w-14 text-right">{usd(token(a))}</span>
            </div>
          ))}
        </div>
      )}

      <div>
        <Row k="Box id">
          <span className="font-mono">{box.boxId}</span> <CopyButton text={box.boxId} />
        </Row>
        {!unresolved && (
          <Row k="Address">
            <Link to={`/address/${box.address}`} className="font-mono text-ergo-orange hover:underline">
              {box.address.length > 120 ? shortId(box.address, 40) : box.address}
            </Link>{' '}
            <CopyButton text={box.address} />
          </Row>
        )}
        {box.creationHeight != null && (
          <Row k="Created at">
            height {box.creationHeight.toLocaleString()}
            {age != null && age >= 0 && <span className="text-ergo-muted"> · {age.toLocaleString()} blocks old</span>}
          </Row>
        )}
        {role !== 'output' && box.createdTxId && (
          <Row k="Came from">
            <Link className="font-mono text-ergo-orange hover:underline" to={`/tx/${box.createdTxId}`}>
              {shortId(box.createdTxId, 10)}
            </Link>
            {box.index != null && <span className="text-ergo-muted"> · output #{box.index}</span>}
          </Row>
        )}
        {role === 'output' && (
          <Row k="Went to">
            {box.spentTxId ? (
              <Link className="font-mono text-ergo-orange hover:underline" to={`/tx/${box.spentTxId}`}>
                {shortId(box.spentTxId, 10)}
              </Link>
            ) : (
              <span className="text-ergo-up">Not spent yet</span>
            )}
          </Row>
        )}
        {role === 'output' && !box.spentTxId && age != null && box.creationHeight != null && (
          <Row k="Storage rent">
            {age >= STORAGE_PERIOD ? (
              <span className="text-yellow-300">Due: this box is over 4 years old and can be charged rent by miners</span>
            ) : (
              <span className="text-ergo-muted">
                not before height {(box.creationHeight + STORAGE_PERIOD).toLocaleString()} (~{((STORAGE_PERIOD - age) / 262_800).toFixed(1)} years)
              </span>
            )}
          </Row>
        )}
      </div>

      {box.registers.length > 0 && (
        <div className="space-y-1">
          <div className="text-ergo-muted">Registers</div>
          {box.registers.map((r) => (
            <div key={r.key} className="rounded bg-ergo-dark/50 p-1.5">
              <div className="flex items-center gap-2">
                <span className="font-semibold">{r.key}</span>
                {r.type && <span className="font-mono text-sky-300">{r.type}</span>}
                <span className="ml-auto">
                  <CopyButton text={r.hex} label="hex" />
                </span>
              </div>
              {r.text != null && <div className="break-all">“{r.text}”</div>}
              <div className="font-mono break-all text-ergo-muted">{r.value ?? r.hex}</div>
            </div>
          ))}
        </div>
      )}

      {box.ergoTree && (
        <div>
          <button type="button" onClick={() => setShowScript((s) => !s)} className="inline-flex items-center gap-0.5 text-ergo-muted hover:text-ergo-text">
            {showScript ? <ChevronDown size={12} /> : <ChevronRight size={12} />} Script (ErgoTree, {box.ergoTree.length / 2} bytes)
          </button>
          {showScript && <ScriptPanel tree={box.ergoTree} />}
        </div>
      )}
    </div>
  )
}
