import { z } from 'zod'
import { StructuredAction } from './action'

/** State of the systems added by the Grand Civilization Expansion. All of it
 *  is optional in NationSim / SimState, so older saves stay valid. */

// ------------------------------------------------------------------- laws
export const Bill = z.object({
  id: z.string(),
  title: z.string(),
  /** The order carried out if the bill passes. */
  action: StructuredAction,
  /** -1 (right) to 1 (left): which parties like it. */
  lean: z.number(),
  introducedTurn: z.number().int(),
  voteTurn: z.number().int(),
  status: z.enum(['pending', 'passed', 'rejected', 'withdrawn', 'decreed']),
  /** Deals struck to win votes (0-2). */
  deals: z.number().int(),
  /** Seats for, % of all seats, by party; empty until the vote. */
  votes: z.record(z.string(), z.number()),
  forPct: z.number().nullable(),
  outcome: z.string().nullable(),
  /** Decided by the voters instead of parliament. */
  popular: z.boolean().optional(),
})
export type Bill = z.infer<typeof Bill>

// ----------------------------------------------------------------- labour
export const Strike = z.object({
  /** An industry, or 'general'. */
  sector: z.string(),
  startTurn: z.number().int(),
  endTurn: z.number().int(),
  /** Pay rise asked for, %. */
  demandPct: z.number(),
  workers: z.number(),
})
export type Strike = z.infer<typeof Strike>
export const NationLabor = z.object({
  /** Statutory minimum wage as % of the median wage; 0 = none. */
  minWagePct: z.number(),
  minWage0: z.number(),
  /** Real average wage, 1 = start. */
  realWage: z.number(),
  /** Pay rises, % a year. */
  wageGrowthPct: z.number(),
  /** Output per worker, 1 = start. */
  productivity: z.number(),
  unionPct: z.number(),
  /** Worker protection by law, 0 (hire and fire) to 100. */
  protection: z.number(),
  protection0: z.number(),
  workWeek: z.number(),
  /** Pay that has fallen behind, 0-100: what strikes come from. */
  anger: z.number(),
  strike: Strike.nullable(),
  strikesTotal: z.number().int(),
  history: z.array(z.number()),
})
export type NationLabor = z.infer<typeof NationLabor>

// -------------------------------------------------------------- epidemics
export const Epidemic = z.object({
  id: z.string(),
  name: z.string(),
  originId: z.string(),
  startTurn: z.number().int(),
  /** People each case infects when nobody is protected. */
  r0: z.number(),
  /** Deaths per infection with working hospitals. */
  ifr: z.number(),
  /** Vaccine development, 0-1; 1 = available. */
  vaccine: z.number(),
  vaccineTurn: z.number().int().nullable(),
  declaredPandemic: z.boolean(),
  endTurn: z.number().int().nullable(),
  deaths: z.number(),
  infected: z.number(),
})
export type Epidemic = z.infer<typeof Epidemic>
export const NationEpidemic = z.object({
  id: z.string(),
  /** Shares of the population. */
  infected: z.number(),
  recovered: z.number(),
  vaccinated: z.number(),
  deaths: z.number(),
  /** 0 none, 1 advice, 2 closures, 3 lockdown. */
  measures: z.number().int(),
  bordersClosed: z.boolean(),
  /** The player decides once they have given an order. */
  chosen: z.boolean(),
  sinceTurn: z.number().int(),
})
export type NationEpidemic = z.infer<typeof NationEpidemic>

// ----------------------------------------------------- climate and water
export const WorldClimate = z.object({
  co2Ppm: z.number(),
  /** Warming since pre-industrial times, degrees C. */
  tempC: z.number(),
  temp0: z.number(),
  emissionsMt: z.number(),
  /** Yearly: [year, temperature, emissions in Mt]. */
  history: z.array(z.tuple([z.number(), z.number(), z.number()])),
})
export type WorldClimate = z.infer<typeof WorldClimate>
export const NationClimate = z.object({
  /** CO2 a year, million tonnes. */
  co2Mt: z.number(),
  co20: z.number(),
  energy0: z.number(),
  fossil0: z.number(),
  /** USD per tonne. */
  carbonPrice: z.number(),
  netZeroYear: z.number().int().nullable(),
  /** Fine particles, micrograms per cubic metre. */
  pm25: z.number(),
  pm0: z.number(),
  /** Share of renewable fresh water used, %; above 40 is high stress. */
  waterStress: z.number(),
  water0: z.number(),
  /** Desalination, reuse and irrigation built, % of demand. */
  waterWorks: z.number(),
  /** Protection against floods, heat and drought, 0-100. */
  adaptation: z.number(),
  /** Harm from warming at this place, 0.2 (cool) to 2. */
  exposure: z.number(),
  droughtUntil: z.number().int().nullable(),
  /** Spending in progress, % of GDP a year: [adaptation, water, clean energy]. */
  spend: z.array(z.number()),
})
export type NationClimate = z.infer<typeof NationClimate>

// ------------------------------------------------- investment and lending
export const NationInvestment = z.object({
  /** Foreign-owned plants and firms here, and this country's abroad, USD. */
  inStock: z.number(),
  outStock: z.number(),
  /** New investment a year, USD. */
  inFlow: z.number(),
  outFlow: z.number(),
  /** Shares and bonds held by foreigners, USD, and money moving a year. */
  hotStock: z.number(),
  hotFlow: z.number(),
  /** How welcome foreign investors are by law, 0-100. */
  openness: z.number(),
  open0: z.number(),
  controls: z.boolean(),
  /** Largest investors and destinations: [country, USD a year]. */
  from: z.array(z.tuple([z.string(), z.number()])),
  to: z.array(z.tuple([z.string(), z.number()])),
})
export type NationInvestment = z.infer<typeof NationInvestment>

