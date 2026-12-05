import { useCallback, useEffect, useState } from 'react'

// Easy mode: what happened, in plain words and pictures. Advanced mode:
// every box, register and script. The visitor's choice is remembered in
// this browser and shared by every explorer page (and both sites on the
// same origin).
export type ExplorerMode = 'easy' | 'advanced'
const KEY = 'ergohub.explorerMode'
const EVENT = 'ergohub-explorer-mode'

// A link can carry ?mode=easy|advanced (e.g. one shared from advanced mode);
// it becomes this browser's choice from then on.
function read(): ExplorerMode {
  if (typeof localStorage === 'undefined') return 'easy'
  const fromUrl = new URLSearchParams(location.search).get('mode')
  if (fromUrl === 'easy' || fromUrl === 'advanced') localStorage.setItem(KEY, fromUrl)
  return localStorage.getItem(KEY) === 'advanced' ? 'advanced' : 'easy'
}

export function useExplorerMode(): [ExplorerMode, (m: ExplorerMode) => void] {
  const [mode, setMode] = useState<ExplorerMode>(read)
  useEffect(() => {
    const sync = () => setMode(read())
    window.addEventListener(EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])
  const set = useCallback((m: ExplorerMode) => {
    localStorage.setItem(KEY, m)
    window.dispatchEvent(new Event(EVENT))
  }, [])
  return [mode, set]
}
