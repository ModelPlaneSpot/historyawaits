import type { Deal, GeoDecision, WorldState } from '@/domain/schemas'
import { buildWorldIndex, isAlive } from '@/igpt/context'
import { adjustOpinion } from '../../modules/diplomacy'
import { pushNews } from '../../modules/news'
import { answerDeal, blocked, newDeal, signDeal, weighDeal } from '../agreements'
import { diplomaticFit, relationFactors } from '../geopolitics'
import { hash01 } from '../ids'
import { opinionOf } from '../negotiation'
import { endTreaty, relationLevel } from '../relations'
import { assess } from './assess'
import { geoOf, keepRecords, mutual, noteIncident, pairKey, territorialIssue, trustBetween } from './record'

/** Its own dice, so that adding to this system changes nothing else in the world. */
export const geoRng = (turn: number) => { let i = 0; return () => hash01(`geo|${turn}|${i++}`) }

const DECISIONS_KEPT = 220
/** Keeps what governments decided and why; courtesies go first when the list is full. */
export function noteDecision(s: WorldState, d: GeoDecision): void {
  if (!s.sim) return
  const l = geoOf(s).decisions
  l.push(d)
  while (l.length > DECISIONS_KEPT) {
    const i = l.slice(0, -40).findIndex((x) => x.kind === 'improve_relations')
    l.splice(Math.max(0, i), 1)
  }
}

export function advanceGeo(s: WorldState, turn: number): void {
  if (!s.sim) return
  const rng = geoRng(turn)
  keepRecords(s, turn)
  const index = buildWorldIndex(s, turn)
  const g = geoOf(s)
  for (const e of Object.values(s.entities)) {
    if (!isAlive(e)) { delete g.postures[e.id]; continue }
    const kind = assess(s, index, e.id).posture
    if (g.postures[e.id]?.kind !== kind) g.postures[e.id] = { kind, since: turn }
  }
  territorialTalks(s, turn, rng)
  leaveDeadAlliances(s, turn)
  reportShifts(s, turn)
}

/** Once in a while two governments with an open dispute sit down. They
 *  settle only if both would sign; otherwise the failure goes on record. */
function territorialTalks(s: WorldState, turn: number, rng: () => number): void {
  if (rng() > 0.2) return
  const g = geoOf(s)
  const list: [string, string][] = []
  for (const k of Object.keys(g.pairs)) {
    const [a, b] = k.split('|')
    const A = s.entities[a]
    const B = s.entities[b]
    if (!A || !B || !isAlive(A) || !isAlive(B) || A.isPlayerControlled || B.isPlayerControlled) continue
    if (turn - (g.last[`talks|${k}`] ?? -999) < 244 || mutual(s, a, b) < -35 || !territorialIssue(s, a, b).serious) continue
    if (diplomaticFit(s, a, b, 'border').ok && diplomaticFit(s, b, a, 'border').ok) list.push([a, b])
  }
  const pick = list[Math.floor(rng() * list.length)]
  if (!pick) return
  const [a, b] = pick
  g.last[`talks|${pairKey(a, b)}`] = turn
  const A = s.entities[a].name
  const B = s.entities[b].name
  const issue = territorialIssue(s, a, b)
  const what = issue.text
  if (issue.soft) return borderTalks(s, turn, a, b, what)
  const deal: Deal = newDeal('border_settlement', a, b)
  if (blocked(s, deal)) return
  const mine = weighDeal(s, deal, a)
  const v = answerDeal(s, deal)
  if (mine.score >= 0 && v.answer === 'accept') {
    signDeal(s, deal, turn)
    noteDecision(s, { turn, actorId: a, targetId: b, kind: 'talks', summary: `${A} and ${B} settle their territorial dispute`, reasons: [...mine.for.slice(0, 2), ...v.for.slice(0, 2)].map(cap), posture: g.postures[a]?.kind ?? null })
    return
  }
  const no = mine.score < 0 ? { who: A, why: mine.against } : { who: B, why: v.against }
  noteIncident(s, a, b, -2, `Talks over ${what} ended without result`, turn)
  noteDecision(s, { turn, actorId: mine.score < 0 ? a : b, targetId: mine.score < 0 ? b : a, kind: 'talks', summary: `${no.who} turns down a settlement with ${mine.score < 0 ? B : A}`, reasons: no.why.slice(0, 3).map(cap), posture: g.postures[mine.score < 0 ? a : b]?.kind ?? null })
  pushNews(s, turn, `${A} and ${B} Fail to Settle Their Dispute`, `Envoys of ${A} and ${B} met over ${what}. The talks ended without result: ${no.who} would not sign. Its reasons, in the words of its diplomats: ${no.why.slice(0, 2).join('; ')}.`, [a, b], { category: 'diplomacy', importance: 'medium', causes: [cap(what)], consequences: ['The dispute stays open'] })
}
/** A quarrel over a border or a sea: it takes trust and goodwill on both sides to draw a line. */
function borderTalks(s: WorldState, turn: number, a: string, b: string, what: string): void {
  const g = geoOf(s)
  const A = s.entities[a].name
  const B = s.entities[b].name
  const low = opinionOf(s, a, b) <= opinionOf(s, b, a) ? a : b
  const op = Math.round(opinionOf(s, low, low === a ? b : a))
  const trust = Math.round(trustBetween(s, a, b))
  const why = [`Trust between the two stands at ${trust} of 100`, `${s.entities[low].name}'s view of the other: ${op} (${relationLevel(op).toLowerCase()})`]
  const posture = g.postures[a]?.kind ?? null
  if (trust >= 58 && op >= 25) {
    ;(g.settled ??= {})[pairKey(a, b)] = turn
    adjustOpinion(s, a, b, 8)
    noteIncident(s, a, b, 15, `They settled ${what}`, turn)
    noteDecision(s, { turn, actorId: a, targetId: b, kind: 'talks', summary: `${A} and ${B} settle ${what}`, reasons: why, posture })
    pushNews(s, turn, `${A} and ${B} Settle a Long Dispute`, `${A} and ${B} have agreed on ${what}: both accept a common line and a joint commission to watch over it.`, [a, b], { category: 'diplomacy', importance: 'major', causes: why, consequences: ['The dispute is closed', 'Relations between the two improve'] })
    return
  }
  noteIncident(s, a, b, -2, `Talks on ${what} ended without result`, turn)
  noteDecision(s, { turn, actorId: low, targetId: low === a ? b : a, kind: 'talks', summary: `${s.entities[low].name} will not give way on ${what}`, reasons: why, posture: g.postures[low]?.kind ?? null })
  pushNews(s, turn, `${A} and ${B} Talk Without Result`, `Envoys of ${A} and ${B} met to discuss ${what}. They parted without an agreement: there is not enough trust between the two governments for either to give way.`, [a, b], { category: 'diplomacy', importance: 'minor', causes: why, consequences: ['The dispute stays open'] })
}
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)

