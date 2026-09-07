import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { Image as ImageIcon } from 'lucide-react'
import type { PortfolioData, PortfolioToken } from '../hooks/useAddressPortfolio.ts'
import type { PricesResponse } from '../hooks/usePrices.ts'
import type { DisplayCurrency, FxRates } from '../lib/tokens.ts'
import {
  findTokenById,
  getTokenLogo,
  getTokenBadge,
  colorForSymbol,
  formatFiat,
  formatCompactFiat,
  formatCompactErg,
} from '../lib/tokens.ts'
import { truncateAddress } from '../lib/wallet.ts'
import { TokenIcon } from './TokenIcon.tsx'
import { ChangeChip } from './ChangeChip.tsx'
import { PortfolioDonut, type DonutSlice } from './PortfolioDonut.tsx'
import ergoLogo from '../assets/ergo-logo.svg'

// A held token enriched with real price/identity data joined in from
// usePrices() and lib/tokens.ts's curated registry — previously this
// panel only ever knew the raw on-chain name and could never show a
// value for anything but ERG ("token-level prices are next"). The site
// already computes real prices/24h-change/logos/badges for every token
// with a real market; this just actually uses that instead of
// re-deriving nothing.
interface PricedToken extends PortfolioToken {
  displayName: string
  color: string
  logo?: string
  badge?: string
  priceErg: number | null
  priceUsd: number | null
  valueErg: number | null
  valueUsd: number | null
  change24h: number | null
}

function enrich(t: PortfolioToken, priceByTokenId: Map<string, { priceErg: number; priceUsd: number | null; change24h: number | null }>): PricedToken {
  const curated = findTokenById(t.tokenId)
  const price = priceByTokenId.get(t.tokenId)
  return {
    ...t,
    displayName: curated?.name ?? t.name,
    color: curated?.color ?? colorForSymbol(t.name),
    logo: getTokenLogo(t.tokenId),
    badge: getTokenBadge(t.tokenId),
    priceErg: price?.priceErg ?? null,
    priceUsd: price?.priceUsd ?? null,
    valueErg: price ? t.amount * price.priceErg : null,
    valueUsd: price?.priceUsd != null ? t.amount * price.priceUsd : null,
    change24h: price?.change24h ?? null,
  }
}

function formatAmount(amount: number, decimals: number): string {
  return amount.toLocaleString('en-US', { maximumFractionDigits: Math.min(decimals, 6) })
}

function KpiTile({ label, value, sub }: { label: string; value: string; sub?: React.ReactNode }) {
  return (
    <div className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4 flex flex-col gap-1.5">
      <span className="text-ergo-muted text-xs uppercase tracking-wider">{label}</span>
      <span className="font-mono font-bold text-xl">{value}</span>
      {sub}
    </div>
  )
}

// Donut/list palette caps at this many individual token slices before the
// rest get folded into one "Other" wedge — a wallet holding 40 dust
// tokens shouldn't turn the ring into confetti.
const MAX_DONUT_SLICES = 6

