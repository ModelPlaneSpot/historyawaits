import type { Invitation, Mediation, PolicyGoal, UnResolution, UnVote, WorldEntity, WorldState } from '@/domain/schemas'
import { adjustOpinion } from '../../modules/diplomacy'
import { formatGameDate } from '../../gameDate'
import { clamp, hash01, round } from '../ids'
import { opinionOf } from '../negotiation'
import { minister } from '../people'
import { areAllied, changeConduct, conductOf, nearness, treatiesBetween, TREATY_NAME } from '../relations'
import { forcesOf } from '../../modules/military'
import { rivalryOf } from '../order/blocs'
import { neededFor } from '../order/un'
import { listed, living, nameOf, op } from '../order/base'
import { add, foes, headline, pickOne, recently, someone, weighted, type Day } from '../diary/base'
import { GOAL_TEXT, RECOGNIZERS } from './data'
import { affairsOf, newId, put } from './store'

/** Items 1-8: trust, declared priorities, mediation, votes, quarrels among
 *  allies, broken agreements, invitations and recognition. */
export const byGdp = (l: WorldEntity[]): WorldEntity[] => [...l].sort((a, b) => b.economy.gdpUsd - a.economy.gdpUsd)
const some = (state: WorldState, l: string[], n = 4): string => listed([...l.slice(0, n).map((x) => nameOf(state, x)), ...(l.length > n ? [`${l.length - n} more`] : [])])

// ------------------------------------------------------------- 1 trust
export interface Trust { score: number; word: string; kept: string[]; broken: string[] }
export const trustWord = (v: number): string => (v >= 82 ? 'Very reliable' : v >= 66 ? 'Reliable' : v >= 48 ? 'Doubtful' : v >= 30 ? 'Unreliable' : 'Not trusted')
/** How far a government's word counts, and what that rests on. */
export function trustIn(state: WorldState, id: string): Trust {
  const score = Math.round(conductOf(state, id).credibility)
  const kept = new Set<string>()
  const broken = new Set<string>()
  for (const m of state.sim?.memories ?? []) if (m.aboutId === id) { if (m.kind === 'promise' || m.kind === 'support') kept.add(m.text); else if (m.kind === 'broken_promise' || m.kind === 'broken_treaty') broken.add(m.text) }
  for (const t of Object.values(state.treaties)) if (t.brokenById === id) broken.add(`Broke the ${TREATY_NAME[t.type]} with ${nameOf(state, t.memberIds.find((x) => x !== id))}`)
  for (const p of state.sim?.affairs?.pledges ?? []) if (p.countryId === id) { if (p.status === 'kept') kept.add('Kept a promise to its own voters'); else if (p.status === 'broken') broken.add('Broke a promise to its own voters') }
  for (const c of state.sim?.affairs?.charges ?? []) if (c.againstId === id && c.proven) broken.add(`${nameOf(state, c.byId)}: ${c.what}`)
  return { score, word: trustWord(score), kept: [...kept].slice(-6), broken: [...broken].slice(-6) }
}
/** How far one government trusts another: its record and past dealings. */
export const trustBetween = (state: WorldState, a: string, b: string): number => Math.round(clamp(conductOf(state, b).credibility * 0.7 + 15 + opinionOf(state, a, b) * 0.3 + (areAllied(state, a, b) ? 8 : 0) - (treatiesBetween(state, a, b).length ? 0 : 3), 0, 100))
export function trustNews(r: Day): void {
  const seen = affairsOf(r.state).trust
  for (const e of r.alive) {
    const now = conductOf(r.state, e.id).credibility
    const was = (seen[e.id] ??= now)
    if (Math.abs(now - was) < 10) continue
    seen[e.id] = now
    if (e.economy.gdpUsd < 5e10 && !e.isPlayerControlled) continue
    const t = trustIn(r.state, e.id)
    const down = now < was
    add(r, 'trust', [e.id], down ? `Governments Trust ${e.name} Less` : `${e.name} Regains Trust`, `Its reliability is now ${Math.round(now)} out of 100, after ${Math.round(was)}.${down && t.broken.length ? ` Remembered: ${t.broken[t.broken.length - 1]}.` : ''} ${down ? 'Its promises will be worth less in talks.' : 'Its promises count for more again.'}`, down ? 2.5 : 1.5)
  }
}

