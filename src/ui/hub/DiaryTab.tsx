import { useState, type ReactNode } from 'react'
import type { DiaryKind, WorldState } from '@/domain/schemas'
import { formatGameDate, formatShortGameDate } from '@/simulation/gameDate'
import { unmourned } from '@/simulation/sim/life'
import { celebrating } from '@/simulation/sim/life/home'
import { anniversariesIn, basesOf, budgetView, countOf, freeLinks, GROUPS, KINDS, nextCensus, recruitingNow, wonRecently, yearOf, type DiaryGroup } from '@/simulation/sim/diary'
import { CountryChip, CountryPicker } from './common'
import { fmtUsd } from './format'
import { NO_DATA, pair, useOrder, type TabProps } from './kit'

/** The world diary: smaller news of every country, what is still under way,
 *  and the same things as orders for the player. */
const nm = (s: WorldState, id: string) => s.entities[id]?.name ?? id
const GROUP_IDS = Object.keys(GROUPS) as DiaryGroup[]
const PAGE = 25

export function DiaryTab({ state, entityId, setEntityId }: TabProps) {
  const order = useOrder()
  const [group, setGroup] = useState<DiaryGroup | 'all'>('all')
  const [kind, setKind] = useState<DiaryKind | 'all'>('all')
  const [own, setOwn] = useState(false)
  const [n, setN] = useState(PAGE)
  const d = state.sim?.diary
  const me = state.playerEntityId
  const id = entityId ?? me
  const e = state.entities[id]
  if (!d || !e) return NO_DATA
  const A = e.name
  const fits = (k: DiaryKind) => (group === 'all' || KINDS[k].group === group) && (kind === 'all' || k === kind)
  const list = [...d.entries].reverse().filter((x) => fits(x.kind) && (!own || x.ids.includes(id)))
  const due = d.deliveries.filter((x) => x.buyerId === id || x.sellerId === id)
  const sites = d.sites.filter((x) => x.countryId === id)
  const drive = recruitingNow(state, id)
  const envoys = Object.entries(d.ambassadors).filter(([k]) => k.split('|').includes(id))
  const offices = d.offices.filter((x) => x.hostId === id && state.sim!.companies?.[x.companyId])
  const bases = basesOf(state, id)
  const budget = budgetView(e)
  const button = (label: string, text: string) => <button key={label} className="hub-btn" onClick={() => order(text)}>{label}</button>
  const rail = id === me ? freeLinks(state, me)[0] : undefined
  const feast = [0, 1, 2, 3, 4].some((k) => state.turn - k >= 0 && celebrating(state.turn - k).includes(me))
  const act: Record<DiaryGroup, ReactNode[]> = id === me
    ? {
        diplomacy: [button('Hold a press conference', 'hold a press conference')],
        military: [button('Inspect our bases', 'inspect our military bases'), button('Recruitment campaign', 'launch a military recruitment campaign'), button('Test a new drone', 'test a new drone'), button('Retire old tanks', 'retire old tanks'), button('Retire old aircraft', 'retire old aircraft')],
        economy: [button('Present the budget', 'present the national budget'), button('Open a factory', 'open a new factory'), button('Enlarge an airport', 'expand the airport'), ...(rail ? [button(`Railway ${rail[0]}–${rail[1]}`, `build a railway between ${rail[0]} and ${rail[1]}`)] : []), button('Found a university', 'open a new university'), button('Invite foreign companies', 'invite foreign companies to open headquarters'), button('Tourism campaign', 'launch a tourism campaign')],
        society: [button('Hold a census', 'hold a census'), button('Cultural festival', 'organize an international cultural festival'), ...(feast ? [button('National day in our embassies', 'celebrate our national day abroad')] : [])],
      }
    : {
        diplomacy: [
          button('Foreign ministers meet', `send our foreign minister to ${A}`), button('Call the leader', `call the leader of ${A}`), button('Send a delegation', `send a delegation to ${A}`), button('New ambassador', `appoint a new ambassador to ${A}`),
          button('Official support', `publish an official position in support of ${A}`), button('Call for calm', `publish an official position calling for calm in ${A}`),
          ...(wonRecently(state, id) ? [button('Congratulate the election winner', `congratulate the winner of the election in ${A}`)] : []),
          ...(unmourned(state, id).length || (state.sim!.life?.tragedies ?? []).some((t) => t.countryId === id && state.turn - t.turn <= 25) ? [button('Send condolences', `send condolences to ${A}`)] : []),
          ...(anniversariesIn(state, state.turn - 10, state.turn).some((p) => p.ids.includes(me) && p.ids.includes(id)) ? [button('Commemorate our treaty', `commemorate our treaty with ${A}`)] : []),
        ],
        military: [button('Joint naval patrol', `joint naval patrol with ${A}`), ...(basesOf(state, me).some((b) => b.hostId === id) ? [button('Inspect our base there', `inspect our military base in ${A}`)] : [])],
        economy: [],
        society: [button('Festival together', `organize a cultural festival with ${A}`)],
      }
  const kinds = (Object.keys(KINDS) as DiaryKind[]).filter((k) => group === 'all' || KINDS[k].group === group)
  return (
    <div className="hub-sys">
      <div className="hub-row"><CountryPicker state={state} value={id} onChange={setEntityId} includeDead={false} /></div>
      <section className="hub-card" data-card="diary-act">
        <div className="hub-card-title">{id === me ? 'What we can do' : `What we can do with ${A}`}</div>
        {GROUP_IDS.filter((g) => act[g].length).map((g) => <div key={g} className="diary-act"><span className="hub-muted">{GROUPS[g]}</span><div className="hub-row hub-actions">{act[g]}</div></div>)}
      </section>
      <section className="hub-card" data-card="diary-list">
        <div className="hub-card-title">World diary</div>
        <div className="hub-row hub-filters">
          <label className="hub-muted">Field <select value={group} onChange={(x) => { setGroup(x.target.value as DiaryGroup | 'all'); setKind('all'); setN(PAGE) }}><option value="all">Everything</option>{GROUP_IDS.map((g) => <option key={g} value={g}>{GROUPS[g]}</option>)}</select></label>
          <label className="hub-muted">Kind <select value={kind} onChange={(x) => { setKind(x.target.value as DiaryKind | 'all'); setN(PAGE) }}><option value="all">All kinds</option>{kinds.map((k) => <option key={k} value={k}>{KINDS[k].label}</option>)}</select></label>
          <label className="hub-muted"><input type="checkbox" checked={own} onChange={(x) => { setOwn(x.target.checked); setN(PAGE) }} /> Only {A}</label>
        </div>
        {!list.length && <span className="hub-muted">{d.entries.length ? 'Nothing of this kind lately.' : 'The diary fills up as time passes. The first entries come after one month.'}</span>}
        {list.slice(0, n).map((x) => <div key={x.id} className="life-item"><span className="hub-muted">{formatShortGameDate(x.turn)}</span><div><strong>{x.title}</strong> <span className="diary-kind">{KINDS[x.kind].label}</span><div className="hub-muted">{x.text}</div></div></div>)}
        {list.length > n && <div className="hub-row"><button className="hub-btn" onClick={() => setN(n + PAGE)}>Show more ({list.length - n} left)</button></div>}
      </section>
      <div className="hub-cols hub-cols-wide">
        <section className="hub-card" data-card="diary-way">
          <div className="hub-card-title">Under way: {A}</div>
          {!due.length && !sites.length && !drive && !(id === me && d.counting != null) && <span className="hub-muted">Nothing at the moment.</span>}
          {due.map((x) => pair(x.buyerId === id ? `${countOf(x.item, x.left)} from ${nm(state, x.sellerId)}` : `${countOf(x.item, x.left)} for ${nm(state, x.buyerId)}`, `next on ${formatShortGameDate(Math.max(x.nextTurn, state.turn))}`, `${x.total - x.left} of ${x.total} delivered`))}
          {sites.map((x) => pair(x.title, `${fmtUsd(x.costUsd)}, ready ${formatShortGameDate(x.dueTurn)}`))}
          {drive && pair('Recruitment campaign', `${drive.got.toLocaleString('en-US')} of ${drive.goal.toLocaleString('en-US')} signed up`)}
          {id === me && d.counting != null && pair('Census', `results by ${formatGameDate(d.counting)}`)}
          {pair('Next regular census', String(nextCensus(id, yearOf(state.turn))))}
        </section>
        <section className="hub-card" data-card="diary-budget">
          <div className="hub-card-title">The budget of {A}</div>
          <p className="hub-muted wo-note">{budget.text}</p>
        </section>
        <section className="hub-card" data-card="diary-envoys">
          <div className="hub-card-title">Ambassadors appointed lately</div>
          {!envoys.length && <span className="hub-muted">None on record yet.</span>}
          {envoys.sort((a, b) => b[1].turn - a[1].turn).slice(0, 10).map(([k, x]) => { const [a, b] = k.split('|'); return pair(`${x.name} (${nm(state, a)} in ${nm(state, b)})`, formatShortGameDate(x.turn)) })}
        </section>
        <section className="hub-card" data-card="diary-offices">
          <div className="hub-card-title">Foreign companies in {A}, bases abroad</div>
          {!offices.length && <p className="hub-muted">No new regional headquarters yet.</p>}
          {offices.slice(-8).reverse().map((x) => pair(`${state.sim!.companies![x.companyId].name} (${nm(state, state.sim!.companies![x.companyId].countryId)})`, `${x.jobs} jobs`))}
          {bases.length > 0 && <><div className="hub-subtitle">Known bases of {A} abroad</div><div className="hub-chips">{bases.map((b) => <CountryChip key={b.name} state={state} id={b.hostId} label={`${nm(state, b.hostId)}: ${b.name.replace(/^the /, '')}`} />)}</div></>}
        </section>
      </div>
    </div>
  )
}
