import { useMemo, useState } from 'react'
import type { WorldState } from '@/domain/schemas'
import { opinionOf } from '@/simulation/sim/negotiation'
import { relationLevel, threatOf } from '@/simulation/sim/relations'
import { diplomaticFit, geoBriefing, opinionTrend, relationFactors, type BriefItem, type Briefing, type FitKind } from '@/simulation/sim/geopolitics'
import { CountryChip, CountryPicker } from './common'
import { useOrder, type TabProps } from './kit'
import { DecisionsView, PairView, WorldView, type Pair } from './GeoWorld'

const VIEWS = [['brief', 'Our briefing'], ['world', 'The world'], ['pair', 'Two countries'], ['decisions', 'Governments and decisions']] as const

/** Geopolitical intelligence: our own briefing, the state of the world, the
 *  file on any two countries, and what governments decide and why. */
export function GeoTab(props: TabProps) {
  const { state, entityId } = props
  const [view, setView] = useState<(typeof VIEWS)[number][0]>('brief')
  const [two, setTwo] = useState<Pair>({ a: state.playerEntityId, b: entityId && entityId !== state.playerEntityId ? entityId : null })
  const openPair = (a: string, b: string) => { setTwo({ a, b }); setView('pair') }
  return (
    <div className="hub-sys">
      <div className="hub-subtabs" role="tablist" aria-label="Geopolitical intelligence">
        {VIEWS.map(([id, label]) => <button key={id} role="tab" aria-selected={view === id} className={view === id ? 'on' : ''} onClick={() => setView(id)}>{label}</button>)}
      </div>
      {view === 'brief' && <OurBriefing {...props} />}
      {view === 'world' && <WorldView state={state} openPair={openPair} />}
      {view === 'pair' && <PairView state={state} pair={two} setPair={setTwo} />}
      {view === 'decisions' && <DecisionsView {...props} openPair={openPair} />}
    </div>
  )
}

/**
 * The geopolitical briefing: what the player's analysts see coming, and what
 * they recommend. Every line is computed from the world as it is, and every
 * recommendation says why.
 */
const SECTIONS: { key: keyof Briefing; title: string; empty: string }[] = [
  { key: 'actions', title: 'Recommended actions', empty: 'Nothing calls for action right now.' },
  { key: 'threats', title: 'Current threats', empty: 'No country is a serious threat to us at present.' },
  { key: 'turning', title: 'Changing relations', empty: 'No government has changed its view of us much in the past three months.' },
  { key: 'escalation', title: 'Military escalation warnings', empty: 'No sign of a military build-up against us.' },
  { key: 'allies', title: 'Potential allies', empty: 'No country is close enough to us for an alliance today.' },
  { key: 'opportunities', title: 'Diplomatic opportunities', empty: 'No obvious openings this month.' },
  { key: 'instability', title: 'Regional instability', empty: 'Our region is calm.' },
  { key: 'economy', title: 'Economic risks', empty: 'No major economic risk from abroad.' },
]
const LEVEL: Record<BriefItem['level'], string> = { critical: 'Critical', high: 'High', moderate: 'Moderate', low: 'Low' }

function Item({ state, item, order }: { state: WorldState; item: BriefItem; order: (t: string) => void }) {
  return (
    <li className={`geo-item geo-${item.level}`}>
      <div className="geo-item-head">
        <span className={`geo-level geo-level-${item.level}`}>{LEVEL[item.level]}</span>
        <span className="geo-item-title">{item.title}</span>
        {item.order && <button className="hub-btn" onClick={() => order(item.order!)} title={`Order: ${item.order}`}>Do it</button>}
      </div>
      <ul className="geo-why" aria-label="Why">
        {item.why.map((w) => <li key={w}>{w.charAt(0).toUpperCase() + w.slice(1)}</li>)}
      </ul>
      {item.ids.length > 0 && <div className="hub-row">{item.ids.slice(0, 5).map((id) => <CountryChip key={id} state={state} id={id} />)}</div>}
    </li>
  )
}

const FITS: [FitKind, string][] = [['friendship', 'Better relations'], ['trade', 'Trade agreement'], ['alliance', 'Defence pact'], ['technology', 'Technology partnership'], ['non_aggression', 'Non-aggression pact'], ['border', 'Border settlement'], ['peace', 'Peace']]

