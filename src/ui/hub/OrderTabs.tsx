import { useState } from 'react'
import type { Tender, UnResolution, WorldState } from '@/domain/schemas'
import { formatGameDate, formatShortGameDate } from '@/simulation/gameDate'
import {
  AMENDMENT, ambitionDone, armsIndustry, blockedNow, blocName, blocsOf, calendar, canBid, councilOf, countUp, courseParts, courseWords, demandText, DOCTRINE, GOAL, industryOf, influenceAtUn, influenceIn, isBinding, isNeutral, ITEM, keepersOf, knownPacts, leaning, livingParts,
  nameOf, openUltimatums, PACT, permanent, POLICY, powerOf, profileOf, rankBids, rapportWord, readyProblems, readyWord, relationship, reputation, rivalriesOf, standoffs, STRAITS, supplyRisks, suppliersOf, talksOpen, talentParts, TERMS, tieParts, usable, votersOf, votedTogether, WAY,
  type Finding, type InfluenceWay, intelligenceDesk,
} from '@/simulation/sim/order'
import { portfolioTitle } from '@/simulation/sim/people'
import { PLANTS, plantsOf } from '@/simulation/sim/defenceIndustry'
import { activeEnergyDeals, ENERGY_DEAL_GOODS, supplyRefusal } from '@/simulation/sim/energyDeals'
import { GOOD_INDEX } from '@/simulation/sim/goods'
import { PROJECTS } from '@/simulation/modules/projects'
import { CONFIDENCE_LABEL } from '@/simulation/sim/intel'
import { CountryChip, CountryPicker } from './common'
import { Card, Chips, Meter, VoteBar } from './cards'
import { unReport } from '@/simulation/sim/affairs'
import { fmtUsd } from './format'
import { NO_DATA, pair, tile, useOrder, type TabProps } from './kit'
import { unDrafts, unSeat } from '../un/unData'
import { VotingRecords } from '../un/VotingRecords'

/** Pages of the world order: blocs and rivals, armed forces, supply lines,
 *  the United Nations, and the calendar. */
export type Order = (text: string) => void
const partsList = (l: [number, string][]) => <ul className="wo-parts">{[...l].sort((a, b) => Math.abs(b[0]) - Math.abs(a[0])).slice(0, 7).map(([v, t]) => <li key={t}><span className={`num ${v > 0 ? 'up' : 'down'}`}>{v > 0 ? '+' : ''}{Math.abs(v) < 3 ? v.toFixed(1) : Math.round(v)}</span> {t}</li>)}</ul>

