export type Currency = 'USD' | 'ERG'

export function CurrencyToggle({ value, onChange }: { value: Currency; onChange: (c: Currency) => void }) {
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
          {c}
        </button>
      ))}
    </div>
  )
}
