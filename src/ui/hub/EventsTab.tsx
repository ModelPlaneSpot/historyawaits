import { useMemo, useState } from 'react'
import type { EventCategory, WorldEvent } from '@/domain/schemas'
import { useGameStore } from '@/state/gameStore'
import { formatShortGameDate } from '@/simulation/gameDate'
import { awaits, buildScene, CATEGORY_LABEL, EVENT_BY_ID, eventOptions, type EventOption } from '@/simulation/sim/events'
import type { TabProps } from './kit'

/** International events: decisions first, then what is going on, then what
 *  is over. Every line about consequences comes from the simulation. */
const LASTS = / for \d+ (?:months|years)\b/
const SHOWN = 25
const SEVERITY = { minor: 'Minor', moderate: 'Moderate', major: 'Major', critical: 'Critical' } as const
const STATUS = { proposal: 'Waiting for your decision', active: 'Under way', over: 'Over', declined: 'Did not happen' } as const

export function EventsTab({ state, entityId, setEntityId, focusId }: TabProps & { focusId?: string | null }) {
  const [cat, setCat] = useState<EventCategory | 'all'>('all')
  const [mine, setMine] = useState(false)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [limit, setLimit] = useState(SHOWN)
  const me = state.playerEntityId
  const scene = useMemo(() => buildScene(state, state.turn), [state])
  const all = [...(state.sim?.events ?? [])].reverse()
  const focus = focusId ? all.find((e) => e.id === focusId) : undefined
  const due = all.filter((e) => awaits(e, me) && e !== focus)
  const rest = all.filter((e) => e !== focus && !due.includes(e) && (cat === 'all' || e.category === cat) && (!mine || e.ids.includes(me)) && (!entityId || e.ids.includes(entityId)))
  const card = (e: WorldEvent, wide: boolean) => <EventCard key={e.id} ev={e} state={state} options={wide || open[e.id] ? eventOptions(scene, e, me) : []} open={wide || !!open[e.id]} onOpen={() => setOpen({ ...open, [e.id]: !open[e.id] })} setEntityId={setEntityId} />
  return (
    <div className="hub-sys ev-tab">
      {focusId && !focus && <section className="hub-card hub-muted">That event is no longer on record. The Timeline still has the report.</section>}
      {focus && card(focus, true)}
      {due.length > 0 && <div className="hub-card-title">Your decisions ({due.length})</div>}
      {due.map((e) => card(e, true))}
      <div className="hub-filters">
        <select value={cat} onChange={(x) => setCat(x.target.value as EventCategory | 'all')} aria-label="Kind of event">
          <option value="all">All kinds of event</option>
          {Object.entries(CATEGORY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <label><input type="checkbox" checked={mine} onChange={(x) => setMine(x.target.checked)} /> Only my country</label>
        {entityId && <button className="hub-chip" onClick={() => setEntityId(null)}>{state.entities[entityId]?.name} ✕</button>}
        <span className="hub-muted">{rest.length} event{rest.length === 1 ? '' : 's'}</span>
      </div>
      {rest.length === 0 && <section className="hub-card hub-muted">Nothing here yet. Events grow out of the state of the world: relations, wars, shortages, debt, weather and much more. End your turn to see what happens.</section>}
      {rest.slice(0, limit).map((e) => card(e, false))}
      {rest.length > limit && <button className="hub-btn" onClick={() => setLimit(limit + SHOWN)}>Show more</button>}
    </div>
  )
}

function EventCard({ ev, state, options, open, onOpen, setEntityId }: { ev: WorldEvent; state: TabProps['state']; options: EventOption[]; open: boolean; onOpen: () => void; setEntityId: (id: string) => void }) {
  const submit = useGameStore((s) => s.submitCommand)
  const busy = useGameStore((s) => s.busy)
  const def = EVENT_BY_ID[ev.def]
  const asked = ev.status === 'proposal'
  const now = ev.effects.filter((x) => !LASTS.test(x))
  const later = ev.effects.filter((x) => LASTS.test(x))
  const list = (title: string, l: string[]) => l.length > 0 && <div className="ev-list"><strong>{title}</strong><ul>{l.map((x) => <li key={x}>{x}</li>)}</ul></div>
  return (
    <section className={`hub-card ev-card ev-${ev.severity}${ev.status === 'over' || ev.status === 'declined' ? ' ev-old' : ''}`} data-event={ev.id}>
      <div className="ev-kind">{def?.name ?? 'Event'} <span className={`ev-sev ev-sev-${ev.severity}`}>{SEVERITY[ev.severity]}</span></div>
      <button className="ev-title" onClick={onOpen} aria-expanded={open}>{asked ? `Proposed: ${ev.title}` : ev.title}</button>
      <div className="hub-muted">{ev.place} · {CATEGORY_LABEL[ev.category]} · {formatShortGameDate(ev.turn)} · {STATUS[ev.status]}</div>
      {open && (
        <>
          <p className="ev-body">{asked ? <><em>If you agree, the news will read:</em> {ev.body}</> : ev.body}</p>
          <div className="hub-chips">{ev.ids.map((id) => <button key={id} className="hub-chip" onClick={() => setEntityId(id)}><span className={`fi fi-${state.entities[id]?.flagCode}`} /> {state.entities[id]?.name ?? id}</button>)}</div>
          {list(asked ? 'Reasons' : 'Why it happened', ev.why)}
          {list(asked ? 'What it would do' : 'Immediate effects', now)}
          {list(asked ? 'What it would do over time' : 'Long-term effects', later)}
          {ev.answers.length > 0 && <div className="ev-list"><strong>Reactions</strong><ul>{ev.answers.map((a) => <li key={a.id + a.opt}>{a.text}</li>)}</ul></div>}
          {ev.outcome && <div className="ev-list"><strong>Outcome</strong> {ev.outcome}</div>}
          <div className="hub-muted">
            {ev.status === 'active' && `Lasts until ${formatShortGameDate(ev.untilTurn)}. `}
            {ev.decideBy != null && awaits(ev, state.playerEntityId) && `Answer by ${formatShortGameDate(Math.max(ev.decideBy, state.turn + 1))}. `}
            Chance of an event like this in such conditions: about {ev.chance < 0.01 ? 'under 1' : Math.round(ev.chance * 100)}% a month.
          </div>
          {options.length > 0 && (
            <div className="ev-options">
              <strong>{awaits(ev, state.playerEntityId) ? 'Your answer' : 'You could also'}</strong>
              {options.map((o) => (
                <button key={o.id} className="ev-option" disabled={busy} onClick={() => void submit(`event response ${ev.id} ${o.id}`)}>
                  <span>{o.label}</span>
                  <small>{o.id === 'approve' ? 'As described above.' : o.effects.join(' ') || 'Nothing further changes.'}</small>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  )
}
