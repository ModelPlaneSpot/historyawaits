import { useState } from 'react'
import type { PolicyGoal, RenewItem } from '@/domain/schemas'
import { formatShortGameDate } from '@/simulation/gameDate'
import {
  ALERT, alertCost, alertOf, armsExports, breaches, budgetRow, defenceRivals, fleetCost, fleetsOf, goalsOf, GOAL_TEXT, hasNavy, INVITE, itemName, mediationChance, MISSION, openInvites, openMediations, openRows, progress, recognizedBy, RENEW, renewalsOf,
  SEA, SEAS, shipsFree, trustBetween, trustIn, uniform, voteRecord,
} from '@/simulation/sim/affairs'
import { DOCTRINE, living, nameOf } from '@/simulation/sim/order'
import { Btn, Card, Chips, Empty, Meter, Table, VoteBar } from './cards'
import { CountryPicker } from './common'
import { fmtCount, fmtUsd } from './format'
import { LineChart } from './LineChart'
import { NO_DATA, pair, pct, signed, tile, useOrder, type TabProps } from './kit'

const place = (sea: string) => (SEA[sea]?.name ?? '').replace(/^the /, '').replace(/^./, (c) => c.toUpperCase())
const VOTE = { yes: 'For', no: 'Against', abstain: 'Abstained' } as const

