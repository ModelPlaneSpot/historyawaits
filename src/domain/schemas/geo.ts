import { z } from 'zod'

/** The permanent record of relations between countries and of what their
 *  governments decided and why (sim/geo). */
export const PairRecord = z.object({
  /** How far the two governments rely on each other's word, 0-100. */
  trust: z.number(),
  /** Wars between the two, oldest first; `to` is null while it lasts. */
  wars: z.array(z.object({ from: z.number().int(), to: z.number().int().nullable(), text: z.string() })),
  /** What happened between them, newest last; v: opinion points at the time. */
  incidents: z.array(z.object({ turn: z.number().int(), v: z.number(), text: z.string() })),
})
export type PairRecord = z.infer<typeof PairRecord>

export const PostureKind = z.enum(['war', 'recover', 'deter', 'align', 'expand', 'engage', 'consolidate'])
export type PostureKind = z.infer<typeof PostureKind>

export const GeoDecision = z.object({
  turn: z.number().int(),
  actorId: z.string(),
  targetId: z.string().nullable(),
  /** An IGPT move, or crisis / talks / alliance_exit. */
  kind: z.string(),
  summary: z.string(),
  reasons: z.array(z.string()),
  posture: PostureKind.nullable(),
})
export type GeoDecision = z.infer<typeof GeoDecision>

export const Geo = z.object({
  /** "A|B", ids in alphabetical order. Pairs without a record have no history of note. */
  pairs: z.record(z.string(), PairRecord),
  /** Mutual opinion of the pairs that matter, every three months. */
  trend: z.array(z.object({ turn: z.number().int(), op: z.record(z.string(), z.number()) })),
  /** The general line of each government, and since when. */
  postures: z.record(z.string(), z.object({ kind: PostureKind, since: z.number().int() })),
  decisions: z.array(GeoDecision),
  /** Turn up to which memories have been written into the record. */
  seen: z.number().int(),
  /** When something was last reported or tried: "kind|A|B". */
  last: z.record(z.string(), z.number()),
  /** Border disputes of long standing that were settled: pair -> turn. */
  settled: z.record(z.string(), z.number()).optional(),
})
export type Geo = z.infer<typeof Geo>
