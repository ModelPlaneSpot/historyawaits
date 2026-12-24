import { useMemo, useState } from 'react'
import type { WorldState } from '@/domain/schemas'
import { METRICS, METRIC_BY_ID, SNAPSHOT_FIELDS, rankMetric, snapshotForYear, snapshotValue, type MetricGroup } from '@/simulation/sim/rankings'
import { campaignYear, formatShortGameDate } from '@/simulation/gameDate'
import { fmtMetric } from './format'
import { CountryChip } from './common'
import { LineChart, type Series } from './LineChart'

const GROUPS: { id: MetricGroup; label: string }[] = [
  { id: 'economy', label: 'Economy' },
  { id: 'military', label: 'Military' },
  { id: 'population', label: 'Population' },
  { id: 'technology', label: 'Technology' },
  { id: 'influence', label: 'Influence' },
  { id: 'infrastructure', label: 'Infrastructure' },
]
const TOP = 25

/** Every ranking computed live from the simulation, with comparison to any
 *  earlier campaign year (from the monthly snapshots) and a trend chart. */
export function RankingsTab({ state }: { state: WorldState }) {
  const [group, setGroup] = useState<MetricGroup>('economy')
  const [metricId, setMetricId] = useState('gdp')
  const year = campaignYear(state.turn)
  const [compareYear, setCompareYear] = useState<number | null>(null)
  const metric = METRIC_BY_ID[metricId]
  const ranked = useMemo(() => rankMetric(state, metricId), [state, metricId])
  const player = state.playerEntityId
  const playerRank = ranked.findIndex((r) => r.id === player) + 1
  const inSnapshots = (SNAPSHOT_FIELDS as readonly string[]).includes(metricId)
  const snapYears = useMemo(() => [...new Set((state.sim?.snapshots ?? []).map((s) => campaignYear(s.turn)))].filter((y) => y < year).sort((a, b) => b - a), [state.sim?.snapshots, year])
  const compare = inSnapshots && compareYear != null ? snapshotForYear(state, compareYear) : null
  const pastRank = useMemo(() => {
    if (!compare) return null
    const rows = Object.keys(compare.rows)
      .map((id) => ({ id, v: snapshotValue(compare, id, metricId) ?? 0 }))
      .sort((a, b) => (metric.lowerIsBetter ? a.v - b.v : b.v - a.v))
    return new Map(rows.map((r, i) => [r.id, { rank: i + 1, value: r.v }]))
  }, [compare, metricId, metric.lowerIsBetter])

  const playerSummary = useMemo(
    () =>
      METRICS.filter((m) => m.group === group).map((m) => {
        const r = rankMetric(state, m.id)
        const i = r.findIndex((x) => x.id === player)
        return { m, rank: i + 1, value: r[i]?.value ?? 0, total: r.length }
      }),
    [state, group, player],
  )

  const chartSeries: Series[] = useMemo(() => {
    if (!inSnapshots) return []
    const snaps = state.sim?.snapshots ?? []
    const ids = [player, ...ranked.slice(0, 5).map((r) => r.id).filter((id) => id !== player)].slice(0, 5)
    return ids.map((id) => ({
      id,
      label: state.entities[id]?.name ?? id,
      points: snaps.map((s) => ({ x: s.turn, y: snapshotValue(s, id, metricId) })).filter((p): p is { x: number; y: number } => p.y != null),
    }))
  }, [inSnapshots, state.sim?.snapshots, state.entities, ranked, player, metricId])

  const shown = ranked.slice(0, TOP)
  const playerOutside = playerRank > TOP

  return (
    <div className="hub-tab">
      <div className="hub-subtabs">
        {GROUPS.map((g) => (
          <button
            key={g.id}
            className={g.id === group ? 'on' : ''}
            onClick={() => {
              setGroup(g.id)
              setMetricId(METRICS.find((m) => m.group === g.id)!.id)
            }}
          >
            {g.label}
          </button>
        ))}
      </div>
      <div className="hub-rank-summary">
        {playerSummary.map(({ m, rank, value, total }) => (
          <button key={m.id} className={`hub-stat ${m.id === metricId ? 'on' : ''}`} onClick={() => setMetricId(m.id)} title={`${state.entities[player]?.name}: rank ${rank} of ${total}`}>
            <span className="hub-stat-label">{m.label}</span>
            <span className="hub-stat-value">{fmtMetric(m.unit, value)}</span>
            <span className="hub-stat-rank">#{rank}</span>
          </button>
        ))}
      </div>
      <div className="hub-scroll">
        <div className="hub-rank-head">
          <h4>{metric.label}</h4>
          {inSnapshots && snapYears.length > 0 && (
            <label>
              Compare with
              <select value={compareYear ?? ''} onChange={(e) => setCompareYear(e.target.value ? Number(e.target.value) : null)}>
                <option value="">—</option>
                {snapYears.map((y) => (
                  <option key={y} value={y}>
                    {(state.calendarStartYear ?? 2026) + y - 1}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <table className="hub-table hub-rank-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Country</th>
              <th className="num">{metric.label}</th>
              {pastRank && <th className="num">Then</th>}
              {pastRank && <th className="num">Rank change</th>}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <RankRow key={r.id} state={state} rank={i + 1} id={r.id} value={r.value} unit={metric.unit} past={pastRank?.get(r.id)} hasPast={!!pastRank} />
            ))}
            {playerOutside && (
              <>
                <tr className="hub-gap">
                  <td colSpan={5}>⋯</td>
                </tr>
                <RankRow state={state} rank={playerRank} id={player} value={ranked[playerRank - 1].value} unit={metric.unit} past={pastRank?.get(player)} hasPast={!!pastRank} />
              </>
            )}
          </tbody>
        </table>
        {inSnapshots && chartSeries.length > 0 && (
          <LineChart title={`${metric.label} over time`} series={chartSeries} formatX={(t) => formatShortGameDate(t)} formatY={(v) => fmtMetric(metric.unit, v)} />
        )}
      </div>
    </div>
  )
}

function RankRow({ state, rank, id, value, unit, past, hasPast }: { state: WorldState; rank: number; id: string; value: number; unit: Parameters<typeof fmtMetric>[0]; past?: { rank: number; value: number }; hasPast: boolean }) {
  const delta = past ? past.rank - rank : null
  return (
    <tr className={id === state.playerEntityId ? 'is-player' : ''}>
      <td>{rank}</td>
      <td>
        <CountryChip state={state} id={id} />
      </td>
      <td className="num">{fmtMetric(unit, value)}</td>
      {hasPast && <td className="num">{past ? fmtMetric(unit, past.value) : '—'}</td>}
      {hasPast && <td className={`num ${delta && delta > 0 ? 'up' : delta && delta < 0 ? 'down' : ''}`}>{delta == null ? 'new' : delta === 0 ? '=' : delta > 0 ? `▲ ${delta}` : `▼ ${-delta}`}</td>}
    </tr>
  )
}
