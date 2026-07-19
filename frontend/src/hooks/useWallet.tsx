import { createContext, useCallback, useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react'
import { formatErg } from '../lib/wallet.ts'

type WalletStatus = 'unavailable' | 'disconnected' | 'connecting' | 'connected' | 'error'

interface WalletState {
  status: WalletStatus
  address?: string
  addresses?: string[]
  balanceErg?: string
  error?: string
}

interface WalletContextValue extends WalletState {
  connect: () => Promise<void>
  disconnect: () => Promise<void>
}

const WalletContext = createContext<WalletContextValue | null>(null)

const WALLET_ID = 'nautilus'

export function WalletProvider({ children }: PropsWithChildren) {
  const [state, setState] = useState<WalletState>({ status: 'disconnected' })

  const loadAccount = useCallback(async () => {
    const ctx = window.ergo
    if (!ctx) return
    const used = await ctx.get_used_addresses()
    const address = used[0] ?? (await ctx.get_change_address())
    const addresses = used.length > 0 ? used : [address]
    const balance = await ctx.get_balance()
    setState({ status: 'connected', address, addresses, balanceErg: formatErg(balance) })
  }, [])

  useEffect(() => {
    const connector = window.ergoConnector?.[WALLET_ID]
    if (!connector) {
      setState({ status: 'unavailable' })
      return
    }
    connector.isConnected().then((already) => {
      if (!already) return
      connector.connect().then((ok) => {
        if (ok) loadAccount()
      })
    })
  }, [loadAccount])

  const connect = useCallback(async () => {
    const connector = window.ergoConnector?.[WALLET_ID]
    if (!connector) {
      window.open('https://www.nautiluswallet.com/', '_blank', 'noopener')
      setState({ status: 'unavailable' })
      return
    }
    setState((s) => ({ ...s, status: 'connecting' }))
    try {
      const ok = await connector.connect()
      if (!ok) {
        setState({ status: 'disconnected' })
        return
      }
      await loadAccount()
    } catch (err) {
      setState({ status: 'error', error: err instanceof Error ? err.message : 'Connection failed' })
    }
  }, [loadAccount])

  const disconnect = useCallback(async () => {
    const connector = window.ergoConnector?.[WALLET_ID]
    await connector?.disconnect?.()
    setState({ status: 'disconnected' })
  }, [])

  const value = useMemo(() => ({ ...state, connect, disconnect }), [state, connect, disconnect])

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>
}

export function useWallet() {
  const ctx = useContext(WalletContext)
  if (!ctx) throw new Error('useWallet must be used within a WalletProvider')
  return ctx
}