// ----------------------------------------------------------- world order
export function OrderTab({ state, entityId, setEntityId }: TabProps) {
  const order = useOrder()
  const me = state.playerEntityId
  const id = entityId ?? me
  const e = state.entities[id]
  const pw = powerOf(state, id)
  const [bloc, setBloc] = useState<string | null>(null)
  if (!e || !pw || !state.sim?.order) return NO_DATA
  const blocs = blocsOf(state)
  const poles = state.sim.order.poles
  const mine = powerOf(state, me)
  const rivals = rivalriesOf(state, id)
  const p = profileOf(state, id)
  const rel = id !== me ? relationship(state, me, id) : null
  const pacts = knownPacts(state, me).filter((x) => x.exposedTurn == null)
  const demands = openUltimatums(state).filter((u) => u.toId === me)
  return (
    <div className="hub-sys">
      {demands.map((u) => (
        <Card key={u.id} id="ultimatum" title={`${nameOf(state, u.fromId)} has given you an ultimatum`} note={`It demands that you ${demandText(state, u)} by ${formatGameDate(u.dueTurn)}. If you refuse, expect sanctions and troops at the border.`}>
          <div className="hub-row"><button className="hub-btn" onClick={() => order(`reject the ultimatum of ${nameOf(state, u.fromId)}`)}>Reject</button><button className="hub-btn" onClick={() => order(`accept the ultimatum of ${nameOf(state, u.fromId)}`)}>Accept</button></div>
        </Card>
      ))}
      <Card title="Power blocs" id="blocs" note="Who follows whom. Countries move with trade, weapons, investment, treaties, elections and wars.">
        <div className="hub-table-wrap"><table className="hub-table">
          <thead><tr><th>Bloc</th><th className="num">Countries</th><th className="num">World economy</th><th className="num">Military strength</th><th /></tr></thead>
          <tbody>{blocs.map((b) => (
            <tr key={b.name}><td>{b.name}</td><td className="num">{b.members.length}</td><td className="num">{b.gdpShare}%</td><td className="num">{b.armsShare}%</td><td><button className="hub-btn" aria-expanded={bloc === b.name} onClick={() => setBloc(bloc === b.name ? null : b.name)}>{bloc === b.name ? 'Hide' : 'Members'}</button></td></tr>
          ))}</tbody>
        </table></div>
        {bloc && <Chips state={state} ids={blocs.find((b) => b.name === bloc)?.members ?? []} max={40} />}
        <div className="hub-row">
          <span className="hub-muted">We belong to: {mine?.bloc === me ? 'our own bloc' : blocName(state, mine?.bloc ?? null)}{isNeutral(state.entities[me]) ? ' (neutral)' : ''}</span>
          <button className="hub-btn" onClick={() => order(isNeutral(state.entities[me]) ? 'abandon neutrality' : 'declare neutrality')}>{isNeutral(state.entities[me]) ? 'Give up neutrality' : 'Declare neutrality'}</button>
          {!poles.some((x) => x.id === me) && poles.filter((x) => x.id !== mine?.bloc).map((x) => <button key={x.id} className="hub-btn" onClick={() => order(`align with ${nameOf(state, x.id)}`)}>Align with {nameOf(state, x.id)}</button>)}
        </div>
      </Card>

      <div className="hub-row"><CountryPicker state={state} value={id} onChange={setEntityId} includeDead={false} /><span className="hub-muted">Everything below is about this country.</span></div>
      <div className="hub-cols hub-cols-wide">
        <Card title="Leader" id="leader">
          {p ? <>
            <div className="hub-person-name">{p.person.name}</div>
            <p className="hub-muted wo-note">{p.person.title}. {p.person.name.split(' ').slice(-1)[0]} {p.character}. Priorities: {p.priorities.join(' and ')}.{p.own ? ' Their character has changed the course of the country.' : ''}</p>
            <Meter label="Aggression" value={p.traits.aggression} /><Meter label="Appetite for risk" value={p.traits.risk} /><Meter label="Diplomacy" value={p.traits.diplomacy} /><Meter label="Economy" value={p.traits.economy} /><Meter label="Armed forces" value={p.traits.military} />
          </> : <span className="hub-muted">No leader on record.</span>}
        </Card>
        <Card title="National ambition" id="ambition">
          {pw.ambition ? <>
            <div className="hub-person-name">{pw.ambition.title}</div>
            <p className="hub-muted wo-note">{pw.ambition.why} Until {formatGameDate(pw.ambition.dueTurn)}.</p>
            <Meter label="Progress" value={ambitionDone(pw.ambition) * 100} word={`${Math.round(ambitionDone(pw.ambition) * 100)}%`} />
            {pair('Today', GOAL[pw.ambition.kind].fmt(pw.ambition.now))}{pair('Target', GOAL[pw.ambition.kind].fmt(pw.ambition.goal))}
            {id === me && <button className="hub-btn" onClick={() => order('drop our national ambition')}>Give it up</button>}
          </> : id === me ? <AmbitionPicker order={order} /> : <span className="hub-muted">None at the moment.</span>}
          {pw.past.length > 0 && <ul className="wo-parts">{[...pw.past].reverse().map((a) => <li key={a.kind + a.startTurn}>{a.title}: {a.status}</li>)}</ul>}
        </Card>
        <Card title="Political course" id="course" note={courseWords(e, pw.axis).join(', ')}>
          <Meter label="Freedom" value={pw.axis.liberty} /><Meter label="Free market" value={pw.axis.market} /><Meter label="Nationalism" value={pw.axis.nation} />
          <div className="hub-subtitle">What pulls on freedom</div>
          {partsList(courseParts(state, e))}
        </Card>
        <Card title="Reputation abroad" id="reputation">{reputation(state, id).map((r) => <Meter key={r.label} label={r.label} value={r.value} hint={r.note} />)}</Card>
        {rel && <Card title={`How we see ${e.name}`} id="relationship" note={rel.why.join('. ') + '.'}>
          <Meter label="Trust" value={rel.trust} /><Meter label="Hostility" value={rel.hostility} /><Meter label="Cooperation" value={rel.cooperation} /><Meter label="Shared direction" value={rel.alignment} />
          {pair('Opinion', `${rel.opinion > 0 ? '+' : ''}${rel.opinion}`)}{pair('The two leaders', rapportWord(rel.leaders))}
          <SecretActions state={state} id={id} order={order} />
        </Card>}
        <Card title="Ties to the great powers" id="ties">
          {Object.entries(pw.ties).sort((a, b) => b[1] - a[1]).map(([x, v]) => <Meter key={x} label={nameOf(state, x)} value={v} hint={tieParts(state, e, x).map(([n, w]) => `${n > 0 ? '+' : ''}${Math.round(n)} ${w}`).join('\n')} />)}
          <div className="hub-subtitle">Influence inside {e.name}</div>
          {influenceIn(state, id).length ? influenceIn(state, id).slice(0, 5).map(([x, v]) => <Meter key={x} label={nameOf(state, x)} value={v} />) : <span className="hub-muted">Nobody has much.</span>}
          {id !== me && <div className="hub-row hub-actions">{(Object.keys(WAY) as InfluenceWay[]).map((w) => <button key={w} className="hub-btn" title={WAY[w].does} onClick={() => order(`expand our influence in ${e.name} through ${w}`)}>{WAY[w].name[0].toUpperCase() + WAY[w].name.slice(1)}</button>)}</div>}
        </Card>
        <Card title="Rivals" id="rivals">
          {rivals.length === 0 && <span className="hub-muted">None.</span>}
          {rivals.slice(0, 6).map((r) => { const o = r.a === id ? r.b : r.a; return <div key={o}><Meter label={nameOf(state, o)} value={r.heat} hint={r.why} /><div className="hub-muted wo-note">{r.why}{r.raceSince != null ? `. Arms race since ${formatGameDate(r.raceSince)}` : ''}</div></div> })}
        </Card>
      </div>
      {pacts.length > 0 && <Card title="Secret agreements we know of" id="secrets">{pacts.map((x) => <div key={x.id} className="hub-row"><span>{nameOf(state, x.aId)} and {nameOf(state, x.bId)}: {PACT[x.kind].name}, {formatGameDate(x.turn)}</span>{x.aId !== me && x.bId !== me && <button className="hub-btn" onClick={() => order(`expose the secret pact between ${nameOf(state, x.aId)} and ${nameOf(state, x.bId)}`)}>Make it public</button>}</div>)}</Card>}
    </div>
  )
}
const AMBITIONS: [string, string][] = [['Lead our region', 'become the leading power of the region'], ['A larger economy', 'a larger economy'], ['Energy independence', 'energy independence'], ['Higher incomes', 'higher living standards'], ['Lower debt', 'bring down the debt'], ['Cultural influence', 'cultural influence'], ['Technology', 'lead in technology'], ['Stronger armed forces', 'stronger armed forces'], ['Stability', 'stability']]
const AmbitionPicker = ({ order }: { order: Order }) => <><p className="hub-muted wo-note">Set a goal for the next ten years. Reaching it brings respect abroad and pride at home.</p><div className="hub-row hub-actions">{AMBITIONS.map(([l, t]) => <button key={l} className="hub-btn" onClick={() => order(`set our national ambition to ${t}`)}>{l}</button>)}</div></>
function SecretActions({ state, id, order }: { state: WorldState; id: string; order: Order }) {
  const T = nameOf(state, id)
  return <div className="hub-row hub-actions"><button className="hub-btn" onClick={() => order(`negotiate a secret defence pact with ${T}`)}>Secret defence pact</button><button className="hub-btn" onClick={() => order(`negotiate a secret intelligence agreement with ${T}`)}>Share intelligence in secret</button>{state.sanctions[`SANC-${id}-${state.playerEntityId}`] && <button className="hub-btn" onClick={() => order(`give ${T} an ultimatum to lift its sanctions`)}>Ultimatum: lift sanctions</button>}{state.sim?.nations[id]?.bonuses.nukeCost ? <button className="hub-btn" onClick={() => order(`give ${T} an ultimatum to end its nuclear programme`)}>Ultimatum: end nuclear programme</button> : null}</div>
}

