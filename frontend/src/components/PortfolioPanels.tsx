import { Image as ImageIcon } from 'lucide-react'
import type { PortfolioData } from '../hooks/useAddressPortfolio.ts'
import { truncateAddress } from '../lib/wallet.ts'

function formatUsd(value: number | null): string {
  if (value == null) return '—'
  return value.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
}

function formatAmount(amount: number, decimals: number): string {
  return amount.toLocaleString('en-US', { maximumFractionDigits: Math.min(decimals, 6) })
}

function TokenAvatar({ name }: { name: string }) {
  return (
    <span className="w-8 h-8 rounded-full bg-ergo-raised border border-ergo-border flex items-center justify-center text-[0.65rem] font-bold text-ergo-muted flex-none">
      {name.slice(0, 2).toUpperCase()}
    </span>
  )
}

function KpiTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4 flex flex-col gap-1">
      <span className="text-ergo-muted text-xs uppercase tracking-wider">{label}</span>
      <span className="font-mono font-bold text-xl">{value}</span>
    </div>
  )
}

export function PortfolioPanels({ data }: { data: PortfolioData }) {
  return (
    <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 mb-6">
        <KpiTile label="Total Value" value={formatUsd(data.totalValueUsd)} />
        <KpiTile label="ERG Balance" value={`${formatAmount(data.ergAmount, 4)} ERG`} />
        <KpiTile label="Tokens" value={String(data.tokens.length)} />
        <KpiTile label="NFTs" value={String(data.nfts.length)} />
      </div>

      <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4.5 mb-6">
        <h2 className="font-semibold text-sm mb-3">Wallet Summary</h2>
        <div className="flex items-center justify-between text-sm py-1.5">
          <div className="flex items-center gap-2">
            <TokenAvatar name="ERG" />
            <span className="font-medium">ERG</span>
          </div>
          <div className="text-right">
            <div className="font-mono">{formatAmount(data.ergAmount, 4)}</div>
            <div className="text-ergo-muted text-xs font-mono">{formatUsd(data.ergValueUsd)}</div>
          </div>
        </div>
        <p className="text-ergo-muted text-xs mt-2">
          USD pricing is only available for ERG right now — token-level prices are next.
        </p>
      </section>

      <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg mb-6">
        <div className="px-4.5 py-3.5 border-b border-ergo-border">
          <h2 className="font-semibold text-sm">Token Positions</h2>
        </div>
        {data.tokens.length === 0 ? (
          <p className="text-ergo-muted text-sm px-4.5 py-6 text-center">No fungible tokens found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-ergo-muted text-xs uppercase tracking-wide">
                  <th className="text-left font-medium px-4.5 py-2.5 border-b border-ergo-border">Token</th>
                  <th className="text-right font-medium px-4.5 py-2.5 border-b border-ergo-border">Balance</th>
                  <th className="text-right font-medium px-4.5 py-2.5 border-b border-ergo-border">Value</th>
                </tr>
              </thead>
              <tbody>
                {data.tokens.map((t) => (
                  <tr key={t.tokenId}>
                    <td className="px-4.5 py-2.5 border-b border-ergo-border">
                      <div className="flex items-center gap-2">
                        <TokenAvatar name={t.name} />
                        <span className="font-medium">{t.name}</span>
                      </div>
                    </td>
                    <td className="text-right font-mono px-4.5 py-2.5 border-b border-ergo-border">
                      {formatAmount(t.amount, t.decimals)}
                    </td>
                    <td className="text-right font-mono text-ergo-muted px-4.5 py-2.5 border-b border-ergo-border">
                      —
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg">
        <div className="px-4.5 py-3.5 border-b border-ergo-border">
          <h2 className="font-semibold text-sm">NFTs & Collectibles</h2>
        </div>
        {data.nfts.length === 0 ? (
          <p className="text-ergo-muted text-sm px-4.5 py-6 text-center">No NFTs found in this wallet.</p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 p-4.5">
            {data.nfts.map((nft) => (
              <div key={nft.tokenId} className="bg-ergo-raised border border-ergo-border rounded-lg p-3 flex flex-col gap-2">
                <div className="aspect-square bg-ergo-panel rounded-md flex items-center justify-center text-ergo-muted">
                  <ImageIcon size={20} />
                </div>
                <div className="text-xs font-medium truncate" title={nft.name}>
                  {nft.name}
                </div>
                <div className="text-ergo-muted text-[0.65rem] font-mono truncate">{truncateAddress(nft.tokenId)}</div>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  )
}
