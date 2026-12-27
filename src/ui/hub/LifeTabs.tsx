import { useState, type ReactNode } from 'react'
import type { WorldState } from '@/domain/schemas'
import { formatGameDate, formatShortGameDate } from '@/simulation/gameDate'
import { portfolioTitle } from '@/simulation/sim/people'
import { leaderOf } from '@/simulation/sim/order'
import {
  approvalChange, creditOf, embassiesIn, isMourning, isRecalled, leaderApproval, nextNationalDay, openAid, openProtests, reshuffles, RULES, unmourned, VISA_LABEL, visaRule,
  type Outlook,
} from '@/simulation/sim/life'
import { projectLabel, PROJECTS } from '@/simulation/modules/projects'
import { CountryChip, CountryPicker } from './common'
import { fmtUsd } from './format'
import { NO_DATA, pair, useOrder, type TabProps } from './kit'

/** Two pages of public life: what passes between governments, and what
 *  countries do at home. */
const Card = ({ title, note, children, id }: { title: string; note?: string; children: ReactNode; id: string }) => (
  <section className="hub-card" data-card={id}>
    <div className="hub-card-title">{title}</div>
    {note && <p className="hub-muted wo-note">{note}</p>}
    {children}
  </section>
)
const nm = (s: WorldState, id: string) => s.entities[id]?.name ?? id
const None = ({ text }: { text: string }) => <span className="hub-muted">{text}</span>
const When = ({ t }: { t: number }) => <span className="hub-muted">{formatShortGameDate(t)}</span>