// ---------------------------------------------------------- armed forces
const DOCTRINE_ORDER: Record<string, string> = { mass: 'mass mobilization', deterrence: 'nuclear deterrence' }
export function ForcesTab({ state, entityId, setEntityId }: TabProps) {
  const order = useOrder()
  const me = state.playerEntityId
  const id = entityId ?? me
  const e = state.entities[id]
  const pw = powerOf(state, id)
  const r = e?.military.ready
  if (!e || !pw || !r) return NO_DATA
  const own = id === me
  const d = e.military.doctrine ?? 'balanced'
  const use = usable(e)
  const bad = readyProblems(state, e)
  const tenders = [...(state.sim?.order?.tenders ?? [])].reverse()
  const mine = tenders.find((t) => t.buyerId === me && !t.winnerId && !t.why)
  const stand = standoffs(state)
  const nukes = own && (e.military.forces?.warheads ?? 0) > 0
  return (
    <div className="hub-sys">
      {mine && <TenderCard state={state} t={mine} order={order} />}
      <div className="hub-row"><CountryPicker state={state} value={id} onChange={setEntityId} includeDead={false} />{!own && <span className="hub-muted">Estimates from open sources.</span>}</div>
      <div className="hub-cols hub-cols-wide">
        <Card title={`Readiness: ${readyWord(r.overall)}`} id="readiness" note={bad.length ? `Problems: ${bad.join('; ')}.` : 'No serious problems.'}>
          <Meter label="Overall" value={r.overall} /><Meter label="Working equipment" value={r.equipment} /><Meter label="Maintenance" value={r.maintenance} /><Meter label="Spare parts" value={r.spares} /><Meter label="Personnel" value={r.staffing} /><Meter label="Fuel" value={r.fuel} />
          {e.military.forces && <><Meter label="Training" value={e.military.forces.training} /><Meter label="Ammunition" value={e.military.forces.munitions} /></>}
          {own && <button className="hub-btn" onClick={() => order((e.military.upkeep ?? 1) > 1 ? 'set military maintenance back to normal' : 'start a readiness programme for the armed forces')}>{(e.military.upkeep ?? 1) > 1 ? 'End the readiness programme' : 'Start a readiness programme'}</button>}
        </Card>
        <Card title={`Doctrine: ${DOCTRINE[d].name}`} id="doctrine" note={DOCTRINE[d].text}>
          {own && <div className="hub-row hub-actions">{(Object.keys(DOCTRINE) as (keyof typeof DOCTRINE)[]).filter((k) => k !== d && (k !== 'deterrence' || nukes)).map((k) => <button key={k} className="hub-btn" title={DOCTRINE[k].text} onClick={() => order(`adopt a ${DOCTRINE_ORDER[k] ?? k} doctrine`)}>{DOCTRINE[k].name}</button>)}</div>}
          <div className="hub-subtitle">Usable tomorrow</div>
          {(['tanks', 'aircraft', 'ships', 'artillery'] as const).map((k) => pair(k[0].toUpperCase() + k.slice(1), `${use[k].toLocaleString('en-US')} of ${Math.round(e.military.equipment[k]).toLocaleString('en-US')}`))}
        </Card>
        <Card title="Where the weapons come from" id="suppliers">
          <Meter label="Made at home" value={pw.arms.home * 100} word={`${Math.round(pw.arms.home * 100)}%`} hint={`Our industry could carry about ${Math.round(armsIndustry(e, pw) * 100)}%`} />
          {suppliersOf(state, id).slice(0, 7).map((s) => <Meter key={s.id} label={`${nameOf(state, s.id)}${s.risk === 'cut' ? ' (stopped)' : s.risk === 'watch' ? ' (uncertain)' : ''}`} value={s.share * 100} word={`${Math.round(s.share * 100)}%`} />)}
          {own && <div className="hub-row hub-actions"><button className="hub-btn" onClick={() => order(pw.arms.plan === 'home' ? 'stop building up our own arms industry' : 'build up our own arms industry')}>{pw.arms.plan === 'home' ? 'End the home arms programme' : 'Build up our own arms industry'}</button></div>}
          {own && !mine && <><div className="hub-subtitle">Invite offers from abroad</div><div className="hub-row hub-actions">{Object.entries({ fighters: 24, tanks: 60, frigates: 3, submarines: 2, air_defence: 6 }).map(([k, q]) => <button key={k} className="hub-btn" onClick={() => order(`invite bids for ${q} ${k.replace('_', ' ')}`)}>{q} {ITEM[k as Tender['item']].name} · {fmtUsd(q * ITEM[k as Tender['item']].usd)}</button>)}</div></>}
        </Card>
        <Card title="Defence plants" id="plants" note="Built like any project. Every month they make what is shown, paid from the treasury; what our forces do not need in peacetime is sold to threatened friends.">
          {PLANTS.map((p) => {
            const k = plantsOf(e, p.type)
            const m = state.sim?.nations[id]?.industryMonth?.find((x) => x.unit === p.unit)
            return pair(PROJECTS[p.type].plural.replace(/^./, (x) => x.toUpperCase()), k ? `${k} · ${p.unit === 'munitions' ? `+${Math.min(4, k * 0.6).toFixed(1)} ammunition a month` : `${(k * p.perMonth).toFixed(k * p.perMonth < 1 ? 2 : 0)} ${p.word[1]} a month`}${m && m.exported ? ` · ${m.exported} sold to ${nameOf(state, m.buyerId ?? '')}` : ''}` : 'none')
          })}
          {own && <div className="hub-row hub-actions">{(['ammunition_plant', 'armour_factory', 'vehicle_factory', 'aircraft_factory', 'shipyard', 'missile_factory', 'electronics_plant'] as const).map((t) => <button key={t} className="hub-btn" title={`${fmtUsd(PROJECTS[t].costUsd)}, ${PROJECTS[t].buildMonths} months: ${PROJECTS[t].adds}`} onClick={() => order(`build a ${t === 'ammunition_plant' ? 'ammunition plant' : t === 'armour_factory' ? 'tank factory' : t === 'aircraft_factory' ? 'combat aircraft factory' : t === 'shipyard' ? 'naval shipyard' : PROJECTS[t].name}`)}>Build {PROJECTS[t].name}</button>)}</div>}
          {(state.sim?.armsSales?.length ?? 0) > 0 && <><div className="hub-subtitle">Deliveries from state plants</div>{[...state.sim!.armsSales!].reverse().slice(0, 6).map((x, i) => <div key={i} className="hub-muted">{formatShortGameDate(x.turn)}: {nameOf(state, x.sellerId)} → {nameOf(state, x.buyerId)}, {x.quantity} {x.unit} for {fmtUsd(x.usd)}</div>)}</>}
        </Card>
        <Card title="Nuclear balance" id="nuclear" note="Pairs of rivals who could destroy each other.">
          {stand.length === 0 && <span className="hub-muted">None at the moment.</span>}
          {stand.slice(0, 5).map((s) => <div key={s.a + s.b}><Meter label={`${nameOf(state, s.a)} / ${nameOf(state, s.b)}`} value={s.stability} word={s.risk} hint={s.why.join('. ')} /><div className="hub-muted wo-note">{s.warheads.map((v) => v.toLocaleString('en-US')).join(' / ')} warheads{s.limit ? `, limited to ${s.limit.toLocaleString('en-US')} each` : ''}. {s.why.join('. ')}</div>{nukes && (s.a === me || s.b === me) && !s.limit && <button className="hub-btn" onClick={() => order(`propose nuclear arms limits to ${nameOf(state, s.a === me ? s.b : s.a)}`)}>Propose limits</button>}</div>)}
          {nukes ? <div className="hub-row hub-actions"><span className="hub-muted">Alert: {['normal', 'raised', 'high'][e.military.alert ?? 0]}</span><button className="hub-btn" onClick={() => order('raise the nuclear alert')}>Raise</button><button className="hub-btn" onClick={() => order('lower the nuclear alert')}>Lower</button></div> : null}
        </Card>
      </div>
      <Card title="The world's arms market" id="tenders">
        {tenders.length === 0 && <span className="hub-muted">No tenders yet.</span>}
        <table className="hub-table"><tbody>{tenders.filter((t) => t !== mine).slice(0, 10).map((t) => <tr key={t.id}><td>{nameOf(state, t.buyerId)}: {t.quantity} {ITEM[t.item].name}</td><td className="num">{fmtUsd(t.usd)}</td><td>{t.winnerId ? `Won by ${nameOf(state, t.winnerId)}${t.why ? ` (${t.why})` : ''}` : t.why ? `Cancelled: ${t.why}` : `Decision on ${formatGameDate(t.dueTurn)}`}</td><td>{canBid(state, t) && (['standard', 'discount', 'technology'] as const).map((x) => <button key={x} className="hub-btn" title={TERMS[x]} onClick={() => order(`bid in the tender of ${nameOf(state, t.buyerId)}${x === 'standard' ? '' : ` with a ${x} offer`}`)}>{x === 'standard' ? 'Bid' : x === 'discount' ? 'Bid with discount' : 'Bid with technology'}</button>)}</td></tr>)}</tbody></table>
      </Card>
    </div>
  )
}
const TenderCard = ({ state, t, order }: { state: WorldState; t: Tender; order: Order }) => (
  <Card title={`Choose who builds our ${ITEM[t.item].name}`} id="tender" note={`${t.quantity} for ${fmtUsd(t.usd)}. If you do not choose by ${formatGameDate(t.dueTurn)}, the ministry takes the best offer.`}>
    <table className="hub-table"><thead><tr><th>Offer</th><th>Terms</th><th>Speaks for it</th><th className="num">Our experts</th><th /></tr></thead><tbody>{rankBids(state, t).map((b) => <tr key={b.id}><td><CountryChip state={state} id={b.id} /></td><td>{TERMS[t.bids[b.id]]}</td><td>{b.why.join(', ')}</td><td className="num">{Math.round(b.score)}</td><td><button className="hub-btn" onClick={() => order(`accept the tender offer of ${nameOf(state, b.id)}`)}>Accept</button></td></tr>)}</tbody></table>
  </Card>
)

