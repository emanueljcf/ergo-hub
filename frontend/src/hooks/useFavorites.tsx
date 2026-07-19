import { createContext, useCallback, useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react'
import { useWallet } from './useWallet.tsx'

interface FavoritesContextValue {
  isFavorite: (tokenId: string) => boolean
  toggleFavorite: (tokenId: string, tokenName?: string) => void
}

const FavoritesContext = createContext<FavoritesContextValue | null>(null)

export function FavoritesProvider({ children }: PropsWithChildren) {
  const wallet = useWallet()
  const [favorites, setFavorites] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (wallet.status !== 'connected' || !wallet.address) {
      setFavorites(new Set())
      return
    }
    fetch(`/api/favorites/${wallet.address}`)
      .then((res) => res.json())
      .then((data: { favorites: { tokenId: string }[] }) => {
        setFavorites(new Set(data.favorites.map((f) => f.tokenId)))
      })
      .catch(() => {})
  }, [wallet.status, wallet.address])

  const toggleFavorite = useCallback(
    (tokenId: string, tokenName?: string) => {
      const address = wallet.address
      if (wallet.status !== 'connected' || !address) return

      const alreadyFavorite = favorites.has(tokenId)
      setFavorites((prev) => {
        const next = new Set(prev)
        if (alreadyFavorite) next.delete(tokenId)
        else next.add(tokenId)
        return next
      })

      if (alreadyFavorite) {
        fetch(`/api/favorites/${address}/${tokenId}`, { method: 'DELETE' }).catch(() => {})
      } else {
        fetch(`/api/favorites/${address}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tokenId, tokenName }),
        }).catch(() => {})
      }
    },
    [wallet.status, wallet.address, favorites],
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
