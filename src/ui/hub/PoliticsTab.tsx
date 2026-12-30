import { useState } from 'react'
import type { Bill, ElectionRecord, Person, WorldEntity, WorldState } from '@/domain/schemas'
import { useGameStore } from '@/state/gameStore'
import { leaning } from '@/simulation/sim/parties'
import { countVotes, publicVote } from '@/simulation/sim/laws'
import { ageOf, peopleOf, politicalSystem, leaderOffice } from '@/simulation/sim/people'
import { approvalFactors } from '@/simulation/sim/politics'
import { cabinetScore, MEASURES, RATING } from '@/simulation/sim/ministers'
import { OBJECTIVE_LABEL } from '@/simulation/sim/strategy'
import { formatGameDate, formatShortGameDate } from '@/simulation/gameDate'
import { CountryPicker } from './common'
import { CoalitionCard } from './OrderTabs'
import { SERIES_COLORS } from './format'

const SYSTEM_LABEL: Record<string, string> = {
  absolute_monarchy: 'Absolute monarchy',
  constitutional_monarchy: 'Constitutional monarchy',
  presidential: 'Presidential system',
  parliamentary: 'Parliamentary system',
  semi_presidential: 'Semi-presidential system',
  one_party: 'One-party / authoritarian state',
  junta: 'Military government',
  theocracy: 'Theocracy',
  papal: 'Elective absolute monarchy (Holy See)',
}

const FACTOR_LABEL: Record<string, string> = {
  economy: 'Economy',
  employment: 'Jobs',
  inflation: 'Prices',
  services: 'Public services',
  security: 'Security',
  corruption: 'Corruption',
  stability: 'Stability',
  decisions: 'Recent decisions',
  living: 'Living conditions',
}

const rating = (v: number) => (v >= 75 ? 'excellent' : v >= 60 ? 'good' : v >= 45 ? 'average' : 'poor')

