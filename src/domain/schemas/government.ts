import { z } from 'zod'
import { Ideology } from './common'

export const GovernmentType = z.enum([
  'democracy',
  'authoritarian',
  'monarchy',
  'theocracy',
  'military_junta',
  'communist_state',
  'failed_state',
])
export type GovernmentType = z.infer<typeof GovernmentType>

export const PoliticalParty = z.object({
  id: z.string(),
  name: z.string(),
  ideology: Ideology,
  approval: z.number().min(0).max(100),
  seatShare: z.number().min(0).max(100).optional(),
  ruling: z.boolean(),
})
export type PoliticalParty = z.infer<typeof PoliticalParty>

/** power: holds executive power. shared: real but secondary power.
 *  mostly_ceremonial: formal reserve powers, rarely used. ceremonial: symbolic. */
export const PowerRole = z.enum(['power', 'shared', 'mostly_ceremonial', 'ceremonial'])
export type PowerRole = z.infer<typeof PowerRole>

export const Government = z.object({
  type: GovernmentType,
  headOfState: z.string(),
  /** Real officeholders (scripts/data/leaders.json) carry titles and, where
   *  the roles are separate, a head of government. Optional: older saves and
   *  states created mid-game (rebels, new countries) don't have them. */
  headOfStateTitle: z.string().nullable().optional(),
  headOfGovernment: z.string().nullable().optional(),
  headOfGovernmentTitle: z.string().nullable().optional(),
  /** Who actually holds power (scripts/build-leaders.ts). */
  headOfStateRole: PowerRole.optional(),
  headOfGovernmentRole: PowerRole.nullable().optional(),
  powerNote: z.string().nullable().optional(),
  /** Real party data (scripts/data/parties.json): 'parties' -- support starts
   *  from seat shares; 'summary' -- described in words (one-party, factional
   *  or clan-based systems); 'none' -- no parties operate. */
  partySystem: z.enum(['parties', 'summary', 'none']).optional(),
  partyNote: z.string().nullable().optional(),
  /** e.g. "Parliament election, 2025-02". */
  partySource: z.string().nullable().optional(),
  rulingPartyId: z.string().nullable(),
  stability: z.number().min(0).max(100),
  coupRisk: z.number().min(0).max(100),
  electionDueTurn: z.number().int().nullable(),
})
export type Government = z.infer<typeof Government>