/** The world's investment ledger (sim/fdiWorld.ts): who owns what where. */
export const FdiWorld = z.object({
  /** Investment held, "investor|host" -> USD (the larger holdings only). */
  links: z.record(z.string(), z.number()),
  /** The largest new investments this month: [investor, host, USD a year]. */
  flows: z.array(z.tuple([z.string(), z.string(), z.number()])),
  /** Each large investor's holdings abroad, month by month (two years). */
  history: z.record(z.string(), z.array(z.number())),
  /** The largest investor in each country. */
  leaders: z.record(z.string(), z.string()),
  /** When a country's largest investor changed. */
  shifts: z.array(z.object({ turn: z.number().int(), hostId: z.string(), fromId: z.string(), toId: z.string() })),
  months: z.number().int(),
})
export type FdiWorld = z.infer<typeof FdiWorld>
export const RescueProgramme = z.object({
  startTurn: z.number().int(),
  endTurn: z.number().int(),
  totalUsd: z.number(),
  paidUsd: z.number(),
  /** Budget balance (% of GDP) promised for the next review. */
  targetPct: z.number(),
  nextReview: z.number().int(),
  missed: z.number().int(),
  status: z.enum(['active', 'suspended', 'completed', 'cancelled']),
})
export type RescueProgramme = z.infer<typeof RescueProgramme>
export const DevelopmentLoan = z.object({ id: z.string(), area: z.enum(['education', 'health', 'roads', 'water', 'power']), usd: z.number(), startTurn: z.number().int(), endTurn: z.number().int() })
export type DevelopmentLoan = z.infer<typeof DevelopmentLoan>

// ------------------------------------------------- funds, banks and zones
export const NationFund = z.object({ name: z.string(), usd: z.number(), start: z.number(), stockPct: z.number(), returnPct: z.number(), history: z.array(z.number()) })
export type NationFund = z.infer<typeof NationFund>
export const DevelopmentBank = z.object({ capitalUsd: z.number(), loansUsd: z.number(), badPct: z.number(), sector: z.string().nullable(), sinceTurn: z.number().int() })
export type DevelopmentBank = z.infer<typeof DevelopmentBank>
export const EconomicZone = z.object({ id: z.string(), regionId: z.string(), name: z.string(), sector: z.string().nullable(), sinceTurn: z.number().int(), investedUsd: z.number(), jobs: z.number() })
export type EconomicZone = z.infer<typeof EconomicZone>

// ------------------------------------------------- lobbying and clusters
export const LobbyRequest = z.object({
  id: z.string(),
  companyId: z.string(),
  ask: z.enum(['tax', 'subsidy', 'tariff', 'rules']),
  turn: z.number().int(),
  untilTurn: z.number().int(),
})
export type LobbyRequest = z.infer<typeof LobbyRequest>
export const CompanyScandal = z.object({ id: z.string(), companyId: z.string(), what: z.string(), severity: z.number(), turn: z.number().int(), untilTurn: z.number().int() })
export type CompanyScandal = z.infer<typeof CompanyScandal>
export const Cluster = z.object({ sector: z.string(), regionId: z.string(), strength: z.number() })
export type Cluster = z.infer<typeof Cluster>

// ------------------------------------------------- regions and separatism
export const Movement = z.object({
  id: z.string(),
  countryId: z.string(),
  /** The land's name ("Catalonia"). */
  name: z.string(),
  regionIds: z.array(z.string()),
  /** Support for independence there, %. */
  support: z.number(),
  autonomy: z.number(),
  armed: z.boolean(),
  /** Asks for a vote since this turn, if it does. */
  demandTurn: z.number().int().nullable(),
  referendumTurn: z.number().int().nullable(),
  lastReferendum: z.object({ turn: z.number().int(), yesPct: z.number() }).nullable(),
  status: z.enum(['active', 'independent', 'faded']),
  sinceTurn: z.number().int(),
})
export type Movement = z.infer<typeof Movement>

// --------------------------------------------------------------- culture
export const NationCulture = z.object({
  /** Visitors a year, millions, and what they spend. */
  visitorsM: z.number(),
  visitors0: z.number(),
  tourismUsd: z.number(),
  /** How attractive the country's way of life is abroad, 0-100. */
  softPower: z.number(),
  soft0: z.number(),
  /** Budget for culture and tourism, % of GDP a year above the usual. */
  culturePct: z.number(),
  tourismPct: z.number(),
  official: z.array(z.string()),
  /** Speakers of the languages, %, where known. */
  stateReligion: z.string().nullable(),
  /** How far the state and religion are apart by law, 0-100. */
  secular: z.number(),
  /** People who feel the state is not theirs, %. */
  excluded: z.number(),
  excluded0: z.number(),
})
export type NationCulture = z.infer<typeof NationCulture>

// ---------------------------------------------------------- national plans
export const NationPlan = z.object({
  /** What it is for: a key of FOCUS (sim/plans.ts). */
  focus: z.string(),
  startTurn: z.number().int(),
  endTurn: z.number().int(),
  /** Extra budget, % of GDP a year (negative: savings). */
  spendPct: z.number(),
  start: z.number(),
  target: z.number(),
  /** The figure when the plan ended. */
  final: z.number().nullable(),
  status: z.enum(['active', 'met', 'partly', 'missed', 'cancelled']),
})
export type NationPlan = z.infer<typeof NationPlan>