/** Leaders, cabinet, parliament and public opinion of any country. */
export function PoliticsTab({ state, entityId, setEntityId }: { state: WorldState; entityId: string | null; setEntityId: (id: string | null) => void }) {
  const id = entityId ?? state.playerEntityId
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  const [open, setOpen] = useState<string | null>(null)
  if (!e || !n) return <div className="hub-empty">No political data for this country.</div>
  const pol = n.politics
  const people = peopleOf(state, id)
  const sys = politicalSystem(e)
  const office = leaderOffice(e)
  const hos = pol.hosId ? state.sim!.people[pol.hosId] : null
  const hog = pol.hogId ? state.sim!.people[pol.hogId] : null
  const heir = pol.heirId ? state.sim!.people[pol.heirId] : null
  const party = (pid: string | null) => e.parties.find((p) => p.id === pid)?.name ?? null
  const cabinet = people.filter((p) => p.role === 'minister').sort((a, b) => order(a) - order(b))
  const officials = people.filter((p) => p.role !== 'minister' && p.id !== hos?.id && p.id !== hog?.id && p.id !== heir?.id)
  const seats = Object.entries(pol.seats).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])
  // Five largest parties get a colour each (fixed order); the rest fold into "Other".
  const seatGroups = seats.slice(0, 5).map(([pid, v], i) => ({ id: pid, v, label: party(pid) ?? pid, color: SERIES_COLORS[i] }))
  const rest = seats.slice(5).reduce((acc, [, v]) => acc + v, 0)
  if (rest > 0) seatGroups.push({ id: 'other', v: Math.round(rest * 10) / 10, label: 'Other parties', color: 'var(--text-dim)' })
  // Before the first month-end the stored factors are empty: compute them live.
  const stored = Object.values(pol.factors).some((v) => v !== 0)
  const factors = Object.entries(stored ? pol.factors : approvalFactors(state, e, n)) as [string, number][]
  const maxAbs = Math.max(5, ...factors.map(([, v]) => Math.abs(v)))
  const history = (state.sim?.history ?? []).filter((h) => (h.category === 'leadership' || h.category === 'election' || h.category === 'scandal' || h.category === 'government') && h.entityIds.includes(id)).slice(-12).reverse()

  const leaderCard = (p: Person | null, label: string, holdsPower: boolean) =>
    p && (
      <div className={`hub-person-card${holdsPower ? ' leads' : ''}`} onClick={() => setOpen(open === p.id ? null : p.id)}>
        <div className="hub-muted">{label}{holdsPower ? ' · holds power' : ''}</div>
        <div className="hub-person-name">{p.name}</div>
        <div className="hub-muted">
          {p.title} · age {ageOf(p, state.turn)}
          {party(p.partyId) ? ` · ${party(p.partyId)}` : ''}
        </div>
        <div className="hub-muted">
          Competence {p.competence} ({rating(p.competence)}) · popularity {p.popularity} · {p.personality}
          {p.real ? ' · real officeholder' : ' · fictional'}
        </div>
        {open === p.id && <Career p={p} />}
      </div>
    )

  return (
    <div className="hub-sys">
      {id === state.playerEntityId && <CoalitionCard state={state} />}
      <div className="hub-row">
        <CountryPicker state={state} value={id} onChange={(x) => setEntityId(x)} includeDead={false} />
        <span className="hub-muted">{SYSTEM_LABEL[sys] ?? sys}</span>
      </div>

      <div className="hub-person-row">
        {leaderCard(hos, 'Head of state', office === 'hos')}
        {leaderCard(hog, 'Head of government', office === 'hog')}
        {leaderCard(heir, 'Heir to the throne', false)}
      </div>

      <div className="hub-cols hub-cols-wide">
        <section className="hub-card">
          <div className="hub-card-title">Approval of the government: {Math.round(pol.approval)}%</div>
          <div className="hub-bar">
            <div style={{ width: `${pol.approval}%` }} />
          </div>
          <div className="hub-subtitle">What drives it (approval points)</div>
          {factors.map(([k, v]) => (
            <div key={k} className="hub-factor">
              <span>{FACTOR_LABEL[k] ?? k}</span>
              <div className="hub-factor-track">
                <div className="hub-factor-mid" />
                <div className="hub-factor-bar" style={v >= 0 ? { left: '50%', width: `${(v / maxAbs) * 50}%` } : { right: '50%', width: `${(-v / maxAbs) * 50}%` }} />
              </div>
              <span className="num">{v > 0 ? '+' : ''}{v.toFixed(1)}</span>
            </div>
          ))}
          <div className="hub-tiles hub-tiles-tight">
            <div className="hub-tile"><div className="hub-tile-label">Corruption</div><div className="hub-tile-value">{Math.round(pol.corruption)}</div></div>
            <div className="hub-tile"><div className="hub-tile-label">Strikes</div><div className="hub-tile-value">{Math.round(pol.strikes)}</div></div>
            <div className="hub-tile"><div className="hub-tile-label">Stability</div><div className="hub-tile-value">{Math.round(e.government.stability)}</div></div>
            <div className="hub-tile"><div className="hub-tile-label">Unrest</div><div className="hub-tile-value">{Math.round(e.population.unrest)}</div></div>
          </div>
        </section>

        <section className="hub-card">
          <div className="hub-card-title">Parliament and elections</div>
          {seats.length > 0 ? (
            <>
              <div className="hub-seats" role="img" aria-label="Seats by party">
                {seatGroups.map((g) => (
                  <div key={g.id} style={{ width: `${g.v}%`, background: g.color }} title={`${g.label}: ${g.v}%`} />
                ))}
              </div>
              {seatGroups.map((g) => (
                <div key={g.id} className="hub-pair">
                  <span>
                    <span className="hub-swatch" style={{ background: g.color }} />
                    {g.label}
                    {pol.coalition.includes(g.id) ? ' · governs or supports the government' : ''}
                  </span>
                  <span>{e.parties.find((p) => p.id === g.id) ? `${leaning(e.parties.find((p) => p.id === g.id)!)} · ` : ''}{g.v}% of seats</span>
                </div>
              ))}
            </>
          ) : (
            <div className="hub-muted">{e.government.partyNote ?? 'No elected legislature with party seats.'}</div>
          )}
          {seats.length > 0 && <div className="hub-muted hub-hint">Left or right is an estimate, mostly from the party&apos;s name.</div>}
          <div className="hub-subtitle">Elections</div>
          <div className="hub-pair"><span>Next election</span><span>{e.government.electionDueTurn != null ? formatGameDate(e.government.electionDueTurn) : 'None scheduled'}</span></div>
          <div className="hub-pair"><span>Last election</span><span>{pol.lastElectionTurn != null ? formatGameDate(pol.lastElectionTurn) : 'Before the campaign'}</span></div>
          <div className="hub-pair"><span>Term limit</span><span>{pol.termLimitsAbolishedTurn != null ? `Abolished ${formatShortGameDate(pol.termLimitsAbolishedTurn)}` : pol.termLimit != null ? `${pol.termLimit} terms (${pol.termsServed} served)` : 'None'}</span></div>
        </section>
      </div>

      {pol.lastElection && <ElectionCard r={pol.lastElection} e={e} />}

      {(n.bills?.length ?? 0) > 0 && (
        <section className="hub-card">
          <div className="hub-card-title">Laws before parliament</div>
          {[...n.bills!].reverse().map((b) => <BillRow key={b.id} b={b} state={state} id={id} />)}
        </section>
      )}

      <section className="hub-card">
        <div className="hub-card-title">Cabinet{cabinetScore(state, id) != null ? <span className="mp-cab"> · performance {cabinetScore(state, id)} ({RATING(cabinetScore(state, id)!).toLowerCase()})</span> : null}</div>
        <p className="hub-muted wo-note">Each minister is judged every month on the figures of the post, such as inflation and debt for finance, or unrest and crime for the interior. Click a minister for the record.</p>
        <table className="hub-table">
          <thead>
            <tr>
              <th>Post</th>
              <th>Minister</th>
              <th className="num">Age</th>
              <th>Party</th>
              <th className="num">Competence</th>
              <th>Performance</th>
              <th className="num">Loyalty</th>
              <th className="num">Popularity</th>
              <th>In office since</th>
            </tr>
          </thead>
          <tbody>
            {cabinet.map((p) => [
              <tr key={p.id} className="hub-click" onClick={() => setOpen(open === p.id ? null : p.id)}>
                <td>{p.title}</td>
                <td>
                  {p.name}
                  {p.reputation.includes('Scandal-hit') ? ' · scandal' : ''}
                </td>
                <td className="num">{ageOf(p, state.turn)}</td>
                <td>{party(p.partyId) ?? '—'}</td>
                <td className="num">{p.competence} · {rating(p.competence)}</td>
                <td><Perf p={p} /></td>
                <td className="num">{p.loyalty}</td>
                <td className="num">{p.popularity}</td>
                <td>{formatShortGameDate(p.career[0]?.turn ?? 0)}</td>
              </tr>,
              open === p.id && (
                <tr key={`${p.id}-c`}>
                  <td colSpan={9}>
                    <Record p={p} />
                    <Career p={p} />
                  </td>
                </tr>
              ),
            ])}
          </tbody>
        </table>
        <div className="hub-muted hub-hint">Orders: “appoint a new finance minister”, “appoint Jane Porter as defence minister”, “fire the interior minister”, “reshuffle the cabinet”, “call a snap election”, “abolish term limits”.</div>
      </section>

      <section className="hub-card hub-strategy">
        <div className="hub-card-title">{id === state.playerEntityId ? 'National priorities (as your advisers see them)' : 'National objectives'}</div>
        {n.ai.objectives.length === 0 && <div className="hub-muted">Not assessed yet -- objectives are set after the first month.</div>}
        {n.ai.objectives.map((o) => (
          <div key={o.kind + (o.targetId ?? '')} className="hub-objective">
            <div className="hub-pair">
              <span>
                <strong>{OBJECTIVE_LABEL[o.kind][0].toUpperCase() + OBJECTIVE_LABEL[o.kind].slice(1)}</strong>
                {o.targetId ? ` -- ${state.entities[o.targetId]?.name ?? o.targetId}` : ''}
                <span className="hub-muted"> · {o.horizon === 'long' ? 'long term' : 'short term'}</span>
              </span>
              <span className="num">{Math.round(o.priority * 100)}%</span>
            </div>
            <div className="hub-bar"><div style={{ width: `${Math.round(o.priority * 100)}%` }} /></div>
            <div className="hub-muted">{o.reason}</div>
          </div>
        ))}
        {n.ai.objectives.length > 0 && <div className="hub-muted hub-hint">Risk appetite {Math.round(n.ai.riskTolerance * 100)}%. {id === state.playerEntityId ? 'These are what the same AI would pursue for your country; they do not act for you.' : 'They shape the country’s choices of war, alliances, trade, tariffs, reserves and ministers.'}</div>}
      </section>

      <div className="hub-cols hub-cols-wide">
        <section className="hub-card">
          <div className="hub-card-title">Other leading figures</div>
          {officials.map((p) => (
            <div key={p.id} className="hub-pair">
              <span>
                {p.title}: <strong>{p.name}</strong>
              </span>
              <span>age {ageOf(p, state.turn)} · competence {p.competence}</span>
            </div>
          ))}
        </section>
        <section className="hub-card">
          <div className="hub-card-title">Recent political history</div>
          {history.length === 0 && <div className="hub-muted">Nothing yet.</div>}
          {history.map((h) => (
            <div key={h.id} className="hub-pair">
              <span>{h.title}</span>
              <span>{formatShortGameDate(h.turn)}</span>
            </div>
          ))}
        </section>
      </div>
    </div>
  )
}