// ------------------------------------------------------ supply, straits
const CHAIN_WORD: Record<string, string> = { chips: 'chips', food: 'food', energy: 'energy', medicines: 'medicines', materials: 'materials', machines: 'machines' }
export function SupplyTab({ state, entityId, setEntityId }: TabProps) {
  const order = useOrder()
  const me = state.playerEntityId
  const id = entityId ?? me
  const e = state.entities[id]
  const pw = powerOf(state, id)
  const ind = industryOf(state, id)
  if (!e || !pw || !ind) return NO_DATA
  const own = id === me
  const l = Object.values(state.entities).filter((x) => x.territoryRegionIds.length)
  const worldPc = l.reduce((a, x) => a + x.economy.gdpUsd, 0) / Math.max(1, l.reduce((a, x) => a + x.population.total, 0))
  return (
    <div className="hub-sys">
      <Card title="Straits and canals" id="straits" note="Narrow waters the world's trade passes through. A closure makes goods scarce and dear far away.">
        <div className="hub-table-wrap"><table className="hub-table"><thead><tr><th>Passage</th><th>Carries</th><th>Controlled by</th><th>Now</th><th /></tr></thead><tbody>{STRAITS.map((s) => {
          const b = blockedNow(state, s.id)
          const x = state.sim?.order?.straits[s.id]
          const keeps = keepersOf(s.id).includes(me)
          return <tr key={s.id}><td>{s.name.replace(/^the /, '')}</td><td className="hub-muted">{s.carries}</td><td>{keepersOf(s.id).map((k) => nameOf(state, k)).join(', ')}</td><td className={b ? 'down' : ''}>{b ? `${b}% held up: ${x?.cause}` : 'Open'}</td><td>{b && x?.byId !== me && !x?.escorts.includes(me) ? <button className="hub-btn" onClick={() => order(`escort ships through ${s.name}`)}>Escort ships</button> : null}{x?.byId === me && b ? <button className="hub-btn" onClick={() => order(`reopen ${s.name}`)}>Reopen</button> : keeps && !b ? <button className="hub-btn" onClick={() => order(`close ${s.name}`)}>Close</button> : null}</td></tr>
        })}</tbody></table></div>
      </Card>
      <div className="hub-row"><CountryPicker state={state} value={id} onChange={setEntityId} includeDead={false} /></div>
      <EnergyCard state={state} id={id} own={own} order={order} />
      <Card title="Supply from abroad" id="chains" note="What would be missing if imports stopped, and who could stop them.">
        <div className="hub-table-wrap"><table className="hub-table"><thead><tr><th>Goods</th><th className="num">Imported</th><th className="num">Missing now</th><th>Risk</th><th>Main suppliers</th><th /></tr></thead><tbody>{supplyRisks(state, id).map((c) => <tr key={c.id}><td>{c.name}</td><td className="num">{c.dependence}%</td><td className="num">{c.short}%</td><td>{c.word}</td><td className="hub-muted">{c.suppliers.slice(0, 3).map((s) => `${nameOf(state, s.id)} ${s.share}%${s.cut ? ' (cut off)' : s.doubt ? ' (uncertain)' : ''}`).join(', ') || 'none needed'}</td><td>{own && c.dependence > 5 && <button className="hub-btn" onClick={() => order(`secure our supply of ${CHAIN_WORD[c.id] ?? c.id}`)}>Secure · {fmtUsd(e.economy.gdpUsd * 0.003)}</button>}</td></tr>)}</tbody></table></div>
      </Card>
      <div className="hub-cols hub-cols-wide">
        <Card title={`Industrial capacity: #${ind.rank} in the world`} id="industry" note={[ind.strong.length ? `Strong in ${ind.strong.join(', ')}.` : '', ind.weak.length ? `Weak points: ${ind.weak.join(', ')}.` : ''].join(' ')}>
          <Meter label="Factories" value={ind.capacity} /><Meter label="Skilled labour" value={ind.skills} /><Meter label="Technology" value={ind.technology} /><Meter label="Energy supply" value={ind.energy} />
        </Card>
        <Card title="Skilled people" id="talent" note={`${pw.talent.net > 0 ? 'More arrive than leave' : pw.talent.net < 0 ? 'More leave than arrive' : 'As many leave as arrive'}: ${pw.talent.net > 0 ? '+' : ''}${pw.talent.net} per 1,000 inhabitants a year.`}>
          {pair('Skilled workforce', `${pw.talent.index.toFixed(1)} (100 at the start)`)}
          {partsList(talentParts(state, e, worldPc))}
          {own && <button className="hub-btn" onClick={() => order(pw.talent.programme ? 'end the talent programme' : 'start a talent programme')}>{pw.talent.programme ? 'End the talent programme' : 'Start a talent programme'}</button>}
        </Card>
        <Card title={`Living standards: ${Math.round(pw.living)} of 100`} id="living" note={`${pw.living >= pw.living0 ? '+' : ''}${(pw.living - pw.living0).toFixed(1)} since the start.`}>{livingParts(state, e).map((x) => <Meter key={x.label} label={x.label} value={x.value} />)}</Card>
      </div>
    </div>
  )
}