// ---------------------------------------------------- 2 declared priorities
const FROM_AIM: Record<string, PolicyGoal> = { grow_economy: 'trade', industrialize: 'trade', expand_trade: 'trade', reduce_debt: 'trade', modernize_military: 'strength', secure_border: 'strength', counter_rival: 'strength', reclaim_territory: 'strength', regional_hegemony: 'region', join_bloc: 'alliances', energy_security: 'energy', tech_leadership: 'trade', space_prestige: 'trade', stabilize_home: 'peace', rebuild: 'peace' }
export function goalsOf(state: WorldState, id: string): PolicyGoal[] {
  const e = state.entities[id]
  const l = (state.sim!.nations[id]?.ai.objectives ?? []).map((o) => FROM_AIM[o.kind]).filter(Boolean)
  if (e.allianceIds.length) l.push('alliances')
  if (e.government.type === 'democracy' && e.economy.gdpPerCapitaUsd > 25000) l.push(hash01(`${id}|goal`) < 0.5 ? 'rights' : 'climate')
  else l.push(e.economy.gdpPerCapitaUsd > 25000 ? 'region' : 'peace')
  return [...new Set(l)].slice(0, 3)
}
/** Publishing priorities pleases those who share them. */
export function declarePolicy(state: WorldState, id: string, goals: PolicyGoal[], turn: number): string {
  const e = state.entities[id]
  const text = `The priorities are ${listed(goals.map((g) => GOAL_TEXT[g].name))}.`
  affairsOf(state).policies[id] = { turn, goals, text }
  const n = state.sim!.nations[id]
  for (const g of goals) {
    if (g === 'trade') for (const p of n?.trade.exportPartners.slice(0, 4) ?? []) if (living(state, p)) adjustOpinion(state, p, id, 1.5)
    if (g === 'alliances') for (const x of Object.values(state.entities)) if (x.id !== id && areAllied(state, id, x.id)) adjustOpinion(state, x.id, id, 1)
    if (g === 'peace') changeConduct(state, id, { prestige: 1, aggression: -1 })
    if (g === 'rights') for (const x of byGdp(Object.values(state.entities)).slice(0, 30)) if (x.id !== id) adjustOpinion(state, x.id, id, x.government.type === 'democracy' ? 1 : -1)
    if (g === 'climate' || g === 'development') changeConduct(state, id, { prestige: 1 })
    if (g === 'strength') { e.military.morale = clamp(e.military.morale + 1, 0, 100); for (const x of state.sim?.order?.rivalries ?? []) if (x.a === id || x.b === id) adjustOpinion(state, x.a === id ? x.b : x.a, id, -1.5) }
    if (g === 'region') for (const x of Object.values(state.entities)) if (x.id !== id && living(state, x.id) && nearness(e, x) === 1) adjustOpinion(state, x.id, id, opinionOf(state, x.id, id) > 0 ? 1 : -1)
  }
  return text
}
export function policyChanges(r: Day): void {
  const p = affairsOf(r.state).policies
  const first = !Object.keys(p).length
  for (const e of byGdp(r.alive).slice(0, 40)) {
    if (e.isPlayerControlled) continue
    const goals = goalsOf(r.state, e.id)
    const was = p[e.id]
    if (first || !was) { p[e.id] = { turn: r.turn, goals, text: `The priorities are ${listed(goals.map((g) => GOAL_TEXT[g].name))}.` }; continue }
    const fresh = goals.filter((g) => !was.goals.includes(g))
    if (!fresh.length || r.turn - was.turn < 180 || r.rng() > 0.35) continue
    const text = declarePolicy(r.state, e.id, goals, r.turn)
    const gone = was.goals.filter((g) => !goals.includes(g))
    add(r, 'foreign_policy', [e.id], `${e.name} Publishes New Foreign Policy Priorities`, `${text} New is ${listed(fresh.map((g) => GOAL_TEXT[g].name))}${gone.length ? `; ${listed(gone.map((g) => GOAL_TEXT[g].name))} moves into the background` : ''}.`, 2)
    return
  }
}

