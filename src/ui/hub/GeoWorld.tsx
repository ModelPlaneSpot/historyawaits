import { useMemo, useState } from 'react'
import type { WorldState } from '@/domain/schemas'
import { buildWorldIndex } from '@/igpt/context'
import { formatShortGameDate } from '@/simulation/gameDate'
import { POSTURES, assess } from '@/simulation/sim/geo/assess'
import { dossier } from '@/simulation/sim/geo/record'
import { confrontationRisk, worldPicture, type CountryLine, type PairLine } from '@/simulation/sim/geo/world'
import { OBJECTIVE_LABEL } from '@/simulation/sim/strategy'
import { useGameStore } from '@/state/gameStore'
import type { MapLayer } from '../map/mapLayers'
import { CountryChip, CountryPicker } from './common'
import type { TabProps } from './kit'

export interface Pair { a: string | null; b: string | null }
const up = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
const signed = (v: number) => `${v > 0 ? '+' : ''}${v}`
const trendText = (t: number | null) => (t == null || t === 0 ? null : <span className={t > 0 ? 'num up' : 'num down'} title="Change over the past year">{t > 0 ? '▲' : '▼'} {Math.abs(t)}</span>)

function OnMap({ layer }: { layer: MapLayer }) {
  const setMapLayer = useGameStore((s) => s.setMapLayer)
  const closeHub = useGameStore((s) => s.closeHub)
  return <button className="hub-link" onClick={() => { setMapLayer(layer); closeHub() }}>Show on the map</button>
}

function Pairs({ state, list, open, empty, unit = '', plus = false }: { state: WorldState; list: PairLine[]; open: (a: string, b: string) => void; empty: string; unit?: string; plus?: boolean }) {
  if (!list.length) return <div className="hub-muted">{empty}</div>
  const name = (id: string) => state.entities[id]?.name ?? id
  return (
    <ul className="geo-lines">
      {list.map((p) => (
        <li key={`${p.a}|${p.b}`}>
          <button className="geo-line" onClick={() => open(p.a, p.b)} title="Open the file on these two countries">
            <span className="geo-line-name"><span className={`fi fi-${state.entities[p.a]?.flagCode}`} /> {name(p.a)} – <span className={`fi fi-${state.entities[p.b]?.flagCode}`} /> {name(p.b)}</span>
            <span className="geo-line-num">{trendText(p.trend)} <strong>{plus ? signed(p.value) : p.value}{unit}</strong></span>
          </button>
          <div className="geo-line-why">{p.why.map(up).join(' · ')}</div>
        </li>
      ))}
    </ul>
  )
}
function Countries({ state, list, empty, show }: { state: WorldState; list: CountryLine[]; empty: string; show?: (x: CountryLine) => string }) {
  if (!list.length) return <div className="hub-muted">{empty}</div>
  return <ul className="geo-lines">{list.map((x) => <li key={x.id}><div className="geo-line"><CountryChip state={state} id={x.id} /><span className="geo-line-num">{show ? show(x) : ''}</span></div><div className="geo-line-why">{x.why.map(up).join(' · ')}</div></li>)}</ul>
}

