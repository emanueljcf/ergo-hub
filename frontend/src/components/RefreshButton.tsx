import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { refreshAll } from '../lib/refresh.ts'

// Asks every panel on the page for its data again (a request that failed
// often works the second time).
export function RefreshButton({ className = '' }: { className?: string }) {
  const [spin, setSpin] = useState(false)
  return (
    <button
      type="button"
      title="Refresh this page’s data"
      aria-label="Refresh data"
      onClick={() => {
        refreshAll()
        setSpin(true)
        setTimeout(() => setSpin(false), 900)
      }}
      className={`flex-none inline-flex items-center justify-center w-8 h-8 rounded-full border border-ergo-border text-ergo-muted hover:text-ergo-orange hover:border-ergo-orange/60 ${className}`}
    >
      <RefreshCw size={14} className={spin ? 'animate-spin' : ''} />
    </button>
  )
}
