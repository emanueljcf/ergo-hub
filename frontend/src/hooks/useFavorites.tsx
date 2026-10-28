import { createContext, useCallback, useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react'
import { useWallet } from './useWallet.tsx'

interface FavoritesContextValue {
  isFavorite: (tokenId: string) => boolean
  toggleFavorite: (tokenId: string) => void
}

const FavoritesContext = createContext<FavoritesContextValue | null>(null)

// Kept in the browser, per wallet address: a server-side list would mean
// storing wallet-linked preferences for anyone to read, and accepting
// unauthenticated writes for any address.
const storageKey = (address: string) => `ergo-hub:favorites:${address}`

function loadFavorites(address: string): Set<string> {
  try {
    const raw = localStorage.getItem(storageKey(address))
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

function saveFavorites(address: string, favorites: Set<string>): void {
  try {
    localStorage.setItem(storageKey(address), JSON.stringify([...favorites]))
  } catch {
    // storage unavailable (private mode, quota) — favorites just won't persist
  }
}

export function FavoritesProvider({ children }: PropsWithChildren) {
  const wallet = useWallet()
  const address = wallet.status === 'connected' ? wallet.address : undefined
  const [favorites, setFavorites] = useState<Set<string>>(new Set())

  useEffect(() => {
    setFavorites(address ? loadFavorites(address) : new Set())
  }, [address])

  const toggleFavorite = useCallback(
    (tokenId: string) => {
      if (!address) return
      setFavorites((prev) => {
        const next = new Set(prev)
        if (next.has(tokenId)) next.delete(tokenId)
        else next.add(tokenId)
        saveFavorites(address, next)
        return next
      })
    },
    [address],
  )

  const isFavorite = useCallback((tokenId: string) => favorites.has(tokenId), [favorites])

  const value = useMemo(() => ({ isFavorite, toggleFavorite }), [isFavorite, toggleFavorite])

  return <FavoritesContext.Provider value={value}>{children}</FavoritesContext.Provider>
}

export function useFavorites() {
  const ctx = useContext(FavoritesContext)
  if (!ctx) throw new Error('useFavorites must be used within a FavoritesProvider')
  return ctx
}
