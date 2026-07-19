export function Sparkline({
  points,
  up,
  width = 60,
  height = 22,
}: {
  points: string
  up: boolean
  width?: number
  height?: number
}) {
  return (
    <svg width={width} height={height} viewBox="0 0 70 24" className="flex-none">
      <polyline fill="none" stroke={up ? '#3FB950' : '#F85149'} strokeWidth="1.5" points={points} />
    </svg>
  )
}
