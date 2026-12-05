// NFT traits and the explicit-content flag, from the places Ergo NFTs keep
// them. Pure: callers pass decoded register values (ergo-lib's to_js) and
// raw description text.
//
// - EIP-24 issuer box R6: (properties, (levels, stats)), where properties
//   are (key, value) text pairs and levels/stats are (key, (value, max)).
// - EIP-24 issuer box R8: (key, value) pairs; "explicit" = 0x01 when the
//   artwork is explicit.
// - The token's description as JSON. Ours (Create → Collection writes this
//   for per-item traits, since all items of a drop share one issuer box):
//     {"description": "...", "properties": {"Background": "Blue"},
//      "levels": {"Power": [7, 10]}, "stats": {"Age": [25, 50]}}
//   Others seen on chain: a flat object (or a one-element array of one) of
//   text/number values, e.g. {"creator": "x", "rarity": "Common"}, and
//   OpenSea-style "attributes": [{"trait_type": "Eyes", "value": "Blue"}].

export interface NumericTrait {
  key: string
  value: number
  max: number
}

export interface NftTraits {
  properties: { key: string; value: string }[]
  levels: NumericTrait[]
  stats: NumericTrait[]
}

export const EMPTY_TRAITS: NftTraits = { properties: [], levels: [], stats: [] }

export const hasTraits = (t: NftTraits | null | undefined): t is NftTraits =>
  !!t && t.properties.length + t.levels.length + t.stats.length > 0

const text = (v: unknown): string | null => {
  if (v instanceof Uint8Array) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(v)
    } catch {
      return null
    }
  }
  return typeof v === 'string' ? v : null
}

const LIMIT = 100 // per list: no NFT needs more, and it bounds what a hostile one can make us store

function numericList(list: unknown): NumericTrait[] {
  if (!Array.isArray(list)) return []
  const out: NumericTrait[] = []
  for (const e of list.slice(0, LIMIT)) {
    if (!Array.isArray(e) || e.length !== 2) continue
    const key = text(e[0])
    const vm = e[1]
    if (key == null || !Array.isArray(vm) || typeof vm[0] !== 'number' || typeof vm[1] !== 'number') continue
    out.push({ key: key.slice(0, 100), value: vm[0], max: vm[1] })
  }
  return out
}

// R6 as ergo-lib's to_js gives it: [props, [levels, stats]], byte arrays as
// Uint8Array. Null when it isn't that shape.
export function traitsFromR6(js: unknown): NftTraits | null {
  if (!Array.isArray(js) || js.length !== 2 || !Array.isArray(js[0]) || !Array.isArray(js[1]) || js[1].length !== 2) return null
  const properties: NftTraits['properties'] = []
  for (const e of (js[0] as unknown[]).slice(0, LIMIT)) {
    if (!Array.isArray(e) || e.length !== 2) continue
    const key = text(e[0])
    const value = text(e[1])
    if (key != null && value != null) properties.push({ key: key.slice(0, 100), value: value.slice(0, 500) })
  }
  return { properties, levels: numericList(js[1][0]), stats: numericList(js[1][1]) }
}

// R8: true only when "explicit" is present and 0x01.
export function explicitFromR8(js: unknown): boolean {
  if (!Array.isArray(js)) return false
  return js.some((e) => Array.isArray(e) && text(e[0])?.toLowerCase() === 'explicit' && e[1] instanceof Uint8Array && e[1].length === 1 && e[1][0] === 1)
}

// Keys that are content, not traits.
const NOT_TRAITS = new Set(['name', 'description', 'image', 'audio', 'video', 'url', 'animation_url', 'external_url', 'image_url', 'media', 'files', 'cover'])

const pairList = (v: unknown): [number, number] | null =>
  Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'number' ? [v[0], v[1]] : null

