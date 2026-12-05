import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { EXPLORER_SITE_URL } from '../../hooks/useExplorerSite.tsx'

// The Hub's explorer pages open the standalone explorer site when it's up,
// and stay here (the in-Hub pages, which fall back to the official explorer
// themselves) when it isn't. The check is a quick request for the site's
// icon, remembered for a minute in this tab.
const KEY = 'ergohub.explorerSiteUp'
const TTL_MS = 60_000

async function siteUp(): Promise<boolean> {
  try {
    const hit = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { up: boolean; at: number } | null
    if (hit && Date.now() - hit.at < TTL_MS) return hit.up
  } catch {
    // ignore a bad cache entry
  }
  let up = false
  try {
    // no-cors: another port is another origin; an opaque answer still means it's serving.
    await fetch(`${EXPLORER_SITE_URL}/favicon.svg`, { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(1500) })
    up = true
  } catch {
    up = false
  }
  sessionStorage.setItem(KEY, JSON.stringify({ up, at: Date.now() }))
  return up
}

// `to`: the standalone site's path for this page (default: the same path).
export function OnExplorerSite({ to, children }: { to?: string; children: React.ReactNode }) {
  const { pathname, search, hash } = useLocation()
  const [state, setState] = useState<'checking' | 'here'>('checking')
  useEffect(() => {
    if (!EXPLORER_SITE_URL) return setState('here')
    let live = true
    void siteUp().then((up) => {
      if (!live) return
      if (up) window.location.replace(`${EXPLORER_SITE_URL}${to ?? pathname}${search}${hash}`)
      else setState('here')
    })
    return () => {
      live = false
    }
  }, [to, pathname, search, hash])
  if (state === 'checking')
    return (
      <p className="px-6 py-6 text-sm text-ergo-muted flex items-center gap-2">
        <Loader2 size={14} className="animate-spin" /> Opening the explorer…
      </p>
    )
  return <>{children}</>
}
