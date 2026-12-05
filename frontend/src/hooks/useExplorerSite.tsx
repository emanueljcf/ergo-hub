import { createContext, useContext } from 'react'

// Explorer pages run in two places: inside the Hub (/explorer, /tx/…) and
// as the standalone explorer site. This says where they are, so links to
// the explorer's own home/live pages, and to Hub-only pages (markets,
// portfolio, NFT market), point to the right site.
export interface ExplorerSite {
  standalone: boolean
  home: string
  live: string
  blocks: string
  // A Hub page: a path on the Hub (same site) or an absolute URL (standalone).
  hub: (path: string) => string
}

const HUB_URL = (import.meta.env.VITE_HUB_URL as string | undefined) ?? (typeof location !== 'undefined' ? `${location.protocol}//${location.hostname}:5180` : '')

// The standalone explorer site, linked from the Hub's explorer pages.
export const EXPLORER_SITE_URL = (import.meta.env.VITE_EXPLORER_URL as string | undefined) ?? (typeof location !== 'undefined' ? `${location.protocol}//${location.hostname}:5181` : '')

export const HUB_SITE: ExplorerSite = { standalone: false, home: '/explorer', live: '/chain-metrics?tab=live', blocks: '/explorer', hub: (p) => p }
export const STANDALONE_SITE: ExplorerSite = { standalone: true, home: '/', live: '/mempool', blocks: '/blocks', hub: (p) => `${HUB_URL}${p}` }

const Ctx = createContext<ExplorerSite>(HUB_SITE)
export const ExplorerSiteProvider = Ctx.Provider
export const useExplorerSite = () => useContext(Ctx)
