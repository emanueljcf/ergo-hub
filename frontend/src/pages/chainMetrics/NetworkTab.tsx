import { useMemo, useState } from 'react'
import { useChainMetric, type NetworkResponse } from '../../hooks/useChainMetric.ts'
import { MetricChart, StatCard, Pills, ChartPanel, Notice, compactNumber } from '../../components/MetricChart.tsx'
import { formatHashrate } from '../../lib/tokens.ts'

const METRICS = [
  { key: 'hashrate', label: 'Hashrate' },
  { key: 'difficulty', label: 'Difficulty' },
  { key: 'blockTime', label: 'Block time' },
  { key: 'blocks', label: 'Blocks / day' },
] as const
type Metric = (typeof METRICS)[number]['key']

const SCALE = 1e9

const seconds = (s: number) => (s >= 100 ? `${s.toFixed(0)}s` : `${s.toFixed(1)}s`)

export function NetworkTab() {
  const { data } = useChainMetric<NetworkResponse>('network')
  const [metric, setMetric] = useState<Metric>('hashrate')
  const c = data?.current

  const series = useMemo(() => {
    const days = data?.days ?? []
    // Hashrate and difficulty are plotted in billions: the chart library
    // rejects values above ~9×10¹³, and both go well past that.
    const pick: Record<Metric, (d: NetworkResponse['days'][number]) => number> = {
      hashrate: (d) => d.hashrateHs / SCALE,
      difficulty: (d) => d.difficulty / SCALE,
      blockTime: (d) => d.blockTimeSec,
      blocks: (d) => d.blocks,
    }
    return [
      {
        data: days.map((d) => ({ time: d.date, value: pick[metric](d) })),
        color: metric === 'blockTime' ? '#58A6FF' : metric === 'blocks' ? '#3FB950' : '#FF5722',
        type: metric === 'blocks' ? ('histogram' as const) : ('line' as const),
      },
    ]
  }, [data, metric])

  const format = (v: number) =>
    metric === 'hashrate'
      ? formatHashrate(v * SCALE)
      : metric === 'difficulty'
        ? compactNumber(v * SCALE, 2)
        : metric === 'blockTime'
          ? seconds(v)
          : compactNumber(v, 0)

  const behind = data && data.progress.tip != null ? data.progress.tip - data.progress.height : 0

  return (
    <>
      {behind > 1_000 && (
        <Notice>
          Building the network history from block headers, a one-time walk from genesis. It's at block{' '}
          <span className="font-mono font-semibold">{data!.progress.height.toLocaleString('en-US')}</span> of{' '}
          {data!.progress.tip!.toLocaleString('en-US')}; this takes a few minutes.
        </Notice>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 my-6">
        <StatCard
          label="Hashrate"
          value={c?.hashrateHs != null ? formatHashrate(c.hashrateHs) : '—'}
          sub="Difficulty ÷ 120s target"
        />
        <StatCard
          label="Difficulty"
          value={c?.difficulty != null ? compactNumber(c.difficulty, 2) : '—'}
          sub={c?.height != null ? `At block ${c.height.toLocaleString('en-US')}` : undefined}
        />
        <StatCard
          label="Blocks (24h)"
          value={c?.blocks24h ?? '—'}
          sub={c?.blockTime24hSec != null ? `Avg ${seconds(c.blockTime24hSec)} per block (target 120s)` : undefined}
        />
        <StatCard
          label="Miner reward"
          value={c?.minerRewardErg != null ? `${c.minerRewardErg} ERG` : '—'}
          sub={
            c?.emissionErg != null && c.minerRewardErg != null && c.emissionErg > c.minerRewardErg
              ? `Per block, plus fees. ${c.emissionErg} ERG emitted, ${c.emissionErg - c.minerRewardErg} locked for reemission`
              : 'Per block, plus fees'
          }
        />
      </div>

      <ChartPanel
        title="Network history"
        controls={<Pills options={METRICS} value={metric} onChange={setMetric} />}
        footnote={
          metric === 'hashrate'
            ? 'Realized hashrate per UTC day: the work the day’s blocks required ÷ the time they actually took. Log scale.'
            : metric === 'difficulty'
              ? 'Average block difficulty per UTC day. Log scale.'
              : metric === 'blockTime'
                ? 'Average time between blocks per UTC day. The protocol targets 120s and retargets difficulty to get there.'
                : 'Blocks mined per UTC day. At the 120s target that’s 720.'
        }
      >
        {series[0].data.length > 0 ? (
          <MetricChart series={series} format={format} logScale={metric === 'hashrate' || metric === 'difficulty'} />
        ) : (
          <div className="h-[380px] flex items-center justify-center text-ergo-muted text-sm">
            {data ? 'No history yet.' : 'Loading…'}
          </div>
        )}
      </ChartPanel>
    </>
  )
}
