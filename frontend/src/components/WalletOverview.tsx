import { useEffect, useRef, useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { ArrowLeft, ExternalLink, History, ChevronDown, Check } from 'lucide-react'
import { useAddressPortfolio } from '../hooks/useAddressPortfolio.ts'
import { useAddressTransactions } from '../hooks/useAddressTransactions.ts'
import { usePrices } from '../hooks/usePrices.ts'
import { useCurrency } from '../hooks/useCurrency.tsx'
import { truncateAddress } from '../lib/wallet.ts'
import { getWalletTier } from '../lib/walletTiers.ts'
import { formatFiat } from '../lib/tokens.ts'
import { PortfolioPanels } from './PortfolioPanels.tsx'

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatMonthYear(ts: number): string {
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
}

interface Props {
  addresses: string[]
  fallbackTitle: string
  showBackButton?: boolean
}

// The one view used for any wallet, anywhere it's shown: the connected
// user's own Portfolio page, and every arbitrary-address view opened by
// clicking a wallet (a token's trade feed, the rich list, a tx sender).
// Previously these were two separate pages that had drifted apart —
// Recent Transactions only existed on the per-address view, the tier
// badge only on Portfolio. Unified into one component so any future
// revamp lands in both places at once instead of needing to be redone
// twice.
// Labels for NFT market activity and mints in Recent Transactions.
const NFT_ROLE: Record<string, [string, string]> = {
  minted: ['Mint', 'text-ergo-orange bg-ergo-orange/10'],
  bought: ['Buy NFT', 'text-ergo-up bg-ergo-up/10'],
  sold: ['Sell NFT', 'text-ergo-down bg-ergo-down/10'],
  listed: ['List', 'text-ergo-text bg-white/5'],
  repriced: ['Reprice', 'text-ergo-text bg-white/5'],
  delisted: ['Delist', 'text-ergo-muted bg-white/5'],
  offered: ['Offer', 'text-ergo-text bg-white/5'],
  'offer-changed': ['Offer', 'text-ergo-text bg-white/5'],
  'offer-withdrawn': ['Offer off', 'text-ergo-muted bg-white/5'],
}

export function WalletOverview({ addresses, fallbackTitle, showBackButton }: Props) {
  const navigate = useNavigate()
  const addressKey = addresses.join(',')

  // Which of this wallet's addresses to actually include — defaults to
  // all of them (the normal "aggregated" view). Resets whenever the
  // address list itself changes (e.g. the connected wallet reports a
  // different set) rather than carrying a stale selection over.
  const [selected, setSelected] = useState<Set<string>>(() => new Set(addresses))
  useEffect(() => setSelected(new Set(addresses)), [addressKey])

  const [pickerOpen, setPickerOpen] = useState(false)
  const pickerRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!pickerOpen) return
    const onClickOutside = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) setPickerOpen(false)
    }
    document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [pickerOpen])

  function toggleAddress(addr: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(addr)) {
        if (next.size > 1) next.delete(addr) // always keep at least one isolated
      } else {
        next.add(addr)
      }
      return next
    })
  }

  const activeAddresses = addresses.filter((a) => selected.has(a))
  const primaryAddress = activeAddresses[0] ?? addresses[0] ?? ''
  const { data, loading, error } = useAddressPortfolio(activeAddresses.length > 0 ? activeAddresses : undefined)
  // Every selected address, so a purchase or mint on a secondary address shows too.
  const transactions = useAddressTransactions((activeAddresses.length ? activeAddresses.slice(0, 10).join(',') : primaryAddress) || undefined)
  const { data: prices } = usePrices()
  const { currency } = useCurrency()

  return (
    <div className="px-3 py-4 md:px-6 md:py-6">
      {showBackButton && (
        <button
          onClick={() => navigate(-1)}
          className="flex items-center gap-1.5 text-ergo-muted hover:text-ergo-text text-sm mb-4 transition-colors"
        >
          <ArrowLeft size={14} /> Back
        </button>
      )}

      <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight flex items-center gap-2">
            {data?.addressLabel ? data.addressLabel.label : fallbackTitle}
            {data && (
              <span title={`${getWalletTier(data.ergAmount).name} tier`} className="text-base">
                {getWalletTier(data.ergAmount).emoji}
              </span>
            )}
          </h1>
          {data?.addressLabel && <p className="text-ergo-muted text-xs mt-0.5">{data.addressLabel.description}</p>}
          {/* A <div>, not a <p> — a dropdown anchor below needs to nest a
              block-level panel, and a <p> can't contain one (same class of
              invalid-nesting bug as the <a>-in-<a> ones fixed elsewhere in
              this app). */}
          <div className="text-ergo-muted text-sm mt-1 font-mono flex items-center gap-2 flex-wrap">
            {truncateAddress(primaryAddress)}
            {addresses.length > 1 && (
              <div ref={pickerRef} className="relative">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    setPickerOpen((o) => !o)
                  }}
                  className="flex items-center gap-1 text-ergo-orange hover:text-ergo-orange/80 transition-colors"
                >
                  {activeAddresses.length === addresses.length
                    ? `+ ${addresses.length - 1} other address${addresses.length > 2 ? 'es' : ''} (aggregated)`
                    : `${activeAddresses.length} of ${addresses.length} addresses`}
                  <ChevronDown size={12} className={`transition-transform ${pickerOpen ? 'rotate-180' : ''}`} />
                </button>

                {pickerOpen && (
                  <div className="absolute left-0 top-full mt-1.5 w-72 max-h-72 overflow-y-auto bg-ergo-panel border border-ergo-border rounded-md shadow-lg z-50">
                    <div className="px-3 py-2 border-b border-ergo-border flex items-center justify-between sticky top-0 bg-ergo-panel">
                      <span className="text-ergo-muted text-xs uppercase tracking-wide">Isolate addresses</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          setSelected(new Set(addresses))
                        }}
                        className="text-ergo-orange text-xs hover:underline"
                      >
                        Select all
                      </button>
                    </div>
                    {addresses.map((addr, i) => {
                      const isSelected = selected.has(addr)
                      return (
                        <button
                          key={addr}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            toggleAddress(addr)
                          }}
                          className="w-full flex items-center gap-2.5 px-3 py-2 text-sm hover:bg-white/5 transition-colors text-left"
                        >
                          <span
                            className={`w-4 h-4 rounded border flex items-center justify-center flex-none ${
                              isSelected ? 'bg-ergo-orange border-ergo-orange' : 'border-ergo-chrome/40'
                            }`}
                          >
                            {isSelected && <Check size={11} className="text-white" />}
                          </span>
                          <span className="truncate flex-1 min-w-0">{truncateAddress(addr)}</span>
                          {i === 0 && <span className="text-ergo-muted text-[0.65rem] flex-none">primary</span>}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
            {data?.walletSince != null && (
              <span
                title="Earliest on-chain transaction found for this wallet — resets if its oldest UTXOs ever get consolidated"
                className="inline-flex items-center gap-1 text-xs text-ergo-muted border border-ergo-chrome/20 rounded-full px-2 py-0.5"
              >
                <History size={11} /> Started {formatMonthYear(data.walletSince)}
              </span>
            )}
          </div>
        </div>
        {primaryAddress && (
          <a
            href={`https://explorer.ergoplatform.com/en/addresses/${primaryAddress}`}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1.5 text-xs text-ergo-muted hover:text-ergo-orange transition-colors border border-ergo-chrome/20 rounded-md px-3 py-1.5"
          >
            View on Explorer <ExternalLink size={11} />
          </a>
        )}
      </div>

      {error && (
        <div className="bg-ergo-down/10 border border-ergo-down/30 text-ergo-down text-sm rounded-lg p-3 mb-6">
          {error}
        </div>
      )}

      {loading && !data ? (
        <p className="text-ergo-muted text-sm">Loading wallet…</p>
      ) : data ? (
        <PortfolioPanels data={data} prices={prices} currency={currency} fx={prices?.fxPerUsd ?? null} />
      ) : null}

      <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg mt-6">
        <div className="px-5 py-3.5 border-b border-ergo-border">
          <h2 className="font-semibold text-sm">Recent Transactions</h2>
        </div>
        {transactions.length === 0 ? (
          <p className="text-ergo-muted text-sm px-5 py-6 text-center">No recent transactions found.</p>
        ) : (
          <div className="divide-y divide-ergo-border">
            {transactions.map((tx) =>
              tx.trade ? (
                // A plain div, not an <a> — the token symbol below is a
                // real <Link>, and nesting an anchor inside another anchor
                // is invalid HTML with unpredictable click behavior (found
                // live: React's own validateDOMNesting warning). The
                // Explorer link instead gets its own small icon, a
                // sibling, not a parent, of the token link.
                <div
                  key={tx.id}
                  className="flex items-center justify-between px-5 py-2.5 text-sm hover:bg-white/[0.025] transition-colors gap-3"
                >
                  <span
                    className={`text-xs font-bold px-2 py-0.5 rounded uppercase tracking-wide flex-none ${
                      tx.trade.type === 'buy' ? 'text-ergo-up bg-ergo-up/10' : 'text-ergo-down bg-ergo-down/10'
                    }`}
                  >
                    {tx.trade.type}
                  </span>
                  <span className="flex-1 min-w-0 truncate">
                    {tx.trade.amountToken.toLocaleString('en-US', { maximumFractionDigits: 2 })}{' '}
                    <Link to={`/tokens/${tx.trade.tokenId}`} className="text-ergo-orange hover:underline">
                      {tx.trade.symbol}
                    </Link>{' '}
                    {tx.trade.type === 'buy' ? 'bought with' : 'sold for'} {tx.trade.amountErg.toLocaleString('en-US', { maximumFractionDigits: 3 })} ERG
                    <span className="text-ergo-muted">
                      {' '}
                      ({prices?.ergUsd != null ? formatFiat(tx.trade.priceErg * prices.ergUsd, currency, prices?.fxPerUsd ?? null) : `${tx.trade.priceErg.toFixed(6)} ERG`}
                      /{tx.trade.symbol})
                    </span>
                  </span>
                  <span className="text-ergo-muted text-xs flex-none">{formatTime(tx.timestamp)}</span>
                  <a
                    href={`https://explorer.ergoplatform.com/en/transactions/${tx.id}`}
                    target="_blank"
                    rel="noreferrer"
                    title="View on Explorer"
                    className="text-ergo-muted hover:text-ergo-orange transition-colors flex-none"
                  >
                    <ExternalLink size={13} />
                  </a>
                </div>
              ) : tx.nft ? (
                <div key={tx.id} className="flex items-center justify-between px-5 py-2.5 text-sm hover:bg-white/[0.025] transition-colors gap-3">
                  <span className={`text-xs font-bold px-2 py-0.5 rounded uppercase tracking-wide flex-none ${NFT_ROLE[tx.nft.role]?.[1] ?? 'text-ergo-muted bg-white/5'}`}>
                    {NFT_ROLE[tx.nft.role]?.[0] ?? tx.nft.role}
                  </span>
                  <span className="flex-1 min-w-0 truncate">
                    <a href={`https://explorer.ergoplatform.com/en/token/${tx.nft.nftId}`} target="_blank" rel="noreferrer" className="text-ergo-orange hover:underline">
                      {tx.nft.name ?? `${tx.nft.nftId.slice(0, 8)}…`}
                    </a>
                    {tx.nft.priceNano !== '0' && (
                      <span className="text-ergo-muted">
                        {' '}
                        · {(Number(tx.nft.priceNano) / 1e9).toLocaleString('en-US', { maximumFractionDigits: 3 })} ERG{tx.nft.venue === 'skyharbor' ? ' on SkyHarbor' : ''}
                      </span>
                    )}
                  </span>
                  <span className="text-ergo-muted text-xs flex-none">{formatTime(tx.timestamp)}</span>
                  <a href={`https://explorer.ergoplatform.com/en/transactions/${tx.id}`} target="_blank" rel="noreferrer" title="View on Explorer" className="text-ergo-muted hover:text-ergo-orange transition-colors flex-none">
                    <ExternalLink size={13} />
                  </a>
                </div>
              ) : (
                <a
                  key={tx.id}
                  href={`https://explorer.ergoplatform.com/en/transactions/${tx.id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between px-5 py-2.5 text-sm hover:bg-white/[0.025] transition-colors"
                >
                  <span className="font-mono text-xs text-ergo-muted">{truncateAddress(tx.id)}</span>
                  <span className="text-ergo-muted text-xs">{formatTime(tx.timestamp)}</span>
                </a>
              ),
            )}
          </div>
        )}
      </section>
    </div>
  )
}
