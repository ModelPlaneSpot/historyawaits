import { z } from 'zod'
import { UnitType } from './common'

/**
 * Records of statecraft: who owned what and when, what countries remember
 * of each other, what has been agreed, proposed and said. All of it is part
 * of the save (WorldState.sim, WorldState.treaties).
 */

// ------------------------------------------------------------- territory
export const TransferKind = z.enum(['occupation', 'liberation', 'annexation', 'cession', 'restoration', 'independence'])
export type TransferKind = z.infer<typeof TransferKind>

/** One entry of the ownership history. */
export const OwnershipRecord = z.object({
  id: z.string(),
  turn: z.number().int(),
  kind: TransferKind,
  regionIds: z.array(z.string()),
  fromId: z.string(),
  toId: z.string(),
  /** People and yearly output that moved with the land (legal transfers). */
  people: z.number(),
  gdpUsd: z.number(),
  treatyId: z.string().nullable(),
  /** For annexations: how other governments took it. */
  recognizedBy: z.array(z.string()),
  rejectedBy: z.array(z.string()),
  /** Turn a later treaty gave the land back. */
  reversedTurn: z.number().int().nullable(),
})
export type OwnershipRecord = z.infer<typeof OwnershipRecord>

// ---------------------------------------------------------------- memory
export const MemoryKind = z.enum(['invasion', 'annexation', 'broken_treaty', 'threat', 'aid', 'trade', 'dispute', 'promise', 'broken_promise', 'war', 'support', 'sanctions', 'buildup', 'treaty', 'interference'])
export type MemoryKind = z.infer<typeof MemoryKind>
/** Something `holderId` remembers `aboutId` for; weight in opinion points. */
export const DiplomaticMemory = z.object({
  turn: z.number().int(),
  holderId: z.string(),
  aboutId: z.string(),
  kind: MemoryKind,
  weight: z.number(),
  text: z.string(),
})
export type DiplomaticMemory = z.infer<typeof DiplomaticMemory>

/** How a country has behaved, as the world sees it. */
export const Conduct = z.object({
  /** 0-100: invasions, annexations and threats; fades over years. */
  aggression: z.number(),
  /** 0-100: whether it keeps its word. */
  credibility: z.number(),
  /** 0-100, 50 is usual. */
  prestige: z.number(),
  /** Defence budget others are used to, USD a year. */
  usualSpendUsd: z.number(),
  government: z.string(),
})
export type Conduct = z.infer<typeof Conduct>

// ------------------------------------------------------------------ deals
export const DealKind = z.enum([
  'defense_pact', 'trade_agreement', 'non_aggression', 'economic_union', 'arms_purchase', 'arms_sale', 'military_base', 'border_settlement',
  'un_support', 'guarantee', 'technology', 'peace', 'aid', 'lift_sanctions', 'recognize_annexation',
])
export type DealKind = z.infer<typeof DealKind>

export const DealCondition = z.enum([
  'sovereignty', 'oversight', 'joint_planning', 'no_permanent_troops', 'technology', 'market_access', 'lift_sanctions', 'withdraw', 'non_aggression', 'payment', 'investment', 'time_limit',
])
export type DealCondition = z.infer<typeof DealCondition>

export const PeaceTerm = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('territory'), regionIds: z.array(z.string()), toId: z.string() }),
  z.object({ kind: z.literal('reparations'), fromId: z.string(), toId: z.string(), usd: z.number() }),
  z.object({ kind: z.literal('demilitarized'), regionIds: z.array(z.string()) }),
  z.object({ kind: z.literal('arms_limit'), countryId: z.string(), spendingPct: z.number() }),
  z.object({ kind: z.literal('recognition'), byId: z.string(), entityId: z.string() }),
  z.object({ kind: z.literal('withdrawal') }),
  z.object({ kind: z.literal('guarantee'), fromId: z.string(), toId: z.string() }),
  z.object({ kind: z.literal('government'), countryId: z.string() }),
  z.object({ kind: z.literal('prisoners') }),
  z.object({ kind: z.literal('trade') }),
  z.object({ kind: z.literal('non_aggression') }),
])
export type PeaceTerm = z.infer<typeof PeaceTerm>

/** What is on the table. `fromId` proposed it to `toId`. */
export const Deal = z.object({
  kind: DealKind,
  fromId: z.string(),
  toId: z.string(),
  unit: UnitType.nullable(),
  quantity: z.number().nullable(),
  /** Price, payment or aid. */
  usd: z.number().nullable(),
  regionIds: z.array(z.string()),
  conditions: z.array(DealCondition),
  /** Extra money the proposer pays under the 'payment' condition. */
  paymentUsd: z.number().nullable(),
  terms: z.array(PeaceTerm),
})
export type Deal = z.infer<typeof Deal>

export const TalkMessage = z.object({ turn: z.number().int(), from: z.enum(['us', 'them', 'record']), text: z.string() })
export type TalkMessage = z.infer<typeof TalkMessage>
/** The player's conversation with one government. */
export const Talk = z.object({
  messages: z.array(TalkMessage),
  /** On the table, waiting for the player's answer. */
  open: Deal.nullable(),
  /** Turn the last proposal of each kind was turned down. */
  refused: z.record(z.string(), z.number().int()),
  lastTurn: z.number().int(),
  unread: z.boolean(),
  /** The conversation (schemas/chat.ts) these talks are shown in. */
  chatId: z.string().optional(),
})
export type Talk = z.infer<typeof Talk>

/** The diplomatic record both countries keep. */
export const ProposalRecord = z.object({
  turn: z.number().int(),
  fromId: z.string(),
  toId: z.string(),
  kind: DealKind,
  outcome: z.enum(['accepted', 'rejected', 'countered']),
  text: z.string(),
  treatyId: z.string().nullable(),
})
export type ProposalRecord = z.infer<typeof ProposalRecord>

/** A call on an ally that has not been answered yet. */
export const Obligation = z.object({ warId: z.string(), allyId: z.string(), dueTurn: z.number().int() })
export type Obligation = z.infer<typeof Obligation>