const BILL_STATUS = { pending: 'Vote pending', passed: 'Passed', rejected: 'Rejected', withdrawn: 'Withdrawn', decreed: 'Enacted by decree' }

function BillRow({ b, state, id }: { b: Bill; state: WorldState; id: string }) {
  const submit = useGameStore((s) => s.submitCommand)
  const close = useGameStore((s) => s.closeHub)
  const e = state.entities[id]
  const n = state.sim!.nations[id]
  const now = b.status === 'pending' ? (b.popular ? { votes: {}, forPct: publicVote(n, b) } : countVotes(e, n, b.lean, b.deals, b.id)) : null
  const votes = now?.votes ?? b.votes
  const pct = now?.forPct ?? b.forPct
  const order = (text: string) => { close(); void submit(text) }
  return (
    <div className="hub-objective hub-bill">
      <div className="hub-pair">
        <span><strong>{b.title}</strong></span>
        <span>{BILL_STATUS[b.status]}{b.status === 'pending' ? ` · ${formatShortGameDate(b.voteTurn)}` : ''}</span>
      </div>
      {pct != null && (
        <>
          <div className="hub-bar hub-bar-half" title="A majority needs more than half"><div style={{ width: `${pct}%` }} /></div>
          <div className="hub-muted">{b.status === 'pending' ? 'Expected' : 'Voted'} for: {pct}% of {b.popular ? 'voters' : 'seats'}. {Object.entries(votes).map(([pid, v]) => `${e.parties.find((p) => p.id === pid)?.name ?? pid} ${Math.round(v)} of ${Math.round(n.politics.seats[pid] ?? v)}`).slice(0, 5).join(', ')}</div>
        </>
      )}
      {b.outcome && <div className="hub-muted">{b.outcome}</div>}
      {b.status === 'pending' && id === state.playerEntityId && (
        <div className="hub-row">
          {!b.popular && <button className="hub-btn" onClick={() => order('negotiate with the opposition')}>Negotiate for votes</button>}
          {!b.popular && <button className="hub-btn" onClick={() => order('put the bill to a referendum')}>Ask the voters</button>}
          <button className="hub-btn" onClick={() => order('withdraw the bill')}>Withdraw</button>
          <button className="hub-btn" onClick={() => order('pass it by decree')}>Pass by decree</button>
        </div>
      )}
    </div>
  )
}