// -------------------------------------------------------------- 3 mediation
export const openMediations = (state: WorldState): Mediation[] => (state.sim?.affairs?.mediations ?? []).filter((m) => m.status === 'open' && m.byId === state.playerEntityId)
export function mediationChance(state: WorldState, m: Pick<Mediation, 'aId' | 'bId' | 'byId'>): number {
  const c = conductOf(state, m.byId)
  const skill = minister(state, m.byId, 'foreign')?.competence ?? 55
  const war = foes(state, m.aId, m.bId)
  return round(clamp(0.3 + (c.credibility - 60) * 0.006 + (c.prestige - 50) * 0.004 + (skill - 55) * 0.005 + (opinionOf(state, m.aId, m.byId) + opinionOf(state, m.bId, m.byId)) * 0.0015 - (war ? 0.15 : 0), 0.05, 0.9), 2)
}
/** The mediator brings both sides together, or fails to. */
export function mediate(state: WorldState, m: Mediation, luck: number, turn: number): string {
  const ok = luck < mediationChance(state, m)
  const [a, b, by] = [nameOf(state, m.aId), nameOf(state, m.bId), nameOf(state, m.byId)]
  m.status = ok ? 'success' : 'failed'
  if (!ok) {
    for (const x of [m.aId, m.bId]) adjustOpinion(state, x, m.byId, 1)
    return (m.result = `${a} and ${b} listened to ${by}, but neither side gave way.`)
  }
  adjustOpinion(state, m.aId, m.bId, 10)
  adjustOpinion(state, m.bId, m.aId, 10)
  for (const x of [m.aId, m.bId]) adjustOpinion(state, x, m.byId, 6)
  const rv = rivalryOf(state, m.aId, m.bId)
  if (rv) rv.heat = round(Math.max(0, rv.heat - 15), 1)
  changeConduct(state, m.byId, { prestige: 3, credibility: 1 })
  const w = Object.values(state.wars).find((x) => x.active && [...x.attackerIds, ...x.defenderIds].includes(m.aId) && [...x.attackerIds, ...x.defenderIds].includes(m.bId))
  if (w) { w.ceasefireUntil = Math.max(w.ceasefireUntil ?? 0, turn + 40); w.offensive = null }
  return (m.result = w ? `Both agreed to a ceasefire until ${formatGameDate(turn + 40)}, arranged by ${by}.` : `With the help of ${by}, ${a} and ${b} agreed on steps to calm their dispute.`)
}
export function mediations(r: Day): void {
  const a = affairsOf(r.state)
  for (const m of a.mediations) if (m.status === 'open' && (m.dueTurn <= r.turn || !living(r.state, m.aId) || !living(r.state, m.bId))) { m.status = 'declined'; m.result = 'The offer was left unanswered.' }
  if (r.rng() > 0.45) return
  const me = r.state.playerEntityId
  const pairs = [
    ...r.order.rivalries.filter((x) => x.heat > 25).map((x) => ({ a: x.a, b: x.b, why: x.why, w: x.heat / 50 })),
    ...Object.values(r.state.wars).filter((w) => w.active && !w.isCivilWar && Math.abs(w.warScore) < 45 && r.turn - w.startTurn > 30).map((w) => ({ a: w.attackerIds[0], b: w.defenderIds[0], why: 'the war between them', w: 1.4 })),
  ].filter((x) => x.a !== me && x.b !== me && living(r.state, x.a) && living(r.state, x.b) && !a.mediations.some((m) => r.turn - m.turn < 240 && [m.aId, m.bId].includes(x.a) && [m.aId, m.bId].includes(x.b)))
  const x = weighted(r, pairs, (p) => p.w)
  if (!x) return
  const fits = (id: string) => id !== x.a && id !== x.b && living(r.state, id) && op(r, x.a, id) > -15 && op(r, x.b, id) > -15 && !areAllied(r.state, id, x.a) && !areAllied(r.state, id, x.b) && !foes(r.state, id, x.a) && !foes(r.state, id, x.b)
  const mine = fits(me) && !openMediations(r.state).length && conductOf(r.state, me).credibility > 45 && r.rng() < 0.55
  const by = mine ? me : weighted(r, r.alive.filter((e) => !e.isPlayerControlled && fits(e.id)), (e) => (e.economy.gdpUsd > 1e11 ? 3 : 1) * (conductOf(r.state, e.id).prestige / 50) ** 3 * Math.log10(e.economy.gdpUsd / 1e9 + 2) * (e.stance === 'neutral' ? 2 : 1))?.id
  if (!by) return
  const m: Mediation = put(a.mediations, { id: newId(r.state, 'MED'), turn: r.turn, aId: x.a, bId: x.b, byId: by, why: x.why, dueTurn: r.turn + 25, status: 'open', result: null }, 60)
  const [A, B] = [nameOf(r.state, x.a), nameOf(r.state, x.b)]
  if (by === me) return add(r, 'mediation', [me, x.a, x.b], `${A} and ${B} Ask Us to Mediate`, `Both governments trust us enough to ask for help. They are divided over ${x.why}. You can answer until ${formatGameDate(m.dueTurn)} on the Foreign Affairs page; our chance is about ${Math.round(mediationChance(r.state, m) * 100)}%.`, 4)
  const text = mediate(r.state, m, r.rng(), r.turn)
  add(r, 'mediation', [by, x.a, x.b], m.status === 'success' ? `${nameOf(r.state, by)} Brings ${A} and ${B} Together` : `Mediation Between ${A} and ${B} Fails`, text, 2.5)
}