// -------------------------------------------------------- united nations
// The parts are shared by the World page and the UN window in the top bar.
export function UnTab({ state }: TabProps) {
  const order = useOrder()
  if (!state.sim?.order?.un || !state.sim?.orgs.UN?.active) return <div className="hub-empty">The United Nations no longer exists.</div>
  const open = unDrafts(state)
  return (
    <div className="hub-sys">
      <UnStanding state={state} />
      {open.length === 0 && <section className="hub-card hub-muted">No draft is waiting for a vote.</section>}
      {open.map((x) => <UnDraft key={x.id} state={state} x={x} order={order} />)}
      <UnPropose state={state} order={order} />
      <UnCouncil state={state} order={order} />
      <UnPastVotes state={state} />
      <div className="hub-card-title vr-head">Voting records</div>
      <VotingRecords state={state} />
    </div>
  )
}
export function UnStanding({ state }: { state: WorldState }) {
  const me = state.playerEntityId
  const same = (state.sim?.order?.poles ?? []).filter((p) => p.id !== me).map((p) => ({ id: p.id, v: votedTogether(state, me, p.id) })).filter((x) => x.v != null)
  return <div className="hub-tiles">{tile('Our influence', `${influenceAtUn(state, me)}/100`)}{tile('Our seat', unSeat(state))}{same.map((x) => tile(`Votes with ${nameOf(state, x.id)}`, `${x.v}%`))}</div>
}
export function UnPropose({ state, order }: { state: WorldState; order: Order }) {
  const me = state.playerEntityId
  const [about, setAbout] = useState<string | null>(null)
  const [other, setOther] = useState<string | null>(null)
  const T = about ? nameOf(state, about) : null
  const wars = Object.values(state.wars).filter((w) => w.active && !w.isCivilWar)
  return (
    <Card title="Bring a draft before the UN" id="propose" note="Ceasefires, peacekeepers, sanctions and nuclear programmes go to the Security Council, where one permanent member can veto. Condemnations and aid go to the General Assembly. You can have one draft waiting at a time.">
      <div className="hub-row"><CountryPicker state={state} value={about} onChange={setAbout} allLabel="Choose a country" includeDead={false} />
        {T && about !== me && <><button className="hub-btn" onClick={() => order(`propose a UN resolution condemning ${T}`)}>Condemn</button><button className="hub-btn" onClick={() => order(`propose a UN resolution for sanctions against ${T}`)}>Sanctions</button>{state.sim?.nations[about!]?.bonuses.nukeCost ? <button className="hub-btn" onClick={() => order(`propose a UN resolution against the nuclear programme of ${T}`)}>End nuclear programme</button> : null}</>}
        {T && <button className="hub-btn" onClick={() => order(`propose a UN resolution for humanitarian aid to ${T}`)}>Emergency aid</button>}
      </div>
      <div className="hub-row"><span>For everyone:</span><button className="hub-btn" onClick={() => order('propose a UN resolution on climate change')}>Climate action</button><button className="hub-btn" onClick={() => order('propose a UN resolution for a development fund')}>Development fund</button></div>
      <div className="hub-row"><span>Negotiations between {T ?? 'the country above'} and</span><CountryPicker state={state} value={other} onChange={setOther} allLabel="Choose the other side" includeDead={false} />{T && other && other !== about && <button className="hub-btn" onClick={() => order(`propose a UN resolution for negotiations between ${T} and ${nameOf(state, other)}`)}>Ask them to talk</button>}</div>
      {wars.length > 0 && <div className="hub-subtitle">Wars</div>}
      {wars.slice(0, 8).map((w) => { const [a, b] = [nameOf(state, w.attackerIds[0]), nameOf(state, w.defenderIds[0])]; return <div key={w.id} className="hub-row"><span>{a} against {b}</span><button className="hub-btn" onClick={() => order(`propose a UN resolution for a ceasefire between ${a} and ${b}`)}>Ceasefire</button><button className="hub-btn" onClick={() => order(`propose a UN resolution for peacekeepers between ${a} and ${b}`)}>Peacekeepers</button></div> })}
    </Card>
  )
}
export function UnCouncil({ state, order }: { state: WorldState; order: Order }) {
  const me = state.playerEntityId
  const seats = state.sim?.order?.un.seats ?? []
  return <Card title="Security Council" id="council" note="Five permanent members with a veto, and ten elected for two years, five of them each January. A Council resolution needs 9 votes in favour and no veto."><div className="hub-subtitle">Permanent, with veto</div><Chips state={state} ids={permanent(state)} /><div className="hub-subtitle">Elected members</div><Chips state={state} ids={seats} />{!councilOf(state).includes(me) && <button className="hub-btn" onClick={() => order('campaign for a seat on the UN Security Council')}>Campaign for a seat · $150M</button>}</Card>
}
export function UnPastVotes({ state, max = 12 }: { state: WorldState; max?: number }) {
  const [shown, setShown] = useState(max)
  const done = [...(state.sim?.order?.un.resolutions ?? [])].reverse().filter((x) => x.passed !== null)
  return (
    <Card title="Report after every vote" id="votes" note="How many countries were for, against or abstained. Open a vote to see who voted how.">
      {done.length === 0 && <p className="hub-muted">No resolution has been voted on yet.</p>}
      {done.slice(0, shown).map((x) => <PastVote key={x.id} state={state} x={x} />)}
      {done.length > shown && <button className="hub-btn" onClick={() => setShown(shown + 12)}>Show more ({done.length - shown} left)</button>}
    </Card>
  )
}
function PastVote({ state, x }: { state: WorldState; x: UnResolution }) {
  const r = unReport(state, x)
  const mine = x.votes[state.playerEntityId]
  const VOTE = { yes: 'for', no: 'against', abstain: 'abstained' } as const
  return (
    <details className="vote-row">
      <summary>
        <div className="vote-head"><strong>{x.title}</strong><span className={x.passed ? 'num up' : 'num down'}>{x.passed ? `Adopted, no. ${x.no}` : r.veto.length ? 'Vetoed' : 'Not adopted'}</span></div>
        <VoteBar yes={r.yes.length} no={r.no.length} abstain={r.abstain.length} />
        <div className="hub-muted">{formatShortGameDate(x.voteTurn)}, {x.council ? 'Security Council' : 'General Assembly'}, brought by {nameOf(state, x.proposerId)}; {r.needed} votes for were needed.{mine ? ` Our vote: ${VOTE[mine]}.` : ''}</div>
      </summary>
      <p className="hub-muted wo-note">{x.passed ? `${isBinding(x) ? 'Binding on all members.' : 'A recommendation, not binding.'} Result: ${x.effect}.` : `It failed: ${x.effect}.`}</p>
      {([['For', r.yes], ['Against', r.no], ['Abstained', r.abstain], ['Not present', r.absent], ['Used a veto', r.veto]] as const).filter(([, l]) => l.length).map(([t, l]) => <div key={t}><div className="hub-subtitle">{t} ({l.length})</div><Chips state={state} ids={l} max={200} /></div>)}
    </details>
  )
}
export function UnDraft({ state, x, order }: { state: WorldState; x: UnResolution; order: Order }) {
  const me = state.playerEntityId
  const c = countUp(state, x)
  const open = x.passed === null
  const sponsor = x.proposerId === me
  const changes = (x.amendments ?? []).filter((z) => z.accepted).map((z) => z.kind)
  const [who, setWho] = useState<string | null>(null)
  const voters = votersOf(state, x)
  const may = voters.includes(me)
  const list = x.council ? voters : []
  const pick = who && voters.includes(who) ? leaning(state, x, who) : null
  return (
    <Card id="draft" title={x.title} note={`${x.council ? 'Security Council' : 'General Assembly'}, brought by ${nameOf(state, x.proposerId)}. ${x.why}. ${isBinding(x) ? 'If adopted, it binds all members.' : 'If adopted, it is a recommendation.'} ${open ? 'Vote on' : 'Decided on'} ${formatGameDate(x.voteTurn)}.`}>
      <div className="hub-tiles">{tile('In favour', `${c.yes.length}`, `${c.needed} needed`)}{tile('Against', `${c.no.length}`, c.veto.length ? `veto: ${c.veto.map((v) => nameOf(state, v)).join(', ')}` : undefined)}{tile('Abstaining', `${c.abstain.length}`, c.absent.length ? `${c.absent.length} not present` : undefined)}{tile(open ? 'As things stand' : 'Result', (open ? c.passes : x.passed) ? (open ? 'Passes' : 'Adopted') : open ? 'Fails' : 'Not adopted')}</div>
      {!open && <p className="hub-muted">{x.passed ? `Result: ${x.effect}` : `It failed: ${x.effect}`}.</p>}
      {changes.length > 0 && <p className="hub-muted">Amended: {changes.map((k) => AMENDMENT[k].name.toLowerCase()).join(', ')}.</p>}
      {open && (may || sponsor) && <div className="hub-row"><span>Change the text:</span>{(['soften', 'strengthen', 'aid'] as const).filter((k) => !changes.includes(k)).map((k) => <button key={k} className="hub-btn" title={AMENDMENT[k].hint} onClick={() => order(k === 'aid' ? `amend UN draft ${x.id}: add aid` : `${k} UN draft ${x.id}`)}>{AMENDMENT[k].name}</button>)}<button className="hub-btn" onClick={() => order(`put UN draft ${x.id} to the vote`)}>Call the vote now</button></div>}
      {open && may && <div className="hub-row"><span>Our vote: {x.pledges[me] ?? 'not decided'}</span>{(['yes', 'no', 'abstain'] as const).map((v) => <button key={v} className="hub-btn" aria-pressed={x.pledges[me] === v} onClick={() => order(v === 'abstain' ? `abstain on UN draft ${x.id}` : `vote ${v} on UN draft ${x.id}`)}>{v[0].toUpperCase() + v.slice(1)}</button>)}</div>}
      {open && list.length > 0 && <table className="hub-table"><tbody>{list.filter((v) => v !== me).map((v) => { const l = leaning(state, x, v); return <tr key={v}><td>{nameOf(state, v)}</td><td>{l.vote}</td><td className="hub-muted">{l.why}</td><td><Lobby order={order} T={nameOf(state, v)} id={x.id} /></td></tr> })}</tbody></table>}
      {open && !x.council && <div className="hub-row"><CountryPicker state={state} value={who} onChange={setWho} allLabel="Win over a country" includeDead={false} />{who && pick && who !== me && <><span className="hub-muted">{pick.vote}: {pick.why}</span><Lobby order={order} T={nameOf(state, who)} id={x.id} /></>}</div>}
    </Card>
  )
}
const Lobby = ({ order, T, id }: { order: Order; T: string; id: string }) => <>{(['yes', 'no', 'abstain'] as const).map((v) => <button key={v} className="hub-btn" onClick={() => order(`ask ${T} to ${v === 'abstain' ? 'abstain' : `vote ${v}`} on UN draft ${id}`)}>Ask for {v}</button>)}</>

