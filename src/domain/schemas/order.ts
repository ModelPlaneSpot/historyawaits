import { z } from 'zod'
import { Portfolio } from './portfolio'

/**
 * The world order: power blocs, rivalries, neutrality, armed forces policy,
 * straits, secret pacts, ultimatums, the United Nations and what each
 * country is striving for (sim/order). All optional in the save.
 */

/** What one nation adds. */
export const AmbitionKind = z.enum(['regional_power', 'economy_rank', 'join_org', 'trade_route', 'reunify', 'energy', 'prosperity', 'debt', 'culture', 'technology', 'military', 'stability'])
export type AmbitionKind = z.infer<typeof AmbitionKind>
export const Ambition = z.object({
  kind: AmbitionKind,
  /** A country, an organization or a strait. */
  targetId: z.string().nullable(),
  title: z.string(),
  why: z.string(),
  startTurn: z.number().int(),
  dueTurn: z.number().int(),
  start: z.number(),
  goal: z.number(),
  now: z.number(),
  status: z.enum(['active', 'achieved', 'failed', 'dropped']),
})
export type Ambition = z.infer<typeof Ambition>

export const NationPower = z.object({
  /** Closeness to each great power, 0-100. */
  ties: z.record(z.string(), z.number()),
  /** Old bonds behind them (shared history, bases, doctrine), fading over decades. */
  roots: z.record(z.string(), z.number()),
  /** The great power whose bloc it belongs to; null: non-aligned. */
  bloc: z.string().nullable(),
  blocSince: z.number().int(),
  /** Political course, 0-100: freedom, free market, nationalism. */
  axis: z.object({ liberty: z.number(), market: z.number(), nation: z.number() }),
  ambition: Ambition.nullable(),
  past: z.array(Ambition),
  /** Where weapons and spare parts come from; shares sum to 1. */
  arms: z.object({ home: z.number(), from: z.record(z.string(), z.number()), plan: z.string().nullable() }),
  /** Skilled workers: stock (100 at the start) and yearly net flow per 1,000 people. */
  talent: z.object({ index: z.number(), net: z.number(), programme: z.boolean() }),
  /** Living standards, 0-100. */
  living: z.number(),
  living0: z.number(),
  /** The leader whose character currently shapes policy. */
  leaderId: z.string().nullable(),
})
export type NationPower = z.infer<typeof NationPower>

export const Rivalry = z.object({
  a: z.string(),
  b: z.string(),
  /** 0-100. */
  heat: z.number(),
  since: z.number().int(),
  why: z.string(),
  /** Defence burden (% of GDP) at the last yearly look. */
  pctA: z.number(),
  pctB: z.number(),
  raceSince: z.number().int().nullable(),
  calmYears: z.number().int(),
})
export type Rivalry = z.infer<typeof Rivalry>

export const Strait = z.object({
  /** Share of traffic held up, 0-100. */
  blocked: z.number(),
  cause: z.string(),
  byId: z.string().nullable(),
  untilTurn: z.number().int(),
  /** Navies escorting ships. */
  escorts: z.array(z.string()),
})
export type Strait = z.infer<typeof Strait>

export const SecretPact = z.object({
  id: z.string(),
  aId: z.string(),
  bId: z.string(),
  kind: z.enum(['defence', 'intelligence', 'arms']),
  turn: z.number().int(),
  /** Governments that have found out. */
  knownTo: z.array(z.string()),
  exposedTurn: z.number().int().nullable(),
})
export type SecretPact = z.infer<typeof SecretPact>

export const Demand = z.enum(['lift_sanctions', 'end_nuclear', 'cut_ties', 'disarm', 'pay'])
export type Demand = z.infer<typeof Demand>
export const Ultimatum = z.object({
  id: z.string(),
  fromId: z.string(),
  toId: z.string(),
  demand: Demand,
  /** Country the demand is about (whom to break with). */
  aboutId: z.string().nullable(),
  usd: z.number().nullable(),
  turn: z.number().int(),
  dueTurn: z.number().int(),
  status: z.enum(['open', 'accepted', 'rejected', 'settled', 'withdrawn']),
  outcome: z.string().nullable(),
})
export type Ultimatum = z.infer<typeof Ultimatum>

export const Tender = z.object({
  id: z.string(),
  buyerId: z.string(),
  item: z.enum(['fighters', 'tanks', 'frigates', 'submarines', 'air_defence']),
  quantity: z.number().int(),
  usd: z.number(),
  turn: z.number().int(),
  dueTurn: z.number().int(),
  /** Bidder -> terms offered. */
  bids: z.record(z.string(), z.enum(['standard', 'discount', 'technology'])),
  winnerId: z.string().nullable(),
  why: z.string().nullable(),
})
export type Tender = z.infer<typeof Tender>