// ------------------------------------------------------------------ 4 votes
export interface Report { yes: string[]; no: string[]; abstain: string[]; absent: string[]; veto: string[]; needed: number; total: number; passed: boolean }
/** Who voted how on a decided resolution. */
export function unReport(state: WorldState, x: UnResolution): Report {
  const of = (v: UnVote) => byGdp(Object.keys(x.votes).filter((k) => x.votes[k] === v && state.entities[k]).map((k) => state.entities[k])).map((e) => e.id)
  const [yes, no, abstain] = [of('yes'), of('no'), of('abstain')]
  const cast = yes.length + no.length
  const needed = neededFor(x, cast)
  return { yes, no, abstain, absent: (x.absent ?? []).filter((k) => state.entities[k]), veto: x.vetoedBy, needed, total: Object.keys(x.votes).length, passed: !!x.passed }
}
export const lastVotes = (state: WorldState): UnResolution[] => (state.sim?.order?.un.resolutions ?? []).filter((x) => x.passed !== null).sort((a, b) => b.voteTurn - a.voteTurn || b.id.localeCompare(a.id, undefined, { numeric: true }))
export interface Ballot { turn: number; body: string; title: string; vote: UnVote; passed: boolean; votes: Record<string, UnVote> }
/** Every vote on record: the UN, conferences, and new members. */
export function ballots(state: WorldState): Omit<Ballot, 'vote'>[] {
  const sim = state.sim!
  return [
    ...lastVotes(state).map((x) => ({ turn: x.voteTurn, body: x.council ? 'UN Security Council' : 'UN General Assembly', title: x.title, passed: !!x.passed, votes: x.votes })),
    ...Object.values(sim.conferences).flatMap((c) => c.resolutions.filter((x) => x.passed !== null).map((x) => ({ turn: c.sessionTurn, body: c.title, title: x.text, passed: !!x.passed, votes: x.votes }))),
    ...(sim.affairs?.ballots ?? []).map((b) => ({ turn: b.turn, body: sim.orgs[b.orgId]?.name ?? 'Organization', title: `Admission of ${nameOf(state, b.aboutId)}`, passed: b.passed, votes: b.votes })),
  ].sort((a, b) => b.turn - a.turn)
}
export interface VoteRecord { list: Ballot[]; yes: number; no: number; abstain: number; won: number; like: { id: string; pct: number; n: number }[]; unlike: { id: string; pct: number; n: number }[] }
export function voteRecord(state: WorldState, id: string): VoteRecord {
  const list = ballots(state).filter((x) => x.votes[id]).map((x) => ({ ...x, vote: x.votes[id] }))
  const n = (v: UnVote) => list.filter((x) => x.vote === v).length
  const same = new Map<string, [number, number]>()
  for (const x of list) for (const [k, v] of Object.entries(x.votes)) if (k !== id && living(state, k)) { const s = same.get(k) ?? [0, 0]; same.set(k, [s[0] + (v === x.vote ? 1 : 0), s[1] + 1]) }
  const l = [...same].filter(([, s]) => s[1] >= Math.min(3, list.length)).map(([k, s]) => ({ id: k, pct: Math.round((s[0] / s[1]) * 100), n: s[1] })).sort((a, b) => b.pct - a.pct || state.entities[b.id].economy.gdpUsd - state.entities[a.id].economy.gdpUsd)
  return { list, yes: n('yes'), no: n('no'), abstain: n('abstain'), won: list.filter((x) => (x.vote === 'yes') === x.passed && x.vote !== 'abstain').length, like: l.slice(0, 5), unlike: [...l].reverse().slice(0, 5) }
}