// -------------------------------------------------------------- calendar
export function CalendarTab({ state }: TabProps) {
  const [mine, setMine] = useState(false)
  const l = calendar(state).filter((x) => !mine || x.mine)
  const LABEL = { vote: 'UN vote', election: 'Election', summit: 'Conference', treaty: 'Treaty', deadline: 'Deadline', goal: 'National goal' }
  const month = (t: number) => formatGameDate(t).replace(/ \d+,/, '')
  const months = [...new Set(l.map((x) => month(x.turn)))]
  return (
    <div className="hub-sys">
      <div className="hub-filters"><label><input type="checkbox" checked={mine} onChange={(x) => setMine(x.target.checked)} /> Only what concerns us</label><span className="hub-muted">The next three years</span></div>
      {l.length === 0 && <section className="hub-card hub-muted">Nothing is planned.</section>}
      {months.slice(0, 40).map((m) => <section key={m} className="hub-card"><div className="hub-card-title">{m}</div>{l.filter((x) => month(x.turn) === m).map((x) => <div key={x.what + x.turn} className="wo-date"><span className="hub-muted">{formatShortGameDate(x.turn)}</span><span className="hub-muted">{LABEL[x.kind]}</span><span>{x.mine ? <strong>{x.what}</strong> : x.what}</span></div>)}</section>)}
    </div>
  )
}