// -------------------------------------------------------- diplomatic life
export function DiplomaticLifeTab({ state, entityId, setEntityId }: TabProps) {
  const order = useOrder()
  const [all, setAll] = useState(false)
  const life = state.sim?.life
  const me = state.playerEntityId
  const id = entityId ?? me
  if (!life || !state.entities[id]) return NO_DATA
  const A = nm(state, id)
  const about = (l: string[]) => all || l.includes(id)
  const asked = life.visits.filter((v) => v.status === 'asked')
  const visits = [...life.visits].reverse().filter((v) => v.status !== 'asked' && about([v.guestId, v.hostId])).slice(0, 12)
  const notes = [...life.notes].reverse().filter((n) => about([n.toId, ...n.fromIds])).slice(0, 12)
  const says = [...life.statements].reverse().filter((s) => about([s.countryId, s.aboutId ?? ''])).slice(0, 10)
  const aid = [...life.aid].reverse().filter((a) => about([a.fromId, a.toId])).slice(0, 10)
  const posts = [...(life.posts[id] ?? [])].sort((a, b) => nm(state, a).localeCompare(nm(state, b)))
  const here = embassiesIn(state, id).sort((a, b) => nm(state, a).localeCompare(nm(state, b)))
  const grants = life.scholarships.filter((s) => s.fromId === id || s.toId === id)
  const others = Object.values(state.entities).filter((e) => e.id !== id && e.territoryRegionIds.length)
  const entry = RULES.map((r) => ({ r, l: others.filter((e) => visaRule(state, id, e.id) === r) }))
  return (
    <div className="hub-sys">
      {asked.map((v) => (
        <Card key={v.id} id="visit-asked" title={`${nm(state, v.guestId)} proposes a state visit`} note={`${v.guest}, would like to speak about ${v.topic}. Answer by ${formatGameDate(v.turn)}.`}>
          <div className="hub-row"><button className="hub-btn" onClick={() => order(`accept the visit of ${nm(state, v.guestId)}`)}>Accept</button><button className="hub-btn" onClick={() => order(`decline the visit of ${nm(state, v.guestId)}`)}>Decline</button></div>
        </Card>
      ))}
      {openAid(state).map((a) => (
        <Card key={a.id} id="aid-asked" title={`${nm(state, a.fromId)} asks us for ${fmtUsd(a.usd)}`} note={`It needs ${a.why}. Answer by ${formatGameDate(a.dueTurn)}.`}>
          <div className="hub-row"><button className="hub-btn" onClick={() => order(`grant the aid request of ${nm(state, a.fromId)}`)}>Send the money</button><button className="hub-btn" onClick={() => order(`decline the aid request of ${nm(state, a.fromId)}`)}>Turn it down</button></div>
        </Card>
      ))}
      {openProtests(state).map((n) => (
        <Card key={n.id} id="protest-asked" title={`${nm(state, n.fromIds[0])} protests to us`} note={`Its complaint: ${n.why}. Answer by ${formatGameDate(n.dueTurn!)}.`}>
          <div className="hub-row"><button className="hub-btn" onClick={() => order(`express regret over the protest of ${nm(state, n.fromIds[0])}`)}>Express regret</button><button className="hub-btn" onClick={() => order(`reject the protest of ${nm(state, n.fromIds[0])}`)}>Reject it</button></div>
        </Card>
      ))}
      <div className="hub-row">
        <CountryPicker state={state} value={id} onChange={setEntityId} includeDead={false} />
        <label className="hub-muted"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show the whole world</label>
        {id !== me && <><button className="hub-btn" onClick={() => order(`visit ${A}`)}>Visit</button><button className="hub-btn" onClick={() => order(`invite the leader of ${A}`)}>Invite</button><button className="hub-btn" onClick={() => order(`send a formal protest to ${A}`)}>Protest</button><button className="hub-btn" onClick={() => order(`condemn ${A}`)}>Condemn</button></>}
      </div>
      <div className="hub-cols hub-cols-wide">
        <Card id="visits" title="State visits">
          {!visits.length && <None text="No visits on record." />}
          {visits.map((v) => <div key={v.id} className="life-item"><When t={v.turn} /><div><strong>{nm(state, v.guestId)} → {nm(state, v.hostId)}</strong> {v.status === 'planned' && <span className="hub-muted">(planned)</span>}{v.status === 'cancelled' && <span className="hub-muted">(cancelled)</span>}<div className="hub-muted">{v.guest}. {v.result ?? `Topic: ${v.topic}.`}</div></div></div>)}
        </Card>
        <Card id="statements" title="What leaders say">
          {!says.length && <None text="No statements on record." />}
          {says.map((s) => <div key={s.id} className="life-item"><When t={s.turn} /><div>{s.text}<div className="hub-muted">{s.speaker} · on: {s.topic}</div></div></div>)}
        </Card>
        <Card id="notes" title="Protests and condemnations">
          {!notes.length && <None text="None on record." />}
          {notes.map((n) => <div key={n.id} className="life-item"><When t={n.turn} /><div><strong>{n.kind === 'protest' ? `${nm(state, n.fromIds[0])} protests to ${nm(state, n.toId)}` : `${n.fromIds.length === 1 ? nm(state, n.fromIds[0]) : `${n.fromIds.length} countries`} ${n.fromIds.length === 1 ? 'condemns' : 'condemn'} ${nm(state, n.toId)}`}</strong><div className="hub-muted">Over: {n.why}{n.answer ? ` · ${{ regret: 'answered with regret', rejected: 'rejected', ignored: 'not answered' }[n.answer]}` : ''}</div>{n.fromIds.length > 1 && <div className="hub-muted">{n.fromIds.map((x) => nm(state, x)).join(', ')}</div>}</div></div>)}
        </Card>
        <Card id="aid" title="Requests for aid">
          {!aid.length && <None text="None on record." />}
          {aid.map((a) => <div key={a.id} className="life-item"><When t={a.turn} /><div><strong>{nm(state, a.fromId)} asks {nm(state, a.toId)} for {fmtUsd(a.usd)}</strong><div className="hub-muted">For {a.why} · {a.status === 'open' ? 'no answer yet' : a.status === 'granted' ? `received ${fmtUsd(a.givenUsd)}` : 'turned down'}</div></div></div>)}
        </Card>
      </div>
      <Card id="embassies" title={`Embassies of ${A}: ${posts.length} abroad, ${here.length} foreign ones in ${state.entities[id].capital}`} note="Networks at the start are estimated from size, distance, trade and relations. After that they change with events.">
        <details><summary>Where {A} has an embassy</summary><div className="hub-chips">{posts.map((x) => <CountryChip key={x} state={state} id={x} label={isRecalled(state, id, x) ? `${nm(state, x)} (ambassador recalled)` : undefined} />)}</div></details>
        <details><summary>Who has an embassy in {A}</summary><div className="hub-chips">{here.map((x) => <CountryChip key={x} state={state} id={x} label={isRecalled(state, x, id) ? `${nm(state, x)} (ambassador recalled)` : undefined} />)}</div></details>
        {id !== me && <div className="hub-row"><span className="hub-muted">{life.posts[me]?.includes(id) ? `We have an embassy in ${A}.` : `We have no embassy in ${A}.`}</span><button className="hub-btn" onClick={() => order(life.posts[me]?.includes(id) ? `close our embassy in ${A}` : `open an embassy in ${A}`)}>{life.posts[me]?.includes(id) ? 'Close it' : 'Open one'}</button></div>}
      </Card>
      <div className="hub-cols hub-cols-wide">
        <Card id="visas" title={`Entering ${A}`} note="Which citizens need a visa.">
          {id !== me && pair(`Our citizens in ${A}`, VISA_LABEL[visaRule(state, id, me)])}
          {id !== me && pair(`Citizens of ${A} here`, VISA_LABEL[visaRule(state, me, id)])}
          {entry.map((x) => x.l.length > 0 && <details key={x.r}><summary>{VISA_LABEL[x.r]}: {x.l.length} countries</summary><div className="hub-chips">{x.l.map((e) => <CountryChip key={e.id} state={state} id={e.id} />)}</div></details>)}
          {id !== me && <div className="hub-row"><button className="hub-btn" onClick={() => order(`relax visa rules for ${A}`)}>Ease our rules</button><button className="hub-btn" onClick={() => order(`tighten visa rules for ${A}`)}>Tighten our rules</button></div>}
        </Card>
        <Card id="scholarships" title="Scholarships for foreign students">
          {!grants.length && <None text="No programmes." />}
          {grants.map((s) => pair(`${s.name}${s.fromId !== id ? ` (from ${nm(state, s.fromId)})` : ''}`, `${s.seats.toLocaleString('en-US')} students${s.costUsd ? `, ${fmtUsd(s.costUsd)} a year` : ''}`, s.untilTurn ? `Until ${formatGameDate(s.untilTurn)}` : undefined))}
          <div className="hub-row"><button className="hub-btn" onClick={() => order(id === me ? 'offer 1000 scholarships to foreign students' : `offer 500 scholarships to students from ${A}`)}>{id === me ? 'Offer 1,000 worldwide' : `Offer 500 to ${A}`}</button></div>
        </Card>
      </div>
    </div>
  )
}

