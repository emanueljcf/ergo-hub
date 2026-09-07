export function ChangeChip({ value }: { value: number }) {
  const isUp = value >= 0
  return (
    // inline-flex + items-center + leading-none instead of relying on
    // padding alone to center the text — found via direct measurement on
    // the category badges (Home.tsx) that padding-only centering leaves
    // text sitting visibly closer to one edge than the other, since it
    // centers the font's line box, not the actual glyph ink.
    <span
      className={`inline-flex items-center font-mono text-xs leading-none font-bold px-1.5 py-1 rounded ${
        isUp ? 'text-ergo-up bg-ergo-up/10' : 'text-ergo-down bg-ergo-down/10'
      }`}
    >
      {isUp ? '▲' : '▼'} {Math.abs(value).toFixed(1)}%
    </span>
  )
}
