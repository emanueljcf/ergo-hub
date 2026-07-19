export function TokenIcon({
  symbol,
  color,
  size = 28,
}: {
  symbol: string
  color: string
  size?: number
}) {
  return (
    <span
      className="rounded-full flex items-center justify-center font-bold text-ergo-dark flex-none"
      style={{ background: color, width: size, height: size, fontSize: size * 0.35 }}
    >
      {symbol.slice(0, 3).toUpperCase()}
    </span>
  )
}