// ------------------------------------------ parts shown on other pages
export function IntelligenceDesk({ state }: { state: WorldState }) {
  const d = intelligenceDesk(state)
  const list = (title: string, l: Finding[], none: string) => <Card title={title} id={`desk-${title.split(' ')[0].toLowerCase()}`}>{l.length === 0 && <span className="hub-muted">{none}</span>}{l.map((f) => <div key={f.title} className="wo-find"><Meter label={f.title} value={f.level} /><div className="hub-muted wo-note">{f.text} <em>{CONFIDENCE_LABEL[f.confidence]}</em></div></div>)}</Card>
  return <div className="hub-cols hub-cols-wide" data-card="desk">{list('Threats to us', d.threats, 'No country threatens us at the moment.')}{list('Military activity abroad', d.military, 'Nothing unusual.')}{list('Diplomatic developments', d.diplomacy, 'Nothing new.')}</div>
}
export function CoalitionCard({ state }: { state: WorldState }) {
  const order = useOrder()
  const t = talksOpen(state)
  if (!t) return null
  const e = state.entities[state.playerEntityId]
  const nm = (id: string) => e.parties.find((p) => p.id === id)?.name ?? id
  return (
    <Card title="Form a government" id="coalition" note={`${nm(t.leadId)} won the election without a majority. Choose partners by ${formatGameDate(t.dueTurn)}, or the first option takes office.`}>
      {t.options.map((o) => <div key={o.id} className="wo-option"><div><strong>{o.partners.length ? [t.leadId, ...o.partners].map(nm).join(' + ') : `${nm(t.leadId)} alone (minority)`}</strong> · {o.seats}% of the seats</div><ul className="wo-parts">{o.demands.map((d) => <li key={d.partyId}>{nm(d.partyId)} wants the post of {portfolioTitle(e.id, d.ministry)} and {POLICY[d.policy].name}: {POLICY[d.policy].does}</li>)}{!o.partners.length && <li>No concessions, but every law needs votes from other parties, and stability falls</li>}</ul><button className="hub-btn" onClick={() => order(o.id === 'M' ? 'form a minority government' : `form coalition ${o.id}`)}>Choose</button></div>)}
    </Card>
  )
}

