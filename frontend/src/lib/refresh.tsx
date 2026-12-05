// "Fetch this page's data again": each page sits in a RefreshScope (the
// layouts put one around the routed page) with its own counter. The page's
// refresh button bumps it, and every data hook inside that page re-asks
// the backend; the header, sidebar and footer sit outside and are left
// alone. Hooks with their own effect put useRefreshKey() in its
// dependencies; shared stores (prices, status) re-load when it changes.
// Data already on screen stays until the new answer arrives.
import { createContext, useContext, useState } from 'react'

const KeyContext = createContext(0)
const BumpContext = createContext<(() => void) | null>(null)

export function RefreshScope({ children }: { children: React.ReactNode }) {
  const [key, setKey] = useState(0)
  return (
    <BumpContext.Provider value={() => setKey((k) => k + 1)}>
      <KeyContext.Provider value={key}>{children}</KeyContext.Provider>
    </BumpContext.Provider>
  )
}

// 0 outside any page (header, footer): never changes there.
export function useRefreshKey(): number {
  return useContext(KeyContext)
}

export function useRefreshPage(): (() => void) | null {
  return useContext(BumpContext)
}
