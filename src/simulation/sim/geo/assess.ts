import type { Crisis, IgptMove, PostureKind, WorldEntity, WorldState } from '@/domain/schemas'
import { effectiveDefense, type WorldIndex } from '@/igpt/context'
import { doctrineFor } from '@/igpt/doctrines'
import { clamp, round } from '../ids'
import { opinionOf } from '../negotiation'
import { areAllied, deterred } from '../relations'
import { OBJECTIVE_LABEL } from '../strategy'
import { dependence, trustBetween } from './record'

/**
 * How a government sizes up its position before it acts: eight questions,
 * each answered from the state of the world and scored 0 (bad) to 100
 * (good). The answers add up to a posture, the general line the country
 * follows, and the posture tilts every decision the brain then weighs.
 */
export type FactorId = 'interests' | 'economy' | 'military' | 'wars' | 'relations' | 'stability' | 'threats' | 'alliances'
export interface AssessFactor { id: FactorId; label: string; score: number; text: string }
export interface Assessment { posture: PostureKind; why: string; factors: AssessFactor[]; threatId: string | null }

export const POSTURES: Record<PostureKind, { label: string; text: string }> = {
  war: { label: 'At war', text: 'everything serves the war, or its end' },
  recover: { label: 'Recovering', text: 'problems at home come first; no adventures abroad' },
  deter: { label: 'Deterring', text: 'holding off a dangerous rival' },
  align: { label: 'Seeking allies', text: 'too exposed to stand alone' },
  expand: { label: 'Asserting itself', text: 'strong enough to press its claims and influence' },
  engage: { label: 'Engaging', text: 'building trade and friendships' },
  consolidate: { label: 'Consolidating', text: 'no pressing danger, keeping what it has' },
}
const pct = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)}%`

export function assess(s: WorldState, index: WorldIndex, id: string): Assessment {
  const e = s.entities[id]
  const n = s.sim?.nations[id]
  const d = index.doctrines.get(id) ?? doctrineFor(e)
  const N = (x: string) => s.entities[x]?.name ?? x
  const own = Math.max(1, index.strength.get(id) ?? 1)
  const f: AssessFactor[] = []
  const add = (fid: FactorId, label: string, score: number, text: string) => f.push({ id: fid, label, score: Math.round(clamp(score, 0, 100)), text })

  const goals = n?.ai.objectives ?? []
  add('interests', 'National interests', 100 - (goals[0]?.priority ?? 0) * 70, goals.length ? `First aim: ${OBJECTIVE_LABEL[goals[0].kind]}${goals[0].targetId ? ` (${N(goals[0].targetId)})` : ''}. ${goals[0].reason}` : 'No pressing aim.')

  const ec = e.economy
  add('economy', 'Economy', 55 + ec.growthRatePct * 7 - Math.max(0, ec.debtToGdpPct - 70) * 0.25 - Math.max(0, ec.inflationPct - 6) * 1.2 - Math.max(0, ec.unemploymentRatePct - 10), `Growth ${pct(ec.growthRatePct)}, debt ${Math.round(ec.debtToGdpPct)}% of GDP, inflation ${ec.inflationPct.toFixed(1)}%.`)

  const near = (index.neighbors.get(id) ?? []).filter((x) => index.strength.has(x))
  const strongest = near.map((x) => ({ x, v: index.strength.get(x)! })).sort((a, b) => b.v - a.v)[0]
  const ratio = strongest ? own / Math.max(1, strongest.v) : 3
  add('military', 'Armed forces', 50 + 32 * Math.log10(Math.max(0.03, ratio)), strongest ? `${ratio >= 1 ? 'Stronger than' : 'Weaker than'} ${N(strongest.x)}, its strongest neighbour (${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)} to 1).` : 'No neighbour comes close.')

  const wars = index.wars.get(id) ?? []
  const worst = wars.map((w) => (w.attackerIds.includes(id) ? w.warScore : -w.warScore)).sort((a, b) => a - b)[0]
  add('wars', 'Wars', wars.length ? 40 + worst * 0.35 - wars.length * 10 : 100, wars.length ? `${wars.length === 1 ? 'Fighting a war that stands at' : `Fighting ${wars.length} wars; the worst stands at`} ${Math.round(worst)} on a scale from −100 (losing) to +100.` : 'At peace.')

  let good = 0
  let bad = 0
  let foe: { id: string; v: number } | null = null
  let friend: { id: string; v: number } | null = null
  for (const r of e.relations) {
    const o = s.entities[r.otherEntityId]
    if (!o || !index.strength.has(o.id)) continue
    const w = Math.sqrt(o.economy.gdpUsd / 1e12)
    if (r.opinion > 20) good += w * r.opinion
    if (r.opinion < -20) bad += w * -r.opinion
    if (!foe || r.opinion < foe.v) foe = { id: o.id, v: r.opinion }
    if (!friend || r.opinion > friend.v) friend = { id: o.id, v: r.opinion }
  }
  add('relations', 'Foreign relations', good + bad > 40 ? (good / (good + bad)) * 100 : 50, [friend && friend.v > 20 ? `Closest to ${N(friend.id)} (${Math.round(friend.v)})` : 'No close friends', foe && foe.v < -20 ? `worst with ${N(foe.id)} (${Math.round(foe.v)})` : 'no open enemies'].join('; ') + '.')

  const approval = n?.politics.approval ?? 50
  const home = (e.government.stability + approval + 100 - e.population.unrest) / 3
  add('stability', 'Stability at home', home, `Stability ${Math.round(e.government.stability)}, approval ${Math.round(approval)}%, unrest ${Math.round(e.population.unrest)}.`)

  let threat = 0
  let threatId: string | null = null
  for (const x of new Set([...near, ...(d.rivals ?? []), ...e.relations.filter((r) => r.opinion < -40).map((r) => r.otherEntityId)])) {
    if (!index.strength.has(x) || index.allies.get(id)?.has(x)) continue
    const op = e.relations.find((r) => r.otherEntityId === x)?.opinion ?? 0
    const enemy = op < -25 || (d.rivals ?? []).includes(x)
    if (!enemy) continue
    const closeBy = near.includes(x) ? 1 : 0.55
    const t = clamp(25 + 30 * Math.log10(Math.max(0.05, effectiveDefense(index, x) / own)) - op * 0.35 + (s.entities[x].military.mobilizationLevel - 30) * 0.3, 0, 100) * closeBy
    if (t > threat) { threat = t; threatId = x }
  }
  add('threats', 'Threats nearby', 100 - threat, threatId ? `${N(threatId)} is the main danger (${Math.round(threat)}/100).` : 'No hostile power within reach.')

  const allies = [...(index.allies.get(id) ?? [])].filter((x) => index.strength.has(x))
  const backing = allies.reduce((a, x) => a + index.strength.get(x)!, 0)
  add('alliances', 'Alliances', d.neutral ? 60 : allies.length ? 45 + 25 * Math.log10(1 + backing / own) + Math.min(10, allies.length) : 20, d.neutral ? 'Neutral by choice.' : allies.length ? `${allies.length === 1 ? N(allies[0]) : `${allies.length} allies`} behind it, with ${(backing / own).toFixed(backing / own >= 10 ? 0 : 1)} times its own strength.` : 'No ally has promised to defend it.')

  const by = (x: FactorId) => f.find((y) => y.id === x)!
  const weakHome = Math.min(by('economy').score, by('stability').score)
  let posture: PostureKind
  let lead: AssessFactor
  if (wars.length) { posture = 'war'; lead = by('wars') }
  else if (weakHome < 30) { posture = 'recover'; lead = by('economy').score < by('stability').score ? by('economy') : by('stability') }
  else if (threat >= 45 && by('alliances').score < 50 && !d.neutral) { posture = 'align'; lead = by('threats') }
  else if (threat >= 45) { posture = 'deter'; lead = by('threats') }
  else if (by('military').score >= 60 && d.aggression + d.expansionism > 0.95) { posture = 'expand'; lead = by('military') }
  else if (d.diplomacy + d.economicFocus > 1) { posture = 'engage'; lead = by('relations') }
  else { posture = 'consolidate'; lead = by('interests') }
  return { posture, why: lead.text, factors: f, threatId }
}

/** What each posture makes more or less attractive. */
const TILT: Record<PostureKind, Partial<Record<IgptMove, number>>> = {
  war: { raise_military: 0.05, mobilize: 0.05, declare_war: -0.25, improve_relations: 0.03 },
  recover: { declare_war: -0.3, sanction: -0.08, cut_military: 0.06, sign_trade: 0.06, send_aid: -0.1 },
  deter: { raise_military: 0.08, form_alliance: 0.08, cut_military: -0.15, demobilize: -0.08, declare_war: -0.08 },
  align: { form_alliance: 0.14, improve_relations: 0.06, cut_military: -0.1, declare_war: -0.2 },
  expand: { send_aid: 0.06, sanction: 0.04, declare_war: 0.04 },
  engage: { sign_trade: 0.06, improve_relations: 0.04, lift_sanction: 0.05, declare_war: -0.1 },
  consolidate: { declare_war: -0.06 },
}
export function postureBias(s: WorldState, a: Assessment, actorId: string, move: IgptMove, targetId: string | null): { delta: number; reason: string | null } {
  let delta = TILT[a.posture][move] ?? 0
  let reason = Math.abs(delta) >= 0.05 ? `${POSTURES[a.posture].label}: ${a.why}` : null
  if (targetId && s.entities[targetId]) {
    const T = s.entities[targetId].name
    if (move === 'sanction' || move === 'declare_war') {
      const dep = dependence(s, actorId, targetId)
      if (dep.value >= 15) { delta -= dep.value / (move === 'sanction' ? 160 : 220); if (dep.value >= 25) reason = `It would hurt us too: ${T} is ${dep.why[0]?.replace(/\bits\b/g, 'our')}.` }
    }
    if (move === 'form_alliance' || move === 'send_aid') {
      const t = trustBetween(s, actorId, targetId)
      delta += (t - 55) / 250
      if (t < 40) reason = `We do not trust ${T} enough (${Math.round(t)}/100).`
      else if (t >= 70) reason = `${T} has earned our trust (${Math.round(t)}/100).`
    }
  }
  return { delta: round(delta, 3), reason }
}

// --------------------------------------------------------------- crises
export interface CrisisChoice { option: string; why: string }
/**
 * What a government that is party to a confrontation does this month. It
 * compares what it could win with what it could lose: the balance of power
 * with friends on both sides, trade it would put at risk, troubles at
 * home, other wars, its temper, and how the other side has behaved.
 */
export function crisisMove(s: WorldState, index: WorldIndex, c: Crisis, id: string, other: string, options: string[], roll: number): CrisisChoice | null {
  const e = s.entities[id] as WorldEntity
  const o = s.entities[other]
  const d = index.doctrines.get(id) ?? doctrineFor(e)
  const backers = (x: string) => Object.entries(c.stances).filter(([k, v]) => v === `backs:${x}` && s.entities[k]).map(([k]) => k)
  const side = (x: string) => effectiveDefense(index, x) + backers(x).reduce((a, k) => a + (index.strength.get(k) ?? 0) * (areAllied(s, k, x) ? 0.5 : 0.1), 0)
  const ratio = side(id) / Math.max(1, side(other))
  const dep = dependence(s, id, other)
  const approval = s.sim?.nations[id]?.politics.approval ?? 50
  const busy = (index.wars.get(id) ?? []).length
  const op = opinionOf(s, id, other)
  const goal = s.sim?.nations[id]?.ai.objectives.find((x) => x.targetId === other)
  const push: [number, string][] = []
  const add = (v: number, why: string) => push.push([v, why])
  add(clamp(Math.log10(Math.max(0.03, ratio)) * 0.55, -0.6, 0.45), ratio >= 1 ? `it holds the stronger hand (${ratio.toFixed(1)} to 1 with its friends)` : `${o.name} and its friends are stronger`)
  add((d.aggression - 0.45) * 0.7, d.aggression >= 0.45 ? 'its leaders favour a hard line' : 'its leaders prefer caution')
  add(-op / 260, op < 0 ? `it deeply distrusts ${o.name}` : `it values relations with ${o.name}`)
  add(-dep.value / 130, `${o.name} is ${dep.why[0] ?? 'a partner'}`)
  if (busy) add(-0.45, 'it is already fighting a war')
  if (e.government.stability < 35) add(-0.2, 'it has enough trouble at home')
  else if (approval < 32 && d.aggression > 0.4) add(0.15, 'a firm stand would rally voters')
  if (goal) add(goal.priority * 0.25, `to ${OBJECTIVE_LABEL[goal.kind]} is one of its aims`)
  if (deterred(s, id, other)) add(c.escalation >= 50 ? -0.4 : -0.1, 'a war would be far too dangerous')
  if (c.escalation >= 70) add(-0.2, 'the next step could be war')
  const last = c.moves?.filter((m) => m.by === other).slice(-1)[0]
  if (last && s.turn - last.turn <= 20) add(['warn', 'mobilize', 'sanction', 'expel'].includes(last.opt) ? 0.15 : -0.12, ['warn', 'mobilize', 'sanction', 'expel'].includes(last.opt) ? `it is answering ${o.name}'s last step` : `${o.name} has offered a way out`)
  const want = push.reduce((a, [v]) => a + v, 0) + (roll - 0.5) * 0.25
  const reasons = push.filter(([v]) => (want >= 0 ? v > 0.04 : v < -0.04)).sort((a, b) => Math.abs(b[0]) - Math.abs(a[0])).slice(0, 2).map(([, w]) => w).join(', and ')
  const pick = (...l: string[]) => l.find((x) => options.includes(x)) ?? null
  // Its own last step is not simply repeated.
  const mine = c.moves?.filter((m) => m.by === id).slice(-1)[0]?.opt
  const free = (...l: string[]) => pick(...l.filter((x) => x !== mine))
  const option = want > 0.45 ? free('mobilize', 'sanction', 'expel', 'warn') : want > 0.15 ? free('warn', 'expel') : want > -0.1 ? null : want > -0.4 ? free('talks', 'de_escalate') : free('de_escalate', 'talks')
  return option ? { option, why: reasons || (want >= 0 ? 'it will not be seen to give way' : 'it sees nothing to gain') } : null
}
