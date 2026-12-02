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
// what makes a per-slice hover "pop" (thicker stroke, dimmed neighbors)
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
    return { slice: s, startDeg, endDeg, pct: (s.value / total) * 100 }
  })

  // The hovered arc is re-drawn last so its thicker stroke isn't
  // partially covered by a neighboring slice.
  const ordered = hoveredKey != null ? [...arcs.filter((a) => a.slice.key !== hoveredKey), ...arcs.filter((a) => a.slice.key === hoveredKey)] : arcs

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="flex-none">
      <circle cx={cx} cy={cy} r={radius} fill="none" stroke="#242A33" strokeWidth={strokeWidth} />
      {ordered.map(({ slice, startDeg, endDeg, pct }) => {
        const hovered = hoveredKey === slice.key
        const dimmed = hoveredKey != null && !hovered
        const mid = polarPoint(cx, cy, radius, (startDeg + endDeg) / 2)
        return (
          <g key={slice.key}>
            <path
              d={describeArc(cx, cy, radius, startDeg, endDeg)}
              fill="none"
              stroke={slice.color}
              strokeWidth={hovered ? strokeWidth + 5 : strokeWidth}
              opacity={dimmed ? 0.35 : 1}
              className="cursor-pointer transition-[opacity,stroke-width] duration-150"
              onMouseEnter={() => onHover?.(slice)}
              onMouseLeave={() => onHover?.(null)}
            />
            {pct >= 6 && (
              <text
                x={mid.x}
                y={mid.y}
                textAnchor="middle"
                dominantBaseline="middle"
                className="pointer-events-none select-none"
                style={{
                  fill: '#fff',
                  stroke: '#0D1117',
                  strokeWidth: 3,
                  paintOrder: 'stroke',
                  fontSize: 10,
                  fontWeight: 700,
                }}
              >
                {Math.round(pct)}%
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}