const PF_ORDER = ['finance', 'foreign', 'defense', 'interior', 'economy', 'health', 'education', 'energy', 'infrastructure', 'justice', 'science']
const order = (p: Person) => PF_ORDER.indexOf(p.portfolio ?? '')

/** A minister's performance: score, rating and trend. */
function Perf({ p }: { p: Person }) {
  const r = p.perf
  if (!r || !r.months) return <span className="hub-muted">first review after a month</span>
  const prev = r.past.at(-1)
  const trend = prev == null ? '' : r.score > prev + 3 ? ' ▲' : r.score < prev - 3 ? ' ▼' : ''
  const cls = Math.round(r.score) >= 62 ? 'mp-good' : Math.round(r.score) >= 45 ? 'mp-mixed' : 'mp-bad'
  return (
    <span className={`mp-perf ${cls}`} title={`Judged over ${r.months} month${r.months > 1 ? 's' : ''}`}>
      <span className="mp-bar" role="img" aria-label={`${Math.round(r.score)} of 100`}><span style={{ width: `${r.score}%` }} /></span>
      {Math.round(r.score)} · {RATING(r.score)}{trend}{r.failing >= 2 ? ' · calls to resign' : ''}
    </span>
  )
}

function Record({ p }: { p: Person }) {
  const r = p.perf
  if (!p.portfolio) return null
  return (
    <div className="mp-record">
      <div className="hub-muted">Judged on: {MEASURES[p.portfolio].map((m) => m.label).join(', ')}.</div>
      {r && r.log.length > 0 && (
        <ul className="mp-log">
          {[...r.log].reverse().map((x, i) => <li key={i} className={x.good ? 'mp-good' : 'mp-bad'}><span className="hub-muted">{formatShortGameDate(x.turn)}</span> {x.good ? '▲' : '▼'} {x.text}</li>)}
        </ul>
      )}
      {r && !r.log.length && <div className="hub-muted">No notable results yet.</div>}
    </div>
  )
}

