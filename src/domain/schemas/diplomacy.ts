import { z } from 'zod'
import { DealCondition, PeaceTerm } from './statecraft'
import { UnitType } from './common'

export const RelationStatus = z.enum(['war', 'hostile', 'neutral', 'friendly', 'allied'])
export type RelationStatus = z.infer<typeof RelationStatus>

export const Relation = z.object({
  otherEntityId: z.string(),
  opinion: z.number().min(-100).max(100),
  status: RelationStatus,
  treatyIds: z.array(z.string()),
})
export type Relation = z.infer<typeof Relation>

export const TreatyType = z.enum(['defense_pact', 'trade_agreement', 'peace_treaty', 'non_aggression', 'economic_union', 'military_base', 'arms_sale', 'un_support', 'guarantee', 'technology', 'border_settlement'])
export type TreatyType = z.infer<typeof TreatyType>

export const Treaty = z.object({
  id: z.string(),
  type: TreatyType,
  memberIds: z.array(z.string()).min(2),
  signedTurn: z.number().int().min(0),
  active: z.boolean(),
  /** What was agreed, beyond the kind of treaty (sim/agreements.ts). The
   *  first member is the side that proposed it. */
  conditions: z.array(DealCondition).optional(),
  terms: z.array(PeaceTerm).optional(),
  /** Arms sales: goods still to be delivered by the seller. */
  delivery: z.object({ sellerId: z.string(), buyerId: z.string(), unit: UnitType, total: z.number(), left: z.number() }).optional(),
  /** Reparations still to be paid. */
  owed: z.object({ fromId: z.string(), toId: z.string(), usd: z.number(), monthlyUsd: z.number() }).optional(),
  /** Bases: the country the base is in, and whose it is. */
  base: z.object({ hostId: z.string(), operatorId: z.string(), rentUsd: z.number() }).optional(),
  endTurn: z.number().int().optional(),
  endReason: z.string().optional(),
  brokenById: z.string().optional(),
})
export type Treaty = z.infer<typeof Treaty>
