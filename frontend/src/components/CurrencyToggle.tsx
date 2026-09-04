// 'USD' here means "fiat mode" — the actual currency shown is whichever one
// is picked in the header's global selector (see useCurrency), so the pill
// label is passed in rather than hardcoded.
export type Currency = 'USD' | 'ERG'

export function CurrencyToggle({
  value,
  onChange,
  fiatLabel = 'USD',
}: {
  value: Currency
  onChange: (c: Currency) => void
  fiatLabel?: string
}) {
  return (
    <div
      className="flex rounded-md border border-ergo-chrome/20 overflow-hidden text-xs font-semibold flex-none"
      onClick={(e) => e.stopPropagation()}
    >
      {(['USD', 'ERG'] as const).map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => onChange(c)}
          className={`px-2.5 py-1 transition-colors ${
            value === c ? 'bg-ergo-orange text-white' : 'text-ergo-muted hover:text-ergo-text bg-ergo-raised'
          }`}
        >
          {c === 'USD' ? fiatLabel : c}
        </button>
      ))}
    </div>
  )
}