// ------------------------------------------------------ 5 quarrels in alliances
export const openRows = (state: WorldState, id?: string) => (state.sim?.affairs?.rows ?? []).filter((x) => !x.settled && x.untilTurn > state.turn && (!id || x.aId === id || x.bId === id))
export function allianceRows(r: Day): void {
  const a = affairsOf(r.state)
  for (const x of a.rows) if (!x.settled && x.untilTurn > r.turn) for (const [p, q] of [[x.aId, x.bId], [x.bId, x.aId]]) if (living(r.state, p) && living(r.state, q)) adjustOpinion(r.state, p, q, -0.4)
  if (r.rng() > 0.4) return
  const l: { t: string; a: string; b: string; why: string; w: number }[] = []
  for (const t of Object.values(r.state.treaties)) {
    if (!t.active || t.type !== 'defense_pact') continue
    const m = byGdp(t.memberIds.filter((x) => living(r.state, x)).map((x) => r.state.entities[x])).slice(0, 14)
    for (const x of m) for (const y of m) {
      if (x.id >= y.id || a.rows.some((z) => r.turn - z.turn < 300 && [z.aId, z.bId].includes(x.id) && [z.aId, z.bId].includes(y.id))) continue
      const un = lastVotes(r.state).find((v) => r.turn - v.voteTurn < 60 && v.votes[x.id] && v.votes[y.id] && v.votes[x.id] !== v.votes[y.id] && v.votes[x.id] !== 'abstain' && v.votes[y.id] !== 'abstain')
      const [px, py] = [x.economy.militarySpendingPctOfGdp, y.economy.militarySpendingPctOfGdp]
      const o = op(r, x.id, y.id) + op(r, y.id, x.id)
      const row = (why: string, w: number) => l.push({ t: t.id, a: x.id, b: y.id, why, w: w * clamp(1.3 - o / 160, 0.1, 2) })
      if (un) row(`the UN vote on “${un.title}”`, 2)
      if (Math.max(px, py) > 2.8 && Math.min(px, py) < 1.6) row(`the share of the common defence: ${px > py ? x.name : y.name} spends ${Math.max(px, py).toFixed(1)}% of its GDP, ${px > py ? y.name : x.name} only ${Math.min(px, py).toFixed(1)}%`, 1)
      if (o < 10) row('old disputes between the two', 1.5)
      const w = Object.values(r.state.wars).find((z) => z.active && ((op(r, x.id, z.attackerIds[0]) > 20 && op(r, y.id, z.attackerIds[0]) < -20) || (op(r, y.id, z.attackerIds[0]) > 20 && op(r, x.id, z.attackerIds[0]) < -20)))
      if (w) row(`how to deal with ${nameOf(r.state, w.attackerIds[0])}`, 1.6)
    }
  }
  const x = weighted(r, l, (z) => z.w)
  if (!x) return
  put(a.rows, { id: newId(r.state, 'ROW'), turn: r.turn, treatyId: x.t, aId: x.a, bId: x.b, why: x.why, untilTurn: r.turn + 60 + Math.floor(r.rng() * 60), settled: false }, 60)
  adjustOpinion(r.state, x.a, x.b, -2)
  adjustOpinion(r.state, x.b, x.a, -2)
  add(r, 'alliance_row', [x.a, x.b], `Allies ${nameOf(r.state, x.a)} and ${nameOf(r.state, x.b)} at Odds`, `They disagree about ${x.why}. The alliance holds, but relations suffer until the matter is settled.`, 2)
}

