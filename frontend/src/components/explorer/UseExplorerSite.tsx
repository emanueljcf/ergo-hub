import { useEffect } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { EXPLORER_SITE_URL } from '../../hooks/useExplorerSite.tsx'
import { OFFICIAL_EXPLORER, officialUrl } from '../../lib/explorer.ts'

// The Hub has no explorer pages of its own: its explorer addresses (/tx/:id,
// /block/:id, /token/:id, /box/:id, /explorer, /explorer/address/:a) send
// the visitor to our explorer site, or to the official Ergo explorer when
// ours doesn't answer. The check is a quick request for our site's icon,
// remembered for a minute in this tab.
const KEY = 'ergohub.explorerSiteUp'
const TTL_MS = 60_000

async function siteUp(): Promise<boolean> {
  if (!EXPLORER_SITE_URL) return false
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

export type ExplorerTarget = 'home' | 'tx' | 'block' | 'token' | 'box' | 'address'

function targets(kind: ExplorerTarget, id: string): { ours: string; official: string } {
  switch (kind) {
    case 'tx':
      return { ours: `/tx/${id}`, official: officialUrl.tx(id) }
    case 'block':
      return { ours: `/block/${id}`, official: officialUrl.block(id) }
    case 'token':
      return { ours: `/token/${id}`, official: officialUrl.token(id) }
    case 'box':
      return { ours: `/box/${id}`, official: `${OFFICIAL_EXPLORER}/search?query=${id}` }
    case 'address':
      return { ours: `/address/${id}`, official: officialUrl.address(id) }
    default:
      return { ours: '/', official: OFFICIAL_EXPLORER }
  }
}

export function ToExplorer({ kind }: { kind: ExplorerTarget }) {
  const params = useParams()
  const { search } = useLocation()
  const id = params.id ?? params.address ?? ''
  useEffect(() => {
    let live = true
    const t = targets(kind, id)
    void siteUp().then((up) => {
      if (live) window.location.replace(up ? `${EXPLORER_SITE_URL}${t.ours}${search}` : t.official)
    })
    return () => {
      live = false
    }
  }, [kind, id, search])
  return (
    <p className="px-6 py-6 text-sm text-ergo-muted flex items-center gap-2">
      <Loader2 size={14} className="animate-spin" /> Opening the explorer…
    </p>
  )
}