function Career({ p }: { p: Person }) {
  return (
    <ul className="hub-career">
      {p.career.map((c, i) => (
        <li key={i}>
          <span className="hub-muted">{formatShortGameDate(c.turn)}</span> {c.text}
        </li>
      ))}
      {p.reputation.length > 0 && <li className="hub-muted">Known for: {p.reputation.join(', ')}</li>}
    </ul>
  )
}

/** The last election, broken down by who voted for whom. */
function ElectionCard({ r, e }: { r: ElectionRecord; e: WorldEntity }) {
  const name = (pid: string) => e.parties.find((p) => p.id === pid)?.name ?? pid
  const top = Object.entries(r.shares).sort((a, b) => b[1] - a[1]).slice(0, 5)
  const ids = top.map(([pid]) => pid)
  return (
    <section className="hub-card hub-election">
      <div className="hub-card-title">Election of {formatGameDate(r.turn)}{r.upset ? ' · an upset' : ''}</div>
      <div className="hub-muted">Turnout {r.turnoutPct}%. {r.reasons.join('. ')}.</div>
      <table className="hub-table">
        <thead><tr><th>Party</th><th>Votes</th><th>Final poll</th><th>Change</th><th>Seats</th></tr></thead>
        <tbody>{top.map(([pid, v]) => <tr key={pid}><td>{name(pid)}{pid === r.winnerId ? ' ★' : ''}</td><td>{v.toFixed(1)}%</td><td>{r.poll[pid] != null ? `${r.poll[pid].toFixed(1)}%` : '–'}</td><td>{r.swing[pid] != null ? `${r.swing[pid] >= 0 ? '+' : ''}${r.swing[pid].toFixed(1)}` : '–'}</td><td>{(r.seats[pid] ?? 0).toFixed(1)}%</td></tr>)}</tbody>
      </table>
      <div className="hub-subtitle">Who voted for whom</div>
      <div className="hub-table-wrap">
        <table className="hub-table">
          <thead><tr><th>Voters</th>{ids.map((pid) => <th key={pid} title={name(pid)}>{name(pid).replace(/^.*\(([^)]+)\)$/, '$1').slice(0, 18)}</th>)}</tr></thead>
          <tbody>{r.groups.map((g) => <tr key={g.id}><td>{g.label} <span className="hub-muted">({g.sharePct}%)</span></td>{ids.map((pid) => <td key={pid}>{(g.votes[pid] ?? 0).toFixed(0)}%</td>)}</tr>)}</tbody>
        </table>
      </div>
      <div className="hub-muted hub-hint">Worked out from where each party stands (an estimate) and who lives in the country: the groups add up to the national result.</div>
    </section>
  )
}
