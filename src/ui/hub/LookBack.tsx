import { useState } from 'react'
import type { WorldState } from '@/domain/schemas'
import { campaignYear, formatShortGameDate } from '@/simulation/gameDate'
import { leadersOf, yearPage } from '@/simulation/sim/affairs'
import { nameOf } from '@/simulation/sim/order'
import { snapshotValue } from '@/simulation/sim/rankings'
import { Card, Empty, Table } from './cards'
import { fmtCount, fmtUsd } from './format'
import { LineChart } from './LineChart'
import { pct, tile, tone, signed } from './kit'

/** Looking back: any year of the campaign, for the world or one country, and
 *  how different things were from the start. */
export function LookBack({ state, id }: { state: WorldState; id: string | null }) {
  const last = campaignYear(state.turn)
  const [year, setYear] = useState(last)
  const y = Math.min(year, last)
  const cal = (n: number) => (state.calendarStartYear ?? 2026) + n - 1
  const p = yearPage(state, id, y)
  const show = (k: 'usd' | 'count' | 'pct', v: number) => (k === 'usd' ? fmtUsd(v) : k === 'count' ? fmtCount(v) : pct(v, 0))
  const leaders = id ? leadersOf(state, id) : []
  const snaps = state.sim?.snapshots ?? []
  const lines = (id ? [id] : p.top.map((x) => x.id)).map((k) => ({ id: k, label: nameOf(state, k), points: snaps.flatMap((s) => { const v = snapshotValue(s, k, 'gdp'); return v == null ? [] : [{ x: s.turn, y: v }] }) }))
  const firsts = Array.from({ length: last }, (_, i) => i + 1).map((n) => ({ n, h: yearPage(state, id, n, 40).events.sort((a, b) => Number(b.importance === 'critical') - Number(a.importance === 'critical') || Number(b.importance === 'major') - Number(a.importance === 'major'))[0] })).filter((x) => x.h)
  return (
    <div className="hub-scroll look-back">
      <div className="hub-row look-year">
        <button className="hub-btn" disabled={y <= 1} onClick={() => setYear(y - 1)} aria-label="Year before">◀</button>
        <input type="range" min={1} max={Math.max(1, last)} value={y} disabled={last <= 1} onChange={(e) => setYear(Number(e.target.value))} aria-label="Year" aria-valuetext={String(cal(y))} />
        <button className="hub-btn" disabled={y >= last} onClick={() => setYear(y + 1)} aria-label="Year after">▶</button>
        <strong className="look-num">{cal(y)}</strong><span className="hub-muted">year {y} of the campaign, {id ? nameOf(state, id) : 'the whole world'}</span>
      </div>
      <div className="hub-tiles">{p.figures.map((f) => tile(f.label, show(f.kind, f.then), y === 1 && f.then === f.start ? 'the start' : `${f.kind === 'pct' ? `${f.then - f.start >= 0 ? '+' : ''}${(f.then - f.start).toFixed(0)} points` : signed((f.then / Math.max(1e-9, f.start) - 1) * 100, 0)} since the start`))}{p.rank && tile('Place among economies', `#${p.rank}`)}</div>
      <Card id="year-events" title={`What mattered in ${cal(y)}`}>
        {!p.events.length && <Empty text="Nothing important is on record for this year." />}
        {p.events.map((h) => <div key={h.id} className="life-item"><span className="hub-muted">{formatShortGameDate(h.turn)}</span><div><strong>{h.title}</strong><div className="hub-muted">{h.description}</div></div></div>)}
      </Card>
      <div className="hub-cols hub-cols-wide">
        <Card id="year-top" title={`Largest economies at the end of ${cal(y)}`}><Table me={id ?? undefined} head={['#', 'Country', 'GDP']} num={[0, 2]} rows={p.top.map((x, i) => ({ key: x.id, cells: [i + 1, nameOf(state, x.id), fmtUsd(x.usd)] }))} /></Card>
        {id && <Card id="year-leaders" title={`Leaders of ${nameOf(state, id)}`}>{!leaders.length && <Empty text="The same as at the start of the campaign." />}{leaders.map((l, i) => <div key={i} className="hub-pair"><span>{l.name}</span><span className="hub-muted">{formatShortGameDate(l.turn)}: {l.text}</span></div>)}</Card>}
        <Card id="year-by-year" title="Year by year" note="The most important event of every year.">{firsts.map(({ n, h }) => <button key={n} className={`look-line${n === y ? ' on' : ''}`} onClick={() => setYear(n)}><span className={tone(0)}>{cal(n)}</span><span>{h.title}</span></button>)}</Card>
      </div>
      {snaps.length > 2 && <LineChart title={id ? 'Economy since the start' : 'The largest economies since the start'} series={lines} formatX={formatShortGameDate} formatY={fmtUsd} />}
    </div>
  )
}