// ------------------------------------------------------- 6 broken agreements
export interface Breach { key: string; by: string; against: string; what: string }
/** Agreements that are really being broken, seen from the injured side. */
export function breaches(state: WorldState): Breach[] {
  const l: Breach[] = []
  const live = (x: string) => living(state, x)
  for (const t of Object.values(state.treaties)) {
    if (t.brokenById && t.endTurn != null && state.turn - t.endTurn < 120) for (const m of t.memberIds) if (m !== t.brokenById && live(m) && live(t.brokenById)) l.push({ key: `${t.id}|end|${m}`, by: m, against: t.brokenById, what: `it broke the ${TREATY_NAME[t.type]}` })
    if (!t.active) continue
    for (const x of t.terms ?? []) if (x.kind === 'arms_limit' && live(x.countryId) && state.entities[x.countryId].economy.militarySpendingPctOfGdp > x.spendingPct + 0.15) for (const m of t.memberIds) if (m !== x.countryId && live(m)) l.push({ key: `${t.id}|arms|${m}`, by: m, against: x.countryId, what: `it spends ${state.entities[x.countryId].economy.militarySpendingPctOfGdp.toFixed(1)}% of its GDP on arms although the peace treaty allows ${x.spendingPct}%` })
    if ((t.type === 'trade_agreement' || t.type === 'economic_union') && t.memberIds.length < 6) for (const m of t.memberIds) for (const k of t.memberIds) if (m !== k && live(m) && live(k) && state.sanctions[`SANC-${k}-${m}`]) l.push({ key: `${t.id}|sanc|${m}|${k}`, by: m, against: k, what: `it imposed sanctions despite the ${TREATY_NAME[t.type]}` })
  }
  for (const x of state.sim?.order?.limits ?? []) if (x.untilTurn > state.turn) for (const [p, q] of [[x.aId, x.bId], [x.bId, x.aId]]) if (live(p) && live(q) && forcesOf(state.entities[p]).warheads > x.cap * 1.02) l.push({ key: `lim|${p}|${q}|${x.turn}`, by: q, against: p, what: `it holds more nuclear warheads than the agreed ${x.cap.toLocaleString('en-US')}` })
  for (const w of Object.values(state.wars)) {
    if (!w.active || w.isCivilWar || state.turn - w.startTurn < 20 || state.turn - w.startTurn > 200) continue
    const d = w.defenderIds[0]
    if (!live(d)) continue
    for (const t of Object.values(state.treaties)) if (t.active && t.type === 'defense_pact' && t.memberIds.length < 8 && t.memberIds.includes(d)) for (const m of t.memberIds) if (m !== d && live(m) && !w.defenderIds.includes(m) && !w.attackerIds.includes(m)) l.push({ key: `${w.id}|aid|${m}`, by: d, against: m, what: 'it did not come to its aid in the war, as their defence agreement demands' })
  }
  return l
}
/** An accusation in public. Without grounds it falls back on the accuser. */
export function accuse(state: WorldState, by: string, against: string, b: Breach | null, turn: number): string {
  const proven = !!b
  put(affairsOf(state).charges, { id: newId(state, 'CHG'), turn, key: b?.key ?? `none|${by}|${against}|${turn}`, byId: by, againstId: against, what: b?.what ?? 'an agreement was broken', proven }, 80)
  adjustOpinion(state, against, by, proven ? -4 : -6)
  if (proven) { adjustOpinion(state, by, against, -6); changeConduct(state, against, { credibility: -5, prestige: -2 }) } else changeConduct(state, by, { credibility: -4 })
  return proven ? `Other governments find the accusation justified: ${b!.what}.` : 'Observers find no sign of a broken agreement, and doubt the accusation.'
}
export const uncharged = (state: WorldState): Breach[] => { const k = new Set((state.sim?.affairs?.charges ?? []).map((c) => c.key)); return breaches(state).filter((b) => !k.has(b.key)) }
export function charges(r: Day): void {
  const x = pickOne(r, uncharged(r.state).filter((b) => b.by !== r.state.playerEntityId))
  if (!x || r.rng() > 0.5) return
  accuse(r.state, x.by, x.against, x, r.turn)
  add(r, 'violation', [x.by, x.against], `${nameOf(r.state, x.by)} Accuses ${nameOf(r.state, x.against)} of Breaking an Agreement`, `The accusation: ${x.what}. Trust in the word of ${nameOf(r.state, x.against)} falls.`, 3)
}

