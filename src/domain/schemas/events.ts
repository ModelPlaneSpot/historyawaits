import { z } from 'zod'

/** International events (sim/events): what happened, why, to whom, what it
 *  does while it lasts, and who has answered how. */
export const EventCategory = z.enum(['diplomacy', 'military', 'politics', 'economy', 'energy', 'conflict', 'technology', 'disaster', 'transport', 'society'])
export type EventCategory = z.infer<typeof EventCategory>
export const EventSeverity = z.enum(['minor', 'moderate', 'major', 'critical'])
export type EventSeverity = z.infer<typeof EventSeverity>

/** A lasting effect on one country. growth and inflation in points a year,
 *  cost in % of GDP a year, mood in approval points. */
export const LastingEffect = z.object({ id: z.string(), key: z.enum(['growth', 'inflation', 'cost', 'mood']), v: z.number() })
export type LastingEffect = z.infer<typeof LastingEffect>

export const WorldEvent = z.object({
  id: z.string(),
  /** The kind of event (sim/events/catalog). */
  def: z.string(),
  category: EventCategory,
  severity: EventSeverity,
  /** Countries involved, in the roles the kind of event gives them. */
  ids: z.array(z.string()),
  /** Details fixed when it happened (a region, a good, a company...). */
  data: z.record(z.string(), z.union([z.string(), z.number()])),
  turn: z.number().int(),
  /** Its lasting effects end here, and it can no longer be answered. */
  untilTurn: z.number().int(),
  title: z.string(),
  body: z.string(),
  place: z.string(),
  /** The conditions that led to it. */
  why: z.array(z.string()),
  /** Chance that it would happen in a month like this one, 0-1. */
  chance: z.number(),
  effects: z.array(z.string()),
  lasting: z.array(LastingEffect),
  /** What has to be taken back when it ends. */
  undo: z.array(z.object({ kind: z.enum(['embargo', 'tariff']), a: z.string(), b: z.string(), v: z.number() })),
  /** 'proposal': waits for the player's yes or no; nothing has happened yet. */
  status: z.enum(['proposal', 'active', 'over', 'declined']),
  answers: z.array(z.object({ id: z.string(), opt: z.string(), text: z.string(), turn: z.number().int() })),
  /** Governments that have not answered yet, and when the AI ones will. */
  waiting: z.array(z.object({ id: z.string(), dueTurn: z.number().int() })),
  /** The player's last day to answer, and the game turn it was shown in. */
  decideBy: z.number().int().nullable(),
  shownAt: z.number().int(),
  outcome: z.string().nullable(),
})
export type WorldEvent = z.infer<typeof WorldEvent>