/** Long-term oil and gas agreements (sim/energyDeals.ts). */
function EnergyCard({ state, id, own, order }: { state: WorldState; id: string; own: boolean; order: Order }) {
  const deals = activeEnergyDeals(state, id)
  const t = state.sim?.nations[id]?.trade
  const offers = own && t ? ENERGY_DEAL_GOODS.flatMap((g) => {
    const gi = GOOD_INDEX[g]
    if (t.cons[gi] - t.prod[gi] < 0.2) return []
    return Object.values(state.entities)
      .filter((x) => x.id !== id && !supplyRefusal(state, x.id, id, g))
      .sort((a, b) => { const sa = state.sim!.nations[a.id]?.trade; const sb = state.sim!.nations[b.id]?.trade; return (sb ? sb.prod[gi] - sb.cons[gi] : 0) - (sa ? sa.prod[gi] - sa.cons[gi] : 0) })
      .slice(0, 3).map((x) => ({ g, id: x.id }))
  }) : []
  return (
    <Card title="Energy supply agreements" id="energy-deals" note="Ten-year oil and gas contracts: the promised share arrives whatever world prices do. War, sanctions or a collapse in relations stop it at once.">
      {deals.length === 0 && <span className="hub-muted">None in force.</span>}
      {deals.map((d) => pair(`${d.good === 'gas' ? 'Gas' : 'Oil'}: ${nameOf(state, d.supplierId)} → ${nameOf(state, d.buyerId)}`, `${Math.round(d.share * 100)}% of imports · until ${formatShortGameDate(d.untilTurn)}`))}
      {offers.length > 0 && <><div className="hub-subtitle">Suppliers that would sign</div><div className="hub-row hub-actions">{offers.map((o) => <button key={o.g + o.id} className="hub-btn" onClick={() => order(`sign a ${o.g} supply agreement with ${nameOf(state, o.id)}`)}>{o.g === 'gas' ? 'Gas' : 'Oil'} from {nameOf(state, o.id)}</button>)}</div></>}
    </Card>
  )
}
