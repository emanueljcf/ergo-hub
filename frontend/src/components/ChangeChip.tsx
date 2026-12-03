export function ChangeChip({ value }: { value: number }) {
  // Rounds to 0.0% → neutral, not a green "▲ 0.0%": most quiet tokens show
  // exactly this in the 1h column, and a wall of green read as "everything
  // is up".
  if (Math.abs(value) < 0.05) {
    return (
      <span className="inline-flex items-center font-mono text-xs leading-none font-bold px-1.5 py-1 rounded text-ergo-muted bg-white/5">
        0.0%
      </span>
    )
  }
  const isUp = value > 0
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
