import { useEffect, useState } from 'react'
import { storageGet, storageSet } from '../lib/storage.ts'

const KEY = 'ergo-hub:show-sensitive'
const EVENT = 'ergo-hub:show-sensitive-changed'

// Whether NFT images the backend flagged as nudity (nft/nsfw.ts) show
// unblurred. Off by default; remembered in this browser only.
export function useShowSensitive(): [boolean, (v: boolean) => void] {
  const [on, setOn] = useState(() => storageGet(KEY) === '1')
  useEffect(() => {
    const sync = () => setOn(storageGet(KEY) === '1')
    window.addEventListener(EVENT, sync)
    return () => window.removeEventListener(EVENT, sync)
  }, [])
  const set = (v: boolean) => {
    storageSet(KEY, v ? '1' : '0')
    window.dispatchEvent(new Event(EVENT))
  }
  return [on, set]
}
