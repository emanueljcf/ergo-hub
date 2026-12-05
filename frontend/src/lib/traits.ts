// NFT traits and the explicit-content flag, as Ergo NFTs carry them
// (backend/src/nft/traits.ts reads them back):
// - a single NFT: EIP-24 issuer box R6 (properties, (levels, stats)) and R8
//   ("explicit" = 0x01);
// - a collection item: every item of a drop shares the drop box as issuer,
//   so its own traits go in its description, as JSON:
//   {"description": "...", "properties": {...}, "levels": {"k": [v, max]}, "stats": {...}}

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

export const hasTraits = (t: NftTraits | null | undefined): t is NftTraits => !!t && t.properties.length + t.levels.length + t.stats.length > 0

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
const utf8 = (s: string) => new TextEncoder().encode(s)

function vlq(n: number): string {
  let z = n
  const out: number[] = []
  do {
    let b = z & 0x7f
    z = Math.floor(z / 128)
    if (z) b |= 0x80
    out.push(b)
  } while (z)
  return out.map((b) => b.toString(16).padStart(2, '0')).join('')
}
const int = (n: number) => vlq(n >= 0 ? n * 2 : -n * 2 - 1)
const bytes = (h: string) => `${vlq(h.length / 2)}${h}`
const textBytes = (s: string) => bytes(hex(utf8(s)))

// Only what a value can hold: trimmed, non-empty keys, whole numbers within 0..max.
export function cleanTraits(t: NftTraits): NftTraits {
  const num = (list: NumericTrait[]) =>
    list
      .filter((e) => e.key.trim() && Number.isInteger(e.value) && Number.isInteger(e.max) && e.max > 0 && e.value >= 0 && e.value <= e.max)
      .map((e) => ({ key: e.key.trim(), value: e.value, max: e.max }))
  return {
    properties: t.properties.filter((p) => p.key.trim() && p.value.trim()).map((p) => ({ key: p.key.trim(), value: p.value.trim() })),
    levels: num(t.levels),
    stats: num(t.stats),
  }
}

const R6_TYPE = '3c0c3c0e0e3c0c3c0e580c3c0e58'

export function encodeTraitsR6(t: NftTraits): string {
  const c = cleanTraits(t)
  const numeric = (list: NumericTrait[]) => `${vlq(list.length)}${list.map((e) => `${textBytes(e.key)}${int(e.value)}${int(e.max)}`).join('')}`
  return `${R6_TYPE}${vlq(c.properties.length)}${c.properties.map((p) => `${textBytes(p.key)}${textBytes(p.value)}`).join('')}${numeric(c.levels)}${numeric(c.stats)}`
}

// EIP-24 R8: Coll[(Coll[Byte], Coll[Byte])]. Values are raw bytes (hex).
export function encodeInfoR8(entries: { key: string; valueHex: string }[]): string {
  return `0c3c0e0e${vlq(entries.length)}${entries.map((e) => `${textBytes(e.key)}${bytes(e.valueHex)}`).join('')}`
}

export const EXPLICIT_ENTRY = { key: 'explicit', valueHex: '01' }

// A collection item's description: plain text when it has no traits, our
// JSON when it does.
export function itemDescription(text: string, traits: NftTraits | null): string {
  const t = traits ? cleanTraits(traits) : null
  if (!hasTraits(t)) return text
  const out: Record<string, unknown> = { description: text }
  if (t.properties.length) out.properties = Object.fromEntries(t.properties.map((p) => [p.key, p.value]))
  if (t.levels.length) out.levels = Object.fromEntries(t.levels.map((e) => [e.key, [e.value, e.max]]))
  if (t.stats.length) out.stats = Object.fromEntries(t.stats.map((e) => [e.key, [e.value, e.max]]))
  return JSON.stringify(out)
}

// EIP-34 collection socials (issuer box R6): lowercase names, as the EIP asks.
export const SOCIALS = ['website', 'twitter', 'discord', 'telegram', 'instagram'] as const
export type Socials = Partial<Record<(typeof SOCIALS)[number], string>>

export function encodeSocialsR6(s: Socials): string {
  return encodeInfoR8(
    SOCIALS.filter((k) => s[k]?.trim()).map((k) => ({ key: k, valueHex: hex(utf8(s[k]!.trim())) })),
  )
}