function fromObject(obj: Record<string, unknown>): NftTraits {
  const t: NftTraits = { properties: [], levels: [], stats: [] }
  const ours = ['properties', 'levels', 'stats'].some((k) => typeof obj[k] === 'object' && obj[k] !== null && !Array.isArray(obj[k]))
  if (ours) {
    const props = obj.properties
    if (props && typeof props === 'object')
      for (const [k, v] of Object.entries(props as Record<string, unknown>).slice(0, LIMIT))
        if (typeof v === 'string' || typeof v === 'number') t.properties.push({ key: k.slice(0, 100), value: String(v).slice(0, 500) })
    for (const kind of ['levels', 'stats'] as const) {
      const list = obj[kind]
      if (list && typeof list === 'object')
        for (const [k, v] of Object.entries(list as Record<string, unknown>).slice(0, LIMIT)) {
          const p = pairList(v)
          if (p) t[kind].push({ key: k.slice(0, 100), value: p[0], max: p[1] })
        }
    }
    return t
  }
  // OpenSea-style attributes / traits arrays.
  for (const k of ['attributes', 'traits']) {
    const list = obj[k]
    if (Array.isArray(list)) {
      for (const a of list.slice(0, LIMIT)) {
        if (!a || typeof a !== 'object') continue
        const e = a as Record<string, unknown>
        const key = e.trait_type ?? e.type ?? e.key ?? e.name
        const value = e.value
        if (typeof key === 'string' && (typeof value === 'string' || typeof value === 'number')) {
          if (typeof value === 'number' && typeof e.max_value === 'number') t.levels.push({ key, value, max: e.max_value })
          else t.properties.push({ key: key.slice(0, 100), value: String(value).slice(0, 500) })
        }
      }
      if (hasTraits(t)) return t
    } else if (list && typeof list === 'object') {
      for (const [key, v] of Object.entries(list as Record<string, unknown>).slice(0, LIMIT))
        if (typeof v === 'string' || typeof v === 'number') t.properties.push({ key: key.slice(0, 100), value: String(v).slice(0, 500) })
      if (hasTraits(t)) return t
    }
  }
  // A flat object of plain values: each one a property.
  for (const [k, v] of Object.entries(obj).slice(0, LIMIT)) {
    if (NOT_TRAITS.has(k.toLowerCase())) continue
    if (typeof v === 'string' && v.length <= 500 && !/^https?:\/\/|^ipfs:\/\//i.test(v)) t.properties.push({ key: k.slice(0, 100), value: v })
    else if (typeof v === 'number' || typeof v === 'boolean') t.properties.push({ key: k.slice(0, 100), value: String(v) })
  }
  return t
}

// The description's own text and any traits it carries.
export function fromDescription(raw: string | null): { text: string | null; traits: NftTraits | null } {
  if (!raw) return { text: null, traits: null }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { text: raw, traits: null }
  }
  if (Array.isArray(parsed) && parsed.length === 1) parsed = parsed[0]
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { text: raw, traits: null }
  let obj = parsed as Record<string, unknown>
  // CIP-25-like {"721": {"<collection>": {...}}}
  const wrapped = obj['721']
  if (wrapped && typeof wrapped === 'object') {
    const inner = Object.values(wrapped as Record<string, unknown>)[0]
    if (inner && typeof inner === 'object') obj = inner as Record<string, unknown>
  }
  const traits = fromObject(obj)
  return { text: typeof obj.description === 'string' ? obj.description : null, traits: hasTraits(traits) ? traits : null }
}

// Issuer-box traits win; the description's fill in when R6 has none.
export function mergeTraits(fromR6: NftTraits | null, fromDesc: NftTraits | null): NftTraits | null {
  if (hasTraits(fromR6)) return fromR6
  return hasTraits(fromDesc) ? fromDesc : null
}

// Statistical rarity over a set of items (e.g. a drop's whole item list):
// each item's score is the sum over its properties of 1 / (share of items
// with that value); rank 1 = rarest. Items without traits get no rank.
export function rarityRanks(items: (NftTraits | null)[]): ({ rank: number; score: number } | null)[] {
  const withTraits = items.filter(hasTraits)
  if (withTraits.length < 2) return items.map(() => null)
  const counts = new Map<string, number>()
  const keyOf = (k: string, v: string) => `${k.toLowerCase()}\u0000${v.toLowerCase()}`
  for (const t of withTraits) for (const p of t.properties) counts.set(keyOf(p.key, p.value), (counts.get(keyOf(p.key, p.value)) ?? 0) + 1)
  const n = withTraits.length
  const scores = items.map((t) => (hasTraits(t) ? t.properties.reduce((s, p) => s + n / (counts.get(keyOf(p.key, p.value)) ?? n), 0) : null))
  const sorted = scores.filter((s): s is number => s != null).sort((a, b) => b - a)
  return scores.map((s) => (s == null ? null : { rank: sorted.indexOf(s) + 1, score: Math.round(s * 100) / 100 }))
}
