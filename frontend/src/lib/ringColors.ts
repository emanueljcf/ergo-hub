function hexToHsl(hex: string): [h: number, s: number, l: number] {
  const r = parseInt(hex.slice(1, 3), 16) / 255
  const g = parseInt(hex.slice(3, 5), 16) / 255
  const b = parseInt(hex.slice(5, 7), 16) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h: number
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return [h * 60, s, l]
}

function hslToHex(h: number, s: number, l: number): string {
  h = ((h % 360) + 360) % 360
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  const [r, g, b] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  const toHex = (v: number) =>
    Math.round((v + m) * 255)
      .toString(16)
      .padStart(2, '0')
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase()
}

const HUE_CLASH_DEGREES = 30
// A desaturated gray (this app's "Other"/"No value" ring slices) never
// visually clashes with a saturated color no matter its hue — hue itself
// is close to meaningless once saturation gets this low.
const MIN_SATURATION_TO_CLASH = 0.12

function huesClash(aHex: string, bHex: string): boolean {
  const [h1, s1] = hexToHsl(aHex)
  const [h2, s2] = hexToHsl(bHex)
  if (s1 < MIN_SATURATION_TO_CLASH || s2 < MIN_SATURATION_TO_CLASH) return false
  const diff = Math.abs(h1 - h2)
  return Math.min(diff, 360 - diff) < HUE_CLASH_DEGREES
}

// Nudges a slice's color away from its ring neighbor's whenever the two
// are close enough in hue to blend together at a glance — the bug this
// fixed: a fallback-hashed token color landing right next to another
// similar one (or next to ERG's fixed orange) in ring order, with no
// visual gap between slices to tell them apart. Runs over the slices in
// their actual ring order, wrapping around (the last slice is adjacent to
// the first). `fixedKeys` never gets recolored itself (ERG keeps its real
// brand color always) — its neighbor moves instead. Two passes let a
// chain of three-plus similar colors in a row fully resolve, not just the
// first pair in it.
export function resolveRingColorClashes<T extends { key: string; color: string }>(slices: T[], fixedKeys: Set<string>): T[] {
  const result = slices.map((s) => ({ ...s }))
  const n = result.length
  if (n < 2) return result

  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const prev = result[(i - 1 + n) % n]
      const curr = result[i]
      if (!huesClash(prev.color, curr.color)) continue
      const mover = !fixedKeys.has(curr.key) ? curr : !fixedKeys.has(prev.key) ? prev : null
      if (!mover) continue
      const [h, s, l] = hexToHsl(mover.color)
      mover.color = hslToHex(h + 140, s, l)
    }
  }
  return result
}
