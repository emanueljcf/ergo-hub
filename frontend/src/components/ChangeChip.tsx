export function ChangeChip({ value }: { value: number }) {
  const isUp = value >= 0
  return (
    <span
      className={`font-mono text-xs font-bold px-1.5 py-0.5 rounded ${
        isUp ? 'text-ergo-up bg-ergo-up/10' : 'text-ergo-down bg-ergo-down/10'
      }`}
    >
      {isUp ? '▲' : '▼'} {Math.abs(value).toFixed(1)}%
    </span>
  )
}
