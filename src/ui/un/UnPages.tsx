import { useMemo, useState } from 'react'
import type { UnSessionKind, WorldState } from '@/domain/schemas'
import { formatGameDate, formatShortGameDate } from '@/simulation/gameDate'
import { ambassadorOf, chairOf, draftsIn, nameOf, orderOf, seating, SESSION, sessionsOf, statusOf } from '@/simulation/sim/order'
import { opinionOf } from '@/simulation/sim/negotiation'
import { relationLevel } from '@/simulation/sim/relations'
import { CountryPicker } from '../hub/common'
import { VOTE_WORD, type Ballot, type Give, type Tally } from './hallData'

/** Meetings: call one, and look back at the others. */
export function SessionsPage({ state, give, show, busy }: { state: WorldState; give: Give; show: (id: string, council: boolean) => void; busy: boolean }) {
  const [kind, setKind] = useState<UnSessionKind>('emergency')
  const [a, setA] = useState<string | null>(null)
  const [b, setB] = useState<string | null>(null)
  const t = SESSION[kind]
  const two = kind === 'territory' || kind === 'security' || kind === 'emergency'
  const one = two || t.min > 0 || kind === 'economy' || kind === 'nuclear'
  const ids = [one ? a : null, two ? b : null].filter((x): x is string => !!x)
  const ready = ids.length >= t.min && new Set(ids).size === ids.length
  const list = [...sessionsOf(state)].reverse()
  const u = orderOf(state).un
  const c = chairOf(state, true)
  return (
    <>
      <div className="hub-tiles">
        {u.president && <div className="hub-tile"><div className="hub-tile-label">President of the General Assembly</div><div className="hub-tile-value">{u.president.name}</div><div className="hub-tile-sub">{nameOf(state, u.president.countryId)}, session {u.assembly}</div></div>}
        <div className="hub-tile"><div className="hub-tile-label">President of the Security Council</div><div className="hub-tile-value">{c.name}</div><div className="hub-tile-sub">{nameOf(state, c.countryId)}, this month</div></div>
        {u.chief && <div className="hub-tile"><div className="hub-tile-label">{u.chief.acting ? 'Acting Secretary-General' : 'Secretary-General'}</div><div className="hub-tile-value">{u.chief.name}</div><div className="hub-tile-sub">{nameOf(state, u.chief.countryId)}</div></div>}
      </div>
      <section className="hub-card" data-card="call">
        <div className="hub-card-title">Call a meeting</div>
        <div className="kinds">{(Object.keys(SESSION) as UnSessionKind[]).filter((k) => k !== 'general').map((k) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}><strong>{SESSION[k].name}</strong><small>{SESSION[k].hint}</small></button>)}</div>
        <div className="hub-row">
          {one && <CountryPicker state={state} value={a} onChange={setA} allLabel={t.min ? 'About which country?' : 'A country (optional)'} includeDead={false} />}
          {two && <CountryPicker state={state} value={b} onChange={setB} allLabel={t.min === 2 ? 'And which other country?' : 'A second country (optional)'} includeDead={false} />}
          <button className="primary" disabled={!ready || busy} onClick={() => give({ note: `un_session|${[kind, ...ids].join(' ')}`, label: `Call a UN meeting: ${t.name}${ids.length ? ` (${ids.map((i) => nameOf(state, i)).join(', ')})` : ''}` })}>Open the meeting</button>
        </div>
        <p className="hub-muted">It takes place in the {t.council ? 'Security Council' : 'General Assembly'}. Countries that the meeting accuses will not thank us for it.</p>
      </section>
      <section className="hub-card" data-card="meetings">
        <div className="hub-card-title">Meetings</div>
        {!list.length && <p className="hub-muted">No meeting has been held yet.</p>}
        {list.map((x) => <button key={x.id} className="meeting" onClick={() => show(x.id, x.council)}><strong>{x.title}</strong><span className={x.closedTurn === null ? 'num up' : 'hub-muted'}>{x.closedTurn === null ? 'In session' : 'Closed'}</span><small>{formatShortGameDate(x.turn)} · {x.council ? 'Security Council' : 'General Assembly'} · {x.speeches.length} speeches · {draftsIn(state, x).length} drafts{x.outcome ? ` · ${x.outcome}` : ` · until ${formatGameDate(x.closesTurn)}`}</small></button>)}
      </section>
    </>
  )
}

/** Everyone in the hall as a list to search and sort. */
export function DelegationsPage({ state, tally, selected, pick }: { state: WorldState; tally: Tally | null; selected: string | null; pick: (id: string) => void }) {
  const [q, setQ] = useState('')
  const [vote, setVote] = useState<Ballot | ''>('')
  const me = state.playerEntityId
  const all = useMemo(() => seating(state).map(({ id, status }) => ({ id, status, name: nameOf(state, id), envoy: ambassadorOf(state, id).name, op: Math.round(opinionOf(state, id, me)) })).sort((a, b) => a.name.localeCompare(b.name)), [state, me])
  const t = q.trim().toLowerCase()
  const l = all.filter((x) => (!t || x.name.toLowerCase().includes(t) || x.envoy.toLowerCase().includes(t)) && (!vote || tally?.by.get(x.id) === vote))
  return (
    <>
      <div className="hub-row"><input placeholder="Search a country or an ambassador…" aria-label="Search delegations" value={q} onChange={(e) => setQ(e.target.value)} />{tally && (['', 'yes', 'no', 'abstain', 'absent'] as const).map((v) => <button key={v} className="hub-btn" aria-pressed={vote === v} onClick={() => setVote(v)}>{v ? VOTE_WORD[v] : 'All'}</button>)}<span className="hub-muted">{l.length} delegations</span></div>
      <div className="dl">{l.map((x) => { const v = tally?.by.get(x.id); return (
        <button key={x.id} className={`dl-row${selected === x.id ? ' on' : ''}`} onClick={() => pick(x.id)} data-id={x.id}>
          <span className={`fi fi-${state.entities[x.id].flagCode}`} /><span><strong>{x.name}</strong><small>{x.envoy}</small></span>
          <small>{x.id === me ? 'Our delegation' : relationLevel(x.op)}{statusOf(state, x.id) !== 'member' ? ` · ${x.status === 'observer' ? 'observer' : x.status === 'guest' ? 'guest' : 'gone'}` : ''}</small>
          {v && <i className={`cs-vote b-${v}${tally!.cast ? '' : ' soft'}`}>{VOTE_WORD[v]}</i>}
        </button>) })}</div>
    </>
  )
}
