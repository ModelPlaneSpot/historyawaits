import { z } from 'zod'
import { Portfolio } from './portfolio'
import { UnVote } from './order'

/** Public affairs (sim/affairs): what governments promise, accuse each other
 *  of, build, sell and owe, how ministers do, and what the world remembers. */
const at = { id: z.string(), turn: z.number().int() }

export const PolicyGoal = z.enum(['trade', 'alliances', 'peace', 'rights', 'energy', 'climate', 'region', 'strength', 'development'])
export type PolicyGoal = z.infer<typeof PolicyGoal>

export const Mediation = z.object({
  ...at, aId: z.string(), bId: z.string(),
  /** Who was asked to mediate. */
  byId: z.string(),
  why: z.string(), dueTurn: z.number().int(),
  status: z.enum(['open', 'success', 'failed', 'declined']), result: z.string().nullable(),
})
export type Mediation = z.infer<typeof Mediation>

export const AllianceRow = z.object({ ...at, treatyId: z.string(), aId: z.string(), bId: z.string(), why: z.string(), untilTurn: z.number().int(), settled: z.boolean() })
export type AllianceRow = z.infer<typeof AllianceRow>

/** An accusation of breaking an agreement. */
export const Charge = z.object({ ...at, key: z.string(), byId: z.string(), againstId: z.string(), what: z.string(), /** Whether the facts bear it out. */ proven: z.boolean() })
export type Charge = z.infer<typeof Charge>

export const Invitation = z.object({
  ...at, kind: z.enum(['summit', 'conference', 'visit']), fromId: z.string(), guestIds: z.array(z.string()), topic: z.string(),
  dueTurn: z.number().int(), heldTurn: z.number().int(), status: z.enum(['open', 'accepted', 'declined', 'held']), result: z.string().nullable(),
})
export type Invitation = z.infer<typeof Invitation>

/** A government that came to power without an election, and who deals with it. */
export const NewRegime = z.object({ countryId: z.string(), turn: z.number().int(), what: z.string(), yes: z.array(z.string()), no: z.array(z.string()) })
export type NewRegime = z.infer<typeof NewRegime>

export const RenewItem = z.enum(['tanks', 'aircraft', 'ships', 'artillery', 'air_defence'])
export type RenewItem = z.infer<typeof RenewItem>
export const Renewal = z.object({
  ...at, countryId: z.string(), item: RenewItem, /** Share of the stock to be renewed, 0-1. */ share: z.number(), costUsd: z.number(), paidUsd: z.number(),
  dueTurn: z.number().int(), delays: z.number().int(), checked: z.boolean(), done: z.boolean(),
})
export type Renewal = z.infer<typeof Renewal>

export const Fleet = z.object({ ...at, ownerId: z.string(), seaId: z.string(), ships: z.number().int(), mission: z.enum(['presence', 'escort', 'deterrence']), untilTurn: z.number().int().nullable() })
export type Fleet = z.infer<typeof Fleet>

export const Pledge = z.object({
  ...at, countryId: z.string(), goal: z.enum(['growth', 'jobs', 'prices', 'debt', 'corruption', 'health', 'education', 'defence', 'calm']),
  start: z.number(), target: z.number(), dueTurn: z.number().int(), status: z.enum(['open', 'kept', 'broken']), end: z.number().nullable(),
})
export type Pledge = z.infer<typeof Pledge>

export const Inquiry = z.object({ ...at, countryId: z.string(), personId: z.string(), name: z.string(), portfolio: Portfolio, what: z.string(), dueTurn: z.number().int(), status: z.enum(['open', 'guilty', 'cleared']) })
export type Inquiry = z.infer<typeof Inquiry>

export const PartyPact = z.object({ ...at, countryId: z.string(), aId: z.string(), bId: z.string(), a: z.string(), b: z.string(), kind: z.enum(['list', 'merger']), over: z.boolean() })
export type PartyPact = z.infer<typeof PartyPact>

export const RegionalVote = z.object({ ...at, countryId: z.string(), results: z.array(z.object({ regionId: z.string(), partyId: z.string(), before: z.string().nullable() })), gains: z.number().int() })
export type RegionalVote = z.infer<typeof RegionalVote>

export const Forecast = z.object({ turn: z.number().int(), dueTurn: z.number().int(), growth: z.number(), inflation: z.number(), jobless: z.number(), gdpUsd: z.number() })
export type Forecast = z.infer<typeof Forecast>

