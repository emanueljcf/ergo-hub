import { usePoolHashrate } from '../hooks/usePoolHashrate.ts'
import { formatHashrate } from '../lib/tokens.ts'
import { truncateAddress } from '../lib/wallet.ts'

// Real hashrate per mining pool, same way miningpoolstats.stream gets its
// numbers: most pools already compute and publish their own total
// hashrate via a public API (see backend data/poolApis.ts) — no need to
// reverse-engineer anything from the chain. Only a pool with no known
// public API falls back to this site's own on-chain estimate (recent
// block attribution, prices/poolHashrate.ts), clearly marked "Est." since
// it's a statistical sample, not a figure the pool reported itself.
export function PoolHashratePanel() {
  const { data, loading } = usePoolHashrate()
  const pools = data?.pools ?? []

  return (
    <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4">
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <h2 className="font-semibold text-sm">Top Mining Pools by Hashrate</h2>
        {data?.networkHashrateHs != null && (
          <span className="text-ergo-muted text-xs">Network: {formatHashrate(data.networkHashrateHs)}</span>
        )}
      </div>

      {loading && pools.length === 0 ? (
        <p className="text-ergo-muted text-sm text-center py-8">Loading…</p>
      ) : pools.length === 0 ? (
        <p className="text-ergo-muted text-sm text-center py-8">No pool data yet — still syncing.</p>
      ) : (
        <div className="flex flex-col gap-1">
          {pools.map((p, i) => {
            const share = p.hashrateHs != null && data?.networkHashrateHs ? p.hashrateHs / data.networkHashrateHs : 0
            return (
              <div key={p.name ?? p.address} className="flex items-center gap-3 text-sm py-2 border-b border-ergo-border/60 last:border-b-0">
                <span className="text-ergo-muted text-xs font-mono w-4 flex-none">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {p.name ? (
                      <span className="font-medium truncate">{p.name}</span>
                    ) : (
                      <span className="font-mono text-xs text-ergo-muted truncate" title={p.address ?? undefined}>
                        Unknown ({p.address ? truncateAddress(p.address) : '?'})
                      </span>
                    )}
                    <span
                      title={
                        p.source !== 'api'
                          ? 'Estimated from this site\'s own recent-block attribution — no known public API for this one'
                          : p.name === 'Lithos'
                            ? 'Reported by Lithos itself, computed from its own chain index (blocks found × difficulty) rather than live shares — noisier, but self-reported'
                            : 'Reported directly by the pool itself'
                      }
                      className={`flex-none text-[0.6rem] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-full ${
                        p.source === 'api' ? 'bg-ergo-up/10 text-ergo-up' : 'bg-ergo-chrome/15 text-ergo-muted'
                      }`}
                    >
                      {p.source === 'api' ? 'Live' : 'Est.'}
                    </span>
                  </div>
                  <div className="h-1 bg-ergo-raised rounded-full mt-1 overflow-hidden max-w-[220px]">
                    <div className="h-full bg-ergo-orange rounded-full" style={{ width: `${Math.max(share * 100, 2)}%` }} />
                  </div>
                </div>
                <div className="text-right flex-none">
                  <div className="font-mono text-sm">{p.hashrateHs != null ? formatHashrate(p.hashrateHs) : '—'}</div>
                  <div className="text-ergo-muted text-xs font-mono">{(share * 100).toFixed(1)}% of network</div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <p className="text-ergo-muted text-[0.65rem] text-center pt-3">
        "Live" pools report their own real-time hashrate directly. "Est." pools have no known public API yet, so
        their share comes from this site's own on-chain block attribution instead — real data either way, just two
        different sources.
      </p>
    </section>
  )
}
