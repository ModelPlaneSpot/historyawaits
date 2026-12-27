import type { EventCategory, EventSeverity, NewsCategory } from '@/domain/schemas'
import type { Ctx, Scene } from './context'

/** Who decides that it happens. 'a': the first country's government.
 *  'both': two governments agree on it. 'none': nobody decides, it happens.
 *  What the player's own government would decide is put to the player. */
export type DecidedBy = 'a' | 'both' | 'none'
/** Where candidates come from. Pairs are [acting or first, other]. */
export type Pool = 'one' | 'big' | 'border' | 'foe' | 'friend' | 'cool' | 'trade' | 'war' | 'power' | 'aid'

export interface EventDef {
  id: string
  /** Number in the original list of 200. */
  no: number
  name: string
  cat: EventCategory
  sev: EventSeverity
  pool: Pool | ((scene: Scene) => string[][])
  by: DecidedBy
  /** How common it is where its conditions hold; 1 is usual. */
  rate?: number
  /** Months its effects last and it can be answered. */
  months: number
  /** Years before the same countries can see it again. */
  gap?: number
  news?: NewsCategory
  /** Points for the conditions that make it likely; 0: it cannot happen. */
  when: (c: Ctx) => number
  /** Headline and story. May store details in c.data. */
  tell: (c: Ctx) => [string, string]
  /** What it does at once and while it lasts. */
  run: (c: Ctx) => void
  /** Ways to answer (events/answers.ts), for the second country, and for the
   *  first when nobody decided the event. */
  answers?: string
  /** The first country's own list, where the two are in different
   *  positions; empty when it has nothing to answer. */
  answersA?: string
  /** What happens when its time is over, for agreements that are built. */
  finish?: (c: Ctx) => [string, string] | null
  /** Where it takes place; by default the first country. */
  place?: (c: Ctx) => string
}
