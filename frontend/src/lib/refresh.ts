// One "fetch it again" signal for the whole app: the refresh button in the
// header bumps it, and every data hook re-asks the backend. Hooks with
// their own effect put useRefreshKey() in its dependencies; shared module
// stores (prices, status) subscribe with onRefresh. Data already on screen
// stays until the new answer arrives.
import { useSyncExternalStore } from 'react'

let epoch = 0
const subs = new Set<() => void>()

export function refreshAll(): void {
  epoch++
  for (const f of subs) f()
}

export function onRefresh(f: () => void): () => void {
  subs.add(f)
  return () => {
    subs.delete(f)
  }
}

export function useRefreshKey(): number {
  return useSyncExternalStore(onRefresh, () => epoch)
}
