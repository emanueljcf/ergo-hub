import { createContext, useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react'
import type { DisplayCurrency } from '../lib/tokens.ts'

export type { DisplayCurrency }

const STORAGE_KEY = 'ergo-hub:display-currency'

interface CurrencyContextValue {
  currency: DisplayCurrency
  setCurrency: (c: DisplayCurrency) => void
}

const CurrencyContext = createContext<CurrencyContextValue | null>(null)

function readStored(): DisplayCurrency {
  const stored = localStorage.getItem(STORAGE_KEY)
  return stored === 'EUR' || stored === 'BTC' || stored === 'ERG' ? stored : 'USD'
}

export function CurrencyProvider({ children }: PropsWithChildren) {
  const [currency, setCurrencyState] = useState<DisplayCurrency>(readStored)

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, currency)
  }, [currency])

  const value = useMemo(() => ({ currency, setCurrency: setCurrencyState }), [currency])

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>
}

export function useCurrency() {
  const ctx = useContext(CurrencyContext)
  if (!ctx) throw new Error('useCurrency must be used within a CurrencyProvider')
  return ctx
}
