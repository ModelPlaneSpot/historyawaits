import type { IntelConfidence, WorldState } from '@/domain/schemas'
import { formatGameDate } from '../../gameDate'
import { CONFERENCE_LABEL } from '../conferences'
import { confidenceOf } from '../intel'
import { areAllied, threatOf } from '../relations'
import { blocName, heatBetween, rivalriesOf } from './blocs'
import { nextNationalDay } from '../life/home'
import { living, nameOf, powerOf } from './base'
import { knownPacts, openUltimatums, PACT, demandText } from './pacts'
import { talksOpen } from './coalition'
import { openDrafts } from './un'
import { blockedNow, STRAITS } from './supply'

// -------------------------------------------------------------- calendar
export interface Entry { turn: number; what: string; kind: 'vote' | 'election' | 'summit' | 'treaty' | 'deadline' | 'goal'; ids: string[]; mine: boolean }
/** Everything with a date, soonest first. */
export function calendar(state: WorldState, ahead = 366): Entry[] {
  const sim = state.sim
  if (!sim) return []
  const me = state.playerEntityId
  const out: Entry[] = []
  const add = (turn: number, what: string, kind: Entry['kind'], ids: string[]) => { if (turn >= state.turn && turn <= state.turn + ahead) out.push({ turn, what, kind, ids: ids.filter((i) => state.entities[i]), mine: ids.includes(me) }) }
  for (const e of Object.values(state.entities)) {
    if (!living(state, e.id)) continue
    const due = e.government.electionDueTurn
    if (e.government.type === 'democracy' && due != null && (e.id === me || e.economy.gdpUsd > 4e11)) add(due, `Election in ${e.name}`, 'election', [e.id])
    const a = powerOf(state, e.id)?.ambition
    if (a && e.id === me) add(a.dueTurn, `Deadline of our national ambition: ${a.title}`, 'goal', [e.id])
  }
  for (const x of openDrafts(state)) add(x.voteTurn, `UN ${x.council ? 'Security Council' : 'General Assembly'} votes: ${x.title}`, 'vote', [x.proposerId, ...x.subjectIds])
  for (const c of Object.values(sim.conferences)) if (c.status === 'scheduled') add(c.sessionTurn, `${c.title || CONFERENCE_LABEL[c.kind]} in ${c.city}`, 'summit', [c.hostId, ...c.participantIds.filter((i) => i === me)])
  for (const v of sim.life?.visits ?? []) if (v.status === 'planned') add(v.turn, `State visit: ${nameOf(state, v.guestId)} to ${nameOf(state, v.hostId)}`, 'summit', [v.guestId, v.hostId])
  const feast = nextNationalDay(me, state.turn)
  if (feast) add(feast.turn, `Our national day: ${feast.day.name}`, 'goal', [me])
  for (const u of openUltimatums(state)) add(u.dueTurn, `Ultimatum of ${nameOf(state, u.fromId)} to ${nameOf(state, u.toId)} runs out`, 'deadline', [u.fromId, u.toId])
  for (const l of state.sim?.order?.limits ?? []) add(l.untilTurn, `Nuclear arms agreement between ${nameOf(state, l.aId)} and ${nameOf(state, l.bId)} ends`, 'treaty', [l.aId, l.bId])
  for (const w of Object.values(state.wars)) if (w.active && (w.ceasefireUntil ?? -1) > state.turn) add(w.ceasefireUntil!, `Ceasefire between ${nameOf(state, w.attackerIds[0])} and ${nameOf(state, w.defenderIds[0])} ends`, 'deadline', [...w.attackerIds, ...w.defenderIds])
  for (const t of state.sim?.order?.tenders ?? []) if (!t.winnerId && !t.why && t.buyerId !== me && t.bids[me]) add(t.dueTurn, `${nameOf(state, t.buyerId)} decides on our arms offer`, 'deadline', [t.buyerId, me])
  for (const o of sim.obligations ?? []) add(o.dueTurn, `${nameOf(state, o.allyId)} expects our help in its war`, 'deadline', [o.allyId, me])
  for (const p of sim.nations[me]?.plans ?? []) if (p.status === 'active') add(p.endTurn, 'Our national plan ends', 'goal', [me])
  const t = talksOpen(state)
  if (t) add(t.dueTurn, 'Coalition talks end', 'deadline', [me])
  return out.sort((a, b) => a.turn - b.turn || Number(b.mine) - Number(a.mine))
}

// ---------------------------------------------------- intelligence desk
export interface Finding { title: string; text: string; confidence: IntelConfidence; level: number; ids: string[] }
export interface Desk { threats: Finding[]; military: Finding[]; diplomacy: Finding[] }
/** What the player's analysts put on the desk each morning. Figures are
 *  only as exact as the agency's knowledge of the country allows. */
