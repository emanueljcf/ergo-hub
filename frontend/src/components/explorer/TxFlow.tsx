// Easy mode's picture of a transaction: who sent, what moved, who got it,
// and the fee, without boxes or change (lib/txStory.ts works that out).
import { Link } from 'react-router-dom'
import { ArrowRight, Flame, Pickaxe, Repeat, Sparkles, Shuffle } from 'lucide-react'
import { ergOf, shortId } from '../../lib/explorer.ts'
import { nameOf, type Party, type TxStory } from '../../lib/txStory.ts'
import { AssetChip, Identicon, isContractAddress, usd, useUsd } from './Visual.tsx'

const KIND_ICON = { transfer: ArrowRight, self: Repeat, reward: Pickaxe, mint: Sparkles, swap: Shuffle, contract: ArrowRight } as const

export function PartyCard({ p, side }: { p: Party; side: 'from' | 'to' }) {
  const contract = isContractAddress(p.address)
  const sign = side === 'from' ? '−' : '+'
  return (
    <div className="rounded-xl border border-ergo-border bg-ergo-raised/60 p-3 space-y-2 min-w-0">
      <Link to={`/address/${p.address}`} className="flex items-center gap-2.5 min-w-0 group">
        <Identicon address={p.address} size={36} contract={contract} />
        <span className="min-w-0">
          <span className="block font-semibold truncate group-hover:text-ergo-orange">{nameOf(p)}</span>
          <span className="block text-[11px] text-ergo-muted">
            {p.label ? shortId(p.address, 5) : contract ? 'Smart contract' : 'Wallet'}
          </span>
        </span>
      </Link>
      {(p.erg > 0n || p.tokens.length > 0) && (
        <div className="flex flex-wrap gap-1.5">
          {p.erg > 0n && <AssetChip erg={p.erg} sign={sign} />}
          {p.tokens.slice(0, 6).map((t) => (
            <AssetChip key={t.tokenId} asset={t} sign={sign} />
          ))}
          {p.tokens.length > 6 && <span className="text-xs text-ergo-muted self-center">+{p.tokens.length - 6} more</span>}
        </div>
      )}
    </div>
  )
}

function Column({ title, parties, side }: { title: string; parties: Party[]; side: 'from' | 'to' }) {
  const shown = parties.slice(0, 8)
  return (
    <div className="space-y-2 min-w-0">
      <div className="text-[11px] uppercase tracking-wider text-ergo-muted font-semibold">{title}</div>
      {shown.length === 0 ? <p className="text-sm text-ergo-muted">—</p> : shown.map((p) => <PartyCard key={p.address} p={p} side={side} />)}
      {parties.length > shown.length && <p className="text-xs text-ergo-muted">and {parties.length - shown.length} more (see Advanced)</p>}
    </div>
  )
}

export function TxFlow({ story }: { story: TxStory }) {
  const { erg } = useUsd()
  const Icon = KIND_ICON[story.kind]
  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-[1fr_auto_1fr] items-stretch">
        <Column title={story.kind === 'reward' ? 'From' : 'Sent by'} parties={story.from} side="from" />
        <div className="flex md:flex-col items-center justify-center gap-2 py-2 md:px-2">
          <svg className="hidden md:block" width="90" height="24" viewBox="0 0 90 24" aria-hidden>
            <line x1="2" y1="12" x2="80" y2="12" stroke="#FF5722" strokeWidth="2.5" strokeDasharray="6 5" className="flow-dash" />
            <path d="M78 5 L88 12 L78 19" fill="none" stroke="#FF5722" strokeWidth="2.5" strokeLinejoin="round" />
          </svg>
          <span className="w-10 h-10 rounded-full bg-ergo-orange/15 text-ergo-orange flex items-center justify-center">
            <Icon size={18} />
          </span>
          <svg className="md:hidden rotate-90" width="40" height="18" viewBox="0 0 90 24" aria-hidden>
            <line x1="2" y1="12" x2="80" y2="12" stroke="#FF5722" strokeWidth="3" strokeDasharray="6 5" className="flow-dash" />
            <path d="M78 5 L88 12 L78 19" fill="none" stroke="#FF5722" strokeWidth="3" />
          </svg>
        </div>
        <Column title={story.kind === 'reward' ? 'Reward to' : 'Received by'} parties={story.to} side="to" />
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ergo-muted border-t border-ergo-border/60 pt-3">
        <span className="inline-flex items-center gap-1">
          <Flame size={12} className="text-yellow-400" /> Network fee: <span className="font-mono text-ergo-text">{ergOf(story.fee, 6)} ERG</span> {usd(erg(story.fee))} (paid to the miner)
        </span>
        {!story.exact && <span>Amounts are what each receiver got in this transaction; part of it may be change going back.</span>}
      </div>
    </div>
  )
}