// ------------------------------------------------------------ foreign affairs
export function AffairsTab({ state, entityId, setEntityId }: TabProps) {
  const order = useOrder()
  const [goals, setGoals] = useState<PolicyGoal[]>([])
  const [all, setAll] = useState(false)
  const a = state.sim?.affairs
  const me = state.playerEntityId
  const id = entityId ?? me
  const e = state.entities[id]
  if (!a || !e || !state.sim!.nations[id]) return NO_DATA
  const T = e.name
  const t = trustIn(state, id)
  const v = voteRecord(state, id)
  const policy = a.policies[id]
  const mine = goalsOf(state, id)
  const broken = breaches(state).filter((b) => b.by === me && b.against === id && !a.charges.some((c) => c.key === b.key))
  const disputed = Object.values(state.entities).filter((x) => x.kind === 'disputed_entity' && living(state, x.id))
  const charges = [...a.charges].reverse().filter((c) => id === me || c.byId === id || c.againstId === id)
  return (
    <div className="hub-sys">
      <div className="hub-row"><CountryPicker state={state} value={id} onChange={setEntityId} includeDead={false} /></div>
      {openMediations(state).map((m) => (
        <Card key={m.id} id="mediation-ask" title={`${nameOf(state, m.aId)} and ${nameOf(state, m.bId)} ask us to mediate`} note={`They are divided over ${m.why}. Answer until ${formatShortGameDate(m.dueTurn)}. Our chance of success is about ${Math.round(mediationChance(state, m) * 100)}%; it grows with our good name, an able foreign minister and good relations with both.`}>
          <div className="hub-row"><Btn label="Mediate" onClick={() => order(`accept the mediation request from ${nameOf(state, m.aId)}`)} /><Btn label="Decline" onClick={() => order(`decline the mediation request from ${nameOf(state, m.aId)}`)} /></div>
        </Card>
      ))}
      {openInvites(state).map((x) => (
        <Card key={x.id} id="invite-ask" title={`${nameOf(state, x.fromId)} invites us to a ${INVITE[x.kind]}`} note={`The subject is ${x.topic}. It takes place in ${state.entities[x.fromId].capital} on ${formatShortGameDate(x.heldTurn)}; answer until ${formatShortGameDate(x.dueTurn)}.`}>
          <div className="hub-row"><Btn label="Accept" onClick={() => order(`accept the invitation from ${nameOf(state, x.fromId)}`)} /><Btn label="Decline" onClick={() => order(`decline the invitation from ${nameOf(state, x.fromId)}`)} /></div>
        </Card>
      ))}
      <div className="hub-cols hub-cols-wide">
        <Card id="trust" title={`Diplomatic trust: ${T}`} note="How much a government's word is worth, from the promises and agreements it kept or broke. It counts in every negotiation.">
          <Meter label="Reliability" value={t.score} word={`${t.score} · ${t.word}`} />
          {id !== me && <><Meter label={`${T} trusts us`} value={trustBetween(state, id, me)} /><Meter label={`We trust ${T}`} value={trustBetween(state, me, id)} /></>}
          {t.kept.length > 0 && <><div className="hub-subtitle">Kept</div><ul className="wo-parts">{t.kept.map((x) => <li key={x}>{x}</li>)}</ul></>}
          {t.broken.length > 0 && <><div className="hub-subtitle">Broken</div><ul className="wo-parts">{t.broken.map((x) => <li key={x}>{x}</li>)}</ul></>}
          {!t.kept.length && !t.broken.length && <Empty text="No promise or treaty has been kept or broken yet." />}
          {id !== me && broken.map((b) => <div key={b.key} className="hub-row"><span>{b.what}</span><Btn label="Accuse in public" onClick={() => order(`accuse ${T} of breaking our treaty`)} /></div>)}
        </Card>
        <Card id="policy" title="Foreign policy priorities" note={policy ? `${policy.text} Published ${formatShortGameDate(policy.turn)}.` : `Nothing has been published. What the government seems to want: ${mine.map((g) => GOAL_TEXT[g].name).join(', ')}.`}>
          {id === me && <><div className="hub-row">{(Object.keys(GOAL_TEXT) as PolicyGoal[]).map((g) => <Btn key={g} label={GOAL_TEXT[g].name} on={goals.includes(g)} onClick={() => setGoals(goals.includes(g) ? goals.filter((x) => x !== g) : [...goals, g].slice(-3))} />)}</div>
            <div className="hub-row"><button className="hub-btn" disabled={!goals.length} onClick={() => order(`announce our foreign policy priorities: ${goals.map((g) => GOAL_TEXT[g].name).join(' and ')}`)}>Publish these priorities</button><span className="hub-muted">Choose up to three.</span></div></>}
        </Card>
      </div>
      <Card id="record" title={`Voting record: ${T}`} note="How it voted in the United Nations, at conferences and on new members of organizations.">
        {!v.list.length ? <Empty text="No votes on record yet." /> : <>
          <VoteBar yes={v.yes} no={v.no} abstain={v.abstain} />
          <div className="hub-cols hub-cols-wide"><div><div className="hub-subtitle">Votes most like it</div>{v.like.map((x) => pair(nameOf(state, x.id), `${x.pct}%`, `${x.n} votes in common`))}</div><div><div className="hub-subtitle">Votes least like it</div>{v.unlike.map((x) => pair(nameOf(state, x.id), `${x.pct}%`, `${x.n} votes in common`))}</div></div>
          <Table head={['Date', 'Vote', 'Where', T, 'Result']} rows={v.list.slice(0, all ? 200 : 10).map((x, i) => ({ key: `${x.turn}|${x.title}|${i}`, cells: [formatShortGameDate(x.turn), x.title, x.body, VOTE[x.vote], x.passed ? 'Adopted' : 'Rejected'] }))} />
          {v.list.length > 10 && !all && <Btn label={`Show all ${v.list.length}`} onClick={() => setAll(true)} />}
        </>}
      </Card>
      <div className="hub-cols hub-cols-wide">
        <Card id="rows" title="Disagreements among allies">
          {openRows(state).length === 0 && <Empty text="No open disagreements." />}
          {openRows(state).map((x) => <div key={x.id} className="hub-row"><span>{nameOf(state, x.aId)} and {nameOf(state, x.bId)}: {x.why}</span>{(x.aId === me || x.bId === me) && <Btn label="Settle it" onClick={() => order(`settle the dispute with ${nameOf(state, x.aId === me ? x.bId : x.aId)}`)} />}</div>)}
        </Card>
        <Card id="charges" title="Accusations of broken agreements">
          {!charges.length && <Empty text="None on record." />}
          {charges.slice(0, 8).map((c) => <p key={c.id} className="wo-note"><span className="hub-muted">{formatShortGameDate(c.turn)}</span> {nameOf(state, c.byId)} against {nameOf(state, c.againstId)}: {c.what}. <span className={c.proven ? 'num down' : 'hub-muted'}>{c.proven ? 'Justified' : 'No proof'}</span></p>)}
        </Card>
        <Card id="mediations" title="Mediation">
          {!a.mediations.length && <Empty text="Nobody has mediated yet." />}
          {[...a.mediations].reverse().slice(0, 8).map((m) => <p key={m.id} className="wo-note"><span className="hub-muted">{formatShortGameDate(m.turn)}</span> {nameOf(state, m.byId)} between {nameOf(state, m.aId)} and {nameOf(state, m.bId)}: {m.result ?? 'waiting for an answer'}</p>)}
        </Card>
        <Card id="invites" title="Summits and visits">
          {!a.invites.length && <Empty text="No invitations yet." />}
          {[...a.invites].reverse().slice(0, 8).map((x) => <p key={x.id} className="wo-note"><span className="hub-muted">{formatShortGameDate(x.heldTurn)}</span> {nameOf(state, x.fromId)}, {INVITE[x.kind]} on {x.topic}: {x.result ?? (x.status === 'open' ? 'waiting for our answer' : x.guestIds.includes(me) ? (x.status === 'accepted' ? 'we take part' : 'we do not take part') : `${x.guestIds.length} guests`)}</p>)}
        </Card>
      </div>
      <Card id="recognition" title="Who recognizes whom" note="Countries whose independence not everybody accepts.">
        {disputed.map((x) => { const l = recognizedBy(state, x.id); const we = l.includes(me); return <details key={x.id} className="vote-row"><summary><strong>{x.name}</strong> <span className="hub-muted">recognized by {l.length}{x.id === me ? '' : we ? ', also by us' : ', not by us'}</span></summary><Chips state={state} ids={l} max={200} />{x.id !== me && <div className="hub-row"><Btn label={we ? 'Withdraw recognition' : 'Recognize'} onClick={() => order(we ? `withdraw recognition of ${x.name}` : `recognize ${x.name}`)} /></div>}</details> })}
        {[...a.newRegimes].reverse().slice(0, 5).map((x) => <details key={`${x.countryId}${x.turn}`} className="vote-row"><summary><strong>New rulers of {nameOf(state, x.countryId)}</strong> <span className="hub-muted">since {formatShortGameDate(x.turn)}: {x.yes.length} governments work with them, {x.no.length} refuse</span></summary><div className="hub-subtitle">Work with them</div><Chips state={state} ids={x.yes} max={60} /><div className="hub-subtitle">Refuse</div><Chips state={state} ids={x.no} max={60} />{x.countryId !== me && <div className="hub-row"><Btn label="Recognize them" onClick={() => order(`recognize the new government of ${nameOf(state, x.countryId)}`)} /><Btn label="Refuse" onClick={() => order(`refuse to recognize the new government of ${nameOf(state, x.countryId)}`)} /></div>}</details>)}
      </Card>
    </div>
  )
}

