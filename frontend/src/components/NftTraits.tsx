import { X } from 'lucide-react'
import { hasTraits, type NftTraits, type NumericTrait } from '../lib/traits.ts'

// ---- showing ----

// An NFT's properties as chips, levels and stats as bars; `rarity` when the
// NFT belongs to a set ranked by it (e.g. a drop).
export function NftTraitsView({ traits, rarity, explicit }: { traits: NftTraits | null | undefined; rarity?: { rank: number; of: number } | null; explicit?: boolean }) {
  if (!hasTraits(traits) && !rarity && !explicit) return null
  return (
    <div className="space-y-2">
      {(rarity || explicit) && (
        <div className="flex flex-wrap gap-1.5 text-xs">
          {rarity && (
            <span className="rounded px-1.5 py-0.5 bg-ergo-orange/15 text-ergo-orange font-semibold" title="Statistical rarity: the rarer its properties within the collection, the better the rank">
              Rarity #{rarity.rank} of {rarity.of}
            </span>
          )}
          {explicit && <span className="rounded px-1.5 py-0.5 bg-ergo-down/15 text-ergo-down font-semibold">Explicit content</span>}
        </div>
      )}
      {hasTraits(traits) && traits.properties.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
          {traits.properties.map((p, i) => (
            <div key={i} className="rounded border border-ergo-border bg-ergo-dark/40 px-2 py-1 min-w-0">
              <div className="text-[10px] uppercase tracking-wide text-ergo-muted truncate" title={p.key}>
                {p.key}
              </div>
              <div className="text-xs font-semibold break-words">{p.value}</div>
            </div>
          ))}
        </div>
      )}
      {hasTraits(traits) &&
        [...traits.levels.map((t) => ({ ...t, kind: 'Level' })), ...traits.stats.map((t) => ({ ...t, kind: 'Stat' }))].map((t, i) => (
          <div key={i} className="text-xs">
            <div className="flex justify-between gap-2">
              <span className="text-ergo-muted truncate">{t.key}</span>
              <span className="font-mono">
                {t.value} / {t.max}
              </span>
            </div>
            <div className="h-1.5 rounded bg-ergo-border mt-0.5 overflow-hidden">
              <div className="h-full bg-ergo-orange" style={{ width: `${Math.min(100, (t.value / t.max) * 100)}%` }} />
            </div>
          </div>
        ))}
    </div>
  )
}

// ---- editing ----

export function TraitsEditor({ value, onChange }: { value: NftTraits; onChange: (t: NftTraits) => void }) {
  const input = 'rounded-md border border-ergo-border bg-ergo-dark px-2 py-1.5 text-sm outline-none focus:border-ergo-orange/60 min-w-0'
  const setProp = (i: number, k: 'key' | 'value', v: string) => onChange({ ...value, properties: value.properties.map((p, j) => (j === i ? { ...p, [k]: v } : p)) })
  const setNum = (kind: 'levels' | 'stats', i: number, patch: Partial<NumericTrait>) => onChange({ ...value, [kind]: value[kind].map((p, j) => (j === i ? { ...p, ...patch } : p)) })
  const num = (s: string) => (s === '' ? NaN : Number(s))
  const remove = (kind: keyof NftTraits, i: number) => onChange({ ...value, [kind]: value[kind].filter((_, j) => j !== i) })
  const del = (kind: keyof NftTraits, i: number) => (
    <button type="button" aria-label="Remove" className="text-ergo-muted hover:text-ergo-down flex-none" onClick={() => remove(kind, i)}>
      <X size={14} />
    </button>
  )
  return (
    <div className="space-y-2">
      {value.properties.map((p, i) => (
        <div key={`p${i}`} className="flex items-center gap-2">
          <input className={`${input} w-32`} placeholder="Trait, e.g. Background" value={p.key} maxLength={100} onChange={(e) => setProp(i, 'key', e.target.value)} />
          <input className={`${input} flex-1`} placeholder="Value, e.g. Blue" value={p.value} maxLength={500} onChange={(e) => setProp(i, 'value', e.target.value)} />
          {del('properties', i)}
        </div>
      ))}
      {(['levels', 'stats'] as const).map((kind) =>
        value[kind].map((t, i) => (
          <div key={`${kind}${i}`} className="flex items-center gap-2">
            <span className="text-[10px] uppercase text-ergo-muted w-10 flex-none">{kind === 'levels' ? 'Level' : 'Stat'}</span>
            <input className={`${input} flex-1`} placeholder="Name, e.g. Power" value={t.key} maxLength={100} onChange={(e) => setNum(kind, i, { key: e.target.value })} />
            <input className={`${input} w-16 text-right`} inputMode="numeric" value={Number.isNaN(t.value) ? '' : t.value} onChange={(e) => setNum(kind, i, { value: num(e.target.value) })} />
            <span className="text-xs text-ergo-muted">of</span>
            <input className={`${input} w-16 text-right`} inputMode="numeric" value={Number.isNaN(t.max) ? '' : t.max} onChange={(e) => setNum(kind, i, { max: num(e.target.value) })} />
            {del(kind, i)}
          </div>
        )),
      )}
      <div className="flex flex-wrap gap-3 text-xs font-semibold text-ergo-orange">
        <button type="button" className="hover:underline" onClick={() => onChange({ ...value, properties: [...value.properties, { key: '', value: '' }] })}>
          + Property
        </button>
        <button type="button" className="hover:underline" onClick={() => onChange({ ...value, levels: [...value.levels, { key: '', value: 1, max: 10 }] })}>
          + Level
        </button>
        <button type="button" className="hover:underline" onClick={() => onChange({ ...value, stats: [...value.stats, { key: '', value: 1, max: 100 }] })}>
          + Stat
        </button>
      </div>
    </div>
  )
}
