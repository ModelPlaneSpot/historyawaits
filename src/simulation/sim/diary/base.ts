import type { DiaryKind, WorldEntity, WorldState } from '@/domain/schemas'
import { turnToDate } from '../../gameDate'
import { clamp } from '../ids'
import { areAllied, nearness } from '../relations'
import { living, nameOf, op, tell, type Round } from '../order/base'
import { leaderOf } from '../order/leaders'
import { hasEmbassy, isRecalled } from '../life/abroad'
import { KINDS } from './data'
import { diaryOf, jot } from './store'

/** One look at the world: everything between `from` and now is new. */
export interface Day extends Round { from: number; picks: { weight: number; ids: string[]; title: string; text: string; kind: DiaryKind }[] }

/** Writes an entry. The weightiest foreign ones, and whatever concerns the
 *  player, also reach the news (see publish). */
export function add(r: Day, kind: DiaryKind, ids: string[], title: string, text: string, weight = 1): void {
  jot(r.state, kind, ids, title, text, r.turn)
  r.picks.push({ kind, ids, title, text, weight })
}
export function publish(r: Day, foreign: number): void {
  const me = r.state.playerEntityId
  const l = [...r.picks].sort((a, b) => b.weight - a.weight)
  const mine = l.filter((p) => p.ids.includes(me)).slice(0, 4)
  const rest = l.filter((p) => !p.ids.includes(me) && p.weight >= 2).slice(0, foreign)
  for (const p of [...mine, ...rest]) {
    const g = KINDS[p.kind].group
    tell(r.state, r.turn, p.title, p.text, p.ids, { category: g === 'military' ? 'military' : g === 'economy' ? 'economy' : g === 'diplomacy' ? 'diplomacy' : 'politics', importance: 'minor' })
  }
}

export const isPlayer = (r: Day, id: string): boolean => id === r.state.playerEntityId
export const pickOne = <T,>(r: Day, l: T[]): T | null => (l.length ? l[Math.min(l.length - 1, Math.floor(r.rng() * l.length))] : null)
export function weighted<T>(r: Day, l: T[], w: (x: T) => number): T | null {
  const v = l.map((x) => Math.max(0, w(x)))
  const sum = v.reduce((a, x) => a + x, 0)
  if (!(sum > 0)) return null
  let x = r.rng() * sum
  for (let i = 0; i < l.length; i++) if ((x -= v[i]) <= 0) return l[i]
  return l[l.length - 1]
}
const size = (e: WorldEntity) => Math.sqrt(e.economy.gdpUsd / 1e9)
/** A government other than the player's, larger ones more often. */
export const someone = (r: Day, ok: (e: WorldEntity) => boolean = () => true): WorldEntity | null => weighted(r, r.alive.filter((e) => !e.isPlayerControlled && ok(e)), size)
/** A partner for it: near, important and on the right terms. */
export function partner(r: Day, a: WorldEntity, ok: (e: WorldEntity, opinion: number) => boolean): WorldEntity | null {
  return weighted(r, r.alive.filter((e) => e.id !== a.id && ok(e, op(r, a.id, e.id))), (e) => size(e) * nearness(a, e) ** 2 * (e.isPlayerControlled ? 2 : 1))
}
export const foes = (state: WorldState, a: string, b: string): boolean => Object.values(state.wars).some((w) => w.active && ((w.attackerIds.includes(a) && w.defenderIds.includes(b)) || (w.attackerIds.includes(b) && w.defenderIds.includes(a))))
/** The two sides of a war that is still fought. */
export const recently = (state: WorldState, kind: DiaryKind, ids: string[], ticks: number): boolean => diaryOf(state).entries.some((e) => e.kind === kind && state.turn - e.turn < ticks && ids.every((x) => e.ids.includes(x)))
export const talking = (state: WorldState, a: string, b: string): boolean => !foes(state, a, b) && !isRecalled(state, a, b) && !isRecalled(state, b, a) && (hasEmbassy(state, a, b) || hasEmbassy(state, b, a))

export const boss = (state: WorldState, id: string): string => leaderOf(state, id)?.name ?? `the leader of ${nameOf(state, id)}`
export function minister(state: WorldState, id: string, pf: 'foreign' | 'defense'): string {
  const p = state.sim!.nations[id]?.cabinet[pf]
  const n = p ? state.sim!.people[p] : null
  return n?.alive ? n.name : `the ${pf === 'foreign' ? 'foreign' : 'defence'} minister of ${nameOf(state, id)}`
}
/** What two governments have to talk about, from the state of the world. */
export function matter(state: WorldState, a: string, b: string, rng: () => number): string {
  const A = state.entities[a]
  const B = state.entities[b]
  const o = A.relations.find((x) => x.otherEntityId === b)?.opinion ?? 0
  const l: string[] = []
  const war = Object.values(state.wars).find((w) => w.active && living(state, w.attackerIds[0]) && living(state, w.defenderIds[0]) && ![...w.attackerIds, ...w.defenderIds].some((x) => x === a || x === b))
  if (war) l.push(`the war between ${nameOf(state, war.attackerIds[0])} and ${nameOf(state, war.defenderIds[0])}`)
  if (o < -20) l.push('ways to calm the tension between them', 'open disputes')
  if (areAllied(state, a, b)) l.push('common defence', 'security in their region')
  if (nearness(A, B) === 1) l.push('border traffic', 'cooperation between their regions')
  if (oily(A) !== oily(B)) l.push('energy supplies')
  if (o > -20) l.push('trade', 'investment', 'student exchange', 'research')
  return l[Math.min(l.length - 1, Math.floor(rng() * l.length))]
}
/** Repeating a gesture soon after counts for less. */
export function fresh(state: WorldState, id: string, key: string, turn: number, span = 60): number {
  const b = state.sim!.nations[id].bonuses
  const k = clamp((turn - (b[key] ?? -9999)) / span, 0.1, 1)
  b[key] = turn
  return k
}
/** Calendar days that passed in this look, as MM-DD. */
export function daysPassed(from: number, turn: number): string[] {
  const end = turnToDate(turn).getTime()
  const n = Math.min(40, Math.max(1, turn - from) * 3)
  return Array.from({ length: n }, (_, i) => new Date(end - i * 864e5).toISOString().slice(5, 10))
}
export const yearOf = (turn: number): number => turnToDate(turn).getUTCFullYear()
export const monthOf = (turn: number): number => turnToDate(turn).getUTCMonth() + 1
const oily = (e: WorldEntity) => Math.max(e.economy.resources.oil ?? 0, e.economy.resources.naturalGas ?? 0) > 60
/** Capitals as in a headline: "an Air Defence System". */
export const headline = (t: string): string => t.replace(/(^|\s)(?!(?:a|an|the|of|and|against)\s)([a-z])/g, (_, s: string, c: string) => s + c.toUpperCase())
export const a_ = (t: string): string => `${/^[aeiou]/i.test(t) ? 'an' : 'a'} ${t}`
export const cap = (t: string): string => t[0].toUpperCase() + t.slice(1)