export const LabourPact = z.object({ ...at, fromId: z.string(), toId: z.string(), sector: z.string(), workers: z.number().int(), untilTurn: z.number().int() })
export type LabourPact = z.infer<typeof LabourPact>

export const FlagDesign = z.object({ dir: z.enum(['h', 'v']), colors: z.array(z.string()), emblem: z.enum(['none', 'star', 'sun', 'crescent', 'circle']), emblemColor: z.string() })
export type FlagDesign = z.infer<typeof FlagDesign>

export const Affairs = z.object({
  nextNo: z.number().int(),
  seen: z.number().int(),
  // Between countries
  /** Reliability when it was last in the news. */
  trust: z.record(z.string(), z.number()),
  policies: z.record(z.string(), z.object({ turn: z.number().int(), goals: z.array(PolicyGoal), text: z.string() })),
  mediations: z.array(Mediation),
  rows: z.array(AllianceRow),
  charges: z.array(Charge),
  invites: z.array(Invitation),
  /** Country without full recognition -> governments that recognize it. */
  recognized: z.record(z.string(), z.array(z.string())),
  /** Kind of government at the last look, to notice changes. */
  regimes: z.record(z.string(), z.string()),
  newRegimes: z.array(NewRegime),
  /** Votes on new members of organizations. */
  ballots: z.array(z.object({ ...at, orgId: z.string(), aboutId: z.string(), votes: z.record(z.string(), UnVote), passed: z.boolean() })),
  // Armed forces
  alerts: z.record(z.string(), z.object({ level: z.number().int(), turn: z.number().int(), untilTurn: z.number().int(), why: z.string() })),
  renewals: z.array(Renewal),
  doctrines: z.record(z.string(), z.string()),
  doctrineLog: z.array(z.object({ countryId: z.string(), turn: z.number().int(), from: z.string(), to: z.string() })),
  sales: z.array(z.object({ turn: z.number().int(), sellerId: z.string(), buyerId: z.string(), item: z.string(), n: z.number(), usd: z.number() })),
  fleets: z.array(Fleet),
  // At home
  /** Minister -> [rating, starting figure of the field, turn appointed]. */
  ministers: z.record(z.string(), z.tuple([z.number(), z.number(), z.number()])),
  /** The last 13 month ends of the approval of the cabinet. */
  cabinet: z.record(z.string(), z.array(z.number())),
  regional: z.array(RegionalVote),
  /** Region -> party that governs it since the last regional election. */
  regionParty: z.record(z.string(), z.string()),
  pacts: z.array(PartyPact),
  pledges: z.array(Pledge),
  polls: z.record(z.string(), z.array(z.object({ turn: z.number().int(), shares: z.record(z.string(), z.number()) }))),
  inquiries: z.array(Inquiry),
  /** Country -> person chosen to follow the leader. */
  successors: z.record(z.string(), z.object({ personId: z.string(), turn: z.number().int() })),
  // Economy
  risk: z.record(z.string(), z.number()),
  topInvestor: z.record(z.string(), z.string()),
  moves: z.array(z.object({ turn: z.number().int(), companyId: z.string(), name: z.string(), fromId: z.string(), toId: z.string(), why: z.string() })),
  labour: z.array(LabourPact),
  forecasts: z.record(z.string(), Forecast),
  /** The forecast before, and what really happened. */
  scored: z.record(z.string(), z.object({ forecast: Forecast, growth: z.number(), inflation: z.number(), jobless: z.number() })),
  currencySeen: z.record(z.string(), z.number()),
  // The world
  flags: z.record(z.string(), z.object({ turn: z.number().int(), old: z.string(), design: FlagDesign, why: z.string() })),
  /** People in and around the capital, millions. */
  capitals: z.record(z.string(), z.number()),
  universities: z.array(z.object({ name: z.string(), countryId: z.string(), score: z.number(), base: z.number(), rank: z.number().int(), was: z.number().int() })),
  uniYear: z.number().int(),
  /** Quality of schools when the rankings began. */
  school0: z.record(z.string(), z.number()),
  loans: z.array(z.object({ ...at, work: z.string(), fromId: z.string(), toId: z.string(), untilTurn: z.number().int() })),
  censusCalls: z.record(z.string(), z.number()),
  sympathy: z.array(z.object({ countryId: z.string(), turn: z.number().int(), why: z.string(), deaths: z.number(), fromIds: z.array(z.string()), aid: z.array(z.tuple([z.string(), z.number()])) })),
})
export type Affairs = z.infer<typeof Affairs>
