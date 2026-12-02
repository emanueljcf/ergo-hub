export interface DonutSlice {
  key: string
  label: string
  value: number // USD-denominated weight used for every slice's size, including the "no value" one (see PortfolioPanels)
  valueErg: number
  color: string
  count: number
  noValue?: boolean
}

interface Props {
  slices: DonutSlice[]
  size?: number
  strokeWidth?: number
  hoveredKey?: string | null
  onHover?: (slice: DonutSlice | null) => void
}

function polarPoint(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) }
}

// Angles start at -90deg (12 o'clock, how a donut/pie is normally read)
// and increase clockwise — SVG's own 0deg is 3 o'clock, so everything
// below is offset by -90 up front instead of rotating the whole <svg>
// with CSS, which would rotate the percentage labels too.
function describeArc(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const start = polarPoint(cx, cy, r, startDeg)
  const end = polarPoint(cx, cy, r, endDeg)
  const largeArc = endDeg - startDeg > 180 ? 1 : 0
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} 1 ${end.x} ${end.y}`
}

// A slice's true share can be too thin to see or aim a cursor at (found
// live: MEW at well under 1% of a wallet). The real percentage shown in
// the tooltip/center label is never touched by this — only how wide its
// arc is *drawn* gets a floor, same honest tradeoff a bar chart makes
// giving a near-zero value a sliver of visible height instead of nothing.
//
// The floor itself shrinks as there are more segments to fit — otherwise
// a ring with many small-but-still-individually-shown holdings would have
// floored slices alone eating an unreasonable chunk of the circle (30
// segments at a flat 2.5% floor would need 75% just for that, barely
// leaving room for whatever's actually large). In practice the ring caps
// at MAX_DONUT_SLICES individual slices plus "Other"/"No value" (8 max as
// of this writing), so the 10/20-segment tiers below are headroom for if
// that cap ever grows, not something reachable today.
function minSliceFraction(segmentCount: number): number {
  if (segmentCount >= 20) return 0.005
  if (segmentCount >= 10) return 0.01
  if (segmentCount >= 5) return 0.02
  return 0.025
}

// Every segment below the floor gets exactly that share; what's left over
// (1 - floored segments' total) is divided back among the rest
// proportionally to their real weight, so they still sum to a full circle.
function floorFractions(values: number[]): number[] {
  const total = values.reduce((s, v) => s + v, 0)
  if (total <= 0) return values.map(() => 0)
  const floor = minSliceFraction(values.length)
  const raw = values.map((v) => v / total)
  const small = raw.map((f) => f < floor)
  const smallCount = small.filter(Boolean).length
  const bigSum = raw.reduce((s, f, i) => (small[i] ? s : s + f), 0)
  const leftover = 1 - smallCount * floor
  // Every segment undersized at once (e.g. a wallet with many near-equal
  // dust-ish holdings) — no "big" slices left to hand the leftover to, so
  // just split the circle evenly instead.
  if (bigSum <= 0) return raw.map(() => 1 / raw.length)
  return raw.map((f, i) => (small[i] ? floor : (f / bigSum) * leftover))
}

// Built from arc <path>s, not the stroke-dasharray-on-a-circle trick this
// used before — each slice is now its own independent element, which is
// what makes a per-slice hover highlight (dimming every other slice)
// possible without throwing off any other slice's alignment.
export function PortfolioDonut({ slices, size = 132, strokeWidth = 16, hoveredKey, onHover }: Props) {
  const radius = (size - strokeWidth) / 2
  const cx = size / 2
  const cy = size / 2
  const segments = slices.filter((s) => s.value > 0)
  const fractions = floorFractions(segments.map((s) => s.value))

  let angle = -90
  const arcs = segments.map((s, i) => {
    // A full-circle slice (only one segment) can't be drawn as an exact
    // 360deg arc — same start/end point degenerates to nothing — so it's
    // shaved a hair short instead.
    const sweep = Math.min(fractions[i] * 360, 359.99)
    const startDeg = angle
    const endDeg = angle + sweep
    angle = endDeg
    return { slice: s, startDeg, endDeg }
  })

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="flex-none">
      <circle cx={cx} cy={cy} r={radius} fill="none" stroke="#242A33" strokeWidth={strokeWidth} />
      {arcs.map(({ slice, startDeg, endDeg }) => {
        const dimmed = hoveredKey != null && hoveredKey !== slice.key
        const d = describeArc(cx, cy, radius, startDeg, endDeg)
        return (
          <g key={slice.key}>
            {/* Highlighting a hovered slice by growing its stroke-width
                used to leave a flat butt-cap notch where it met its
                (unchanged) neighbors, and pushed the outer edge past the
                circle's own radius margin, clipping against the <svg>
                viewBox at the top of the ring. Dimming everything else
                instead keeps every arc at the same width always, so the
                geometry never changes. */}
            <path d={d} fill="none" stroke={slice.color} strokeWidth={strokeWidth} opacity={dimmed ? 0.35 : 1} className="transition-opacity duration-150 pointer-events-none" />
            {/* A second, invisible copy underneath with a much wider
                stroke — a thin real slice (MEW's whole problem) still
                gets a generous, easy-to-aim-at hover target this way,
                without widening what's actually visible and misstating
                its real share. */}
            <path
              d={d}
              fill="none"
              stroke="transparent"
              strokeWidth={strokeWidth + 24}
              style={{ pointerEvents: 'stroke' }}
              className="cursor-pointer"
              onMouseEnter={() => onHover?.(slice)}
              onMouseLeave={() => onHover?.(null)}
            />
          </g>
        )
      })}
    </svg>
  )
}
