import { useNavigate } from 'react-router-dom'
import { ArrowUpRight } from 'lucide-react'
import { useTokenTrades } from '../hooks/useTokenTrades.ts'
import { useCurrency } from '../hooks/useCurrency.tsx'
import { usePrices } from '../hooks/usePrices.ts'
import { formatFiat } from '../lib/tokens.ts'
import { truncateAddress } from '../lib/wallet.ts'

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export function TransactionsFeed({ tokenId, symbol }: { tokenId: string | undefined; symbol: string }) {
  const trades = useTokenTrades(tokenId)
  const { currency } = useCurrency()
  const { data: prices } = usePrices()
  const navigate = useNavigate()
  const ergUsd = prices?.ergUsd
  const fx = prices?.fxPerUsd ?? null

  if (!tokenId) {
    return (
      <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg mt-6 p-8 text-center text-ergo-muted text-sm">
        Recent transactions aren't available for this token yet.
      </section>
    )
  }

  return (
    <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg mt-6">
      <div className="px-5 py-3 border-b border-ergo-border flex items-center justify-between">
        <h2 className="font-semibold text-sm">Recent Transactions</h2>
        <span className="text-ergo-muted text-xs">Confirmed swaps, updates every 25s</span>
      </div>

      {trades.length === 0 ? (
        <p className="text-ergo-muted text-sm px-5 py-8 text-center">
          Loading recent trades — this can take a moment the first time.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-ergo-muted text-xs uppercase tracking-wide">
                <th className="text-left font-medium px-5 py-2.5 border-b border-ergo-border">Time</th>
                <th className="text-left font-medium px-3 py-2.5 border-b border-ergo-border">Type</th>
                <th className="text-right font-medium px-3 py-2.5 border-b border-ergo-border">Price</th>
                <th className="text-right font-medium px-3 py-2.5 border-b border-ergo-border">{symbol}</th>
                <th className="text-right font-medium px-3 py-2.5 border-b border-ergo-border">ERG</th>
                <th className="text-right font-medium px-5 py-2.5 border-b border-ergo-border">Wallet</th>
              </tr>
            </thead>
            <tbody>
              {trades.map((t) => (
                <tr key={t.txId} className="hover:bg-white/[0.025]">
                  <td className="text-ergo-muted font-mono text-xs px-5 py-2.5 border-b border-ergo-border whitespace-nowrap">
                    {formatTime(t.timestamp)}
                  </td>
                  <td className="px-3 py-2.5 border-b border-ergo-border">
                    <span
                      className={`text-xs font-bold px-2 py-0.5 rounded uppercase tracking-wide ${
                        t.type === 'buy' ? 'text-ergo-up bg-ergo-up/10' : 'text-ergo-down bg-ergo-down/10'
                      }`}
                    >
                      {t.type}
                    </span>
                  </td>
                  <td className="text-right font-mono px-3 py-2.5 border-b border-ergo-border">
                    {ergUsd != null ? formatFiat(t.priceErg * ergUsd, currency, fx) : `${t.priceErg.toFixed(6)} ERG`}
                  </td>
                  <td className="text-right font-mono px-3 py-2.5 border-b border-ergo-border">
                    {t.amountToken.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                  </td>
                  <td className="text-right font-mono px-3 py-2.5 border-b border-ergo-border">
                    {t.amountErg.toLocaleString('en-US', { maximumFractionDigits: 3 })}
                  </td>
                  <td className="text-right px-5 py-2.5 border-b border-ergo-border">
                    <button
                      type="button"
                      onClick={() => navigate(`/address/${t.wallet}`)}
                      title="View wallet"
                      className="inline-flex items-center gap-1 font-mono text-xs text-ergo-muted hover:text-ergo-orange transition-colors"
                    >
                      {truncateAddress(t.wallet)}
                      <ArrowUpRight size={11} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
