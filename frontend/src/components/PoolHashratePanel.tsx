import { usePoolHashrate } from '../hooks/usePoolHashrate.ts'
import { formatHashrate } from '../lib/tokens.ts'
import { truncateAddress } from '../lib/wallet.ts'

// Real, derived directly from recent block headers (each one's own
// powSolutions.pk — no transaction parsing, no third-party scraping) —
// see backend prices/poolHashrate.ts. A pool shows its real name only
// once its payout address has been manually, individually confirmed
// (data/poolLabels.ts); everything else is honestly "Unknown" with its
// address shown, not a guessed brand name.
export function PoolHashratePanel() {
  const { data, loading } = usePoolHashrate()
  const pools = data?.pools ?? []
  const windowHours = data ? Math.round((data.windowBlocks * 2) / 60) : null

  return (
    <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4">
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <h2 className="font-semibold text-sm">Top Mining Pools by Hashrate</h2>
        {windowHours != null && (
          <span className="text-ergo-muted text-xs">Last ~{windowHours}h, by share of blocks found</span>
        )}
      </div>

      {loading && pools.length === 0 ? (
        <p className="text-ergo-muted text-sm text-center py-8">Loading…</p>
      ) : pools.length === 0 ? (
        <p className="text-ergo-muted text-sm text-center py-8">No block data yet — still syncing.</p>
      ) : (
        <div className="flex flex-col gap-1">
          {pools.map((p, i) => (
            <div key={p.address} className="flex items-center gap-3 text-sm py-2 border-b border-ergo-border/60 last:border-b-0">
              <span className="text-ergo-muted text-xs font-mono w-4 flex-none">{i + 1}</span>
              <div className="min-w-0 flex-1">
                {p.name ? (
                  <span className="font-medium truncate block">{p.name}</span>
                ) : (
                  <span
                    className="font-mono text-xs text-ergo-muted truncate block"
                    title="Not yet identified — see data/poolLabels.ts"
                  >
                    Unknown ({truncateAddress(p.address)})
                  </span>
                )}
                <div className="h-1 bg-ergo-raised rounded-full mt-1 overflow-hidden max-w-[220px]">
                  <div
                    className="h-full bg-ergo-orange rounded-full"
                    style={{ width: `${Math.max(p.blockShare * 100, 2)}%` }}
                  />
                </div>
              </div>
              <div className="text-right flex-none">
                <div className="font-mono text-sm">{p.hashrateHs != null ? formatHashrate(p.hashrateHs) : '—'}</div>
                <div className="text-ergo-muted text-xs font-mono">
                  {(p.blockShare * 100).toFixed(1)}% · {p.blocks} blocks
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <p className="text-ergo-muted text-[0.65rem] text-center pt-3">
        Estimated as each pool's share of recent blocks × the network's real difficulty-implied hashrate — not every
        pool is identified yet, so "Unknown" entries are real pools too, just not matched to a name.
      </p>
    </section>
  )
}
