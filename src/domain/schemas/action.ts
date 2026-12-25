import { z } from 'zod'
import { UnitType } from './common'

export const ActionType = z.enum([
  // Military
  'declare_war',
  'launch_offensive',
  'propose_peace',
  'mobilize',
  'demobilize',
  'set_readiness',
  'build_units',
  'set_military_spending',
  // Territory
  'annex',
  'cede_territory',
  'grant_independence',
  // Diplomacy
  'sign_treaty',
  'form_alliance',
  'break_alliance',
  'recognize',
  'withdraw_recognition',
  'improve_relations',
  'sanction',
  'lift_sanction',
  'send_aid',
  'transfer_equipment',
  'request_assistance',
  'downgrade_relations',
  // Government
  'declare_emergency',
  'martial_law',
  'reshuffle_cabinet',
  'reform_program',
  'military_exercise',
  // Economy
  'set_tax_rate',
  'invest_abroad',
  'provide_loan',
  'request_loan',
  'nationalize',
  'enact_policy',
  'start_project',
  'cancel_project',
  'repeal_policy',
  'revoke_emergency',
  'privatize',
  // Research
  'research_tech',
  // Politics / organizations
  'dissolve_organization',
  'call_election',
  // Living world (sim/): trade, research, politics, space, diplomacy,
  // intelligence, crises. Parameters: target (a country or organization id),
  // percent / quantity, and note (the specific good, technology, portfolio,
  // mission, conference "kind|invitee,invitee", operation or response).
  'set_tariff',
  'impose_embargo',
  'lift_embargo',
  'release_reserves',
  'stockpile_reserves',
  'start_research',
  'set_research_budget',
  'appoint_minister',
  'dismiss_minister',
  'constitutional_reform',
  'found_space_agency',
  'launch_space_mission',
  'set_space_budget',
  'organize_conference',
  'join_organization',
  'leave_organization',
  'found_organization',
  'found_intel_agency',
  'set_intel_budget',
  'intel_operation',
  'crisis_response',
  // Public finance, society and companies. note = the budget line, company
  // id or sector; percent = % of GDP, the interest rate or openness 0-100;
  // quantity = the retirement age.
  'set_budget_line',
  'set_interest_rate',
  'set_bank_independence',
  'set_immigration_policy',
  'set_retirement_age',
  'set_tax_type',
  'nationalize_company',
  'privatize_company',
  'bail_out_company',
  'subsidize_industry',
  // Orders of the newer systems: note = "kind" or "kind|detail" (sim/civicOrders.ts).
  'civic_order',
  // Meta
  'end_turn',
  /** Understood the player's intent (and which category it falls in) but this
   *  build doesn't simulate it -- e.g. intelligence operations, specific
   *  troop-to-border positioning, naval/air/ground operation distinctions,
   *  military bases as discrete objects. Never silently ignored; always
   *  reported honestly rather than faked. */
  'unsupported',
  'unknown',
])
export type ActionType = z.infer<typeof ActionType>

export const TreatyKind = z.enum(['defense_pact', 'trade_agreement', 'peace_treaty', 'non_aggression'])
export type TreatyKind = z.infer<typeof TreatyKind>

/**
 * One simulation-ready step. Both the local AI parser and the deterministic
 * fallback parser produce these -- neither has any function that can mutate
 * world state, this is only ever a *candidate*, checked by actionValidator
 * before anything is applied. A single player message can decompose into
 * several of these (see StructuredPlan below) for compound commands.
 */
export const StructuredAction = z.object({
  actor: z.string().describe('Entity id performing the action, usually the player entity'),
  action: ActionType,
  target: z.string().nullable().describe('Entity id or region id the action targets'),
  organization: z.string().nullable().describe('Name/id of a non-state organization, if referenced'),
  treatyType: TreatyKind.nullable(),
  quantity: z.number().nullable(),
  unit: UnitType.nullable(),
  percent: z.number().nullable(),
  note: z.string().nullable().describe('Free-text context for an "unsupported" action, e.g. what category it falls in'),
})
export type StructuredAction = z.infer<typeof StructuredAction>

/** An ordered list of steps decomposed from one player message (see spec
 *  section 8: "mobilize troops, move to the border, raise spending, sign a
 *  treaty" -> 4 steps). Executed in order; each step is independently
 *  validated, so a later step failing doesn't undo an earlier one that
 *  already succeeded. */
export const StructuredPlan = z.object({
  steps: z.array(StructuredAction).max(8),
})
export type StructuredPlan = z.infer<typeof StructuredPlan>

export const ParseResult = z.object({
  ok: z.boolean(),
  plan: StructuredPlan.nullable(),
  /** >=0.8 auto-executes, 0.5-0.8 asks the player to confirm the
   *  interpretation first, <0.5 asks a clarifying question instead of
   *  guessing (see command/types.ts ConfidenceTier). */
  confidence: z.number().min(0).max(1),
  raw: z.string(),
  error: z.string().nullable(),
  /** Set when an entity/region reference was ambiguous (e.g. two countries
   *  are both plausible fuzzy matches) -- the player should answer this
   *  directly rather than the command being retried from scratch. */
  clarificationQuestion: z.string().nullable(),
  /** Plain-English restatement of `plan`, shown for medium-confidence
   *  interpretations so the player can confirm before it executes. */
  interpretedSummary: z.string().nullable(),
})
export type ParseResult = z.infer<typeof ParseResult>
