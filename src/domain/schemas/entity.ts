import { z } from 'zod'
import { Government, PoliticalParty } from './government'
import { Economy } from './economy'
import { Military } from './military'
import { Population } from './population'
import { Relation } from './diplomacy'
import { DataConfidence } from './common'

/**
 * A WorldEntity is anything the player (or an AI) can act as/on: a sovereign
 * country, or a non-UN disputed territory (Taiwan, Kosovo, Palestine, etc.)
 * that is selectable and simulated the same way but carries extra claim state.
 */
export const PolicyId = z.enum(['universal_healthcare', 'free_education', 'welfare_expansion', 'pension_increase', 'universal_basic_income', 'austerity'])
export type PolicyId = z.infer<typeof PolicyId>

/** A social/fiscal policy in force (see simulation/modules/policies.ts). */
export const NationalPolicy = z.object({ id: PolicyId, enactedTurn: z.number().int().min(0) })

/** Emergency rule in force: since when, and until when (null = until revoked). */
export const EmergencyStatus = z.object({
  kind: z.enum(['emergency', 'martial_law']),
  sinceTurn: z.number().int().min(0),
  untilTurn: z.number().int().nullable(),
})
export type EmergencyStatus = z.infer<typeof EmergencyStatus>

export const ProjectType = z.enum([
  'residential_district', 'commercial_district', 'industrial_district', 'financial_district', 'tech_park', 'university_district', 'logistics_district', 'tourism_district', 'government_district', 'regional_programme',
  'artificial_island', 'new_city', 'industrial_corridor', 'metro',
  'factory', 'railway', 'highway', 'port', 'airport', 'power_plant', 'infrastructure',
  'hospital', 'school', 'university',
  'military_base', 'air_base', 'naval_base', 'aircraft_carrier', 'submarine', 'destroyer',
  'high_speed_rail', 'nuclear_plant', 'smr_plant', 'fusion_plant', 'solar_farm', 'wind_farm',
  'research_center', 'data_center', 'industrial_zone', 'logistics_hub', 'launch_site',
  'ammunition_plant', 'armour_factory', 'aircraft_factory', 'shipyard', 'dam',
  'missile_factory', 'electronics_plant', 'vehicle_factory',
])
export type ProjectType = z.infer<typeof ProjectType>

/** A construction project (see simulation/modules/projects.ts): paid when
 *  ordered, takes effect when completeTurn is reached. */
export const Project = z.object({
  id: z.string(),
  type: ProjectType,
  quantity: z.number().int().min(1),
  costUsd: z.number().min(0),
  startTurn: z.number().int().min(0),
  completeTurn: z.number().int().min(0),
  status: z.enum(['in_progress', 'completed', 'cancelled']),
  note: z.string().nullable(),
  /** Months lost so far, and the latest reason (sim/development.ts). */
  delayMonths: z.number().optional(),
  delayReason: z.string().optional(),
  /** Extra paid for dearer materials, USD. */
  overrunUsd: z.number().optional(),
  /** A foreign partner paying part of it (joint venture or loan). */
  partnerId: z.string().optional(),
  partnerUsd: z.number().optional(),
  /** The city it is built in (sim/cities.ts), and for a line the city it runs to. */
  cityId: z.string().optional(),
  toCityId: z.string().optional(),
  /** The region a development programme is for. */
  regionId: z.string().optional(),
})
export type Project = z.infer<typeof Project>

const WorldEntityBase = z.object({
  id: z.string(),
  name: z.string(),
  officialName: z.string(),
  capital: z.string(),
  flagCode: z.string(),
  /** Fixed for the entity's lifetime -- the single source of truth for its
   *  color everywhere in the UI (map, panels, diplomacy, news, etc). Never
   *  reassigned, so it survives save/load and stays stable across a game. */
  mapColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  latlng: z.tuple([z.number(), z.number()]),
  government: Government,
  parties: z.array(PoliticalParty),
  economy: Economy,
  military: Military,
  population: Population,
  relations: z.array(Relation),
  allianceIds: z.array(z.string()),
  territoryRegionIds: z.array(z.string()),
  isPlayerControlled: z.boolean(),
  dataConfidence: DataConfidence,
  /** Optional so older saves load unchanged. */
  policies: z.array(NationalPolicy).optional(),
  emergency: EmergencyStatus.nullable().optional(),
  projects: z.array(Project).optional(),
  /** Ongoing budget lines of the living-world systems (research, space
   *  agency, intelligence, infrastructure upkeep, organization dues), % of
   *  GDP a year; set monthly by sim/budget.ts. */
  programSpendingPctGdp: z.number().optional(),
  /** Declared neutral, or gave neutrality up; absent: as it was in 2027. */
  stance: z.enum(['neutral', 'engaged']).optional(),
  /** How the current leader's character shifts the country's usual conduct. */
  leaderBias: z.object({ aggression: z.number(), risk: z.number(), diplomacy: z.number(), economy: z.number(), military: z.number() }).optional(),
  /** Today's rivals; absent: the historical ones. */
  rivalIds: z.array(z.string()).optional(),
  /** Revenue beyond taxes (tariffs), % of GDP a year. */
  extraRevenuePctGdp: z.number().optional(),
  /** Average interest on the public debt, % a year; set monthly by
   *  sim/finance.ts from bond yields. */
  debtInterestPct: z.number().optional(),
  /** The tax level public services are sized for, % of GDP. Spending grows
   *  or shrinks towards a new tax rate over years, not at once. */
  servicesTaxPct: z.number().optional(),
  /** Units completed during the campaign, by project type. */
  built: z.record(z.string(), z.number()).optional(),
})

export const Country = WorldEntityBase.extend({
  kind: z.literal('country'),
  cca2: z.string().length(2),
  cca3: z.string().length(3),
  region: z.string(),
  subregion: z.string(),
  unMember: z.boolean(),
})
export type Country = z.infer<typeof Country>

export const DisputedEntity = WorldEntityBase.extend({
  kind: z.literal('disputed_entity'),
  claimantIds: z.array(z.string()),
  controllerId: z.string().nullable(),
  recognitionCount: z.number().int().min(0),
  status: z.enum(['self_governing', 'occupied', 'contested', 'de_facto_independent']),
})
export type DisputedEntity = z.infer<typeof DisputedEntity>

export const WorldEntity = z.discriminatedUnion('kind', [Country, DisputedEntity])
export type WorldEntity = z.infer<typeof WorldEntity>