// ---- per-item details for a collection (Create → Collection) ----
// CSV, one row per item in order, with a header row: "name" and
// "description" columns are those; "level:Power" / "stat:Age" columns hold
// "7/10"; every other column is a property (empty cells are skipped).
// Or JSON: an array of {name?, description?, properties?: {k: v} | [{trait_type, value}],
// levels?: {k: [v, max]}, stats?: {k: [v, max]}} (also "attributes").

export interface ItemDetails {
  name?: string
  description?: string
  traits: NftTraits
}

function csvRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++
      else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ',' || c === ';' || c === '\t') row.push(cell), (cell = '')
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      if (row.some((x) => x.trim())) rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  row.push(cell)
  if (row.some((x) => x.trim())) rows.push(row)
  return rows
}

const fraction = (s: string): [number, number] | null => {
  const m = /^\s*(\d+)\s*(?:\/|of)\s*(\d+)\s*$/i.exec(s)
  return m ? [Number(m[1]), Number(m[2])] : null
}

function fromJsonItem(o: unknown): ItemDetails | string {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return 'each entry must be an object'
  const e = o as Record<string, unknown>
  const t: NftTraits = { properties: [], levels: [], stats: [] }
  const props = e.properties ?? e.attributes ?? e.traits
  if (Array.isArray(props)) {
    for (const a of props) {
      const x = a as Record<string, unknown>
      const key = x?.trait_type ?? x?.key ?? x?.type
      if (typeof key === 'string' && (typeof x.value === 'string' || typeof x.value === 'number')) t.properties.push({ key, value: String(x.value) })
    }
  } else if (props && typeof props === 'object') {
    for (const [k, v] of Object.entries(props)) if (typeof v === 'string' || typeof v === 'number') t.properties.push({ key: k, value: String(v) })
  }
  for (const kind of ['levels', 'stats'] as const) {
    const list = e[kind]
    if (list && typeof list === 'object')
      for (const [k, v] of Object.entries(list)) {
        const p = Array.isArray(v) && v.length === 2 ? [Number(v[0]), Number(v[1])] : typeof v === 'string' ? fraction(v) : null
        if (!p) return `“${k}” must be [value, max]`
        t[kind].push({ key: k, value: p[0], max: p[1] })
      }
  }
  return { name: typeof e.name === 'string' ? e.name.trim() || undefined : undefined, description: typeof e.description === 'string' ? e.description : undefined, traits: t }
}

export function parseItemDetails(text: string): ItemDetails[] | string {
  const src = text.trim()
  if (!src) return []
  if (src.startsWith('[')) {
    let arr: unknown
    try {
      arr = JSON.parse(src)
    } catch {
      return 'That JSON doesn’t parse'
    }
    if (!Array.isArray(arr)) return 'The JSON must be an array, one entry per item'
    const out: ItemDetails[] = []
    for (let i = 0; i < arr.length; i++) {
      const d = fromJsonItem(arr[i])
      if (typeof d === 'string') return `Item ${i + 1}: ${d}`
      out.push(d)
    }
    return out
  }
  const [head, ...rows] = csvRows(src)
  const cols = head.map((h) => h.trim())
  if (!cols.some(Boolean)) return 'The first row must name the columns'
  const out: ItemDetails[] = []
  for (let r = 0; r < rows.length; r++) {
    const d: ItemDetails = { traits: { properties: [], levels: [], stats: [] } }
    for (let c = 0; c < cols.length; c++) {
      const col = cols[c]
      const v = (rows[r][c] ?? '').trim()
      if (!col || !v) continue
      const lc = col.toLowerCase()
      if (lc === 'name') d.name = v
      else if (lc === 'description') d.description = v
      else if (/^(level|stat):/i.test(col)) {
        const p = fraction(v)
        if (!p) return `Row ${r + 2}, ${col}: write it as value/max, e.g. 7/10`
        d.traits[lc.startsWith('level') ? 'levels' : 'stats'].push({ key: col.slice(col.indexOf(':') + 1).trim(), value: p[0], max: p[1] })
      } else d.traits.properties.push({ key: col, value: v })
    }
    out.push(d)
  }
  return out
}
