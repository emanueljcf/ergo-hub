import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Loader2, Search } from 'lucide-react'
import { explorerFetch, OFFICIAL_EXPLORER, type SearchHit } from '../../lib/explorer.ts'

export function hitPath(h: SearchHit): string {
  return h.kind === 'tx' ? `/tx/${h.id}` : h.kind === 'block' ? `/block/${h.id}` : h.kind === 'token' ? `/token/${h.id}` : h.kind === 'box' ? `/box/${h.id}` : `/address/${h.id}`
}

export const HIT_LABEL: Record<SearchHit['kind'], string> = { tx: 'Transaction', block: 'Block', token: 'Token', box: 'Box', address: 'Address' }

// One box for anything on chain: a transaction, block (id or height),
// address, token or box. One match opens it; several are listed.
export function ExplorerSearch({ size = 'md', autoFocus = false }: { size?: 'sm' | 'md' | 'lg'; autoFocus?: boolean }) {
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<SearchHit[] | null>(null)
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLFormElement>(null)

  useEffect(() => {
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setHits(null)
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const query = q.trim()
    if (!query) return
    setBusy(true)
    setHits(null)
    try {
      const found = await explorerFetch<SearchHit[]>(`/search?q=${encodeURIComponent(query)}`)
      if (found.length === 1) {
        setQ('')
        navigate(hitPath(found[0]))
      } else setHits(found)
    } catch {
      window.location.assign(`${OFFICIAL_EXPLORER}/search?query=${encodeURIComponent(query)}`)
    } finally {
      setBusy(false)
    }
  }

  const pad = size === 'lg' ? 'px-4 py-3.5 text-base' : size === 'sm' ? 'px-3 py-1.5 text-sm' : 'px-3 py-2 text-sm'
  return (
    <form ref={box} onSubmit={submit} className="relative w-full">
      <div className={`flex items-center gap-2 bg-ergo-raised border border-ergo-border rounded-xl focus-within:border-ergo-orange/60 ${pad}`}>
        <Search size={size === 'lg' ? 18 : 15} className="text-ergo-muted flex-none" />
        <input
          value={q}
          autoFocus={autoFocus}
          onChange={(e) => setQ(e.target.value)}
          placeholder={size === 'sm' ? 'Search tx, address, block, token…' : 'Search a transaction, address, block (id or height), token or box'}
          className="w-full bg-transparent outline-none placeholder:text-ergo-muted min-w-0"
          spellCheck={false}
        />
        {busy ? (
          <Loader2 size={15} className="animate-spin text-ergo-muted flex-none" />
        ) : (
          size !== 'sm' && (
            <button type="submit" className="rounded-lg bg-ergo-orange text-white font-semibold text-sm px-3 py-1 hover:brightness-110 flex-none">
              Search
            </button>
          )
        )}
      </div>
      {hits && (
        <div className="absolute z-30 left-0 right-0 mt-1 rounded-xl border border-ergo-border bg-ergo-raised p-2 text-sm shadow-xl">
          {hits.length === 0 ? (
            <p className="text-ergo-muted px-2 py-1">Nothing on chain matches that.</p>
          ) : (
            hits.map((h) => (
              <Link key={`${h.kind}${h.id}`} to={hitPath(h)} onClick={() => (setHits(null), setQ(''))} className="block px-2 py-1.5 rounded hover:bg-white/5">
                <span className="text-ergo-muted">{HIT_LABEL[h.kind]}</span> <span className="font-mono">{h.id.length > 20 ? `${h.id.slice(0, 16)}…` : h.id}</span>
              </Link>
            ))
          )}
        </div>
      )}
    </form>
  )
}
