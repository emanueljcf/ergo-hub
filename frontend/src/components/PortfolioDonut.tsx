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

// Built from arc <path>s, not the stroke-dasharray-on-a-circle trick this
// used before — each slice is now its own independent element, which is
// what makes a per-slice hover highlight (dimming every other slice)
// possible without throwing off any other slice's alignment.
export function PortfolioDonut({ slices, size = 132, strokeWidth = 16, hoveredKey, onHover }: Props) {
  const total = slices.reduce((s, x) => s + x.value, 0)
  const radius = (size - strokeWidth) / 2
  const cx = size / 2
  const cy = size / 2
  const segments = total > 0 ? slices.filter((s) => s.value > 0) : []

  let angle = -90
  const arcs = segments.map((s) => {
    // A full-circle slice (only one segment, or everything else is 0)
    // can't be drawn as an exact 360deg arc — same start/end point
    // degenerates to nothing — so it's shaved a hair short instead.
    const sweep = Math.min((s.value / total) * 360, 359.99)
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
        return (
          // Highlighting a hovered slice by growing its stroke-width used
          // to leave a flat butt-cap notch where it met its (unchanged)
          // neighbors, and pushed the outer edge past the circle's own
          // radius margin, clipping against the <svg> viewBox at the top
          // of the ring. Dimming everything else instead keeps every arc
          // at the same width always, so the geometry never changes.
          <path
            key={slice.key}
            d={describeArc(cx, cy, radius, startDeg, endDeg)}
            fill="none"
            stroke={slice.color}
            strokeWidth={strokeWidth}
            opacity={dimmed ? 0.35 : 1}
            className="cursor-pointer transition-opacity duration-150"
            onMouseEnter={() => onHover?.(slice)}
            onMouseLeave={() => onHover?.(null)}
          />
        )
      })}
    </svg>
  )
}