export function PortfolioPanels({
  data,
  prices,
  currency,
  fx,
}: {
  data: PortfolioData
  prices: PricesResponse | null
  currency: DisplayCurrency
  fx: FxRates | null
}) {
  const navigate = useNavigate()

  // Keyed by tokenId (the only reliable key — see usePrices.ts's own
  // comment on why symbols aren't safe to join on).
  const priceByTokenId = useMemo(() => {
    const map = new Map<string, { priceErg: number; priceUsd: number | null; change24h: number | null }>()
    const statsByTokenId = new Map((prices ? Object.values(prices.tokens) : []).map((t) => [t.tokenId, t]))
    for (const m of prices?.list ?? []) {
      map.set(m.tokenId, {
        priceErg: m.priceErg,
        priceUsd: m.priceUsd,
        change24h: statsByTokenId.get(m.tokenId)?.periods?.h24 ?? null,
      })
    }
    return map
  }, [prices])

  const pricedTokens = useMemo(
    () => data.tokens.map((t) => enrich(t, priceByTokenId)).sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1)),
    [data.tokens, priceByTokenId],
  )

  // Real totals: ERG (always priced) plus every held token we have a real
  // market price for. A token with no real market simply contributes
  // nothing here rather than being guessed at — same "real data or
  // nothing" rule as everywhere else on this site. Two totals (not just
  // USD-then-converted) since ERG's own priceErg is always exactly 1 by
  // definition — computing the ERG total directly from real per-token
  // valueErg avoids a redundant USD round-trip for the common case of
  // just wanting to see the portfolio in ERG.
  const totalValueUsd = useMemo(() => {
    const tokensUsd = pricedTokens.reduce((sum, t) => sum + (t.valueUsd ?? 0), 0)
    return (data.ergValueUsd ?? 0) + tokensUsd
  }, [pricedTokens, data.ergValueUsd])
  const totalValueErg = useMemo(() => {
    const tokensErg = pricedTokens.reduce((sum, t) => sum + (t.valueErg ?? 0), 0)
    return data.ergAmount + tokensErg
  }, [pricedTokens, data.ergAmount])

  // Real, not fabricated: a value-weighted average of each priced
  // holding's own real 24h change (ERG's from CoinGecko, tokens' from our
  // own trade ledger) — holdings with no real price/change simply don't
  // contribute to the weighting, rather than being treated as flat 0%.
  const change24h = useMemo(() => {
    const ergChange = prices?.ergMarketData?.periods.h24
    let weightedSum = 0
    let weightTotal = 0
    if (ergChange != null && data.ergValueUsd) {
      weightedSum += ergChange * data.ergValueUsd
      weightTotal += data.ergValueUsd
    }
    for (const t of pricedTokens) {
      if (t.change24h == null || !t.valueUsd) continue
      weightedSum += t.change24h * t.valueUsd
      weightTotal += t.valueUsd
    }
    return weightTotal > 0 ? weightedSum / weightTotal : null
  }, [pricedTokens, data.ergValueUsd, prices?.ergMarketData])

  const donutSlices = useMemo<DonutSlice[]>(() => {
    const priced = pricedTokens.filter((t) => t.valueUsd != null && t.valueUsd > 0)
    const slices: DonutSlice[] = [{ key: 'ERG', label: 'ERG', value: data.ergValueUsd ?? 0, color: '#FF5722' }]
    const top = priced.slice(0, MAX_DONUT_SLICES)
    for (const t of top) slices.push({ key: t.tokenId, label: t.displayName, value: t.valueUsd ?? 0, color: t.color })
    const restValue = priced.slice(MAX_DONUT_SLICES).reduce((s, t) => s + (t.valueUsd ?? 0), 0)
    if (restValue > 0) slices.push({ key: 'other', label: 'Other', value: restValue, color: '#8B949E' })
    return slices
  }, [pricedTokens, data.ergValueUsd])

  const showFiat = currency !== 'ERG'
  const money = (usd: number | null, erg: number | null) => {
    if (showFiat) return usd != null ? formatFiat(usd, currency, fx) : '—'
    return erg != null ? `${formatAmount(erg, 4)} ERG` : '—'
  }
  const moneyCompact = (usd: number | null, erg: number | null) => {
    if (showFiat) return usd != null ? formatCompactFiat(usd, currency, fx) : '—'
    return erg != null ? formatCompactErg(erg) : '—'
  }

  return (
    <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 mb-6">
        <div className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4 flex flex-col gap-1.5">
          <span className="text-ergo-muted text-xs uppercase tracking-wider">Total Value</span>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono font-bold text-xl">{money(totalValueUsd, totalValueErg)}</span>
            {change24h != null && <ChangeChip value={change24h} />}
          </div>
        </div>
        <KpiTile label="ERG Balance" value={`${formatAmount(data.ergAmount, 4)} ERG`} />
        <KpiTile label="Tokens" value={String(data.tokens.length)} />
        <KpiTile label="NFTs" value={String(data.nfts.length)} />
      </div>

      <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-5 mb-6">
        <h2 className="font-semibold text-sm mb-4">Wallet Summary</h2>
        <div className="flex flex-col sm:flex-row items-center sm:items-start gap-6">
          <div className="relative flex-none">
            <PortfolioDonut slices={donutSlices} />
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-2">
              <span className="font-mono font-bold text-sm leading-tight">{moneyCompact(totalValueUsd, totalValueErg)}</span>
            </div>
          </div>
          <div className="flex-1 min-w-0 w-full flex flex-col gap-1">
            <div className="flex items-center justify-between text-sm py-2 border-b border-ergo-border/60">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-2.5 h-2.5 rounded-full flex-none" style={{ background: '#FF5722' }} />
                <TokenIcon symbol="ERG" color="#FF5722" logo={ergoLogo} size={26} />
                <span className="font-medium truncate">ERG</span>
              </div>
              <div className="text-right flex-none">
                <div className="font-mono text-sm">{formatAmount(data.ergAmount, 4)}</div>
                <div className="text-ergo-muted text-xs font-mono">{money(data.ergValueUsd, data.ergAmount)}</div>
              </div>
            </div>
            {pricedTokens.slice(0, MAX_DONUT_SLICES).map((t) => (
              <button
                key={t.tokenId}
                onClick={() => navigate(`/tokens/${encodeURIComponent(t.tokenId)}`)}
                className="flex items-center justify-between text-sm py-2 border-b border-ergo-border/60 last:border-b-0 hover:bg-white/[0.025] transition-colors -mx-1 px-1 rounded"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full flex-none" style={{ background: t.color }} />
                  <TokenIcon symbol={t.displayName} color={t.color} logo={t.logo} size={26} />
                  <span className="font-medium truncate text-left">{t.displayName}</span>
                </div>
                <div className="text-right flex-none">
                  <div className="font-mono text-sm">{formatAmount(t.amount, Math.min(t.decimals, 4))}</div>
                  <div className="text-ergo-muted text-xs font-mono">{money(t.valueUsd, t.valueErg)}</div>
                </div>
              </button>
            ))}
            {data.tokens.length > MAX_DONUT_SLICES && (
              <p className="text-ergo-muted text-xs pt-2">
                + {data.tokens.length - MAX_DONUT_SLICES} more in Token Positions below
              </p>
            )}
          </div>
        </div>
      </section>

      <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg mb-6">
        <div className="px-5 py-3.5 border-b border-ergo-border">
          <h2 className="font-semibold text-sm">Token Positions</h2>
        </div>
        {pricedTokens.length === 0 ? (
          <p className="text-ergo-muted text-sm px-5 py-6 text-center">No fungible tokens found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-ergo-muted text-xs uppercase tracking-wide">
                  <th className="text-left font-medium px-5 py-2.5 border-b border-ergo-border">Token</th>
                  <th className="text-right font-medium px-5 py-2.5 border-b border-ergo-border">Balance</th>
                  <th className="text-right font-medium px-5 py-2.5 border-b border-ergo-border">24h</th>
                  <th className="text-right font-medium px-5 py-2.5 border-b border-ergo-border">Value</th>
                </tr>
              </thead>
              <tbody>
                {pricedTokens.map((t) => (
                  <tr
                    key={t.tokenId}
                    onClick={() => navigate(`/tokens/${encodeURIComponent(t.tokenId)}`)}
                    className="cursor-pointer hover:bg-white/[0.025] transition-colors"
                  >
                    <td className="px-5 py-2.5 border-b border-ergo-border">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <TokenIcon symbol={t.displayName} color={t.color} logo={t.logo} size={28} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-medium truncate">{t.displayName}</span>
                            {t.badge && (
                              <span className="inline-flex items-center justify-center h-[13px] px-1.5 font-mono text-[0.6rem] leading-none font-bold rounded-full uppercase tracking-wide flex-none border text-ergo-muted bg-ergo-raised border-ergo-chrome/20">
                                <span className="translate-y-[0.3px]">{t.badge}</span>
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="text-right font-mono px-5 py-2.5 border-b border-ergo-border">
                      {formatAmount(t.amount, t.decimals)}
                    </td>
                    <td className="text-right px-5 py-2.5 border-b border-ergo-border">
                      {t.change24h != null ? (
                        <span className="inline-block"><ChangeChip value={t.change24h} /></span>
                      ) : (
                        <span className="text-ergo-muted font-mono">—</span>
                      )}
                    </td>
                    <td className="text-right font-mono px-5 py-2.5 border-b border-ergo-border">
                      {money(t.valueUsd, t.valueErg)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg">
        <div className="px-5 py-3.5 border-b border-ergo-border flex items-center justify-between">
          <h2 className="font-semibold text-sm">NFTs & Collectibles</h2>
          <span className="text-ergo-muted text-xs">{data.nfts.length} item{data.nfts.length === 1 ? '' : 's'}</span>
        </div>
        {data.nfts.length === 0 ? (
          <p className="text-ergo-muted text-sm px-5 py-6 text-center">No NFTs found in this wallet.</p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 p-5">
            {data.nfts.map((nft) => {
              const color = colorForSymbol(nft.name)
              return (
                <div
                  key={nft.tokenId}
                  className="bg-ergo-raised border border-ergo-border rounded-lg p-3 flex flex-col gap-2 hover:border-ergo-orange/40 transition-colors"
                >
                  <div
                    className="aspect-square rounded-md flex items-center justify-center text-white/70"
                    style={{ background: `linear-gradient(135deg, ${color}33, ${color}11)` }}
                  >
                    <ImageIcon size={22} />
                  </div>
                  <div className="text-xs font-medium truncate" title={nft.name}>
                    {nft.name}
                  </div>
                  <div className="text-ergo-muted text-[0.65rem] font-mono truncate">{truncateAddress(nft.tokenId)}</div>
                </div>
              )
            })}
          </div>
        )}
      </section>
    </>
  )
}
