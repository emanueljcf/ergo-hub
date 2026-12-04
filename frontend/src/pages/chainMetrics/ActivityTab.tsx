import { useMemo, useState } from 'react'
import { useChainMetric, type ActivityResponse } from '../../hooks/useChainMetric.ts'
import { MetricChart, StatCard, Pills, ChartPanel, Notice, compactNumber } from '../../components/MetricChart.tsx'

const METRICS = [
  { key: 'txs', label: 'Transactions' },
  { key: 'addresses', label: 'Active addresses' },
  { key: 'fees', label: 'Fees' },
] as const
type Metric = (typeof METRICS)[number]['key']

type Day = ActivityResponse['days'][number]
const PICK: Record<Metric, (d: Day) => number> = {
  txs: (d) => d.txs,
  addresses: (d) => d.activeAddresses,
  fees: (d) => d.feesErg,
}

function avg(days: Day[], f: (d: Day) => number): number | null {
  return days.length ? days.reduce((s, d) => s + f(d), 0) / days.length : null
}

export function ActivityTab() {
  const { data } = useChainMetric<ActivityResponse>('activity')
  const [metric, setMetric] = useState<Metric>('txs')
  const days = data?.days ?? []
  const last = days.length ? days[days.length - 1] : null
  const month = days.slice(-30)

  const series = useMemo(
    () => [
      {
        data: (data?.days ?? []).map((d) => ({ time: d.date, value: PICK[metric](d) })),
        color: metric === 'fees' ? '#D29922' : metric === 'addresses' ? '#58A6FF' : '#FF5722',
        type: 'histogram' as const,
      },
    ],
    [data, metric],
  )

  const p = data?.progress
  const behind = p && p.tip != null ? p.tip - p.height : 0
  const nodeBehind = p && p.tip != null && p.nodeFullHeight != null ? p.tip - p.nodeFullHeight : 0

  const fmt = (m: Metric, v: number | null | undefined) =>
    v == null ? '—' : m === 'fees' ? `${v.toLocaleString('en-US', { maximumFractionDigits: v >= 100 ? 0 : 2 })} ERG` : Math.round(v).toLocaleString('en-US')

  return (
    <>
      {behind > 1_000 && (
        <Notice>
          Building the activity history from full blocks, a one-time walk from genesis. It has reached{' '}
          <span className="font-mono font-semibold">{last?.date ?? '…'}</span>
          {nodeBehind > 1_000
            ? `, and can only go as far as our node has synced (block ${p!.nodeFullHeight!.toLocaleString('en-US')} of ${p!.tip!.toLocaleString('en-US')}). It catches up on its own as the node does.`
            : '. It catches up on its own.'}
        </Notice>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 my-6">
        <StatCard label="Transactions" value={fmt('txs', last?.txs)} sub={month.length ? `30-day avg ${fmt('txs', avg(month, PICK.txs))} / day` : undefined} />
        <StatCard
          label="Active addresses"
          value={fmt('addresses', last?.activeAddresses)}
          sub={month.length ? `30-day avg ${fmt('addresses', avg(month, PICK.addresses))} / day` : undefined}
        />
        <StatCard label="Fees paid" value={fmt('fees', last?.feesErg)} sub={month.length ? `30-day avg ${fmt('fees', avg(month, PICK.fees))} / day` : undefined} />
        <StatCard label="Day shown" value={last?.date ?? '—'} sub="Last complete UTC day in the history" />
      </div>

      <ChartPanel
        title="On-chain activity per day"
        controls={<Pills options={METRICS} value={metric} onChange={setMetric} />}
        footnote={
          metric === 'txs'
            ? 'Every transaction in the day’s blocks, the block reward transactions included.'
            : metric === 'addresses'
              ? 'Distinct wallet (P2PK) addresses that received an output that day. Change outputs go back to the sender, so this covers nearly every sender too.'
              : 'Total transaction fees paid to miners that day, in ERG.'
        }
      >
        {series[0].data.length > 0 ? (
          <MetricChart series={series} format={(v) => (metric === 'fees' ? `${compactNumber(v, 2)}` : compactNumber(v, 1))} />
        ) : (
          <div className="h-[380px] flex items-center justify-center text-ergo-muted text-sm">{data ? 'No history yet.' : 'Loading…'}</div>
        )}
      </ChartPanel>
    </>
  )
}
