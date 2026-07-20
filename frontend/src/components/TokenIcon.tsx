export function TokenIcon({
  symbol,
  color,
  logo,
  size = 28,
}: {
  symbol: string
  color: string
  logo?: string
  size?: number
}) {
  if (logo) {
    return (
      <img
        src={logo}
        alt={symbol}
        className="rounded-full flex-none object-contain bg-ergo-raised"
        style={{ width: size, height: size }}
      />
    )
  }

  return (
    <span
      className="rounded-full flex items-center justify-center font-bold text-ergo-dark flex-none"
      style={{ background: color, width: size, height: size, fontSize: size * 0.35 }}
    >
      {symbol.slice(0, 3).toUpperCase()}
    </span>
  )
}