// ------------------------------------------------------------- defence watch
export function WatchTab({ state, entityId, setEntityId }: TabProps) {
  const order = useOrder()
  const [picked, setPicked] = useState<string[] | null>(null)
  const [sea, setSea] = useState('red')
  const [ships, setShips] = useState(5)
  const a = state.sim?.affairs
  const me = state.playerEntityId
  const id = entityId ?? me
  const e = state.entities[id]
  if (!a || !e || !state.sim!.nations[id]) return NO_DATA
  const compare = (picked ?? [id, ...defenceRivals(state, id).slice(0, 2), ...(id === 'USA' ? [] : ['USA'])]).filter((x, i, l) => state.entities[x] && l.indexOf(x) === i).slice(0, 6)
  const rows = compare.map((x) => budgetRow(state, x))
  const alert = alertOf(state, id)
  const u = uniform(state, id)
  const exports = armsExports(state)
  const own = exports.find((x) => x.id === id)
  const sales = [...a.sales].reverse().filter((x) => x.sellerId === id || x.buyerId === id)
  const alerts = Object.entries(a.alerts).filter(([k, x]) => x.untilTurn > state.turn && living(state, k)).sort((p, q) => q[1].level - p[1].level)
  const free = shipsFree(state, id)
  return (
    <div className="hub-sys">
      <div className="hub-row"><CountryPicker state={state} value={id} onChange={setEntityId} includeDead={false} /></div>
      <div className="hub-tiles">{tile('Alert level', ALERT[alert?.level ?? 0], alert ? alert.why : 'no special reason')}{tile('Active soldiers', fmtCount(u.active), u.yearPct == null ? undefined : `${signed(u.yearPct)} in a year`)}{tile('Reserves', fmtCount(u.reserve))}{tile('Soldiers per 1,000 people', u.per1000.toFixed(1))}{tile('Doctrine', e.military.doctrine ? DOCTRINE[e.military.doctrine].name : 'None')}</div>
      <Card id="fleets" title="Fleets at sea" note="Shown on the world map. Friends nearby feel safer, rivals protest, and escorts help merchant ships through a blocked strait. Half of every navy stays at home.">
        {id === me && hasNavy(e) && <div className="hub-row">
          <label>Send <input className="hub-num" type="number" min={1} max={Math.max(1, free)} value={ships} onChange={(x) => setShips(Math.max(1, Number(x.target.value) || 1))} /> ships to <select value={sea} onChange={(x) => setSea(x.target.value)}>{SEAS.map((s) => <option key={s.id} value={s.id}>{place(s.id)}</option>)}</select></label>
          <button className="hub-btn" disabled={free < 1} onClick={() => order(`send ${ships} ships to ${SEA[sea].name}`)}>Send</button><button className="hub-btn" disabled={free < 1} onClick={() => order(`send ${ships} ships to protect merchant ships to ${SEA[sea].name}`)}>Send as escort</button><span className="hub-muted">{free} free, {fmtUsd(fleetCost(1))} each a month</span>
        </div>}
        {id === me && fleetsOf(state, me).length > 0 && <Btn label="Bring all ships home" onClick={() => order('bring the fleet home')} />}
        {!a.fleets.length ? <Empty text="No fleet is far from home." /> : <Table me={undefined} head={['Navy', 'Where', 'Ships', 'Task', 'Until']} num={[2]} rows={[...a.fleets].sort((p, q) => Number(q.ownerId === id) - Number(p.ownerId === id) || q.ships - p.ships).slice(0, 40).map((f) => ({ key: f.id, mine: f.ownerId === me, cells: [nameOf(state, f.ownerId), place(f.seaId), f.ships, MISSION[f.mission], f.untilTurn == null ? 'open' : formatShortGameDate(f.untilTurn)] }))} />}
      </Card>
      <Card id="budgets" title="Defence budgets compared">
        <div className="hub-row">{compare.map((x) => <button key={x} className="hub-chip" title={`Remove ${nameOf(state, x)}`} onClick={() => setPicked(compare.filter((y) => y !== x))}><span className={`fi fi-${state.entities[x].flagCode}`} /> {nameOf(state, x)} ✕</button>)}{compare.length < 6 && <CountryPicker state={state} value={null} onChange={(x) => x && setPicked([...compare, x])} allLabel="Add a country" includeDead={false} />}</div>
        <Table me={me} head={['Country', 'Budget', 'Share of GDP', 'Per person', 'Per soldier']} num={[1, 2, 3, 4]} rows={rows.map((r) => ({ key: r.id, cells: [nameOf(state, r.id), fmtUsd(r.usd), pct(r.pct), fmtUsd(r.perHead), fmtUsd(r.perSoldier)] }))} />
        {rows.length > 0 && rows[0].history.length > 1 && <LineChart title="Defence spending a year" series={rows.map((r) => ({ id: r.id, label: nameOf(state, r.id), points: r.history }))} formatX={formatShortGameDate} formatY={fmtUsd} />}
      </Card>
      <div className="hub-cols hub-cols-wide">
        <Card id="renewals" title={`Renewed equipment: ${e.name}`} note="Old equipment is brought up to date over years. Some programmes finish late and cost more.">
          {renewalsOf(state, id).length === 0 && <Empty text="No programme yet." />}
          {[...renewalsOf(state, id)].reverse().slice(0, 8).map((x) => <Meter key={x.id} label={`${Math.round(x.share * 100)}% of ${RENEW[x.item].name}`} value={progress(x, state.turn) * 100} word={x.done ? 'done' : `${formatShortGameDate(x.dueTurn)}${x.delays ? ', late' : ''}`} hint={`${fmtUsd(x.paidUsd)} of ${fmtUsd(x.costUsd)} paid`} />)}
          {id === me && <div className="hub-row">{(Object.keys(RENEW) as RenewItem[]).map((i) => <Btn key={i} label={`Renew ${RENEW[i].name}`} onClick={() => order(`modernize 25% of our ${RENEW[i].name}`)} />)}</div>}
        </Card>
        <Card id="alerts" title="Forces on alert">
          {!alerts.length && <Empty text="No country has raised its alert level." />}
          {alerts.slice(0, 14).map(([k, x]) => pair(`${nameOf(state, k)}: ${x.why}`, ALERT[x.level], `until ${formatShortGameDate(x.untilTurn)}, costs ${fmtUsd(alertCost(state.entities[k], x.level))} a month`))}
          {id === me && <div className="hub-row"><Btn label="High alert" onClick={() => order('put the army on high alert')} /><Btn label="Back to normal" onClick={() => order('lower the alert level')} /></div>}
        </Card>
        <Card id="exports" title="Arms exports" note="Estimated from the weapons every army buys abroad in a year.">
          <Table me={id} head={['Seller', 'A year', 'Share', 'Main buyers']} num={[1, 2]} rows={[...exports.slice(0, 10), ...(own && exports.indexOf(own) >= 10 ? [own] : [])].map((x) => ({ key: x.id, cells: [nameOf(state, x.id), fmtUsd(x.usd), pct(x.share * 100, 0), x.buyers.slice(0, 3).map((b) => nameOf(state, b[0])).join(', ')] }))} />
          {sales.length > 0 && <><div className="hub-subtitle">Contracts of {e.name}</div>{sales.slice(0, 8).map((x, i) => <div key={i} className="hub-pair"><span>{formatShortGameDate(x.turn)}: {x.n.toLocaleString('en-US')} {itemName(x.item)}, {nameOf(state, x.sellerId)} to {nameOf(state, x.buyerId)}</span><span>{fmtUsd(x.usd)}</span></div>)}</>}
        </Card>
        <Card id="doctrines" title="New military doctrines">
          {!a.doctrineLog.length && <Empty text="No army has changed its doctrine yet." />}
          {[...a.doctrineLog].reverse().slice(0, 10).map((x) => pair(`${formatShortGameDate(x.turn)}: ${nameOf(state, x.countryId)}`, DOCTRINE[x.to as keyof typeof DOCTRINE]?.name ?? x.to, `before: ${DOCTRINE[x.from as keyof typeof DOCTRINE]?.name ?? x.from}`))}
        </Card>
      </div>
    </div>
  )
}
