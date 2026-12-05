import { useMemo, useState, type MouseEvent } from 'react'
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
import { resolveRingColorClashes } from '../lib/ringColors.ts'
import { TokenIcon } from './TokenIcon.tsx'
import { ChangeChip } from './ChangeChip.tsx'
import { PortfolioDonut, type DonutSlice } from './PortfolioDonut.tsx'
import { NftModal } from './NftModal.tsx'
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

// Individual slices beyond this many fold into one "Other" wedge — a
// wallet holding 40 dust tokens shouldn't turn the ring into confetti.
// The scrollable list below the ring still shows every token at full
// detail regardless.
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
  const [hovered, setHovered] = useState<DonutSlice | null>(null)
  const [openNft, setOpenNft] = useState<PortfolioToken | null>(null)
  const [tooltipPos, setTooltipPos] = useState<{ x: number; y: number; boxWidth: number } | null>(null)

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

  // Two groups, same split the ring itself shows: tokens we have a real
  // market price for (each its own slice, or folded into "Other" past
  // MAX_DONUT_SLICES) and tokens we don't (one "No value" slice). The
  // latter can't be weighted by a real $ amount it doesn't have, so it
  // gets a fixed, visible sliver instead — 5% of the priced total, or
  // the whole ring if nothing here is priced at all — never a fabricated
  // dollar figure.
  // Alongside the slices themselves: which slice key each individual held
  // token rolls up into — a token in the top MAX_DONUT_SLICES maps to its
  // own key, everything past that maps to 'other', and an unpriced one
  // maps to 'novalue'. Lets a row in the list below highlight the exact
  // same slice a direct hover on the ring would.
  const { donutSlices, tokenSliceKey } = useMemo(() => {
    const priced = pricedTokens.filter((t) => t.valueUsd != null && t.valueUsd > 0)
    const unpriced = pricedTokens.filter((t) => !(t.valueUsd != null && t.valueUsd > 0))
    const tokenSliceKey = new Map<string, string>()

    const slices: DonutSlice[] = []
    if (data.ergAmount > 0) {
      slices.push({ key: 'ERG', label: 'ERG', value: data.ergValueUsd ?? 0, valueErg: data.ergAmount, color: '#FF5722', count: 1 })
    }
    const top = priced.slice(0, MAX_DONUT_SLICES)
    for (const t of top) {
      slices.push({ key: t.tokenId, label: t.displayName, value: t.valueUsd ?? 0, valueErg: t.valueErg ?? 0, color: t.color, count: 1 })
      tokenSliceKey.set(t.tokenId, t.tokenId)
    }
    const restPriced = priced.slice(MAX_DONUT_SLICES)
    if (restPriced.length > 0) {
      slices.push({
        key: 'other',
        label: 'Other',
        value: restPriced.reduce((s, t) => s + (t.valueUsd ?? 0), 0),
        valueErg: restPriced.reduce((s, t) => s + (t.valueErg ?? 0), 0),
        color: '#8B949E',
        count: restPriced.length,
      })
      for (const t of restPriced) tokenSliceKey.set(t.tokenId, 'other')
    }
    if (unpriced.length > 0) {
      const pricedTotalUsd = slices.reduce((s, x) => s + x.value, 0)
      slices.push({
        key: 'novalue',
        label: 'No value',
        value: pricedTotalUsd > 0 ? pricedTotalUsd * 0.05 : 1,
        valueErg: 0,
        color: '#4B5563',
        count: unpriced.length,
        noValue: true,
      })
      for (const t of unpriced) tokenSliceKey.set(t.tokenId, 'novalue')
    }
    // Resolved here (not inside PortfolioDonut) so every consumer of a
    // slice's color — the ring itself, each row's colored dot in the list
    // below, the hover tooltip's dot — agrees on the same final color
    // instead of the ring quietly diverging from the rest of the UI.
    return { donutSlices: resolveRingColorClashes(slices, new Set(['ERG'])), tokenSliceKey }
  }, [pricedTokens, data.ergAmount, data.ergValueUsd])

  const donutSlicesByKey = useMemo(() => new Map(donutSlices.map((s) => [s.key, s])), [donutSlices])

  // The "no value" slice's weight is a made-up sliver, not a real $
  // amount (see donutSlices above) — it's excluded from this total so a
  // priced slice's hover percentage is its real share of the priced
  // portfolio, not diluted by a number that doesn't mean anything.
  const pricedDonutTotal = useMemo(
    () => donutSlices.filter((s) => !s.noValue).reduce((s, x) => s + x.value, 0),
    [donutSlices],
  )

  // A token's own identity color normally — except when it's represented
  // 1:1 by its own ring slice (not folded into "Other"), where it uses
  // that slice's color instead. Those two start out identical; they only
  // diverge when resolveRingColorClashes nudged the slice away from a
  // neighbor, and a row's dot should track that so it doesn't show a
  // color the ring itself doesn't.
  const rowDotColor = (t: PricedToken): string => {
    const key = tokenSliceKey.get(t.tokenId)
    return key === t.tokenId ? (donutSlicesByKey.get(key)?.color ?? t.color) : t.color
  }

  const showFiat = currency !== 'ERG'
  const money = (usd: number | null, erg: number | null) => {
    if (showFiat) return usd != null ? formatFiat(usd, currency, fx) : '—'
    return erg != null ? `${formatAmount(erg, 4)} ERG` : '—'
  }
  // Total Value tile and the ring's center: ERG stays the headline figure
  // and a smaller fiat line sits under it — USD while the top selector is
  // on ERG, otherwise whatever it's set to (USD/EUR/BTC).
  const sideCurrency: DisplayCurrency = currency === 'ERG' ? 'USD' : currency
  const totalErgLabel = `${formatAmount(totalValueErg, 4)} ERG`
  const totalErgCompact = formatCompactErg(totalValueErg)
  const hasUsd = data.ergValueUsd != null
  const totalSideLabel = hasUsd ? formatFiat(totalValueUsd, sideCurrency, fx) : '—'
  const totalSideCompact = hasUsd ? formatCompactFiat(totalValueUsd, sideCurrency, fx) : '—'

  // Tracks the cursor across the whole ring+list row (not just the ring
  // itself) so the tooltip can follow it regardless of whether the
  // highlighted slice came from hovering the ring directly or a row in
  // the list below.
  const handleRowMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    setTooltipPos({ x: e.clientX - rect.left, y: e.clientY - rect.top, boxWidth: rect.width })
  }

  const tooltip = hovered && tooltipPos && (
    <div
      className="absolute z-10 pointer-events-none bg-ergo-raised border border-ergo-chrome/30 rounded-md px-3 py-2 text-xs shadow-lg min-w-[150px]"
      style={{
        left: Math.max(4, Math.min(tooltipPos.x + 14, tooltipPos.boxWidth - 170)),
        top: tooltipPos.y + 14,
      }}
    >
      <div className="flex items-center gap-1.5 font-semibold mb-1">
        <span className="w-2 h-2 rounded-full flex-none" style={{ background: hovered.color }} />
        {hovered.label}
      </div>
      {hovered.noValue ? (
        <div className="text-ergo-muted">
          {hovered.count} token{hovered.count === 1 ? '' : 's'} with no priced market
        </div>
      ) : (
        <>
          {hovered.count > 1 && <div className="text-ergo-muted">{hovered.count} tokens</div>}
          <div className="text-ergo-muted">{money(hovered.value, hovered.valueErg)}</div>
        </>
      )}
    </div>
  )

  // The ring's center: the wallet's own total value/asset count normally,
  // but swapped for the hovered slice's own name + share the moment
  // something's highlighted — same information the tooltip has, just
  // bigger and dead center instead of trailing the cursor. The percentage
  // specifically lives only here now (used to also sit inside the
  // tooltip), since showing it twice at once was redundant.
  const centerLabel = hovered ? (
    <>
      <span className="font-mono font-bold text-sm leading-tight truncate max-w-full px-3">{hovered.label}</span>
      {hovered.noValue ? (
        <span className="text-ergo-muted text-[0.65rem] mt-0.5">
          {hovered.count} token{hovered.count === 1 ? '' : 's'}
        </span>
      ) : (
        <>
          {hovered.count > 1 && <span className="text-ergo-muted text-[0.6rem] mt-0.5">{hovered.count} tokens</span>}
          <span className="font-mono text-xs mt-0.5">{money(hovered.value, hovered.valueErg)}</span>
          <span className="text-ergo-muted text-[0.6rem]">{((hovered.value / pricedDonutTotal) * 100).toFixed(1)}%</span>
        </>
      )}
    </>
  ) : (
    <>
      <span className="font-mono font-bold text-lg leading-tight">{totalErgCompact}</span>
      <span className="font-mono text-ergo-muted text-xs mt-0.5">{totalSideCompact}</span>
      <span className="text-ergo-muted text-[0.65rem] mt-0.5">
        {data.tokens.length + 1} asset{data.tokens.length === 0 ? '' : 's'}
      </span>
    </>
  )

  return (
    <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 mb-6">
        <div className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4 flex flex-col gap-1.5">
          <span className="text-ergo-muted text-xs uppercase tracking-wider">Total Value</span>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono font-bold text-xl">{totalErgLabel}</span>
            {change24h != null && <ChangeChip value={change24h} />}
          </div>
          <span className="font-mono text-ergo-muted text-sm">{totalSideLabel}</span>
        </div>
        <KpiTile label="ERG Balance" value={`${formatAmount(data.ergAmount, 4)} ERG`} />
        <KpiTile label="Tokens" value={String(data.tokens.length)} />
        <KpiTile label="NFTs" value={String(data.nfts.length)} />
      </div>

      <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-5 mb-6">
        <h2 className="font-semibold text-sm mb-4">Wallet Summary</h2>
        <div
          className="relative flex flex-col sm:flex-row gap-6"
          style={{ minHeight: 400 }}
          onMouseMove={handleRowMouseMove}
          onMouseLeave={() => setHovered(null)}
        >
          <div className="relative flex-none flex items-center justify-center sm:w-[220px]">
            <PortfolioDonut slices={donutSlices} size={220} strokeWidth={26} hoveredKey={hovered?.key ?? null} onHover={setHovered} />
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6 pointer-events-none">
              {centerLabel}
            </div>
          </div>

          <div className="sm:hidden h-px w-full bg-ergo-border/60" />
          <div className="hidden sm:block w-px self-stretch bg-ergo-border/60" />

          <div className="flex-1 min-w-0 overflow-y-auto pr-3" style={{ maxHeight: 400 }}>
            <div
              className="flex items-center justify-between text-sm py-2.5 border-b border-ergo-border/60"
              onMouseEnter={() => setHovered(donutSlicesByKey.get('ERG') ?? null)}
              onMouseLeave={() => setHovered(null)}
            >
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
            {pricedTokens.length === 0 ? (
              <p className="text-ergo-muted text-sm py-6 text-center">No fungible tokens found.</p>
            ) : (
              pricedTokens.map((t) => (
                <button
                  key={t.tokenId}
                  onClick={() => navigate(`/tokens/${encodeURIComponent(t.tokenId)}`)}
                  onMouseEnter={() => setHovered(donutSlicesByKey.get(tokenSliceKey.get(t.tokenId) ?? '') ?? null)}
                  onMouseLeave={() => setHovered(null)}
                  className="w-full flex items-center justify-between text-sm py-2.5 border-b border-ergo-border/60 last:border-b-0 hover:bg-white/[0.025] transition-colors px-1 rounded"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full flex-none" style={{ background: rowDotColor(t) }} />
                    <TokenIcon symbol={t.displayName} color={rowDotColor(t)} logo={t.logo} size={26} />
                    <div className="min-w-0 text-left">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-medium truncate">{t.displayName}</span>
                        {t.badge && (
                          <span className="inline-flex items-center justify-center h-[13px] px-1.5 font-mono text-[0.6rem] leading-none font-bold rounded-full uppercase tracking-wide flex-none border text-ergo-muted bg-ergo-raised border-ergo-chrome/20">
                            <span className="translate-y-[0.3px]">{t.badge}</span>
                          </span>
                        )}
                        {t.change24h != null && <ChangeChip value={t.change24h} />}
                      </div>
                    </div>
                  </div>
                  <div className="text-right flex-none">
                    <div className="font-mono text-sm">{formatAmount(t.amount, Math.min(t.decimals, 4))}</div>
                    <div className="text-ergo-muted text-xs font-mono">{money(t.valueUsd, t.valueErg)}</div>
                  </div>
                </button>
              ))
            )}
          </div>

          {tooltip}
        </div>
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
                <button
                  key={nft.tokenId}
                  type="button"
                  onClick={() => setOpenNft(nft)}
                  className="bg-ergo-raised border border-ergo-border rounded-lg p-3 flex flex-col gap-2 hover:border-ergo-orange/40 transition-colors text-left"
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
                </button>
              )
            })}
          </div>
        )}
      </section>

      {openNft && (
        <NftModal tokenId={openNft.tokenId} fallbackName={openNft.name} amount={openNft.amount} onClose={() => setOpenNft(null)} />
      )}
    </>
  )
}
