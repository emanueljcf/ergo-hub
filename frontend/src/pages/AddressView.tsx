import { useParams, useNavigate, Link } from 'react-router-dom'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import { useAddressPortfolio } from '../hooks/useAddressPortfolio.ts'
import { useAddressTransactions } from '../hooks/useAddressTransactions.ts'
import { usePrices } from '../hooks/usePrices.ts'
import { useCurrency } from '../hooks/useCurrency.tsx'
import { PortfolioPanels } from '../components/PortfolioPanels.tsx'
import { truncateAddress } from '../lib/wallet.ts'
import { formatFiat } from '../lib/tokens.ts'

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

// Not linked from the sidebar — reachable only by clicking a wallet address
// (e.g. from a token's trade feed), same as TokenDetail is reachable only
// by clicking a token row. Reuses the same portfolio panels as the
// connected-wallet Portfolio page, just pointed at a single arbitrary
// address instead of the wallet's own addresses.
export function AddressView() {
  const { address = '' } = useParams()
  const navigate = useNavigate()
  const { data, loading, error } = useAddressPortfolio(address ? [address] : undefined)
  const transactions = useAddressTransactions(address)
  const { data: prices } = usePrices()
  const { currency } = useCurrency()

  return (
    <div className="px-6 py-6">
      <button
        onClick={() => navigate(-1)}
        className="flex items-center gap-1.5 text-ergo-muted hover:text-ergo-text text-sm mb-4 transition-colors"
      >
        <ArrowLeft size={14} /> Back
      </button>

      <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">
            {data?.addressLabel ? data.addressLabel.label : 'Wallet'}
          </h1>
          {data?.addressLabel && (
            <p className="text-ergo-muted text-xs mt-0.5">{data.addressLabel.description}</p>
          )}
          <p className="text-ergo-muted text-sm mt-1 font-mono">{truncateAddress(address)}</p>
        </div>
        <a
          href={`https://explorer.ergoplatform.com/en/addresses/${address}`}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-1.5 text-xs text-ergo-muted hover:text-ergo-orange transition-colors border border-ergo-chrome/20 rounded-md px-3 py-1.5"
        >
          View on Explorer <ExternalLink size={11} />
        </a>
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
        <div className="px-4.5 py-3.5 border-b border-ergo-border">
          <h2 className="font-semibold text-sm">Recent Transactions</h2>
        </div>
        {transactions.length === 0 ? (
          <p className="text-ergo-muted text-sm px-4.5 py-6 text-center">No recent transactions found.</p>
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
                  className="flex items-center justify-between px-4.5 py-2.5 text-sm hover:bg-white/[0.025] transition-colors gap-3"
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
              ) : (
                <a
                  key={tx.id}
                  href={`https://explorer.ergoplatform.com/en/transactions/${tx.id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between px-4.5 py-2.5 text-sm hover:bg-white/[0.025] transition-colors"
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
