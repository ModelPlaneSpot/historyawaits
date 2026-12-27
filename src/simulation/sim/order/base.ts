import type { NationPower, WorldEntity, WorldOrder, WorldState } from '@/domain/schemas'
import { isAlive } from '@/igpt/context'
import { militaryStrength } from '../../modules/military'
import { pushNews, withArticles, type PushNewsOptions } from '../../modules/news'
import { clamp } from '../ids'

/**
 * What the modules of the world order share: the round's context (built once
 * a month, so nobody scans the world twice) and access to the records.
 */
export interface Round {
  state: WorldState
  turn: number
  rng: () => number
  order: WorldOrder
  alive: WorldEntity[]
  strength: Map<string, number>
  /** a|b -> opinion of a about b. */
  opinions: Map<string, number>
  atWar: Set<string>
  /** Reports about other countries still allowed this month. */
  news: number
}

export const emptyOrder = (): WorldOrder => ({ poles: [], influence: {}, regional: {}, rivalries: [], straits: {}, secrets: [], ultimatums: [], tenders: [], un: { seats: [], nextNo: 2801, resolutions: [] }, limits: [], coalition: null })
export const orderOf = (state: WorldState): WorldOrder => (state.sim!.order ??= emptyOrder())
export const powerOf = (state: WorldState, id: string): NationPower | undefined => state.sim?.nations[id]?.power
export const nameOf = (state: WorldState, id: string | null | undefined): string => (id ? (state.entities[id]?.name ?? id) : 'another country')
export const living = (state: WorldState, id: string): boolean => !!state.entities[id] && isAlive(state.entities[id])
export const fighting = (state: WorldState): Set<string> => new Set(Object.values(state.wars).filter((w) => w.active).flatMap((w) => [...w.attackerIds, ...w.defenderIds]))

export function newRound(state: WorldState, turn: number, rng: () => number): Round {
  const alive = Object.values(state.entities).filter(isAlive)
  const opinions = new Map<string, number>()
  for (const e of alive) for (const r of e.relations) opinions.set(`${e.id}|${r.otherEntityId}`, r.opinion)
  return { state, turn, rng, order: orderOf(state), alive, strength: new Map(alive.map((e) => [e.id, militaryStrength(e)])), opinions, atWar: fighting(state), news: 3 }
}
export const op = (r: Round, a: string, b: string): number => r.opinions.get(`${a}|${b}`) ?? 0

/** Reports something. Foreign matters share a small monthly allowance, so
 *  the news stays readable; what concerns the player always gets through. */
export function report(r: Round, headline: string, body: string, ids: string[], o: PushNewsOptions): boolean {
  if (!ids.includes(r.state.playerEntityId)) {
    if (r.news <= 0) return false
    r.news -= 1
  }
  tell(r.state, r.turn, headline, body, ids, o)
  return true
}
export function tell(state: WorldState, turn: number, headline: string, body: string, ids: string[], o: PushNewsOptions): void {
  pushNews(state, turn, headline, withArticles(body), ids, { ...o, causes: o.causes?.map(withArticles), consequences: o.consequences?.map(withArticles) })
}
export const unit = (v: number): number => clamp(v, 0, 100)
export const listed = (l: string[]): string => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}` : (l[0] ?? ''))
export const adjectiveless = (n: string): string => `${n}${n.endsWith('s') ? "'" : "'s"}`