// ------------------------------------------------------------- 7 invitations
export const openInvites = (state: WorldState): Invitation[] => (state.sim?.affairs?.invites ?? []).filter((x) => x.status === 'open' && x.guestIds.includes(state.playerEntityId))
export const INVITE = { summit: 'summit', conference: 'conference', visit: 'state visit' } as const
const TOPICS = ['trade and investment', 'security in the region', 'energy supplies', 'food and water', 'migration', 'science and technology', 'climate protection', 'health']
export function answerInvite(state: WorldState, x: Invitation, yes: boolean): string {
  const host = nameOf(state, x.fromId)
  x.status = yes ? 'accepted' : 'declined'
  adjustOpinion(state, x.fromId, state.playerEntityId, yes ? 1.5 : x.kind === 'visit' ? -2 : -1)
  return yes ? `We accept. The ${INVITE[x.kind]} in ${state.entities[x.fromId].capital} takes place on ${formatGameDate(x.heldTurn)}.` : `We decline the invitation of ${host} politely.`
}
/** The meeting takes place with everyone who came. */
export function meet(state: WorldState, x: Invitation): string {
  const here = [x.fromId, ...x.guestIds].filter((id) => living(state, id) && !(id === state.playerEntityId && x.status === 'declined') && (id === x.fromId || !foes(state, id, x.fromId)))
  for (const a of here) for (const b of here) if (a !== b) adjustOpinion(state, a, b, x.kind === 'visit' ? 4 : 1.5)
  changeConduct(state, x.fromId, { prestige: x.kind === 'visit' ? 0.5 : 1.5 })
  const trade = x.topic.startsWith('trade')
  if (trade) for (const a of here) state.entities[a].economy.gdpUsd *= 1.0002
  x.status = 'held'
  x.result = here.length < 2 ? 'Nobody came.' : x.kind === 'visit' ? `The talks about ${x.topic} brought the two countries closer.` : `${here.length} governments spoke about ${x.topic} and agreed to work together more closely.`
  return x.result
}
export function invitations(r: Day): void {
  const a = affairsOf(r.state)
  const me = r.state.playerEntityId
  for (const x of a.invites) {
    if (x.status === 'open' && x.dueTurn <= r.turn) { x.status = 'declined'; adjustOpinion(r.state, x.fromId, me, -1) }
    if ((x.status !== 'accepted' && !(x.status === 'declined' && x.kind !== 'visit' && !x.result)) || x.heldTurn > r.turn) continue
    if (!living(r.state, x.fromId)) { x.result = 'It was called off.'; continue }
    const mine = x.status === 'accepted' && x.guestIds.includes(me)
    const text = meet(r.state, x)
    const cap = r.state.entities[x.fromId].capital
    add(r, 'invitation', [x.fromId, ...(mine ? [me] : []), ...x.guestIds.filter((g) => g !== me).slice(0, 3)], x.kind === 'visit' ? `State Visit in ${cap}` : `${x.kind === 'summit' ? 'Summit' : 'Conference'} on ${headline(x.topic)} in ${cap}`, text, 2)
  }
  if (r.rng() > 0.4) return
  const host = someone(r, (e) => !r.atWar.has(e.id) && e.government.stability > 40 && !recently(r.state, 'invitation', [e.id], 150))
  if (!host) return
  const kind = (['summit', 'conference', 'visit'] as const)[Math.floor(r.rng() * 3)]
  const like = (id: string) => op(r, host.id, id) > (kind === 'conference' ? -10 : 10) && op(r, id, host.id) > -25 && !foes(r.state, id, host.id)
  const asked = r.alive.filter((e) => e.id !== host.id && like(e.id)).map((e) => ({ id: e.id, v: op(r, host.id, e.id) + nearness(host, e) * 40 + Math.log10(e.economy.gdpUsd / 1e9 + 1) * 12 + r.rng() * 25 + (e.id === me ? 25 : 0) })).sort((p, q) => q.v - p.v).map((x) => x.id)
  const guests = asked.slice(0, kind === 'visit' ? 1 : 8 + Math.floor(r.rng() * 6))
  if (guests.length < (kind === 'visit' ? 1 : 4)) return
  const mine = guests.includes(me)
  if (kind === 'visit' && !mine) return // visits of others: sim/life
  const topic = TOPICS[Math.floor(r.rng() * TOPICS.length)]
  const x: Invitation = put(a.invites, { id: newId(r.state, 'INV'), turn: r.turn, kind, fromId: host.id, guestIds: guests, topic, dueTurn: r.turn + 12, heldTurn: r.turn + 22, status: mine ? 'open' : 'accepted', result: null }, 60)
  add(r, 'invitation', [host.id, ...(mine ? [me] : []), ...guests.filter((g) => g !== me).slice(0, 3)], mine ? `${host.name} Invites Us to a ${kind === 'visit' ? 'State Visit' : kind === 'summit' ? 'Summit' : 'Conference'}` : `${host.name} Invites ${guests.length} Governments to a ${kind === 'summit' ? 'Summit' : 'Conference'}`, `The subject is ${topic}. It takes place in ${host.capital} on ${formatGameDate(x.heldTurn)}.${mine ? ` Answer until ${formatGameDate(x.dueTurn)} on the Foreign Affairs page.` : ` Among the guests: ${some(r.state, guests)}.`}`, mine ? 3 : 1.5)
}