/** A two-country pact whose sides no longer trust or like each other ends. */
function leaveDeadAlliances(s: WorldState, turn: number): void {
  for (const t of Object.values(s.treaties)) {
    if (!t.active || t.type !== 'defense_pact' || t.memberIds.length !== 2) continue
    const [a, b] = t.memberIds
    if (!s.entities[a] || !s.entities[b]) continue
    const oa = opinionOf(s, a, b)
    const ob = opinionOf(s, b, a)
    const trust = trustBetween(s, a, b)
    if (Math.min(oa, ob) > -5 && trust >= 28) continue
    const by = oa <= ob ? a : b
    const other = by === a ? b : a
    if (s.entities[by].isPlayerControlled) continue
    endTreaty(s, t, turn, 'the two sides have grown apart')
    const why = [`Its view of ${s.entities[other].name}: ${Math.round(Math.min(oa, ob))} (${relationLevel(Math.min(oa, ob)).toLowerCase()})`, `Trust between the two: ${Math.round(trust)} of 100`]
    noteDecision(s, { turn, actorId: by, targetId: other, kind: 'alliance_exit', summary: `${s.entities[by].name} leaves its alliance with ${s.entities[other].name}`, reasons: why, posture: geoOf(s).postures[by]?.kind ?? null })
    pushNews(s, turn, `${s.entities[by].name} Ends Its Alliance With ${s.entities[other].name}`, `${s.entities[by].name} has given notice of its defence pact with ${s.entities[other].name}. The two governments had stopped trusting each other long before.`, [by, other], { category: 'diplomacy', importance: 'major', causes: why, consequences: ['Neither has to defend the other any longer'] })
  }
}

/** The biggest change of the quarter that took a relationship to another level. */
function reportShifts(s: WorldState, turn: number): void {
  const g = geoOf(s)
  const then = g.trend[g.trend.length - 1]?.turn === turn ? g.trend[g.trend.length - 2] : null
  if (!then) return
  const now = g.trend[g.trend.length - 1].op
  const list: { a: string; b: string; from: number; to: number; w: number }[] = []
  for (const k of new Set([...Object.keys(now), ...Object.keys(then.op)])) {
    const from = then.op[k] ?? 0
    const [a, b] = k.split('|')
    if (!s.entities[a] || !s.entities[b] || !isAlive(s.entities[a]) || !isAlive(s.entities[b])) continue
    const to = now[k] ?? Math.round(mutual(s, a, b))
    if (Math.abs(to - from) < 9 || relationLevel(from) === relationLevel(to) || turn - (g.last[`shift|${k}`] ?? -999) < 120) continue
    const size = Math.log10((s.entities[a].economy.gdpUsd + s.entities[b].economy.gdpUsd) / 1e9)
    const mine = a === s.playerEntityId || b === s.playerEntityId ? 2 : 1
    list.push({ a, b, from, to, w: Math.abs(to - from) * size * mine })
  }
  for (const x of list.sort((p, q) => q.w - p.w).slice(0, 2)) {
    const A = s.entities[x.a].name
    const B = s.entities[x.b].name
    const up = x.to > x.from
    // What happened since, not what has always been there.
    const why = (g.pairs[pairKey(x.a, x.b)]?.incidents ?? []).filter((i) => i.turn >= then.turn && i.v > 0 === up).map((i) => i.text)
    // A shift nobody can explain is not news.
    const causes = why.length ? why.slice(-2) : relationFactors(s, x.a, x.b).filter((f) => f.value > 0 === up && f.kind !== 'ideology' && f.kind !== 'rivalry').slice(0, 2).map((f) => f.text)
    if (!causes.length) continue
    g.last[`shift|${pairKey(x.a, x.b)}`] = turn
    pushNews(s, turn, `${A} and ${B}: Relations ${up ? 'Improve' : 'Worsen'} to "${relationLevel(x.to)}"`, `Over the past months the relationship between ${A} and ${B} has gone from ${relationLevel(x.from).toLowerCase()} (${x.from}) to ${relationLevel(x.to).toLowerCase()} (${x.to}). Behind it: ${causes.join('; ')}.`, [x.a, x.b], { category: 'diplomacy', importance: 'medium', causes })
  }
}
