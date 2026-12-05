import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { useRefreshPage } from '../lib/refresh.tsx'

// Top right of every page: asks this page's panels for their data again
// (a request that failed often works the second time).
export function RefreshButton({ className = '' }: { className?: string }) {
  const refresh = useRefreshPage()
  const [spin, setSpin] = useState(false)
  if (!refresh) return null
  return (
    <button
      type="button"
      title="Refresh this page’s data"
      aria-label="Refresh this page"
      onClick={() => {
        refresh()
        setSpin(true)
        setTimeout(() => setSpin(false), 900)
      }}
      className={`inline-flex items-center gap-1.5 rounded-full border border-ergo-border bg-ergo-dark/80 px-2.5 py-1 text-xs text-ergo-muted hover:text-ergo-orange hover:border-ergo-orange/60 ${className}`}
    >
      <RefreshCw size={12} className={spin ? 'animate-spin' : ''} /> Refresh
    </button>
  )
}

// A routed page with its own refresh scope and the button in its top
// right corner.
export function RefreshablePage({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative">
      <div className="flex justify-end px-3 md:px-6 pt-3 -mb-1">
        <RefreshButton />
      </div>
      {children}
    </div>
  )
}
