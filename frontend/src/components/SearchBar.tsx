import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search, Coins, Wallet2, Blocks } from 'lucide-react'
import { useContractLabels } from '../hooks/useContractLabels.ts'
import { searchSite, type SearchResult } from '../lib/search.ts'
import type { MarketListEntry } from '../hooks/usePrices.ts'
import { explorerFetch, type SearchHit } from '../lib/explorer.ts'
import { HIT_LABEL, hitPath } from '../pages/explorer/ExplorerHome.tsx'

// A 64-hex id may be a transaction, block, token or box, and a number a
// block height: those are asked of the explorer (backend/src/explorer).
const CHAIN_QUERY = /^([0-9a-fA-F]{64}|\d{1,9})$/

interface Props {
  markets: MarketListEntry[]
}

// Global search — tokens (by symbol/name or a pasted tokenId), and
// wallets/contracts (a pasted address, or a known contract's name, e.g.
// "ergopad vesting"). Deliberately all client-side except the one-time
// contract-labels fetch: the ~180-market list is already loaded for the
// rest of the site (usePrices, passed down from Layout), so matching
// against it here costs nothing extra.
export function SearchBar({ markets }: Props) {
  const navigate = useNavigate()
  const labels = useContractLabels()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [highlighted, setHighlighted] = useState(0)
  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const [chainHits, setChainHits] = useState<{ q: string; hits: SearchHit[] } | null>(null)
  const trimmed = query.trim()
  useEffect(() => {
    if (!CHAIN_QUERY.test(trimmed)) return
    let live = true
    const t = setTimeout(() => {
      explorerFetch<SearchHit[]>(`/search?q=${encodeURIComponent(trimmed)}`)
        .then((hits) => live && setChainHits({ q: trimmed, hits }))
        .catch(() => live && setChainHits({ q: trimmed, hits: [] }))
    }, 250)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [trimmed])

  const results = useMemo(() => {
    const site = searchSite(query, markets, labels)
    if (!CHAIN_QUERY.test(trimmed) || chainHits?.q !== trimmed || chainHits.hits.length === 0) return /^\d+$/.test(trimmed) ? [] : site
    return chainHits.hits.map<SearchResult>((h) => ({
      type: h.kind === 'token' ? 'token' : h.kind === 'address' ? 'address' : 'chain',
      key: `${h.kind}:${h.id}`,
      title: h.kind === 'token' ? (site[0]?.title ?? 'Token') : h.kind === 'block' && /^\d+$/.test(h.id) ? `Block ${Number(h.id).toLocaleString()}` : `${HIT_LABEL[h.kind]} ${h.id.slice(0, 10)}…`,
      subtitle: HIT_LABEL[h.kind],
      to: hitPath(h),
    }))
  }, [query, trimmed, markets, labels, chainHits])

  const go = (result: SearchResult) => {
    navigate(result.to)
    setQuery('')
    setOpen(false)
    inputRef.current?.blur()
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || results.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHighlighted((i) => (i + 1) % results.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHighlighted((i) => (i - 1 + results.length) % results.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      go(results[highlighted])
    } else if (e.key === 'Escape') {
      setOpen(false)
      inputRef.current?.blur()
    }
  }

  // Closes the dropdown on an outside click without needing a portal —
  // onBlur alone would fire before a click on a result registers, since
  // mousedown on the list happens before the input's blur completes.
  const handleBlurCapture = (e: React.FocusEvent<HTMLDivElement>) => {
    if (!containerRef.current?.contains(e.relatedTarget as Node)) {
      setOpen(false)
    }
  }

  return (
    <div ref={containerRef} onBlurCapture={handleBlurCapture} className="relative flex-1 min-w-0 max-w-64 md:flex-none md:w-64">
      <div className="flex items-center gap-2 bg-ergo-panel border border-ergo-border rounded-md px-3 py-1.5 text-sm focus-within:border-ergo-orange/40 transition-colors">
        <Search size={14} className="text-ergo-muted shrink-0" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setHighlighted(0)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={handleKeyDown}
          placeholder="Search a token, wallet, tx or block…"
          className="w-full bg-transparent outline-none placeholder:text-ergo-muted"
        />
      </div>

      {open && results.length > 0 && (
        <div className="absolute top-full mt-1 w-full bg-ergo-panel border border-ergo-border rounded-md shadow-lg overflow-hidden z-50">
          {results.map((r, i) => (
            <button
              key={`${r.type}:${r.key}`}
              type="button"
              // onMouseDown (not onClick) fires before the input's onBlur,
              // so the navigation still happens even though the blur
              // handler above is about to close the dropdown.
              onMouseDown={(e) => {
                e.preventDefault()
                go(r)
              }}
              onMouseEnter={() => setHighlighted(i)}
              className={`w-full flex items-center gap-2.5 px-3 py-2 text-left text-sm transition-colors ${
                i === highlighted ? 'bg-ergo-orange/10 text-ergo-orange' : 'text-ergo-text hover:bg-white/5'
              }`}
            >
              {r.type === 'token' ? (
                <Coins size={13} className="shrink-0 text-ergo-muted" />
              ) : r.type === 'chain' ? (
                <Blocks size={13} className="shrink-0 text-ergo-muted" />
              ) : (
                <Wallet2 size={13} className="shrink-0 text-ergo-muted" />
              )}
              <span className="truncate font-medium">{r.title}</span>
              <span className="ml-auto text-xs text-ergo-muted truncate">{r.subtitle}</span>
            </button>
          ))}
        </div>
      )}

      {open && query.trim() && results.length === 0 && !(CHAIN_QUERY.test(trimmed) && chainHits?.q !== trimmed) && (
        <div className="absolute top-full mt-1 w-full bg-ergo-panel border border-ergo-border rounded-md shadow-lg px-3 py-2 text-xs text-ergo-muted z-50">
          Nothing matches "{query.trim()}".
        </div>
      )}
    </div>
  )
}
