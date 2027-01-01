import type { Geo, PairRecord, WorldState } from '@/domain/schemas'
import { governmentCamp, RIVALRIES, rivalryOf } from '@/domain/geopolitics'
import { doctrineFor } from '@/igpt/doctrines'
import { isAlive } from '@/igpt/context'
import { TICKS_PER_YEAR } from '../../gameDate'
import { isSanctioning } from '../../modules/diplomacy'
import { ENERGY_GOODS, GOOD_INDEX } from '../goods'
import { clamp, round } from '../ids'
import { landDispute, commonEnemy, type LandDispute } from '../geopolitics'
import { importDependence } from '../markets'
import { opinionOf } from '../negotiation'
import { atWarTogether, conductOf, relationLevel, treatiesBetween, TREATY_NAME } from '../relations'
import { BORDER_DISPUTES, PAST_WARS } from './data'

/**
 * The record of relations between every two countries. What is remembered
 * for ever (trust, wars, incidents) is stored for pairs with a history; the
 * rest is read from the world, so it can never disagree with it. A pair
 * with nothing on record still has a full dossier: an ordinary relationship.
 */
export const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`)
export const emptyGeo = (): Geo => ({ pairs: {}, trend: [], postures: {}, decisions: [], seen: 0, last: {} })
export const geoOf = (s: WorldState): Geo => (s.sim!.geo ??= emptyGeo())
export const mutual = (s: WorldState, a: string, b: string): number => (opinionOf(s, a, b) + opinionOf(s, b, a)) / 2
const INCIDENTS_KEPT = 8

const BORDERS = new Map(BORDER_DISPUTES.map(([a, b, what]) => [pairKey(a, b), what]))
/** Any territorial dispute between two countries: land held or claimed on the
 *  map, or a long-standing quarrel over a border or a stretch of sea (`soft`),
 *  until the two settle it. */
export function territorialIssue(s: WorldState, a: string, b: string): LandDispute & { soft: boolean } {
  const land = landDispute(s, a, b)
  if (land.serious) return { ...land, soft: false }
  const k = pairKey(a, b)
  const what = BORDERS.get(k)
  const open = !!what && !s.sim?.geo?.settled?.[k] && !treatiesBetween(s, a, b).some((t) => t.type === 'border_settlement')
  return { serious: open, text: open ? `the dispute over ${what}` : '', heldByA: 0, heldByB: 0, soft: open }
}
/** Trust between two governments, 0-100: slower than opinion, and lost by broken promises. */
export function trustBetween(s: WorldState, a: string, b: string): number {
  return s.sim?.geo?.pairs[pairKey(a, b)]?.trust ?? round(clamp(50 + mutual(s, a, b) * 0.25, 0, 100), 1)
}
/** Where trust is heading, from how the two have behaved. */
function trustGoal(s: WorldState, a: string, b: string, rec: PairRecord | undefined): number {
  const word = (conductOf(s, a).credibility + conductOf(s, b).credibility) / 2
  const recent = (rec?.wars ?? []).some((w) => w.to == null || (s.turn - w.to) / TICKS_PER_YEAR < 15)
  return clamp(50 + (word - 65) * 0.5 + mutual(s, a, b) * 0.4 + Math.min(20, treatiesBetween(s, a, b).length * 6) - (recent ? 12 : 0) - (atWarTogether(s, a, b) ? 30 : 0), 0, 100)
}
export function pairOf(s: WorldState, a: string, b: string): PairRecord {
  const g = geoOf(s)
  const k = pairKey(a, b)
  return (g.pairs[k] ??= { trust: round(trustGoal(s, a, b, undefined), 1), wars: [], incidents: [] })
}
/** Writes an event into the record of a pair; bad ones cost trust at once. */
export function noteIncident(s: WorldState, a: string, b: string, v: number, text: string, turn: number): void {
  if (!s.sim || a === b || !s.entities[a] || !s.entities[b]) return
  const p = pairOf(s, a, b)
  const same = p.incidents.find((x) => x.text === text && turn - x.turn < 60)
  if (same) { same.turn = turn; return }
  p.incidents.push({ turn, v: round(v, 1), text })
  // The gravest events are kept longest.
  if (p.incidents.length > INCIDENTS_KEPT) {
    const weakest = p.incidents.slice(0, -3).reduce((m, x, i, l) => (Math.abs(x.v) < Math.abs(l[m].v) ? i : m), 0)
    p.incidents.splice(weakest, 1)
  }
  if (v < 0) p.trust = round(clamp(p.trust + v * 0.6, 0, 100), 1)
}

/** Monthly: new memories and wars go on record, trust follows conduct. */
export function keepRecords(s: WorldState, turn: number): void {
  const g = geoOf(s)
  const N = (id: string) => s.entities[id]?.name ?? id
  for (const m of s.sim!.memories ?? []) {
    if (m.turn <= g.seen || Math.abs(m.weight) < 5) continue
    // Memories are written from the holder's side ("Broke the pact").
    noteIncident(s, m.holderId, m.aboutId, m.weight, `${N(m.holderId)} about ${N(m.aboutId)}: “${m.text}”`, m.turn)
  }
  recordWars(s)
  for (const [k, p] of Object.entries(g.pairs)) {
    const [a, b] = k.split('|')
    if (!s.entities[a] || !s.entities[b]) continue // kept: history does not vanish with a country
    const goal = trustGoal(s, a, b, p)
    // Trust is lost fast and won back slowly.
    p.trust = round(p.trust + (goal - p.trust) * (goal < p.trust ? 0.08 : 0.03), 1)
  }
  g.seen = turn
  const lastTrend = g.trend[g.trend.length - 1]
  if (!lastTrend || turn - lastTrend.turn >= 30) {
    g.trend.push({ turn, op: watchedOpinions(s) })
    if (g.trend.length > 5) g.trend.shift()
  }
  for (const [k, t] of Object.entries(g.last)) if (turn - t > TICKS_PER_YEAR * 3) delete g.last[k]
}

/** Every war between two states goes on the record of each pair in it. */
export function recordWars(s: WorldState): void {
  const g = geoOf(s)
  const N = (id: string) => s.entities[id]?.name ?? id
  for (const w of Object.values(s.wars)) {
    if (w.isCivilWar || (!w.active && (w.endTurn ?? 0) <= g.seen)) continue
    for (const a of w.attackerIds) for (const b of w.defenderIds) {
      if (!s.entities[a] || !s.entities[b]) continue
      const p = pairOf(s, a, b)
      const has = p.wars.find((x) => x.from === w.startTurn)
      if (!has) p.wars.push({ from: w.startTurn, to: w.active ? null : w.endTurn, text: w.id === 'WAR-RUS-UKR-0' ? 'Russia\'s full-scale invasion of Ukraine, begun in 2022' : `${N(w.attackerIds[0])} attacked ${N(w.defenderIds[0])}` })
      else if (!w.active) has.to = w.endTurn
    }
  }
}

/** Mutual opinion of every pair where there is something to follow. */
export function watchedOpinions(s: WorldState): Record<string, number> {
  const op: Record<string, number> = {}
  for (const e of Object.values(s.entities)) {
    if (!isAlive(e)) continue
    for (const r of e.relations) {
      const k = pairKey(e.id, r.otherEntityId)
      if (k in op || !s.entities[r.otherEntityId] || !isAlive(s.entities[r.otherEntityId])) continue
      const v = mutual(s, e.id, r.otherEntityId)
      if (Math.abs(v) >= 12) op[k] = Math.round(v)
    }
  }
  return op
}
/** Change in mutual opinion over about a year (or as long as is known). */
export function pairTrend(s: WorldState, a: string, b: string): number | null {
  const first = s.sim?.geo?.trend[0]
  if (!first || s.turn - first.turn < 20) return null
  const then = first.op[pairKey(a, b)]
  return then == null ? null : Math.round(mutual(s, a, b) - then)
}

// ------------------------------------------------------------ dependence
/** How much `a` would lose if its business with `b` stopped, 0-100, with the reasons. */
export function dependence(s: WorldState, a: string, b: string): { value: number; why: string[] } {
  const n = s.sim?.nations[a]
  const e = s.entities[a]
  if (!n || !e) return { value: 0, why: [] }
  const why: string[] = []
  let v = 0
  const open = clamp((n.trade.importsUsd + n.trade.exportsUsd) / Math.max(1, e.economy.gdpUsd), 0.1, 1.2)
  const out = n.trade.exportPartners.indexOf(b)
  const inn = n.trade.importPartners.indexOf(b)
  if (out >= 0) { v += (26 - out * 4) * (0.5 + open * 0.6); why.push(out === 0 ? 'its largest export market' : 'one of its main export markets') }
  if (inn >= 0) { v += (20 - inn * 3) * (0.5 + open * 0.6); why.push(inn === 0 ? 'its largest supplier' : 'one of its main suppliers') }
  const energy = importDependence(n, ENERGY_GOODS)
  const supplies = (s.sim?.energyDeals ?? []).filter((d) => d.active && d.buyerId === a && d.supplierId === b)
  if (supplies.length) { v += 18 + energy * 20; why.push(`the supplier of its ${[...new Set(supplies.map((d) => d.good))].join(' and ')} under contract`) }
  else if (inn >= 0 && energy > 0.3) {
    const o = s.sim?.nations[b]
    if (o && ['oil', 'gas'].some((g) => o.trade.exports[GOOD_INDEX[g as 'oil']] - o.trade.imports[GOOD_INDEX[g as 'oil']] > 15)) { v += energy * 18; why.push('the source of much of its energy') }
  }
  const inv = n.investment?.from.findIndex(([id]) => id === b) ?? -1
  if (inv >= 0) { v += 10 - inv * 1.5; why.push('a major investor there') }
  if (treatiesBetween(s, a, b).some((t) => t.type === 'economic_union') || sharedOrgs(s, a, b, 'economic_union').length) { v += 12; why.push('part of the same common market') }
  return { value: Math.round(clamp(v, 0, 100)), why }
}
export const sharedOrgs = (s: WorldState, a: string, b: string, kind?: string) => Object.values(s.sim?.orgs ?? {}).filter((o) => o.active && o.kind !== 'global' && (!kind || o.kind === kind) && o.memberIds.includes(a) && o.memberIds.includes(b))

/** How alike the two governments are in system and camp, 0-100. */
export function compatibility(s: WorldState, a: string, b: string): { value: number; why: string[] } {
  const A = s.entities[a].government.type
  const B = s.entities[b].government.type
  const why: string[] = []
  let v = 50
  const ca = governmentCamp(A)
  const cb = governmentCamp(B)
  if (A === B) { v += 20; why.push('the same form of government') }
  else if (ca && cb) { v += ca === cb ? 10 : -20; why.push(ca === cb ? 'similar political systems' : 'opposed political systems') }
  const x = s.sim?.nations[a]?.power?.bloc ?? null
  const y = s.sim?.nations[b]?.power?.bloc ?? null
  if (x && y) { v += x === y ? 18 : -18; why.push(x === y ? 'the same power bloc' : 'different power blocs') }
  const clubs = sharedOrgs(s, a, b).filter((o) => o.kind !== 'trade')
  if (clubs.length) { v += Math.min(14, clubs.length * 6); why.push(`both in ${clubs.slice(0, 2).map((o) => o.abbrev ?? o.name).join(' and ')}`) }
  return { value: Math.round(clamp(v, 0, 100)), why }
}

/** What the two want together. */
export function sharedInterests(s: WorldState, a: string, b: string): string[] {
  const out: string[] = []
  const enemy = commonEnemy(s, a, b)
  if (enemy) out.push(`Both have to reckon with ${s.entities[enemy].name}`)
  const d1 = dependence(s, a, b).value
  const d2 = dependence(s, b, a).value
  if (d1 >= 20 && d2 >= 20) out.push('Both economies need the trade between them')
  const oa = s.sim?.nations[a]?.ai.objectives ?? []
  const ob = s.sim?.nations[b]?.ai.objectives ?? []
  const both = (k: string) => oa.some((o) => o.kind === k) && ob.some((o) => o.kind === k)
  if (both('expand_trade')) out.push('Both look for new markets')
  if (both('energy_security')) out.push('Both need secure energy supplies')
  const org = sharedOrgs(s, a, b).find((o) => o.kind === 'defense' || o.kind === 'security' || o.kind === 'economic_union')
  if (org) out.push(`Both have a stake in ${org.name}`)
  return out
}

export interface Dossier {
  opinion: number
  level: string
  trend: number | null
  trust: number
  compatibility: { value: number; why: string[] }
  dependenceA: { value: number; why: string[] }
  dependenceB: { value: number; why: string[] }
  rivalry: string | null
  dispute: string | null
  treaties: string[]
  sanctions: string[]
  interests: string[]
  wars: { years: string; text: string; from: number; to: number | null }[]
  incidents: PairRecord['incidents']
  /** Whether one of them refuses to recognize the other as a state. */
  recognition: string | null
}
/** Everything on file about any two countries. */
export function dossier(s: WorldState, a: string, b: string): Dossier {
  const rec = s.sim?.geo?.pairs[pairKey(a, b)]
  const N = (id: string) => s.entities[id]?.name ?? id
  const r = rivalryOf(a, b)
  const order = s.sim?.order?.rivalries.find((x) => pairKey(x.a, x.b) === pairKey(a, b))
  const land = territorialIssue(s, a, b)
  const op = Math.round(mutual(s, a, b))
  return {
    opinion: op, level: relationLevel(op), trend: pairTrend(s, a, b), trust: Math.round(trustBetween(s, a, b)),
    compatibility: compatibility(s, a, b), dependenceA: dependence(s, a, b), dependenceB: dependence(s, b, a),
    rivalry: r ? r.causes.join('; ') : order && order.heat >= 30 ? order.why : (doctrineFor(s.entities[a]).rivals ?? []).includes(b) || (doctrineFor(s.entities[b]).rivals ?? []).includes(a) ? 'one sees the other as a long-term adversary' : null,
    dispute: land.serious ? land.text : null,
    treaties: [...treatiesBetween(s, a, b).filter((t) => t.type !== 'peace_treaty').map((t) => (t.memberIds.length > 2 ? `${TREATY_NAME[t.type]} (${t.memberIds.length} members)` : TREATY_NAME[t.type])), ...sharedOrgs(s, a, b).filter((o) => o.kind !== 'trade').map((o) => o.name)],
    sanctions: [...(isSanctioning(s, a, b) ? [`${N(a)} sanctions ${N(b)}`] : []), ...(isSanctioning(s, b, a) ? [`${N(b)} sanctions ${N(a)}`] : [])],
    interests: sharedInterests(s, a, b),
    wars: [...PAST_WARS.filter((w) => pairKey(w[0], w[1]) === pairKey(a, b)).map((w) => ({ years: w[2] === w[3] ? `${w[2]}` : `${w[2]}–${w[3] ?? ''}`, text: w[4], from: -1, to: -1 as number | null })), ...(rec?.wars ?? []).map((w) => ({ years: '', text: w.text, from: w.from, to: w.to }))],
    incidents: [...(rec?.incidents ?? [])].reverse(),
    recognition: [[a, b], [b, a]].map(([x, y]) => { const by = s.sim?.affairs?.recognized[y]; return s.entities[y]?.kind === 'disputed_entity' && by ? `${N(x)} ${by.includes(x) ? 'recognizes' : 'does not recognize'} ${N(y)} as a state` : null }).find(Boolean) ?? null,
  }
}

/** Opens a record for every pair with a reason to have one. */
export function seedRecords(s: WorldState): void {
  const g = geoOf(s)
  const start = new Set<string>()
  const add = (a: string, b: string) => { if (a !== b && s.entities[a] && s.entities[b]) start.add(pairKey(a, b)) }
  for (const r of RIVALRIES) add(r.a, r.b)
  for (const w of PAST_WARS) add(w[0], w[1])
  for (const x of BORDER_DISPUTES) add(x[0], x[1])
  for (const e of Object.values(s.entities)) {
    const d = doctrineFor(e)
    for (const x of [...(d.rivals ?? []), ...(d.claims ?? []), ...(d.protects ?? [])]) add(e.id, x)
    for (const r of e.relations) if (Math.abs(r.opinion) >= 25) add(e.id, r.otherEntityId)
  }
  for (const t of Object.values(s.treaties)) if (t.active) for (const a of t.memberIds) for (const b of t.memberIds) add(a, b)
  for (const x of Object.values(s.sanctions)) add(x.actorId, x.targetId)
  for (const k of start) { const [a, b] = k.split('|'); pairOf(s, a, b) }
  for (const w of PAST_WARS) {
    const p = g.pairs[pairKey(w[0], w[1])]
    // Old wars weigh less the longer ago they were.
    if (p) p.trust = round(clamp(p.trust - clamp((30 - (2027 - (w[3] ?? 2027))) * 0.4, 1, 12), 0, 100), 1)
  }
}
