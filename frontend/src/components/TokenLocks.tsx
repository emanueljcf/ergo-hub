import { useEffect, useMemo, useState } from 'react'
import { ExternalLink, Loader2, Lock } from 'lucide-react'
import { fetchJson } from '../lib/api.ts'
import { formatRawAmount } from '../lib/spectrumSwap.ts'
import { addressToErgoTree } from '../lib/rosenBridge.ts'
import { pkOfTree } from '../lib/ergoTx.ts'
import { BLOCKS_PER_DAY, BLOCKS_PER_MONTH, claimTx, fullyUnlockedAt, unlockedAt, type LockBox, type LockSchedule } from '../lib/tokenLock.ts'
import { loadWallet, signAndSubmit, useLightMeta } from '../hooks/useNftMarket.ts'
import { useWallet } from '../hooks/useWallet.tsx'

const MS_PER_BLOCK = 120_000

// The chain's current height (from the backend's status), refreshed every minute.
export function useChainHeight(): number | null {
  const [h, setH] = useState<number | null>(null)
  useEffect(() => {
    let alive = true
    const load = () =>
      fetchJson<{ node?: { networkHeight?: number } }>('/api/status')
        .then((s) => alive && s.node?.networkHeight && setH(s.node.networkHeight))
        .catch(() => undefined)
    load()
    const t = setInterval(load, 60_000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [])
  return h
}

export const heightToDate = (height: number, now: number) => new Date(Date.now() + (height - now) * MS_PER_BLOCK)
const dateToHeight = (date: Date, now: number) => now + Math.max(0, Math.round((date.getTime() - Date.now()) / MS_PER_BLOCK))
const fmtDate = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const isoDay = (d: Date) => d.toISOString().slice(0, 10)

// A beneficiary address's key, or null if it isn't a regular wallet address.
export function pkOfAddress(address: string): string | null {
  try {
    return pkOfTree(addressToErgoTree(address.trim()))
  } catch {
    return null
  }
}

export interface ScheduleDraft {
  mode: 'cliff' | 'vesting'
  firstDate: string // yyyy-mm-dd
  releases: number
  every: number
  unit: 'days' | 'months'
}

export const defaultDraft = (): ScheduleDraft => {
  const d = new Date()
  d.setMonth(d.getMonth() + 6)
  return { mode: 'vesting', firstDate: isoDay(d), releases: 12, every: 1, unit: 'months' }
}

// The on-chain schedule for `total` units under a draft, or an error.
export function scheduleOf(draft: ScheduleDraft, total: bigint, beneficiaryPk: string | null, now: number | null): LockSchedule | string {
  if (now == null) return 'Reading the chain height…'
  if (!beneficiaryPk) return 'The beneficiary must be a regular wallet address (9…)'
  if (total <= 0n) return 'Enter an amount to lock'
  const first = new Date(`${draft.firstDate}T12:00:00`)
  if (Number.isNaN(first.getTime()) || first.getTime() < Date.now()) return 'The first release must be in the future'
  const start = dateToHeight(first, now)
  if (draft.mode === 'cliff') return { beneficiaryPk, start, period: 1, step: total, total }
  if (!Number.isInteger(draft.releases) || draft.releases < 2 || draft.releases > 1000) return 'Between 2 and 1,000 releases'
  if (!Number.isInteger(draft.every) || draft.every < 1) return 'Release at least every 1 day'
  const period = draft.every * (draft.unit === 'days' ? BLOCKS_PER_DAY : BLOCKS_PER_MONTH)
  const step = (total + BigInt(draft.releases) - 1n) / BigInt(draft.releases)
  if (step <= 0n) return 'Too many releases for this amount'
  return { beneficiaryPk, start, period, step, total }
}

const field = 'bg-ergo-dark border border-ergo-border rounded-md px-2 py-1.5 text-sm focus:outline-none focus:border-ergo-orange/60'

export function ScheduleEditor({ draft, onChange }: { draft: ScheduleDraft; onChange: (d: ScheduleDraft) => void }) {
  const set = (p: Partial<ScheduleDraft>) => onChange({ ...draft, ...p })
  return (
    <div className="space-y-2">
      <div className="flex gap-1">
        {(['vesting', 'cliff'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => set({ mode: m })}
            className={`text-xs font-semibold px-2.5 py-1 rounded-full ${draft.mode === m ? 'bg-ergo-orange/15 text-ergo-orange' : 'text-ergo-muted hover:text-ergo-text'}`}
          >
            {m === 'vesting' ? 'Released in steps' : 'All at once'}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-ergo-muted">{draft.mode === 'cliff' ? 'Unlocks on' : 'First release on'}</span>
        <input type="date" className={field} value={draft.firstDate} onChange={(e) => set({ firstDate: e.target.value })} />
        {draft.mode === 'vesting' && (
          <>
            <span className="text-ergo-muted">then</span>
            <input type="number" min={2} max={1000} className={`${field} w-20`} value={draft.releases} onChange={(e) => set({ releases: Number(e.target.value) })} />
            <span className="text-ergo-muted">releases in total, every</span>
            <input type="number" min={1} className={`${field} w-16`} value={draft.every} onChange={(e) => set({ every: Number(e.target.value) })} />
            <select className={field} value={draft.unit} onChange={(e) => set({ unit: e.target.value as ScheduleDraft['unit'] })}>
              <option value="days">days</option>
              <option value="months">months</option>
            </select>
          </>
        )}
      </div>
    </div>
  )
}

export function scheduleSummary(s: LockSchedule, decimals: number, now: number, symbol = ''): string {
  const amt = (v: bigint) => `${formatRawAmount(v, decimals, Math.min(decimals, 4))}${symbol ? ` ${symbol}` : ''}`
  const first = fmtDate(heightToDate(s.start, now))
  if (s.step >= s.total) return `${amt(s.total)} locked until ~${first}`
  const n = (s.total + s.step - 1n) / s.step
  const days = s.period / BLOCKS_PER_DAY
  const every = days >= 28 && days % 30 === 0 ? `${days / 30} month${days === 30 ? '' : 's'}` : `${days} day${days === 1 ? '' : 's'}`
  return `${amt(s.total)}: ${n} releases of ${amt(s.step)} every ${every}, ~${first} to ~${fmtDate(heightToDate(fullyUnlockedAt(s), now))}`
}

interface ApiLock extends Omit<LockBox, 'schedule'> {
  schedule: { beneficiaryPk: string; start: number; period: number; step: string; total: string }
  beneficiaryAddress: string
}
const toLockBox = (l: ApiLock): LockBox & { beneficiaryAddress: string } => ({
  ...l,
  schedule: { ...l.schedule, step: BigInt(l.schedule.step), total: BigInt(l.schedule.total) },
})

function useLocks(query: string | null) {
  const [locks, setLocks] = useState<(LockBox & { beneficiaryAddress: string })[] | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!query) return setLocks(null)
    let alive = true
    fetchJson<ApiLock[]>(`/api/mint/locks?${query}`)
      .then((ls) => alive && setLocks(ls.map(toLockBox)))
      .catch(() => alive && setLocks([]))
    return () => {
      alive = false
    }
  }, [query, tick])
  return { locks, reload: () => setTick((t) => t + 1) }
}

// Token page: how much of a token's supply is locked, and on what schedule.
export function LockedSupply({ tokenId, symbol }: { tokenId: string; symbol: string }) {
  const { locks } = useLocks(`tokenId=${tokenId}`)
  const now = useChainHeight()
  const meta = useLightMeta(locks?.length ? [tokenId] : [])
  const decimals = Number(meta[tokenId]?.decimals ?? 0)
  if (!locks || locks.length === 0 || now == null) return null
  const held = locks.reduce((s, l) => s + BigInt(l.assets[0].amount), 0n)
  const amt = (v: bigint) => formatRawAmount(v, decimals, Math.min(decimals, 4))
  return (
    <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-5 flex flex-col gap-2">
      <h2 className="text-sm font-semibold flex items-center gap-1.5">
        <Lock size={14} className="text-ergo-orange" /> Locked supply
      </h2>
      <p className="text-ergo-muted text-xs">
        {amt(held)} {symbol} held in Ergo Hub lock contracts: irrevocable, released only on schedule.
      </p>
      <ul className="flex flex-col gap-2 text-xs">
        {locks.map((l) => {
          const free = unlockedAt(l.schedule, now)
          const stillLocked = l.schedule.total - free
          return (
            <li key={l.boxId} className="rounded-md bg-ergo-dark/60 p-2">
              <div className="flex justify-between gap-2">
                <span className="font-mono">
                  {amt(stillLocked > 0n ? stillLocked : 0n)} {symbol} locked
                </span>
                <a href={`/address/${l.beneficiaryAddress}`} className="text-ergo-muted hover:text-ergo-orange truncate max-w-[45%]" title="Beneficiary">
                  {l.beneficiaryAddress.slice(0, 6)}…{l.beneficiaryAddress.slice(-4)}
                </a>
              </div>
              <div className="text-ergo-muted mt-0.5">{scheduleSummary(l.schedule, decimals, now, symbol)}</div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

// Create → My locks: the connected wallet's locks, with a claim button.
export function MyLocks() {
  const wallet = useWallet()
  const now = useChainHeight()
  const pks = useMemo(() => [...new Set((wallet.addresses ?? (wallet.address ? [wallet.address] : [])).map(pkOfAddress).filter((k): k is string => !!k))].slice(0, 10), [wallet.addresses, wallet.address])
  const { locks, reload } = useLocks(pks.length ? `beneficiary=${pks.join(',')}` : null)
  const meta = useLightMeta(useMemo(() => [...new Set((locks ?? []).map((l) => l.assets[0].tokenId))], [locks]))
  const [busy, setBusy] = useState<string | null>(null)
  const [done, setDone] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)

  if (wallet.status !== 'connected')
    return (
      <div className="text-center py-4">
        <p className="text-ergo-muted text-sm mb-3">Connect your wallet to see the token locks you can claim from.</p>
        <button type="button" onClick={() => wallet.connect()} className="rounded-md bg-ergo-orange text-white font-semibold text-sm px-4 py-2 hover:brightness-110">
          Connect wallet
        </button>
      </div>
    )
  if (!locks || now == null) return <p className="text-ergo-muted text-sm flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Loading your locks…</p>
  if (locks.length === 0) return <p className="text-ergo-muted text-sm">No token locks for this wallet.</p>

  async function claim(lock: LockBox) {
    setError(null)
    setBusy(lock.boxId)
    try {
      const w = await loadWallet()
      const txId = await signAndSubmit(claimTx({ wallet: w, lock }))
      setDone((d) => ({ ...d, [lock.boxId]: txId }))
      setTimeout(reload, 150_000)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-2">
      {error && <p className="text-ergo-down text-sm">{error}</p>}
      {locks.map((l) => {
        const m = meta[l.assets[0].tokenId]
        const decimals = Number(m?.decimals ?? 0)
        const held = BigInt(l.assets[0].amount)
        const stillLocked = l.schedule.total - unlockedAt(l.schedule, now)
        const claimable = held - (stillLocked > 0n ? (stillLocked < held ? stillLocked : held) : 0n)
        const amt = (v: bigint) => formatRawAmount(v, decimals, Math.min(decimals, 4))
        return (
          <div key={l.boxId} className="rounded-md border border-ergo-border p-3 text-sm">
            <div className="flex justify-between gap-2">
              <span className="font-semibold truncate">{m?.name ?? `${l.assets[0].tokenId.slice(0, 8)}…`}</span>
              <span className="font-mono">{amt(held)} held</span>
            </div>
            <div className="text-ergo-muted text-xs mt-1">{scheduleSummary(l.schedule, decimals, now)}</div>
            <div className="flex items-center justify-between mt-2">
              <span className="text-xs">
                Claimable now: <span className="font-mono text-ergo-up">{amt(claimable)}</span>
              </span>
              {done[l.boxId] ? (
                <a className="text-xs text-ergo-orange inline-flex items-center gap-1" href={`https://explorer.ergoplatform.com/en/transactions/${done[l.boxId]}`} target="_blank" rel="noopener noreferrer">
                  Claimed <ExternalLink size={11} />
                </a>
              ) : (
                <button type="button" disabled={claimable <= 0n || busy != null} onClick={() => claim(l)} className="rounded-md bg-ergo-orange text-white font-semibold text-xs px-3 py-1.5 disabled:opacity-40">
                  {busy === l.boxId ? 'Waiting for wallet…' : 'Claim'}
                </button>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
