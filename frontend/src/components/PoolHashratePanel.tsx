import { ExternalLink } from 'lucide-react'
import { usePoolHashrate } from '../hooks/usePoolHashrate.ts'
import { formatHashrate } from '../lib/tokens.ts'

// Real hashrate per mining pool, same way miningpoolstats.stream gets its
// numbers: most pools already compute and publish their own total
// hashrate via a public API (see backend data/poolApis.ts) — no need to
// reverse-engineer anything from the chain. Only a known pool with no
// public API falls back to this site's own on-chain estimate (recent
// block attribution, prices/poolHashrate.ts), marked "Est.". Addresses
// that aren't a known pool (solo miners, private farms) are not ranked as
// pools — like miningpoolstats — but their combined share is shown below.
function badgeTitle(name: string | null, source: 'api' | 'onchain'): string {
  if (source !== 'api') return "Estimated from this site's own recent-block attribution — no known public API for this pool"
  if (name === 'Lithos')
    return 'Reported by Lithos itself, computed from its own chain index (blocks found × difficulty) rather than live shares — noisier, but self-reported'
  return 'Reported directly by the pool itself'
}

// Each pool's own Ergo page, not its homepage. Checked by hand on
// 2026-12-04: each one is a real ERG page (a fake path 404s, or for
// K1Pool, whose router answers 200 to everything, the page title says
// Ergo). HeroMiners serves solo and pool mining from one ERG page.
// MoneroOcean has no per-coin page.
const POOL_SITES: Record<string, string> = {
  '2Miners': 'https://erg.2miners.com/',
  '2Miners SOLO': 'https://solo-erg.2miners.com/',
  HeroMiners: 'https://ergo.herominers.com/',
  'HeroMiners SOLO': 'https://ergo.herominers.com/',
  K1Pool: 'https://k1pool.com/pool/erg',
  Lithos: 'https://lithosprotocol.org/',
  Kryptex: 'https://pool.kryptex.com/erg',
  WoolyPooly: 'https://woolypooly.com/en/coin/erg',
  MoneroOcean: 'https://moneroocean.stream/',
  CruxPool: 'https://cruxpool.com/ergo',
}

export function PoolHashratePanel() {
  const { data, loading } = usePoolHashrate()
  const pools = data?.pools ?? []
  const network = data?.networkHashrateHs ?? null
  const shareOf = (h: number | null) => (h != null && network ? h / network : 0)
  // Bars scale to the largest pool, not to 100% of the network — with the
  // leader at ~40%, a network-scaled bar leaves most rows as slivers.
  const maxShare = Math.max(...pools.map((p) => shareOf(p.hashrateHs)), 0.0001)
  const other = data?.otherHashrateHs ?? null
  const otherShare = shareOf(other)

  return (
    <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4">
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <h2 className="font-semibold text-sm">Mining Pools by Hashrate</h2>
        {network != null && (
          <span className="text-ergo-muted text-xs">
            Network: <span className="font-mono text-ergo-text">{formatHashrate(network)}</span>
          </span>
        )}
      </div>

      {loading && pools.length === 0 ? (
        <p className="text-ergo-muted text-sm text-center py-8">Loading…</p>
      ) : pools.length === 0 ? (
        <p className="text-ergo-muted text-sm text-center py-8">No pool data yet — still syncing.</p>
      ) : (
        <ol className="flex flex-col">
          {pools.map((p, i) => {
            const share = shareOf(p.hashrateHs)
            const site = p.name ? POOL_SITES[p.name] : undefined
            const rowClass = 'flex items-center gap-3 text-sm py-2'
            const content = (
              <>
                <span className="text-ergo-muted text-xs font-mono w-5 flex-none text-right">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`font-medium truncate ${site ? 'group-hover:text-ergo-orange transition-colors' : ''}`}>
                      {p.name}
                    </span>
                    <span
                      title={badgeTitle(p.name, p.source)}
                      className={`flex-none text-[0.6rem] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-full ${
                        p.source === 'api' ? 'bg-ergo-up/10 text-ergo-up' : 'bg-ergo-chrome/15 text-ergo-muted'
                      }`}
                    >
                      {p.source === 'api' ? 'Live' : 'Est.'}
                    </span>
                    {site && (
                      <ExternalLink
                        size={11}
                        className="flex-none text-ergo-muted opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity"
                      />
                    )}
                  </div>
                  <div className="h-1 bg-ergo-raised rounded-full mt-1.5 overflow-hidden">
                    <div
                      className="h-full bg-ergo-orange rounded-full"
                      style={{ width: `${Math.max((share / maxShare) * 100, 1.5)}%` }}
                    />
                  </div>
                </div>
                <div className="text-right flex-none w-28">
                  <div className="font-mono text-sm">{p.hashrateHs != null ? formatHashrate(p.hashrateHs) : '—'}</div>
                  <div className="text-ergo-muted text-xs font-mono">{(share * 100).toFixed(2)}%</div>
                </div>
              </>
            )
            return (
              <li key={p.name ?? p.address} className="border-b border-ergo-border/60 last:border-b-0">
                {site ? (
                  <a
                    href={site}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={`Open ${p.name}'s Ergo page`}
                    className={`${rowClass} group -mx-2 px-2 rounded-md hover:bg-white/[0.03] transition-colors`}
                  >
                    {content}
                  </a>
                ) : (
                  <div className={rowClass}>{content}</div>
                )}
              </li>
            )
          })}
        </ol>
      )}

      {other != null && other > 0 && pools.length > 0 && (
        <div
          className="flex items-center gap-3 text-sm pt-2 mt-1 border-t border-ergo-border"
          title="Network hashrate minus every listed pool — solo miners, private farms and pools without a public API. Approximate: pool figures are live, the network figure is difficulty-implied."
        >
          <span className="w-5 flex-none" />
          <span className="flex-1 text-ergo-muted">Solo &amp; unlisted (approx.)</span>
          <div className="text-right flex-none w-28">
            <div className="font-mono text-sm text-ergo-muted">≈ {formatHashrate(other)}</div>
            <div className="text-ergo-muted text-xs font-mono">{(otherShare * 100).toFixed(2)}%</div>
          </div>
        </div>
      )}

      <p className="text-ergo-muted text-[0.65rem] text-center pt-3">
        "Live" figures are reported by each pool itself, the same source miningpoolstats uses. Network hashrate is
        the current difficulty ÷ 120s target block time.
      </p>
    </section>
  )
}