// ------------------------------------------------------ leaders and ratings
const ARROW: Record<Outlook, string> = { positive: '▲ Positive', stable: '● Stable', negative: '▼ Negative' }
type Sort = 'gdp' | 'approval' | 'credit' | 'name'
export function NationalLifeTab({ state, entityId, setEntityId }: TabProps) {
  const order = useOrder()
  const [sort, setSort] = useState<Sort>('gdp')
  const [more, setMore] = useState(false)
  const life = state.sim?.life
  const me = state.playerEntityId
  const id = entityId ?? me
  const e = state.entities[id]
  if (!life || !e) return NO_DATA
  const loss = unmourned(state, me)
  const rows = Object.values(state.entities).filter((x) => x.territoryRegionIds.length).map((x) => ({ e: x, p: leaderOf(state, x.id), a: leaderApproval(state, x.id), d: approvalChange(state, x.id), c: creditOf(state, x.id) }))
    .sort((a, b) => (sort === 'approval' ? (b.a ?? -1) - (a.a ?? -1) : sort === 'credit' ? (b.c?.score ?? -1) - (a.c?.score ?? -1) : sort === 'name' ? a.e.name.localeCompare(b.e.name) : b.e.economy.gdpUsd - a.e.economy.gdpUsd))
  const mine = rows.find((x) => x.e.id === id)
  const days = rows.map((x) => ({ e: x.e, n: nextNationalDay(x.e.id, state.turn) })).filter((x) => x.n).sort((a, b) => a.n!.turn - b.n!.turn)
  const my = days.find((x) => x.e.id === id)
  const works = [...life.works.map((w) => ({ ...w })), ...(state.entities[me].projects ?? []).filter((p) => PROJECTS[p.type].category === 'infrastructure').map((p) => ({ countryId: me, turn: p.startTurn, completeTurn: p.completeTurn, title: projectLabel(PROJECTS[p.type], p.quantity), costUsd: p.costUsd }))].sort((a, b) => b.turn - a.turn)
  const th = (k: Sort, label: string, num = false) => <th className={num ? 'num' : undefined} aria-sort={sort === k ? 'descending' : undefined}><button className="hub-btn" onClick={() => setSort(k)}>{label}{sort === k ? ' ▾' : ''}</button></th>
  return (
    <div className="hub-sys">
      {loss.length > 0 && <Card id="tragedy" title="Our country has suffered a loss" note={`We grieve over ${loss[0].why}. People expect a sign from the government.`}><div className="hub-row"><button className="hub-btn" onClick={() => order('declare 3 days of national mourning')}>Declare 3 days of mourning</button><button className="hub-btn" onClick={() => order('declare 7 days of national mourning')}>Declare 7 days</button></div></Card>}
      <div className="hub-row"><CountryPicker state={state} value={id} onChange={setEntityId} includeDead={false} /></div>
      <div className="hub-cols hub-cols-wide">
        <Card id="leader" title={mine?.p ? `${mine.p.name}, ${mine.p.title}` : `The leader of ${e.name}`}>
          {mine?.a != null && <><div className="hub-pair"><span>Public approval</span><span>{mine.a}%{mine.d != null && mine.d !== 0 ? ` (${mine.d > 0 ? '+' : ''}${mine.d} in a year)` : ''}</span></div><div className="hub-bar" role="img" aria-label={`Approval ${mine.a}%`}><div style={{ width: `${mine.a}%` }} /></div></>}
          <p className="hub-muted wo-note">{e.government.type === 'democracy' ? 'Mostly how people see the government; a quarter is the leader’s own popularity.' : 'An estimate: there are no free polls here.'}</p>
        </Card>
        <Card id="credit" title={`Credit rating: ${mine?.c?.label ?? 'none'}`}>
          {mine?.c && <>{pair('Outlook', ARROW[mine.c.outlook])}{pair('Score', `${mine.c.score} of 100`)}<p className="hub-muted wo-note">{mine.c.why}. A better rating makes borrowing cheaper.</p></>}
        </Card>
        <Card id="day" title="National day">
          {my?.n ? <>{pair(my.n.day.name, my.n.date)}{my.n.day.year > 0 && pair('Recalls the year', String(my.n.day.year))}</> : <None text="No national day on record." />}
          {isMourning(state, id) && <p className="hub-muted wo-note">The country is in national mourning.</p>}
          {id === me ? <div className="hub-row"><button className="hub-btn" onClick={() => order('hold a military parade')}>Hold a military parade</button></div> : my?.n && my.n.turn - state.turn <= 2 && <div className="hub-row"><button className="hub-btn" onClick={() => order(`congratulate ${e.name}`)}>Send congratulations</button></div>}
        </Card>
      </div>
      <Card id="leaders" title="Leaders and credit ratings of the world">
        <div className="hub-table-wrap"><table className="hub-table">
          <thead><tr>{th('name', 'Country')}<th>Leader</th>{th('approval', 'Approval', true)}<th className="num">Past year</th>{th('credit', 'Credit rating')}<th>Outlook</th></tr></thead>
          <tbody>{rows.slice(0, more ? undefined : 20).map((x) => <tr key={x.e.id} className={x.e.id === me ? 'me' : undefined}><td><CountryChip state={state} id={x.e.id} /></td><td>{x.p?.name ?? '—'}</td><td className="num">{x.a != null ? `${x.a}%` : '—'}</td><td className={`num ${x.d == null || x.d === 0 ? '' : x.d > 0 ? 'up' : 'down'}`}>{x.d == null ? '—' : `${x.d > 0 ? '+' : ''}${x.d}`}</td><td>{x.c?.label ?? '—'}</td><td title={x.c?.why}>{x.c ? ARROW[x.c.outlook] : '—'}</td></tr>)}</tbody>
        </table></div>
        <div className="hub-row"><button className="hub-btn" onClick={() => setMore(!more)}>{more ? 'Show the first 20' : `Show all ${rows.length}`}</button><button className="hub-btn" onClick={() => setSort('gdp')} disabled={sort === 'gdp'}>Largest economies first</button></div>
      </Card>
      <div className="hub-cols hub-cols-wide">
        <Card id="days" title="Next national days">{days.slice(0, 10).map((x) => pair(`${x.e.name}: ${x.n!.day.name}`, x.n!.date))}</Card>
        <Card id="works" title="New infrastructure">
          {!works.length && <None text="Nothing announced yet." />}
          {works.slice(0, 12).map((w, i) => <div key={i} className="life-item"><When t={w.turn} /><div><strong>{nm(state, w.countryId)}: {w.title}</strong><div className="hub-muted">{fmtUsd(w.costUsd)} · {w.completeTurn <= state.turn ? 'finished' : `ready ${formatShortGameDate(w.completeTurn)}`}</div></div></div>)}
        </Card>
        <Card id="reshuffles" title="Government changes">
          {!life.cabinet.length && <None text="No changes yet." />}
          {reshuffles(state).slice(0, 10).map((x) => <div key={x.countryId + x.turn + x.why} className="life-item"><When t={x.turn} /><div><strong>{nm(state, x.countryId)}</strong> <span className="hub-muted">({x.why})</span>{x.changes.map((c) => <div key={c.portfolio} className="hub-muted">{portfolioTitle(x.countryId, c.portfolio)}: {c.out} → {c.in}</div>)}</div></div>)}
          <div className="hub-row"><button className="hub-btn" onClick={() => order('reshuffle the cabinet')}>Reshuffle our cabinet</button></div>
        </Card>
        <Card id="parades" title="Parades and mourning">
          {!life.parades.length && !life.mourning.length && <None text="None yet." />}
          {[...life.parades.map((p) => ({ t: p.turn, c: p.countryId, x: `Military parade: ${p.why}${p.worried.length ? `. Worried: ${p.worried.slice(0, 4).map((w) => nm(state, w)).join(', ')}` : ''}` })), ...life.mourning.map((m) => ({ t: m.turn, c: m.countryId, x: `National mourning after ${m.why}` }))].sort((a, b) => b.t - a.t).slice(0, 12).map((x) => <div key={x.c + x.t + x.x} className="life-item"><When t={x.t} /><div><strong>{nm(state, x.c)}</strong><div className="hub-muted">{x.x}</div></div></div>)}
        </Card>
      </div>
    </div>
  )
}
