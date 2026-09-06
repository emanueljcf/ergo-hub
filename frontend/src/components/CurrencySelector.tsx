import { useEffect, useRef, useState } from 'react'
import { DollarSign, Euro, Bitcoin, ChevronDown } from 'lucide-react'
import { useCurrency, type DisplayCurrency } from '../hooks/useCurrency.tsx'

const OPTIONS: { value: DisplayCurrency; label: string; icon: typeof DollarSign }[] = [
  { value: 'USD', label: 'US Dollar', icon: DollarSign },
  { value: 'EUR', label: 'Euro', icon: Euro },
  { value: 'BTC', label: 'Bitcoin', icon: Bitcoin },
]

export function CurrencySelector() {
  const { currency, setCurrency } = useCurrency()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onClickOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [open])

  const Active = OPTIONS.find((o) => o.value === currency)!.icon

  return (
    <div ref={rootRef} className="relative flex-none">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          setOpen((o) => !o)
        }}
        title="Display currency"
        className="flex items-center gap-1 text-ergo-muted hover:text-ergo-text bg-ergo-panel border border-ergo-border rounded-md px-2 py-1.5 text-sm transition-colors"
      >
        <Active size={14} />
        <ChevronDown size={12} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        // z-50 (not the previous z-20) and stopPropagation on every option
        // below — found causing a real, reported bug: the dropdown's own
        // items overlap whatever page content sits just below the header
        // (on the homepage, that's the EcosystemSpotlight banner, which
        // opens a new tab on literally any click inside it), and without
        // an explicit, unambiguous top stacking position a click meant for
        // "EUR"/"BTC" could still reach the banner underneath.
        <div className="absolute left-0 top-full mt-1.5 w-36 bg-ergo-panel border border-ergo-border rounded-md shadow-lg overflow-hidden z-50">
          {OPTIONS.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setCurrency(value)
                setOpen(false)
              }}
              className={`w-full flex items-center gap-2 px-3 py-2 text-sm transition-colors ${
                value === currency ? 'text-ergo-orange bg-ergo-orange/10' : 'text-ergo-text hover:bg-white/5'
              }`}
            >
              <Icon size={14} />
              <span className="flex-1 text-left">{label}</span>
              <span className="text-ergo-muted text-xs font-mono">{value}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
