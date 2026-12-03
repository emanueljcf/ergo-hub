import { createContext, useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react'
import { storageGet, storageSet } from '../lib/storage.ts'
import type { DisplayCurrency } from '../lib/tokens.ts'

export type { DisplayCurrency }

const STORAGE_KEY = 'ergo-hub:display-currency'

interface CurrencyContextValue {
  currency: DisplayCurrency
  setCurrency: (c: DisplayCurrency) => void
}

const CurrencyContext = createContext<CurrencyContextValue | null>(null)

function readStored(): DisplayCurrency {
  const stored = storageGet(STORAGE_KEY)
  // Default to ERG for a first-time visitor — everything on this site is
  // fundamentally an Ergo-ecosystem number, USD/EUR/BTC are the opt-in,
  // not the other way round. Only actually used before anything's ever
  // been saved; a returning visitor's explicit past choice always wins.
  return stored === 'USD' || stored === 'EUR' || stored === 'BTC' || stored === 'ERG' ? stored : 'ERG'
}

export function CurrencyProvider({ children }: PropsWithChildren) {
  const [currency, setCurrencyState] = useState<DisplayCurrency>(readStored)

  useEffect(() => {
    storageSet(STORAGE_KEY, currency)
  }, [currency])

  const value = useMemo(() => ({ currency, setCurrency: setCurrencyState }), [currency])

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>
}

export function useCurrency() {
  const ctx = useContext(CurrencyContext)
  if (!ctx) throw new Error('useCurrency must be used within a CurrencyProvider')
  return ctx
}