export const UnKind = z.enum(['condemn', 'ceasefire', 'sanctions', 'peacekeepers', 'humanitarian', 'nonproliferation', 'health', 'passage', 'talks', 'climate', 'development'])
export type UnKind = z.infer<typeof UnKind>
export const UnVote = z.enum(['yes', 'no', 'abstain'])
export type UnVote = z.infer<typeof UnVote>
/** A change to a draft, proposed before the vote. */
export const UnAmendment = z.object({ byId: z.string(), kind: z.enum(['soften', 'strengthen', 'aid']), turn: z.number().int(), accepted: z.boolean() })
export type UnAmendment = z.infer<typeof UnAmendment>
export const UnResolution = z.object({
  id: z.string(),
  no: z.number().int(),
  kind: UnKind,
  /** Security Council (binding, with vetoes) or General Assembly. */
  council: z.boolean(),
  proposerId: z.string(),
  subjectIds: z.array(z.string()),
  title: z.string(),
  why: z.string(),
  turn: z.number().int(),
  voteTurn: z.number().int(),
  /** Before the vote: promises won by lobbying and the player's choice. */
  pledges: z.record(z.string(), UnVote),
  votes: z.record(z.string(), UnVote),
  passed: z.boolean().nullable(),
  vetoedBy: z.array(z.string()),
  effect: z.string().nullable(),
  /** Voters whose seat was empty at the vote. */
  absent: z.array(z.string()).optional(),
  amendments: z.array(UnAmendment).optional(),
  /** What the speeches in the hall have changed, about -0.12 to 0.12. */
  mood: z.number().optional(),
  sessionId: z.string().optional(),
})
export type UnResolution = z.infer<typeof UnResolution>

export const UnSessionKind = z.enum(['general', 'emergency', 'security', 'economy', 'climate', 'humanitarian', 'territory', 'sanctions', 'nuclear'])
export type UnSessionKind = z.infer<typeof UnSessionKind>
export const UnStance = z.enum(['for', 'against', 'neutral'])
export type UnStance = z.infer<typeof UnStance>
export const UnSpeech = z.object({ id: z.string(), turn: z.number().int(), countryId: z.string(), speaker: z.string(), role: z.string(), stance: UnStance, text: z.string(), draftId: z.string().nullable() })
export type UnSpeech = z.infer<typeof UnSpeech>
/** A meeting in the hall of the General Assembly or the Security Council. */
export const UnSession = z.object({
  id: z.string(),
  no: z.number().int(),
  kind: UnSessionKind,
  council: z.boolean(),
  title: z.string(),
  /** Countries it is about. */
  aboutIds: z.array(z.string()),
  callerId: z.string(),
  turn: z.number().int(),
  closesTurn: z.number().int(),
  closedTurn: z.number().int().nullable(),
  agenda: z.array(z.string()),
  invited: z.array(z.string()),
  /** Speakers waiting for the floor; a written speech is read out in turn. */
  queue: z.array(z.object({ id: z.string(), text: z.string().nullable(), stance: UnStance.nullable() })),
  speeches: z.array(UnSpeech),
  /** What the president of the meeting said, newest last. */
  chair: z.array(z.object({ turn: z.number().int(), text: z.string() })),
  outcome: z.string().nullable(),
})
export type UnSession = z.infer<typeof UnSession>
/** Someone who holds an office of the United Nations. */
export const UnOfficer = z.object({ name: z.string(), countryId: z.string(), gender: z.enum(['m', 'f']), since: z.number().int(), real: z.boolean(), acting: z.boolean().optional(), terms: z.number().int().optional() })
export type UnOfficer = z.infer<typeof UnOfficer>

/** What a partner wants for joining the player's government. */
export const CoalitionDemand = z.object({ partyId: z.string(), ministry: Portfolio, policy: z.enum(['welfare', 'tax_cut', 'borders', 'climate', 'education', 'defence']) })
export type CoalitionDemand = z.infer<typeof CoalitionDemand>
export const CoalitionTalks = z.object({
  leadId: z.string(),
  turn: z.number().int(),
  dueTurn: z.number().int(),
  options: z.array(z.object({ id: z.string(), partners: z.array(z.string()), seats: z.number(), demands: z.array(CoalitionDemand) })),
  chosen: z.string().nullable(),
})
export type CoalitionTalks = z.infer<typeof CoalitionTalks>

export const WorldOrder = z.object({
  /** Great powers, strongest first, with their share of world power (%). */
  poles: z.array(z.object({ id: z.string(), share: z.number() })),
  /** target -> power -> influence points 0-100. */
  influence: z.record(z.string(), z.record(z.string(), z.number())),
  /** Leading country of each region of the world. */
  regional: z.record(z.string(), z.string()),
  rivalries: z.array(Rivalry),
  straits: z.record(z.string(), Strait),
  secrets: z.array(SecretPact),
  ultimatums: z.array(Ultimatum),
  tenders: z.array(Tender),
  un: z.object({ seats: z.array(z.string()), nextNo: z.number().int(), resolutions: z.array(UnResolution),
    /** Last year of each elected Council member's term, and the year of the last election. */
    terms: z.record(z.string(), z.number().int()).optional(),
    seatYear: z.number().int().optional(),
    sessions: z.array(UnSession).optional(),
    /** President of the General Assembly, and the number of its yearly session. */
    president: UnOfficer.optional(),
    assembly: z.number().int().optional(),
    chief: UnOfficer.optional(),
  }),
  /** Agreements limiting nuclear arsenals. */
  limits: z.array(z.object({ aId: z.string(), bId: z.string(), cap: z.number(), turn: z.number().int(), untilTurn: z.number().int() })),
  coalition: CoalitionTalks.nullable(),
})
export type WorldOrder = z.infer<typeof WorldOrder>
