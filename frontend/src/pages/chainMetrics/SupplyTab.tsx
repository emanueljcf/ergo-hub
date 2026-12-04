import { useMemo } from 'react'
import { useChainMetric, type SupplyResponse } from '../../hooks/useChainMetric.ts'
import { MetricChart, StatCard, ChartPanel, compactNumber, etaLabel } from '../../components/MetricChart.tsx'

const erg = (n: number | null | undefined, digits = 2) => (n == null ? '—' : `${compactNumber(n, digits)} ERG`)
const pct = (part: number, whole: number) => `${((part / whole) * 100).toFixed(1)}%`

const SEGMENT_COLORS = {
  wallets: '#3FB950',
  contracts: '#58A6FF',
  reemission: '#D29922',
  unemitted: '#30363D',
}

export function SupplyTab() {
  const { data } = useChainMetric<SupplyResponse>('supply')

  const series = useMemo(() => {
    if (!data) return []
    return [
      { data: data.history.map((p) => ({ time: p.date, value: p.emitted })), color: '#FF5722', title: 'Emitted' },
      { data: data.history.map((p) => ({ time: p.date, value: p.circulating })), color: '#3FB950', title: 'Circulating' },
      // Starts where the real history ends, so the two lines join.
      {
        data: data.projection.filter((p) => !data.history.length || p.date > data.history[data.history.length - 1].date).map((p) => ({ time: p.date, value: p.emitted })),
        color: '#FF5722',
        dashed: true,
      },
      {
        data: data.projection.filter((p) => !data.history.length || p.date > data.history[data.history.length - 1].date).map((p) => ({ time: p.date, value: p.circulating })),
        color: '#3FB950',
        dashed: true,
      },
    ]
  }, [data])

  const holdingsSeries = useMemo(() => {
    const h = data?.holdingsHistory ?? []
    return [
      { data: h.map((p) => ({ time: p.date, value: p.walletsErg })), color: SEGMENT_COLORS.wallets, title: 'Wallets' },
      { data: h.map((p) => ({ time: p.date, value: p.contractsErg })), color: SEGMENT_COLORS.contracts, title: 'Contracts' },
    ]
  }, [data])

  const max = data?.maxSupply ?? 1
  const segments =
    data && data.emitted != null && data.reemissionLocked != null
      ? [
          ...(data.holdings
            ? [
                { key: 'wallets', label: 'In wallets', value: data.holdings.walletsErg, color: SEGMENT_COLORS.wallets },
                { key: 'contracts', label: 'In contracts', value: data.holdings.contractsErg, color: SEGMENT_COLORS.contracts },
              ]
            : [{ key: 'circulating', label: 'Circulating', value: data.circulating ?? 0, color: SEGMENT_COLORS.wallets }]),
          { key: 'reemission', label: 'Locked for reemission', value: data.reemissionLocked, color: SEGMENT_COLORS.reemission },
          { key: 'unemitted', label: 'Not yet emitted', value: max - data.emitted, color: SEGMENT_COLORS.unemitted },
        ]
      : []

  return (
    <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 my-6">
        <StatCard
          label="Circulating"
          value={erg(data?.circulating)}
          sub={data?.circulating != null ? `${pct(data.circulating, max)} of the 97.74M max` : undefined}
        />
        <StatCard
          label="Emitted"
          value={erg(data?.emitted)}
          sub={data?.emitted != null ? `${pct(data.emitted, max)} of all ERG that will exist` : undefined}
        />
        <StatCard
          label="Locked for reemission"
          value={erg(data?.reemissionLocked)}
          sub="EIP-27: paid back to miners after emission ends"
        />
        <StatCard
          label="Emission per block"
          value={data?.emissionPerBlock != null ? `${data.emissionPerBlock} ERG` : '—'}
          sub={
            data?.reemissionChargePerBlock
              ? `Miners keep ${data.minerRewardPerBlock} ERG, ${data.reemissionChargePerBlock} ERG goes to reemission`
              : undefined
          }
        />
      </div>

      <section className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4 mb-4">
        <h2 className="font-semibold text-sm mb-3">Where the 97.74M ERG max supply is</h2>
        {segments.length > 0 ? (
          <>
            <div className="flex h-3 rounded-full overflow-hidden bg-ergo-raised">
              {segments.map((s) => (
                <div key={s.key} style={{ width: `${(s.value / max) * 100}%`, background: s.color }} title={`${s.label}: ${erg(s.value)}`} />
              ))}
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-3">
              {segments.map((s) => (
                <div key={s.key} className="flex items-start gap-2 text-sm min-w-0">
                  <span className="h-2.5 w-2.5 rounded-sm mt-1 flex-none" style={{ background: s.color }} />
                  <div className="min-w-0">
                    <div className="text-ergo-muted text-xs">{s.label}</div>
                    <div className="font-mono">
                      {erg(s.value)} <span className="text-ergo-muted text-xs">{pct(s.value, max)}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <p className="text-ergo-muted text-[0.7rem] mt-3 leading-relaxed">
              Wallets are regular P2PK addresses, exchange wallets included. Contracts are everything else that circulates:
              DEX pools, bridges, SigmaUSD, the Foundation treasury and other dApps.
              {!data?.holdings && ' The wallet/contract split appears once the holder replay reaches the current block.'}
            </p>
          </>
        ) : (
          <p className="text-ergo-muted text-sm">Loading…</p>
        )}
      </section>

      <div className="grid gap-4 md:grid-cols-3 mb-4">
        <Milestone
          title="Next emission cut"
          main={data?.nextReduction ? etaLabel(data.nextReduction.etaMs) : 'Emission is over'}
          detail={
            data?.nextReduction
              ? `Block ${data.nextReduction.height.toLocaleString('en-US')}: ${data.emissionPerBlock} → ${data.nextReduction.emissionAfter} ERG per block. Miners keep ${data.minerRewardPerBlock} ERG either way; reemission absorbs the cut.`
              : undefined
          }
        />
        <Milestone
          title="Emission ends"
          main={data ? etaLabel(data.emissionEnd.etaMs) : '—'}
          detail={data ? `Block ${data.emissionEnd.height.toLocaleString('en-US')}. From then on miners are paid 3 ERG per block from the reemission contract, plus fees.` : undefined}
        />
        <Milestone
          title="Reemission ends"
          main={data ? etaLabel(data.reemission.endEtaMs) : '—'}
          detail={data ? `Block ${data.reemission.endHeight.toLocaleString('en-US')}, once all ${erg(data.reemission.total)} charged into it is paid out. After that, fees only.` : undefined}
        />
      </div>

      <ChartPanel
        title="Supply over time"
        footnote={
          <>
            Solid: real, at each day’s last block. Dashed: projected from the protocol’s fixed schedule at the recent average
            block time ({data ? `${data.blockTimeSec.toFixed(0)}s` : '…'}). Orange is all ERG emitted; green is what circulates
            (emitted minus the reemission contract).
          </>
        }
      >
        {series.length > 0 && series[0].data.length > 0 ? (
          <MetricChart series={series} format={(v) => compactNumber(v, 1)} />
        ) : (
          <div className="h-[380px] flex items-center justify-center text-ergo-muted text-sm">Loading…</div>
        )}
      </ChartPanel>

      <div className="mt-4">
        <ChartPanel
          title="Wallets vs contracts"
          footnote="ERG in regular wallets (P2PK) vs in smart contracts, per UTC day, from the same genesis replay as the holder counts."
        >
          {holdingsSeries[0].data.length >= 2 ? (
            <MetricChart series={holdingsSeries} format={(v) => compactNumber(v, 2)} className="h-[300px]" />
          ) : (
            <div className="h-[120px] flex items-center justify-center text-ergo-muted text-sm text-center px-4">
              Filled in by the genesis replay as it goes. The chart appears once it has two days.
            </div>
          )}
        </ChartPanel>
      </div>
    </>
  )
}

function Milestone({ title, main, detail }: { title: string; main: string; detail?: string }) {
  return (
    <div className="bg-ergo-panel border border-ergo-chrome/20 rounded-lg p-4">
      <div className="text-ergo-muted text-xs uppercase tracking-wider">{title}</div>
      <div className="font-semibold mt-1.5">{main}</div>
      {detail && <p className="text-ergo-muted text-xs mt-1.5 leading-relaxed">{detail}</p>}
    </div>
  )
}
