import type { Portfolio, PublicLife, WorldState } from '@/domain/schemas'

/** The records of public life. Kept free of other systems, so that events,
 *  people and orders can write to it without import cycles. */
export const emptyLife = (): PublicLife => ({ posts: {}, recalled: {}, visits: [], aid: [], notes: [], statements: [], scholarships: [], visas: {}, tragedies: [], mourning: [], parades: [], works: [], cabinet: [], marks: {} })
export const lifeOf = (state: WorldState): PublicLife => (state.sim!.life ??= emptyLife())
export const KEEP = 80
/** Adds to a list and drops the oldest entries. */
export function keep<T>(list: T[], item: T, max = KEEP): T {
  list.push(item)
  if (list.length > max) list.splice(0, list.length - max)
  return item
}

/** A loss the country may mourn: many dead at once, or its leader. */
export function grieve(state: WorldState, countryId: string, deaths: number, why: string, turn: number): void {
  const life = state.sim?.life
  const e = state.entities[countryId]
  if (!life || !e) return
  if (deaths !== 0 && deaths < Math.max(25, Math.min(300, e.population.total * 2e-7))) return
  keep(life.tragedies, { countryId, turn, deaths, why, mourned: false }, 40)
}
export function noteMinister(state: WorldState, countryId: string, portfolio: Portfolio, out: string, into: string, why: string, turn: number): void {
  const life = state.sim?.life
  if (life) keep(life.cabinet, { countryId, turn, portfolio, out, in: into, why }, 160)
}