// ------------------------------------------------------------- 8 recognition
export function seedRecognition(state: WorldState): void {
  const a = affairsOf(state)
  for (const e of Object.values(state.entities)) {
    if (e.kind !== 'disputed_entity' || a.recognized[e.id]) continue
    const known = RECOGNIZERS[e.id]
    const all = Object.values(state.entities).filter((x) => x.id !== e.id && x.kind === 'country')
    if (known?.only) a.recognized[e.id] = known.only.filter((x) => state.entities[x])
    else {
      // Richer countries recognized Kosovo first; elsewhere friends come first.
      const can = all.filter((x) => !known?.not?.includes(x.id) && !e.claimantIds.includes(x.id)).sort((x, y) => (known?.not ? y.economy.gdpPerCapitaUsd - x.economy.gdpPerCapitaUsd : 0) || opinionOf(state, y.id, e.id) - opinionOf(state, x.id, e.id) || hash01(`${x.id}|${e.id}`) - hash01(`${y.id}|${e.id}`))
      a.recognized[e.id] = can.slice(0, e.recognitionCount).map((x) => x.id)
    }
    e.recognitionCount = a.recognized[e.id].length
  }
}
export const recognizedBy = (state: WorldState, subject: string): string[] => state.sim?.affairs?.recognized[subject] ?? []
/** What a government gains or loses by recognizing (above zero: it would). */
export function leansTo(state: WorldState, id: string, subject: string): number {
  const s = state.entities[subject]
  if (s?.kind !== 'disputed_entity') return 0
  const owners = s.claimantIds.filter((x) => x !== subject && x !== id && living(state, x))
  const against = owners.length ? Math.max(...owners.map((x) => opinionOf(state, id, x) / 100 + Math.log10(state.entities[x].economy.gdpUsd / 1e10 + 1) * 0.35 + (areAllied(state, id, x) ? 0.5 : 0))) : 0
  return round(opinionOf(state, id, subject) / 100 - against + recognizedBy(state, subject).length / 400, 2)
}
function newGovernments(r: Day): void {
  const a = affairsOf(r.state)
  for (const e of r.alive) {
    const was = a.regimes[e.id]
    const now = e.government.type
    a.regimes[e.id] = now
    if (!was || was === now || now === 'democracy' || now === 'failed_state' || e.isPlayerControlled) continue
    const big = byGdp(r.alive).filter((x) => x.id !== e.id && !x.isPlayerControlled).slice(0, 40)
    const yes = big.filter((x) => (x.government.type === 'democracy' ? -0.35 : 0.3) + op(r, x.id, e.id) / 100 + (r.rng() - 0.5) * 0.4 > 0).map((x) => x.id)
    const no = big.filter((x) => !yes.includes(x.id)).map((x) => x.id)
    for (const x of no) adjustOpinion(r.state, x, e.id, -5)
    const what = now === 'military_junta' ? 'the military' : 'a government that nobody elected'
    put(a.newRegimes, { countryId: e.id, turn: r.turn, what, yes, no }, 30)
    if (yes.length + no.length) add(r, 'recognition', [e.id, ...yes.slice(0, 2), ...no.slice(0, 2)], `Who Recognizes the New Rulers of ${e.name}?`, `Power is now held by ${what}. ${yes.length ? `${some(r.state, yes)} work with the new rulers.` : 'No major government works with the new rulers.'} ${no.length ? `${some(r.state, no)} refuse to recognize them.` : ''}`, 3)
  }
}
export function recognition(r: Day): void {
  seedRecognition(r.state)
  newGovernments(r)
  if (r.rng() > 0.25) return
  const l = r.alive.filter((e) => e.kind === 'disputed_entity')
  const s = pickOne(r, l)
  if (!s || s.kind !== 'disputed_entity') return
  const has = new Set(recognizedBy(r.state, s.id))
  const c = r.alive.filter((e) => e.kind === 'country' && !e.isPlayerControlled && !s.claimantIds.includes(e.id)).map((e) => ({ e, v: leansTo(r.state, e.id, s.id) }))
  const x = weighted(r, c.filter((y) => (has.has(y.e.id) ? y.v < -0.75 && op(r, y.e.id, s.id) < -10 : y.v > 0.12)), (y) => Math.abs(y.v))
  if (!x || recently(r.state, 'recognition', [s.id], 60)) return
  const yes = !has.has(x.e.id)
  affairsOf(r.state).recognized[s.id] = yes ? [...has, x.e.id] : [...has].filter((y) => y !== x.e.id)
  s.recognitionCount = affairsOf(r.state).recognized[s.id].length
  adjustOpinion(r.state, x.e.id, s.id, yes ? 10 : -10)
  adjustOpinion(r.state, s.id, x.e.id, yes ? 15 : -15)
  for (const o of s.claimantIds) if (living(r.state, o) && o !== s.id) adjustOpinion(r.state, o, x.e.id, yes ? -10 : 6)
  add(r, 'recognition', [x.e.id, s.id, ...s.claimantIds.filter((o) => living(r.state, o) && o !== s.id)], yes ? `${x.e.name} Recognizes ${s.name}` : `${x.e.name} Withdraws Its Recognition of ${s.name}`, `${s.name} is now recognized by ${s.recognitionCount} ${s.recognitionCount === 1 ? 'country' : 'countries'}.`, 3)
}