export function intelligenceDesk(state: WorldState): Desk {
  const me = state.playerEntityId
  const cov = state.sim?.nations[me]?.intel.coverage ?? {}
  const open = (id: string) => Math.max(areAllied(state, me, id) ? 70 : 20, cov[id] ?? 0)
  const conf = (id: string) => confidenceOf(open(id))
  const rough = (v: number, id: string) => { const c = open(id); return c >= 65 ? `${Math.round(v)}%` : c >= 40 ? `about ${Math.round(v / 10) * 10}%` : v > 65 ? 'high' : v > 45 ? 'moderate' : 'low' }
  const others = Object.values(state.entities).filter((e) => e.id !== me && living(state, e.id))
  const threats = others.map((e) => ({ e, t: threatOf(state, me, e.id) })).filter((x) => x.t.value >= 25).sort((a, b) => b.t.value - a.t.value).slice(0, 6)
    .map(({ e, t }) => ({ title: e.name, text: `${t.why.slice(0, 3).join('; ').replace(/^./, (c) => c.toUpperCase())}. Readiness of its forces: ${rough(e.military.ready?.overall ?? 65, e.id)}.`, confidence: conf(e.id), level: t.value, ids: [e.id] }))
  const military: Finding[] = []
  const care = (id: string) => (state.sim?.nations[me]?.trade.importPartners.includes(id) || areAllied(state, me, id) ? 15 : 0) + threatOf(state, me, id).value
  for (const e of others) {
    if (e.military.mobilizationLevel > 35) military.push({ title: `${e.name} is calling up troops`, text: `Mobilization: ${rough(e.military.mobilizationLevel, e.id)}.${rivalriesOf(state, e.id)[0] ? ` Its main rival is ${nameOf(state, rivalriesOf(state, e.id)[0].a === e.id ? rivalriesOf(state, e.id)[0].b : rivalriesOf(state, e.id)[0].a)}.` : ''}`, confidence: conf(e.id), level: Math.round(e.military.mobilizationLevel * 0.5 + care(e.id) * 0.5), ids: [e.id] })
    if ((e.military.alert ?? 0) > 0) military.push({ title: `${e.name} has raised its nuclear alert`, text: `Its nuclear forces are on ${e.military.alert === 1 ? 'raised' : 'high'} alert.`, confidence: conf(e.id), level: 70 + (e.military.alert ?? 0) * 10, ids: [e.id] })
    const b = state.sim?.nations[e.id]?.bonuses
    if (b?.nukeCost && (b.nukeProgress ?? 0) < 1 && open(e.id) >= 30) military.push({ title: `${e.name} is working on nuclear weapons`, text: `The programme is ${rough((b.nukeProgress ?? 0) * 100, e.id)} complete.`, confidence: conf(e.id), level: 75, ids: [e.id] })
  }
  for (const x of state.sim?.order?.rivalries ?? []) if (x.raceSince != null) military.push({ title: `Arms race: ${nameOf(state, x.a)} and ${nameOf(state, x.b)}`, text: `Since ${formatGameDate(x.raceSince)}. ${x.why}.`, confidence: 'confirmed', level: Math.round(x.heat * 0.8), ids: [x.a, x.b] })
  const diplomacy: Finding[] = []
  for (const p of knownPacts(state, me)) if (p.exposedTurn == null) diplomacy.push({ title: `${nameOf(state, p.aId)} and ${nameOf(state, p.bId)}: ${PACT[p.kind].name}`, text: `${PACT[p.kind].does} The public does not know.`, confidence: p.aId === me || p.bId === me ? 'confirmed' : 'credible', level: 60, ids: [p.aId, p.bId] })
  for (const u of openUltimatums(state)) diplomacy.push({ title: `Ultimatum: ${nameOf(state, u.fromId)} to ${nameOf(state, u.toId)}`, text: `It must ${demandText(state, u)} by ${formatGameDate(u.dueTurn)}.`, confidence: 'confirmed', level: 65, ids: [u.fromId, u.toId] })
  for (const e of others) { const pw = powerOf(state, e.id); if (pw && state.turn - pw.blocSince < 120 && pw.blocSince > 10 && e.economy.gdpUsd > 1e11) diplomacy.push({ title: pw.bloc ? `${e.name} has joined the ${blocName(state, pw.bloc)}` : `${e.name} has left its bloc`, text: `Since ${formatGameDate(pw.blocSince)}.`, confidence: 'confirmed', level: 35 + (heatBetween(state, me, pw.bloc ?? '') > 20 ? 20 : 0), ids: [e.id] }) }
  for (const s of STRAITS) { const b = blockedNow(state, s.id); if (b >= 15) diplomacy.push({ title: `Traffic held up: ${s.name}`, text: `${b}% of ships cannot pass: ${state.sim!.order!.straits[s.id].cause}.`, confidence: 'confirmed', level: 40 + b / 3, ids: [] }) }
  const top = (l: Finding[]) => l.sort((a, b) => b.level - a.level).slice(0, 8)
  return { threats, military: top(military), diplomacy: top(diplomacy) }
}