function Relationship({ state, id }: { state: WorldState; id: string }) {
  const me = state.playerEntityId
  const e = state.entities[id]
  if (!e) return null
  const ours = Math.round(opinionOf(state, me, id))
  const theirs = Math.round(opinionOf(state, id, me))
  const trend = opinionTrend(state, id, 3)
  const factors = relationFactors(state, id, me)
  const t = threatOf(state, me, id)
  return (
    <div className="geo-rel">
      <div className="hub-tiles">
        <div className="hub-tile"><div className="hub-tile-label">Their view of us</div><div className="hub-tile-value">{theirs}</div><div className="hub-tile-sub">{relationLevel(theirs)}{trend ? ` · ${trend > 0 ? '+' : ''}${trend} in 3 months` : ''}</div></div>
        <div className="hub-tile"><div className="hub-tile-label">Our view of them</div><div className="hub-tile-value">{ours}</div><div className="hub-tile-sub">{relationLevel(ours)}</div></div>
        <div className="hub-tile"><div className="hub-tile-label">Threat to us</div><div className="hub-tile-value">{t.value}</div><div className="hub-tile-sub">out of 100</div></div>
      </div>
      <div className="hub-card-title">What their view of us rests on</div>
      {factors.length === 0 ? <div className="hub-muted">Nothing in particular: relations are what they are by default.</div> : (
        <ul className="geo-factors">
          {factors.map((f) => <li key={f.text}><span className={f.value > 0 ? 'num up' : f.value < 0 ? 'num down' : 'num'}>{f.value > 0 ? '+' : ''}{f.value}</span> {f.text}</li>)}
        </ul>
      )}
      <div className="hub-card-title">What makes sense with {e.name} now</div>
      <ul className="geo-factors">
        {FITS.map(([k, label]) => { const f = diplomaticFit(state, me, id, k); return <li key={k}><span className={f.ok ? 'num up' : 'num down'}>{f.ok ? 'Yes' : 'No'}</span> {label}: {f.why}</li> })}
      </ul>
    </div>
  )
}

function OurBriefing({ state, entityId, setEntityId }: TabProps) {
  const order = useOrder()
  const brief = useMemo(() => geoBriefing(state), [state])
  const me = state.playerEntityId
  const [pick, setPick] = useState<string | null>(entityId && entityId !== me ? entityId : null)
  const target = pick ?? brief.threats[0]?.ids[0] ?? null
  return (
    <div className="hub-sys">
      <section className="hub-card">
        <div className="hub-card-title">Geopolitical intelligence <span className="hub-muted">· prepared by our analysts from what is happening in the world; each point says why</span></div>
        <div className="hub-tiles">
          <div className="hub-tile"><div className="hub-tile-label">Threats</div><div className="hub-tile-value">{brief.threats.length}</div><div className="hub-tile-sub">{brief.threats.filter((x) => x.level === 'high' || x.level === 'critical').length} high</div></div>
          <div className="hub-tile"><div className="hub-tile-label">Warnings</div><div className="hub-tile-value">{brief.escalation.length + brief.instability.length}</div><div className="hub-tile-sub">escalation and instability</div></div>
          <div className="hub-tile"><div className="hub-tile-label">Openings</div><div className="hub-tile-value">{brief.opportunities.length + brief.allies.length}</div><div className="hub-tile-sub">opportunities and possible allies</div></div>
        </div>
      </section>
      <div className="geo-grid">
        {SECTIONS.map((sec) => (
          <section className={`hub-card geo-sec geo-sec-${sec.key}`} key={sec.key}>
            <div className="hub-card-title">{sec.title}</div>
            {brief[sec.key].length === 0 ? <div className="hub-muted">{sec.empty}</div> : <ul className="geo-list">{brief[sec.key].map((x) => <Item key={x.id} state={state} item={x} order={order} />)}</ul>}
          </section>
        ))}
      </div>
      <section className="hub-card">
        <div className="hub-row">
          <div className="hub-card-title">Relationship with</div>
          <CountryPicker state={state} value={target} onChange={(id) => { setPick(id); setEntityId(id) }} allLabel="Choose a country" includeDead={false} />
        </div>
        {target && target !== me ? <Relationship state={state} id={target} /> : <div className="hub-muted">Choose a country to see what its view of us rests on, and which proposals would make sense.</div>}
      </section>
    </div>
  )
}
