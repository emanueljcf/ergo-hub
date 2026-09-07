export interface DonutSlice {
  key: string
  label: string
  value: number
  color: string
}

// Plain SVG donut — no charting library pulled in for one static
// composition ring. Classic stroke-dasharray-per-segment technique:
// each slice is the same circle stroked with a different color, with a
// dasharray that shows only its fraction of the circumference and a
// dashoffset that rotates it into position after the previous slices.
export function PortfolioDonut({ slices, size = 132, strokeWidth = 16 }: { slices: DonutSlice[]; size?: number; strokeWidth?: number }) {
  const total = slices.reduce((s, x) => s + x.value, 0)
  const radius = (size - strokeWidth) / 2
  const circumference = 2 * Math.PI * radius

  let offset = 0
  const segments = total > 0 ? slices.filter((s) => s.value > 0) : []

  return (
    // -rotate-90 so the first slice starts at 12 o'clock, not 3 o'clock
    // (an SVG circle's own 0-angle) — matches how a donut/pie is normally
    // read.
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="flex-none -rotate-90">
      <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#242A33" strokeWidth={strokeWidth} />
      {segments.map((s) => {
        const dash = (s.value / total) * circumference
        const el = (
          <circle
            key={s.key}
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={s.color}
            strokeWidth={strokeWidth}
            strokeDasharray={`${dash} ${circumference - dash}`}
            strokeDashoffset={-offset}
          />
        )
        offset += dash
        return el
      })}
    </svg>
  )
}
