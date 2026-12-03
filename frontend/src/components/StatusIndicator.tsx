import { Link } from 'react-router-dom'
import { useStatus, statusSummary, type Overall } from '../hooks/useStatus.ts'

export const STATUS_DOT: Record<Overall, string> = {
  loading: 'bg-ergo-muted',
  ok: 'bg-ergo-up',
  degraded: 'bg-ergo-warn',
  down: 'bg-ergo-down',
}

// Small "is the site healthy" link shown on every page. `compact` drops the
// text (collapsed sidebar, phone header); the summary stays in the title.
export function StatusIndicator({ compact = false }: { compact?: boolean }) {
  const status = useStatus()
  const summary = statusSummary(status)
  const trouble = status.overall === 'degraded' || status.overall === 'down'
  return (
    <Link
      to="/status"
      title={`${summary} — view status`}
      aria-label={`Site status: ${summary}`}
      className={`flex items-center gap-2 rounded-md text-xs transition-colors hover:bg-white/5 ${
        compact ? 'w-10 h-10 justify-center' : 'px-3 py-2'
      } ${trouble ? 'text-ergo-text' : 'text-ergo-muted hover:text-ergo-text'}`}
    >
      <span className="relative flex h-2 w-2 flex-none">
        {trouble && <span className={`absolute inset-0 rounded-full opacity-60 animate-ping ${STATUS_DOT[status.overall]}`} />}
        <span className={`relative h-2 w-2 rounded-full ${STATUS_DOT[status.overall]}`} />
      </span>
      {!compact && <span className="leading-tight">{summary}</span>}
    </Link>
  )
}
