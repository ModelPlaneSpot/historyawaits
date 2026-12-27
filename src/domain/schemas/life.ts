import { z } from 'zod'
import { Portfolio } from './portfolio'

/** Public and diplomatic life (sim/life): visits, embassies, statements,
 *  protest notes, aid requests, mourning, parades, visas, scholarships. */
export const StateVisit = z.object({
  id: z.string(),
  guestId: z.string(),
  hostId: z.string(),
  turn: z.number().int(),
  /** 'asked': the player still has to answer. */
  status: z.enum(['asked', 'planned', 'done', 'cancelled', 'declined']),
  guest: z.string(),
  topic: z.string(),
  result: z.string().nullable(),
})
export type StateVisit = z.infer<typeof StateVisit>

export const AidRequest = z.object({
  id: z.string(),
  fromId: z.string(),
  toId: z.string(),
  kind: z.enum(['financial', 'humanitarian']),
  usd: z.number(),
  why: z.string(),
  turn: z.number().int(),
  dueTurn: z.number().int(),
  status: z.enum(['open', 'granted', 'refused']),
  givenUsd: z.number(),
})
export type AidRequest = z.infer<typeof AidRequest>

export const DiplomaticNote = z.object({
  id: z.string(),
  kind: z.enum(['protest', 'condemnation']),
  /** One government for a protest; any number for a condemnation. */
  fromIds: z.array(z.string()),
  toId: z.string(),
  why: z.string(),
  turn: z.number().int(),
  answer: z.enum(['regret', 'rejected', 'ignored']).nullable(),
  /** The player's last day to answer. */
  dueTurn: z.number().int().nullable(),
})
export type DiplomaticNote = z.infer<typeof DiplomaticNote>

export const LeaderStatement = z.object({ id: z.string(), turn: z.number().int(), countryId: z.string(), speaker: z.string(), text: z.string(), topic: z.string(), tone: z.enum(['support', 'criticism', 'calm', 'condolence', 'congratulation']), aboutId: z.string().nullable() })
export type LeaderStatement = z.infer<typeof LeaderStatement>

export const Scholarship = z.object({ fromId: z.string(), toId: z.string().nullable(), name: z.string(), seats: z.number().int(), sinceTurn: z.number().int(), untilTurn: z.number().int().nullable(), costUsd: z.number() })
export type Scholarship = z.infer<typeof Scholarship>

export const VisaRule = z.enum(['free', 'required', 'strict', 'banned'])
export type VisaRule = z.infer<typeof VisaRule>

export const PublicLife = z.object({
  /** Country -> countries where it has an embassy. */
  posts: z.record(z.string(), z.array(z.string())),
  /** "A|B": A's ambassador to B is called home until this turn. */
  recalled: z.record(z.string(), z.number()),
  visits: z.array(StateVisit),
  aid: z.array(AidRequest),
  notes: z.array(DiplomaticNote),
  statements: z.array(LeaderStatement),
  scholarships: z.array(Scholarship),
  /** "host|visitor" -> the rule, where it differs from the usual one. */
  visas: z.record(z.string(), z.object({ rule: VisaRule, turn: z.number().int() })),
  tragedies: z.array(z.object({ countryId: z.string(), turn: z.number().int(), deaths: z.number(), why: z.string(), mourned: z.boolean() })),
  mourning: z.array(z.object({ countryId: z.string(), turn: z.number().int(), untilTurn: z.number().int(), why: z.string() })),
  parades: z.array(z.object({ countryId: z.string(), turn: z.number().int(), why: z.string(), worried: z.array(z.string()) })),
  works: z.array(z.object({ countryId: z.string(), turn: z.number().int(), completeTurn: z.number().int(), title: z.string(), costUsd: z.number() })),
  /** Every change of minister, newest last. */
  cabinet: z.array(z.object({ countryId: z.string(), turn: z.number().int(), portfolio: Portfolio, out: z.string(), in: z.string(), why: z.string() })),
  /** The last 13 month ends: credit score and leader approval. */
  marks: z.record(z.string(), z.object({ credit: z.array(z.number()), approval: z.array(z.number()) })),
})
export type PublicLife = z.infer<typeof PublicLife>