/** The dashboard of the world: read from the simulation, never stored. */
export function WorldView({ state, openPair }: { state: WorldState; openPair: (a: string, b: string) => void }) {
  const w = useMemo(() => worldPicture(state), [state])
  const early = 'Too early to say: it takes a few months of observation.'
  const young = (state.turn - (state.sim?.geo?.trend[0]?.turn ?? state.turn)) < 20
  const card = (key: string, title: string, hint: string, body: React.ReactNode, layer?: MapLayer) => (
    <section className={`hub-card geo-world geo-world-${key}`} key={key}>
      <div className="hub-row geo-card-head"><div className="hub-card-title">{title}</div>{layer && <OnMap layer={layer} />}</div>
      <div className="hub-muted geo-hint">{hint}</div>
      {body}
    </section>
  )
  return (
    <div className="geo-grid geo-world-grid">
      {card('confrontations', 'Potential military confrontations', 'Risk out of 100, for countries not yet at war', <Pairs state={state} list={w.confrontations} open={openPair} empty="No two countries are close to blows." />, 'tensions')}
      {card('hostile', 'Most hostile relationships', 'Mutual opinion, −100 to +100', <Pairs state={state} list={w.hostile} open={openPair} empty="No open hostility anywhere." plus />, 'hostile')}
      {card('alliances', 'Strongest alliances', 'Share of the world’s military strength, and how close the members are', (
        <ul className="geo-lines">{w.alliances.map((a) => <li key={a.id}><div className="geo-line"><strong>{a.name}</strong><span className="geo-line-num">{a.strengthShare}% · cohesion {a.cohesion}</span></div><div className="geo-line-why">{a.why.map(up).join(' · ')}</div></li>)}</ul>
      ), 'alliances')}
      {card('friendly', 'Closest partners', 'Mutual opinion, −100 to +100', <Pairs state={state} list={w.friendly} open={openPair} empty="No close partnerships." plus />, 'friendly')}
      {card('deteriorating', 'Diplomatic deterioration', 'Countries losing friends over the past year', <Countries state={state} list={w.deteriorating} empty={young ? early : 'No country is losing friends at the moment.'} show={(x) => x.label} />)}
      {card('isolated', 'Increasingly isolated', 'Isolation out of 100: views abroad, sanctions, allies, memberships', <Countries state={state} list={w.isolated} empty="No country stands alone." show={(x) => `${x.value}`} />)}
      {card('emerging', 'Emerging regional powers', 'Growing share of the world’s economy and strength', <Countries state={state} list={w.emerging} empty={state.turn < 30 ? early : 'No country is clearly on the rise.'} show={(x) => x.label} />)}
      {card('rivalries', 'Rivalries', 'How heated they are, out of 100', <Pairs state={state} list={w.rivalries} open={openPair} empty="No lasting rivalries." />, 'disputes')}
      <section className="hub-card geo-world geo-world-balance">
        <div className="hub-row geo-card-head"><div className="hub-card-title">Regional balance of power</div><OnMap layer="influence" /></div>
        <div className="hub-muted geo-hint">Each country’s share of its region’s economy and military strength, half each</div>
        <div className="geo-balance">
          {w.balance.map((r) => (
            <div className="geo-region" key={r.region}>
              <div className="geo-line"><strong>{r.region}</strong><span>{r.verdict}</span></div>
              {r.top.map((t) => <div className="geo-bar" key={t.id}><span>{state.entities[t.id].name}</span><span className="geo-bar-track"><span style={{ width: `${t.share}%` }} /></span><span className="num">{Math.round(t.share)}%</span></div>)}
              <div className="geo-line-why">{r.note}</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

const meter = (label: string, value: number, sub: string) => <div className="geo-bar geo-meter"><span>{label}</span><span className="geo-bar-track"><span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></span><span className="num">{value}</span><div className="geo-line-why">{sub}</div></div>

/** The file on any two countries. */
export function PairView({ state, pair, setPair }: { state: WorldState; pair: Pair; setPair: (p: Pair) => void }) {
  const { a, b } = pair
  const ok = a && b && a !== b && state.entities[a] && state.entities[b]
  const d = useMemo(() => (ok ? dossier(state, a, b) : null), [state, a, b, ok])
  const risk = useMemo(() => (ok ? confrontationRisk(state, a, b) : null), [state, a, b, ok])
  const A = a ? state.entities[a]?.name : ''
  const B = b ? state.entities[b]?.name : ''
  const list = (title: string, items: string[], none: string) => <section className="hub-card"><div className="hub-card-title">{title}</div>{items.length ? <ul className="geo-why geo-file">{items.map((t) => <li key={t}>{up(t)}</li>)}</ul> : <div className="hub-muted">{none}</div>}</section>
  return (
    <>
      <section className="hub-card">
        <div className="hub-row geo-two">
          <CountryPicker state={state} value={a} onChange={(x) => setPair({ a: x, b })} includeDead={false} />
          <span className="hub-muted">and</span>
          <CountryPicker state={state} value={b} onChange={(x) => setPair({ a, b: x })} includeDead={false} />
        </div>
        {!d && <div className="hub-muted">Choose two different countries. There is a file on every pair in the world.</div>}
        {d && risk && (
          <div className="hub-tiles geo-pair-tiles">
            <div className="hub-tile"><div className="hub-tile-label">Diplomatic relations</div><div className="hub-tile-value">{signed(d.opinion)}</div><div className="hub-tile-sub">{d.level}{d.trend ? ` · ${signed(d.trend)} in a year` : ''}</div></div>
            <div className="hub-tile"><div className="hub-tile-label">Trust</div><div className="hub-tile-value">{d.trust}</div><div className="hub-tile-sub">out of 100</div></div>
            <div className="hub-tile"><div className="hub-tile-label">Risk of a confrontation</div><div className="hub-tile-value">{risk.value}</div><div className="hub-tile-sub">out of 100</div></div>
          </div>
        )}
      </section>
      {d && (
        <div className="geo-grid geo-dossier">
          <section className="hub-card">
            <div className="hub-card-title">Ties</div>
            {meter('Political compatibility', d.compatibility.value, d.compatibility.why.map(up).join(' · ') || 'Nothing that unites or divides them')}
            {meter(`${A} depends on ${B}`, d.dependenceA.value, d.dependenceA.why.length ? `${B}: ${d.dependenceA.why.join(', ')}` : 'Little trade between them')}
            {meter(`${B} depends on ${A}`, d.dependenceB.value, d.dependenceB.why.length ? `${A}: ${d.dependenceB.why.join(', ')}` : 'Little trade between them')}
          </section>
          {list('Rivalry and disputes', [...(d.rivalry ? [`Rivalry: ${d.rivalry}`] : []), ...(d.dispute ? [`Territory: ${d.dispute}`] : []), ...d.sanctions, ...(d.recognition ? [d.recognition] : [])], 'No rivalry, territorial dispute or sanctions.')}
          {list('Agreements and shared memberships', d.treaties, 'No treaty links them.')}
          {list('Shared interests', d.interests, 'No strategic interest in common.')}
          {list('Previous wars', d.wars.map((w) => (w.years ? `${w.years}: ${w.text}` : `${w.from > 0 ? formatShortGameDate(w.from) : ''}${w.from > 0 ? ': ' : ''}${w.text}${w.to == null ? ' (still being fought)' : `, ended ${formatShortGameDate(w.to)}`}`)), 'No war between them since 1945.')}
          {list('Recent incidents', d.incidents.map((i) => `${formatShortGameDate(i.turn)}: ${i.text}`), 'Nothing of note since the game began.')}
        </div>
      )}
    </>
  )
}

/** A government's own reading of its position, and what governments decided and why. */
export function DecisionsView({ state, entityId, setEntityId, openPair }: TabProps & { openPair: (a: string, b: string) => void }) {
  const [id, setId] = useState<string | null>(entityId)
  const [all, setAll] = useState(false)
  const e = id ? state.entities[id] : null
  const read = useMemo(() => (e ? assess(state, buildWorldIndex(state, state.turn), e.id) : null), [state, e])
  const log = [...(state.sim?.geo?.decisions ?? [])].reverse().filter((d) => (id ? d.actorId === id || d.targetId === id : all || d.kind !== 'improve_relations')).slice(0, 60)
  const answers = [...(state.sim?.proposals ?? [])].reverse().filter((p) => !id || p.fromId === id || p.toId === id).slice(0, 25)
  const since = e ? state.sim?.geo?.postures[e.id] : null
  return (
    <>
      <section className="hub-card">
        <div className="hub-row"><CountryPicker state={state} value={id} onChange={(x) => { setId(x); setEntityId(x) }} allLabel="Every country" includeDead={false} /><span className="hub-muted">Choose a country to see how its government reads its position</span></div>
        {e && read && (
          <div className="geo-position">
            <div className="geo-posture"><strong>{POSTURES[read.posture].label}</strong>: {POSTURES[read.posture].text}. <span className="hub-muted">{read.why}{since && since.kind === read.posture && since.since > 0 ? ` Since ${formatShortGameDate(since.since)}.` : ''}</span></div>
            <div className="geo-factor-grid">{read.factors.map((f) => <div key={f.id}>{meter(f.label, f.score, f.text)}</div>)}</div>
            <div className="hub-card-title">Long-term objectives</div>
            <ul className="geo-why geo-file">{(state.sim?.nations[e.id]?.ai.objectives ?? []).map((o) => <li key={o.kind}>{up(OBJECTIVE_LABEL[o.kind])}{o.targetId ? ` (${state.entities[o.targetId]?.name ?? o.targetId})` : ''}: {o.reason}</li>)}</ul>
          </div>
        )}
      </section>
      <div className="geo-grid">
        <section className="hub-card geo-decisions">
          <div className="hub-row geo-card-head"><div className="hub-card-title">Decisions</div>{!id && <label className="hub-muted"><input type="checkbox" checked={all} onChange={(x) => setAll(x.target.checked)} /> Include courtesy contacts</label>}</div>
          {log.length === 0 ? <div className="hub-muted">No decisions on record yet.</div> : (
            <ul className="geo-lines">{log.map((d, i) => <li key={`${d.turn}-${i}`}><div className="geo-line"><span>{d.targetId ? <button className="hub-link" onClick={() => openPair(d.actorId, d.targetId!)}>{d.summary}</button> : d.summary}</span><span className="geo-line-num hub-muted">{formatShortGameDate(d.turn)}</span></div><ul className="geo-why">{d.reasons.map((r) => <li key={r}>{r.replace(' -- ', ': ')}</li>)}</ul></li>)}</ul>
          )}
        </section>
        <section className="hub-card geo-answers">
          <div className="hub-card-title">Proposals and answers</div>
          {answers.length === 0 ? <div className="hub-muted">No proposals on record yet.</div> : (
            <ul className="geo-lines">{answers.map((p, i) => <li key={`${p.turn}-${i}`}><div className="geo-line"><span>{state.entities[p.fromId]?.name} to {state.entities[p.toId]?.name}: {p.kind.replace(/_/g, ' ')}</span><span className={`geo-line-num ${p.outcome === 'accepted' ? 'num up' : p.outcome === 'rejected' ? 'num down' : 'num'}`}>{up(p.outcome)}</span></div><div className="geo-line-why">{formatShortGameDate(p.turn)} · {p.text}</div></li>)}</ul>
          )}
        </section>
      </div>
    </>
  )
}
