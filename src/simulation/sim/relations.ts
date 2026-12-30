import type { Conduct, DiplomaticMemory, MemoryKind, Treaty, WorldEntity, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { isAlive } from '@/igpt/context'
import { TICKS_PER_YEAR } from '../gameDate'
import { adjustOpinion } from '../modules/diplomacy'
import { defenceBudgetUsd, forcesOf, militaryStrength } from '../modules/military'
import { pushNews } from '../modules/news'
import { registerNationUpgrade, registerUpgrade } from './core'
import { isHistoricalRivalry } from '@/domain/geopolitics'
import { clamp, round } from './ids'
import { opinionOf } from './negotiation'

/**
 * What countries think of each other, what they fear, and what they
 * remember. The relationship score (-100..100) and the threat assessment
 * (0..100) are separate on purpose: a friend's arms build-up can worry a
 * country that likes it. Memories fade over years and pull the relationship
 * towards what has actually happened between the two.
 */

// ---------------------------------------------------------- relationship
/** -100..-75 extreme hostility, -74..-40 hostile, -39..-10 tense, -9..9
 *  neutral, 10..39 friendly, 40..74 strong relations, 75..100 strategic partners. */
export const RELATION_LEVELS: [number, string][] = [[75, 'Strategic partners'], [40, 'Strong relations'], [10, 'Friendly'], [-9, 'Neutral'], [-39, 'Tense'], [-74, 'Hostile'], [-101, 'Extreme hostility']]
export const relationLevel = (opinion: number): string => { const v = Math.round(opinion); return RELATION_LEVELS.find(([min]) => v >= min)![1] }

// --------------------------------------------------------------- conduct
registerNationUpgrade(20, (state, e, n) => {
  n.conduct ??= { aggression: 0, credibility: 70, prestige: 50, usualSpendUsd: defenceBudgetUsd(e), government: e.government.type }
  e.military.forces ??= forcesOf(e)
  state.sim!.ownership ??= []
  state.sim!.memories ??= []
  state.sim!.talks ??= {}
  state.sim!.proposals ??= []
  state.sim!.obligations ??= []
  state.sim!.grudges ??= {}
})

const BLANK: Conduct = { aggression: 0, credibility: 70, prestige: 50, usualSpendUsd: 0, government: '' }
export const conductOf = (state: WorldState, id: string): Conduct => state.sim?.nations[id]?.conduct ?? BLANK
export function changeConduct(state: WorldState, id: string, d: Partial<Record<'aggression' | 'credibility' | 'prestige', number>>): void {
  const c = state.sim?.nations[id]?.conduct
  if (!c) return
  for (const k of ['aggression', 'credibility', 'prestige'] as const) c[k] = round(clamp(c[k] + (d[k] ?? 0), 0, 100), 1)
}

// ----------------------------------------------------------------- bonds
/** What ties or divides countries whatever happens between them: shared
 *  alliances and unions, old rivalries, claims, protectors. Opinion rests
 *  there (plus what they remember of each other). */
function bonds(state: WorldState): Map<string, number> {
  const out = new Map<string, number>()
  const add = (a: string, b: string, v: number) => { if (a !== b && state.entities[a] && state.entities[b]) out.set(`${a}|${b}`, (out.get(`${a}|${b}`) ?? 0) + v) }
  const club = (ids: string[], v: number) => { for (const a of ids) for (const b of ids) add(a, b, v) }
  for (const t of Object.values(state.treaties)) {
    if (!t.active) continue
    const v = { defense_pact: 25, economic_union: 14, guarantee: 14, technology: 6, military_base: 6, trade_agreement: 4 }[t.type as string]
    if (v) club(t.memberIds, v)
  }
  for (const o of Object.values(state.sim?.orgs ?? {})) if (o.active && o.kind === 'economic_union') club(o.memberIds, 16)
  for (const e of Object.values(state.entities)) {
    const d = doctrineFor(e)
    for (const r of d.rivals ?? []) if (state.entities[r] && !isHistoricalRivalry(e.id, r)) { add(e.id, r, -16); add(r, e.id, -6) }
    for (const c of d.claims ?? []) if (!isHistoricalRivalry(e.id, c)) add(c, e.id, -12)
    for (const p of d.protects ?? []) { add(e.id, p, 18); add(p, e.id, 22) }
  }
  return out
}
/** New games, and saves from before bonds existed, start from them. */
registerUpgrade(20, (state) => {
  for (const r of Object.values(state.regions)) r.disputed = r.controllerId !== r.countryId || r.contestedByIds.length > 0
  fadeMemories(state, state.turn)
  for (const [k, v] of Object.entries(state.sim!.grudges ?? {})) {
    const [a, b] = k.split('|')
    const now = opinionOf(state, a, b)
    if (Math.abs(now) < 12) adjustOpinion(state, a, b, clamp(v * 0.9, -60, 60))
  }
})

// ---------------------------------------------------------------- memory
/** Years until half of the feeling is gone. */
const HALF_LIFE: Record<MemoryKind, number> = {
  invasion: 20, annexation: 25, broken_treaty: 10, threat: 4, aid: 5, trade: 4, dispute: 8, promise: 5, broken_promise: 8, war: 12, support: 8, sanctions: 4, buildup: 2, treaty: 6, interference: 8,
}
const MEMORIES_KEPT = 3000

export function remember(state: WorldState, holderId: string, aboutId: string, kind: MemoryKind, weight: number, text: string, turn = state.turn): void {
  const sim = state.sim
  if (!sim || holderId === aboutId || !state.entities[holderId] || !state.entities[aboutId]) return
  const list = (sim.memories ??= [])
  // The same thing again soon after makes the memory stronger, not double.
  const same = [...list].reverse().find((m) => m.holderId === holderId && m.aboutId === aboutId && m.kind === kind && turn - m.turn < 60)
  if (same) {
    same.weight = round(clamp(same.weight + weight * 0.4, -60, 40), 1)
    same.turn = turn
    same.text = text
  } else list.push({ turn, holderId, aboutId, kind, weight, text })
  if (list.length > MEMORIES_KEPT) list.splice(0, list.length - MEMORIES_KEPT)
  updateGrudge(state, holderId, aboutId, same ? weight * 0.4 : weight)
}

export const memoryNow = (m: DiplomaticMemory, turn: number): number => m.weight * 0.5 ** (Math.max(0, turn - m.turn) / TICKS_PER_YEAR / HALF_LIFE[m.kind])

export function memoriesOf(state: WorldState, holderId: string, aboutId: string): DiplomaticMemory[] {
  return (state.sim?.memories ?? []).filter((m) => m.holderId === holderId && m.aboutId === aboutId && Math.abs(memoryNow(m, state.turn)) >= 1).sort((a, b) => Math.abs(memoryNow(b, state.turn)) - Math.abs(memoryNow(a, state.turn)))
}
/** Felt at once; the monthly round adds everything up again. */
function updateGrudge(state: WorldState, holderId: string, aboutId: string, delta: number): void {
  const g = (state.sim!.grudges ??= {})
  const k = `${holderId}|${aboutId}`
  g[k] = round(clamp((g[k] ?? 0) + delta, -90, 80), 1)
}
/** Monthly: memories fade, and with them their pull on relations. */
export function fadeMemories(state: WorldState, turn: number): void {
  const sim = state.sim!
  const sums = new Map<string, number>()
  sim.memories = (sim.memories ?? []).filter((m) => {
    const v = memoryNow(m, turn)
    if (Math.abs(v) < 0.7) return false
    const k = `${m.holderId}|${m.aboutId}`
    sums.set(k, (sums.get(k) ?? 0) + v)
    return true
  })
  const all = bonds(state)
  for (const [k, v] of sums) all.set(k, (all.get(k) ?? 0) + clamp(v, -70, 40))
  sim.grudges = Object.fromEntries([...all].filter(([, v]) => Math.abs(v) >= 1).map(([k, v]) => [k, round(clamp(v, -90, 80), 1)]))
}

// ---------------------------------------------------------------- threat
export const THREAT_LEVELS: [number, string][] = [[80, 'Severe'], [60, 'High'], [40, 'Moderate'], [20, 'Low'], [0, 'Minimal']]
export const threatLevel = (v: number): string => THREAT_LEVELS.find(([min]) => v >= min)![1]

export const areAllied = (state: WorldState, a: string, b: string): boolean => !!state.entities[a]?.allianceIds.some((t) => state.treaties[t]?.active && state.treaties[t].memberIds.includes(b))
export const atWarTogether = (state: WorldState, a: string, b: string): boolean =>
  Object.values(state.wars).some((w) => w.active && ((w.attackerIds.includes(a) && w.defenderIds.includes(b)) || (w.attackerIds.includes(b) && w.defenderIds.includes(a))))

type Placed = WorldEntity & { subregion?: string; region?: string }
/** 1 next door, down to 0.3 across the world. */
export function nearness(a: WorldEntity, b: WorldEntity): number {
  const x = a as Placed
  const y = b as Placed
  if (x.subregion && x.subregion === y.subregion) return 1
  const r = Math.PI / 180
  const c = Math.sin(a.latlng[0] * r) * Math.sin(b.latlng[0] * r) + Math.cos(a.latlng[0] * r) * Math.cos(b.latlng[0] * r) * Math.cos((a.latlng[1] - b.latlng[1]) * r)
  const km = Math.acos(clamp(c, -1, 1)) * 6371
  return km < 1500 ? 1 : km < 3000 ? 0.75 : km < 6000 ? 0.5 : 0.3
}

export interface Threat {
  value: number
  /** What drives it, strongest first. */
  why: string[]
}
/** How dangerous `observerId` considers `subjectId`. */
export function threatOf(state: WorldState, observerId: string, subjectId: string): Threat {
  const o = state.entities[observerId]
  const s = state.entities[subjectId]
  if (!o || !s || observerId === subjectId || !isAlive(s)) return { value: 0, why: [] }
  const parts: [number, string][] = []
  const near = nearness(o, s)
  const reach = Math.max(near, s.military.equipment.ships >= 200 || s.military.equipment.aircraft >= 900 ? 0.6 : 0)
  const ratio = militaryStrength(s) / Math.max(1, militaryStrength(o))
  parts.push([clamp(15 + 20 * Math.log10(Math.max(0.05, ratio)), 0, 50) * reach, ratio >= 1.5 ? `its forces are about ${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)} times as strong` : 'its forces are comparable'])
  const op = opinionOf(state, observerId, subjectId)
  parts.push([op <= -50 ? 28 : op <= -20 ? 14 : op >= 50 ? -14 : op >= 20 ? -6 : 0, op < 0 ? 'relations are poor' : 'relations are good'])
  if (areAllied(state, observerId, subjectId)) parts.push([-18, 'it is an ally'])
  const theirs = doctrineFor(s)
  if ((theirs.claims ?? []).includes(observerId)) parts.push([25, 'it claims our territory'])
  if ((doctrineFor(o).rivals ?? []).includes(subjectId)) parts.push([12, 'it is a long-standing rival'])
  if (atWarTogether(state, observerId, subjectId)) parts.push([40, 'we are at war'])
  const c = conductOf(state, subjectId)
  parts.push([c.aggression * 0.4 * reach, 'its recent aggression'])
  const growth = c.usualSpendUsd > 0 ? defenceBudgetUsd(s) / c.usualSpendUsd - 1 : 0
  parts.push([clamp(growth * 16, 0, 26) * reach, `its defence budget is up ${Math.round(growth * 100)}%`])
  parts.push([Math.max(0, s.military.mobilizationLevel - 40) * 0.2 * near, 'its forces are mobilized'])
  if (forcesOf(s).warheads > 0 && !forcesOf(o).warheads && op < 10) parts.push([8, 'it has nuclear weapons'])
  const value = clamp(parts.reduce((a, [v]) => a + v, 0), 0, 100)
  return { value: Math.round(value), why: parts.filter(([v]) => v >= 3).sort((a, b) => b[0] - a[0]).map(([, w]) => w) }
}

// ------------------------------------------------------ keeping your word
export const TREATY_NAME: Record<Treaty['type'], string> = {
  defense_pact: 'mutual defence pact', trade_agreement: 'trade agreement', peace_treaty: 'peace treaty', non_aggression: 'non-aggression pact', economic_union: 'economic union',
  military_base: 'military base agreement', arms_sale: 'arms contract', un_support: 'pledge of support at the UN', guarantee: 'security guarantee', technology: 'technology partnership', border_settlement: 'border settlement',
}
const FORBIDS_WAR = new Set<Treaty['type']>(['defense_pact', 'non_aggression', 'guarantee', 'economic_union'])
/** Years a peace treaty rules out a new war. */
const PEACE_YEARS = 5
export const treatiesBetween = (state: WorldState, a: string, b: string): Treaty[] => Object.values(state.treaties).filter((t) => t.active && t.memberIds.includes(a) && t.memberIds.includes(b))
/** Whether attacking `b` would break something `a` has signed. */
export function boundByPact(state: WorldState, a: string, b: string): Treaty | null {
  return treatiesBetween(state, a, b).find((t) => FORBIDS_WAR.has(t.type) || (t.conditions ?? []).some((c) => c === 'sovereignty' || c === 'non_aggression') || (t.type === 'peace_treaty' && state.turn - t.signedTurn < PEACE_YEARS * TICKS_PER_YEAR)) ?? null
}

/** Whether a sober government would not dare attack `b`: it is a nuclear
 *  power, or those who promised to defend it are one or are far stronger. */
export function deterred(state: WorldState, a: string, b: string): boolean {
  const arms = (id: string) => forcesOf(state.entities[id]).warheads
  if (arms(b) > 0) return true
  const behind = new Set<string>()
  for (const t of Object.values(state.treaties)) {
    if (!t.active) continue
    const promised = t.type === 'guarantee' ? t.memberIds[1] === b : state.entities[b].allianceIds.includes(t.id)
    if (promised) for (const m of t.memberIds) if (m !== a && m !== b && state.entities[m] && isAlive(state.entities[m])) behind.add(m)
  }
  let strength = 0
  for (const m of behind) {
    if (arms(m) > 0) return true
    strength += militaryStrength(state.entities[m])
  }
  return strength > militaryStrength(state.entities[a]) * 1.5
}

/** Ends a treaty. When a side breaks it, everyone takes note. */
export function endTreaty(state: WorldState, t: Treaty, turn: number, reason: string, brokenById?: string): void {
  t.active = false
  t.endTurn = turn
  t.endReason = reason
  for (const id of t.memberIds) {
    const e = state.entities[id]
    if (!e) continue
    e.allianceIds = e.allianceIds.filter((x) => x !== t.id)
    for (const other of t.memberIds) {
      const rel = e.relations.find((r) => r.otherEntityId === other)
      if (rel?.status === 'allied' && !areAllied(state, id, other)) rel.status = rel.opinion > 40 ? 'friendly' : 'neutral'
    }
  }
  if (!brokenById) return
  t.brokenById = brokenById
  changeConduct(state, brokenById, { credibility: -18, prestige: -4 })
  for (const id of t.memberIds) if (id !== brokenById) {
    adjustOpinion(state, id, brokenById, -20)
    remember(state, id, brokenById, 'broken_treaty', -22, `Broke the ${TREATY_NAME[t.type]}`, turn)
  }
}

/** War on a treaty partner tears up everything signed with it. */
export function breakTreatiesByWar(state: WorldState, actorId: string, targetId: string, turn: number): void {
  const broken: Treaty[] = []
  for (const t of treatiesBetween(state, actorId, targetId)) {
    if (t.memberIds.length > 2) continue // larger alliances: war.ts takes the aggressor out
    const forbidden = boundByPact(state, actorId, targetId)
    endTreaty(state, t, turn, 'war', forbidden ? actorId : undefined)
    if (forbidden) broken.push(t)
  }
  if (!broken.length) return
  const A = state.entities[actorId].name
  const T = state.entities[targetId].name
  pushNews(state, turn, `${A} Breaks Its ${TREATY_NAME[broken[0].type].replace(/\b\w/g, (c) => c.toUpperCase())} With ${T}`, `By attacking ${T}, ${A} has torn up ${broken.length > 1 ? `${broken.length} agreements` : `the ${TREATY_NAME[broken[0].type]}`} between them. Other governments will weigh its signature more carefully.`, [actorId, targetId], { category: 'diplomacy', importance: 'major', consequences: [`${A}'s word counts for less in future negotiations`] })
}
