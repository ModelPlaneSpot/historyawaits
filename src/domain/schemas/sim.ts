import { z } from 'zod'
import { NewsImportance } from './news'
import { NationPower, WorldOrder } from './order'
import { Portfolio } from './portfolio'
import { PublicLife } from './life'
import { Diary } from './diary'
import { Affairs } from './affairs'
import { Chat } from './chat'
import { Navy } from './navy'
import { Operations } from './ops'
import { MilWorld } from './mil'
import { Geo } from './geo'
import { WorldEvent } from './events'
import { Conduct, DiplomaticMemory, Obligation, OwnershipRecord, ProposalRecord, Talk } from './statecraft'
import { Bill, Cluster, CompanyScandal, DevelopmentBank, DevelopmentLoan, EconomicZone, Epidemic, LobbyRequest, Movement, NationClimate, NationCulture, NationPlan, NationEpidemic, FdiWorld, NationFund, NationInvestment, NationLabor, RescueProgramme, WorldClimate } from './systems'

/**
 * The "living world" layer: everything the geopolitical overhaul added on top
 * of the original country/region/war model. One optional `sim` object on the
 * world state, so saves from before it still load (migrateSave / ensureSim
 * fill it in from the country data the first time they're opened).
 *
 * Per-country state lives in `nations[entityId]`; world-level systems
 * (markets, history, crises, conferences, organizations, people, the
 * newspaper, ranking snapshots) sit beside it. Numbers are stored compactly
 * (arrays in a fixed order, rounded) because the whole world state crosses
 * the worker boundary and is saved every turn.
 */

// ---------------------------------------------------------------- goods
export const GOODS = [
  'oil',
  'gas',
  'coal',
  'electricity',
  'uranium',
  'iron_ore',
  'steel',
  'aluminum',
  'copper',
  'lithium',
  'rare_earths',
  'semiconductors',
  'grain',
  'food',
  'timber',
  'pharmaceuticals',
  'vehicles',
  'machinery',
  'consumer_goods',
  'high_tech',
] as const
export const Good = z.enum(GOODS)
export type Good = z.infer<typeof Good>

export const MarketGood = z.object({
  /** Price index: 1 = the starting (2027) world price. */
  price: z.number(),
  /** World production and consumption, $B a year at starting prices. */
  supply: z.number(),
  demand: z.number(),
  /** Monthly price index history, oldest first (last 60 months). */
  history: z.array(z.number()),
})
export type MarketGood = z.infer<typeof MarketGood>

// ---------------------------------------------------------------- history
export const HistoryCategory = z.enum([
  'war',
  'battle',
  'peace',
  'election',
  'leadership',
  'government',
  'economic_crisis',
  'economic_achievement',
  'technology',
  'infrastructure',
  'diplomacy',
  'organization',
  'territorial',
  'military',
  'space',
  'disaster',
  'protest',
  'scandal',
  'crisis',
  'trade',
  'intelligence',
  'conference',
])
export type HistoryCategory = z.infer<typeof HistoryCategory>

export const HistoryRecord = z.object({
  id: z.string(),
  turn: z.number().int().min(0),
  category: HistoryCategory,
  importance: NewsImportance,
  entityIds: z.array(z.string()),
  regionId: z.string().nullable(),
  title: z.string(),
  description: z.string(),
  causes: z.array(z.string()),
  consequences: z.array(z.string()),
  /** Other history records this one follows from or belongs with. */
  relatedIds: z.array(z.string()),
  /** The news item it was reported as, if any. */
  newsId: z.string().nullable(),
  /** Crisis / conference / war / story this record is part of. */
  threadId: z.string().nullable(),
})
export type HistoryRecord = z.infer<typeof HistoryRecord>

// ---------------------------------------------------------------- snapshots
/** One row of numbers per country, in SNAPSHOT_FIELDS order (rankings.ts). */
export const StatSnapshot = z.object({
  turn: z.number().int().min(0),
  rows: z.record(z.string(), z.array(z.number())),
})
export type StatSnapshot = z.infer<typeof StatSnapshot>

// ---------------------------------------------------------------- nation sub-states
export const NationTrade = z.object({
  /** $B a year at starting prices, in GOODS order. */
  prod: z.array(z.number()),
  cons: z.array(z.number()),
  /** Strategic reserves, $B at starting prices. */
  reserves: z.array(z.number()),
  imports: z.array(z.number()),
  exports: z.array(z.number()),
  /** Demand that could not be met (blocked or scarce supply), $B a year. */
  shortage: z.array(z.number()),
  /** Largest partners by trade value (entity ids, biggest first). */
  exportPartners: z.array(z.string()),
  importPartners: z.array(z.string()),
  /** General import tariff, %. */
  tariffPct: z.number(),
  /** Countries this one refuses to trade with at all. */
  embargoes: z.array(z.string()),
  /** Extra tariffs on one country's goods, % (on top of tariffPct). */
  tariffsOn: z.record(z.string(), z.number()),
  /** Annual trade values at current prices, USD. */
  exportsUsd: z.number(),
  importsUsd: z.number(),
  tariffRevenueUsd: z.number(),
  /** Hard-currency reserves, USD. */
  foreignReservesUsd: z.number(),
  /** Two-way (intra-industry) trade as a share of the smaller of production
   *  and consumption: calibrated so starting trade matches the real figures. */
  openness: z.number(),
})
export type NationTrade = z.infer<typeof NationTrade>

export const NationTech = z.object({
  done: z.array(z.string()),
  current: z.object({ id: z.string(), progress: z.number(), startTurn: z.number().int() }).nullable(),
  queue: z.array(z.string()),
  /** Public research budget, % of GDP. */
  budgetPctGdp: z.number(),
  /** Cumulative patents granted (derived from research and industry). */
  patents: z.number(),
  /** When each technology was completed during the campaign (absent: held from the start). */
  doneTurns: z.record(z.string(), z.number().int()).optional(),
  /** Progress kept on technologies set aside, $B. */
  partial: z.record(z.string(), z.number()).optional(),
  /** Chosen by the government (false: by its advisers, when nothing was ordered). */
  chosen: z.boolean().optional(),
})
export type NationTech = z.infer<typeof NationTech>

export const NationInfra = z.object({
  highwayKm: z.number(),
  roadKm: z.number(),
  railKm: z.number(),
  hsrKm: z.number(),
  commercialPorts: z.number(),
  navalPorts: z.number(),
  intlAirports: z.number(),
  regionalAirports: z.number(),
  /** Generating capacity, GW, by source. */
  fossilGw: z.number(),
  nuclearGw: z.number(),
  hydroGw: z.number(),
  solarGw: z.number(),
  windGw: z.number(),
  industrialZones: z.number(),
  researchCenters: z.number(),
  universities: z.number(),
  hospitals: z.number(),
  logisticsHubs: z.number(),
  /** 0-100: broadband / mobile / backbone coverage. */
  telecom: z.number(),
  launchSites: z.number(),
})
export type NationInfra = z.infer<typeof NationInfra>

export const NationDemography = z.object({
  /** Per 1,000 people per year. */
  birthRate: z.number(),
  deathRate: z.number(),
  /** Net migration per 1,000 per year. */
  migrationRate: z.number(),
  lifeExpectancy: z.number(),
  /** Share of the population of working age (15-64), 0-1. */
  workingAgeShare: z.number(),
  /** Labour-force participation among the working-age population, 0-1. */
  participation: z.number(),
})
export type NationDemography = z.infer<typeof NationDemography>

export const ApprovalFactors = z.object({
  economy: z.number(),
  employment: z.number(),
  inflation: z.number(),
  services: z.number(),
  security: z.number(),
  corruption: z.number(),
  stability: z.number(),
  decisions: z.number(),
  /** Housing, inequality, crime and care (absent in older saves). */
  living: z.number().optional(),
})
export type ApprovalFactors = z.infer<typeof ApprovalFactors>

/** A national election, broken down (sim/electorate.ts). */
export const ElectionRecord = z.object({
  turn: z.number().int(),
  turnoutPct: z.number(),
  shares: z.record(z.string(), z.number()),
  seats: z.record(z.string(), z.number()),
  /** The last poll before the vote. */
  poll: z.record(z.string(), z.number()),
  upset: z.boolean(),
  winnerId: z.string(),
  /** Change in vote share since the election before, points. */
  swing: z.record(z.string(), z.number()),
  groups: z.array(z.object({ id: z.string(), label: z.string(), sharePct: z.number(), votes: z.record(z.string(), z.number()) })),
  reasons: z.array(z.string()),
})
export type ElectionRecord = z.infer<typeof ElectionRecord>

/** A long-term oil or gas supply agreement (sim/energyDeals.ts). */
/** A city simulated in detail (sim/cities.ts). Its fixed facts (name,
 *  place, country) are in data/generated/cities.json. */
export const CitySim = z.object({
  pop: z.number(),
  pop0: z.number(),
  /** Built-up area, km2. */
  area: z.number(),
  /** Output a year, USD, and per person. */
  gdp: z.number(),
  income: z.number(),
  unemp: z.number(),
  /** Homes missing, % of households; rents against the national start (1 = same). */
  shortage: z.number(),
  rent: z.number(),
  homeless: z.number(),
  /** 0-100 ratings. */
  infra: z.number(),
  edu: z.number(),
  health: z.number(),
  transport: z.number(),
  industry: z.number(),
  /** Districts built in the game, by project type. */
  districts: z.record(z.string(), z.number()),
  /** Growth, % a year (last month's pace). */
  growth: z.number(),
  /** [turn, thousands of people, $M of output], about once a year. */
  hist: z.array(z.tuple([z.number(), z.number(), z.number()])),
  /** Milestones already reported (1M, 5M...), as a bit set, and when it last made news. */
  seen: z.number(),
  newsTurn: z.number(),
})
export type CitySim = z.infer<typeof CitySim>

/** A road or rail line between two cities, built in the game. */
export const CityLink = z.object({
  id: z.string(),
  a: z.string(),
  b: z.string(),
  kind: z.enum(['railway', 'high_speed_rail', 'highway']),
  km: z.number(),
  turn: z.number().int(),
})
export type CityLink = z.infer<typeof CityLink>

/** A country's towns as a whole: share of people in them, then and now. */
export const UrbanState = z.object({
  u: z.number(),
  u0: z.number(),
  pop0: z.number(),
  lastPop: z.number(),
  /** Rural people at the start, for depopulation. */
  rural0: z.number(),
  /** Bit set of national population events already reported. */
  seen: z.number(),
})
export type UrbanState = z.infer<typeof UrbanState>

/** Money from abroad behind a country's development (sim/development.ts). */
export const Venture = z.object({
  id: z.string(),
  /** foreign_factory: a foreign company builds plants; joint_venture: a
   *  foreign government shares a megaproject; development_loan: it lends
   *  most of the cost. */
  kind: z.enum(['foreign_factory', 'joint_venture', 'development_loan']),
  investorId: z.string(),
  hostId: z.string(),
  title: z.string(),
  usd: z.number(),
  turn: z.number().int(),
  projectId: z.string().nullable(),
})
export type Venture = z.infer<typeof Venture>

export const EnergyDeal = z.object({
  id: z.string(),
  supplierId: z.string(),
  buyerId: z.string(),
  good: z.enum(['oil', 'gas']),
  /** Share of the buyer's imports of the good that is promised. */
  share: z.number(),
  signedTurn: z.number().int(),
  untilTurn: z.number().int(),
  active: z.boolean(),
  endedWhy: z.string().nullable(),
})
export type EnergyDeal = z.infer<typeof EnergyDeal>

export const NationPolitics = z.object({
  /** Public approval of the government, 0-100. */
  approval: z.number(),
  factors: ApprovalFactors,
  /** Short-lived approval effect of recent government decisions. */
  decisionMood: z.number(),
  corruption: z.number(),
  /** What the public expects (rises with good times, makes approval harder). */
  expectations: z.number(),
  separatism: z.number(),
  strikes: z.number(),
  lastElectionTurn: z.number().int().nullable(),
  /** Seats per party id, when a legislature exists. */
  seats: z.record(z.string(), z.number()),
  coalition: z.array(z.string()),
  /** Constitutional term limit for the head of government, terms. */
  termLimit: z.number().int().nullable(),
  /** Terms served by the current head of government. */
  termsServed: z.number().int(),
  /** The people holding the top offices (sim.people ids). */
  hosId: z.string().nullable().optional(),
  hogId: z.string().nullable().optional(),
  heirId: z.string().nullable().optional(),
  /** Term limits abolished by constitutional reform (turn), if ever. */
  termLimitsAbolishedTurn: z.number().int().nullable().optional(),
  lastScandalTurn: z.number().int().nullable().optional(),
  lastElection: ElectionRecord.optional(),
})
export type NationPolitics = z.infer<typeof NationPolitics>

export const NationSpace = z.object({
  agency: z.string().nullable(),
  budgetPctGdp: z.number(),
  satellites: z.object({ comm: z.number(), nav: z.number(), weather: z.number(), science: z.number(), recon: z.number() }),
  launches: z.number(),
  /** Crewed launch capability achieved. */
  crewed: z.boolean(),
  stations: z.number(),
  lunarMissions: z.number(),
  deepSpaceMissions: z.number(),
  prestige: z.number(),
  /** Money from the space budget not yet committed to a mission, USD. */
  fundUsd: z.number().optional(),
  programs: z.array(
    z.object({
      id: z.string(),
      kind: z.string(),
      startTurn: z.number().int(),
      completeTurn: z.number().int(),
      costUsd: z.number(),
      partnerIds: z.array(z.string()),
      status: z.enum(['in_progress', 'success', 'failure']),
      /** Launched on another country's rocket (no launch site of its own). */
      launchedBy: z.string().nullable().optional(),
    }),
  ),
})
export type NationSpace = z.infer<typeof NationSpace>

export const IntelBranch = z.enum(['foreign', 'counter', 'analysis', 'cyber', 'diplomatic', 'satellite', 'research'])
export type IntelBranch = z.infer<typeof IntelBranch>

export const IntelConfidence = z.enum(['confirmed', 'credible', 'unverified', 'speculation'])
export type IntelConfidence = z.infer<typeof IntelConfidence>

export const IntelReport = z.object({
  id: z.string(),
  turn: z.number().int(),
  targetId: z.string(),
  topic: z.enum(['military', 'diplomacy', 'economy', 'influence', 'espionage', 'cyber', 'politics']),
  confidence: IntelConfidence,
  /** The report as written. When `accurate` is false it is wrong. */
  text: z.string(),
  /** Hidden from the UI until confirmed or proven wrong. */
  accurate: z.boolean(),
  /** Estimated figure, for reports that estimate one. */
  estimate: z.number().nullable(),
  actual: z.number().nullable(),
})
export type IntelReport = z.infer<typeof IntelReport>

export const NationIntel = z.object({
  agency: z.string().nullable(),
  /** Annual budget, USD. */
  budgetUsd: z.number(),
  /** Share of the budget per branch, summing to 1. */
  alloc: z.record(IntelBranch, z.number()),
  reports: z.array(IntelReport),
  /** What this country knows about others: 0 (nothing) to 100 (full picture). */
  coverage: z.record(z.string(), z.number()),
  /** Running operations. */
  ops: z.array(
    z.object({
      id: z.string(),
      kind: z.string(),
      targetId: z.string(),
      startTurn: z.number().int(),
      completeTurn: z.number().int(),
    }),
  ),
})
export type NationIntel = z.infer<typeof NationIntel>

export const ObjectiveKind = z.enum([
  'grow_economy',
  'industrialize',
  'modernize_military',
  'secure_border',
  'regional_hegemony',
  'counter_rival',
  'join_bloc',
  'energy_security',
  'tech_leadership',
  'space_prestige',
  'stabilize_home',
  'reduce_debt',
  'reclaim_territory',
  'expand_trade',
  'protect_integrity',
  'economic_influence',
  'regional_alliances',
  'resolve_dispute',
  'contain_neighbour',
  'rebuild',
])
export type ObjectiveKind = z.infer<typeof ObjectiveKind>

export const Objective = z.object({
  kind: ObjectiveKind,
  targetId: z.string().nullable(),
  horizon: z.enum(['short', 'long']),
  /** 0-1 weight in decisions. */
  priority: z.number(),
  sinceTurn: z.number().int(),
  /** Why the country holds it, for the UI and the newspaper. */
  reason: z.string(),
})
export type Objective = z.infer<typeof Objective>

export const NationAI = z.object({
  objectives: z.array(Objective),
  /** 0 (cautious) to 1 (reckless). */
  riskTolerance: z.number(),
  doctrine: z.string(),
  /** Weighted priorities, 0-1. */
  priorities: z.object({ military: z.number(), economy: z.number(), diplomacy: z.number(), domestic: z.number() }),
  lastEvalTurn: z.number().int(),
  /** Last turn each kind of move was made, to avoid spamming one. */
  cooldowns: z.record(z.string(), z.number()),
})
export type NationAI = z.infer<typeof NationAI>

// ---------------------------------------------------------------- public finance and money
/** Civilian budget lines (sim/finance.ts). Defence, research, space,
 *  intelligence and debt service have their own settings elsewhere. */
export const BUDGET_LINES = ['pensions', 'healthcare', 'education', 'welfare', 'infrastructure', 'administration', 'housing', 'family', 'aid'] as const
export const BudgetLine = z.enum(BUDGET_LINES)
export type BudgetLine = z.infer<typeof BudgetLine>

export const PRICE_GROUPS = ['food', 'housing', 'energy', 'transport', 'healthcare', 'education', 'consumer_goods', 'industrial_inputs'] as const
export type PriceGroup = (typeof PRICE_GROUPS)[number]

export const TAX_TYPES = ['income', 'payroll', 'corporate', 'consumption', 'property'] as const
export const TaxType = z.enum(TAX_TYPES)
export type TaxType = z.infer<typeof TaxType>

export const NationFinance = z.object({
  /** Share of baseline civilian spending per line, in BUDGET_LINES order (sums to 1). */
  shares: z.array(z.number()),
  /** Government decisions on top of the baseline, % of GDP, same order. */
  adj: z.array(z.number()),
  /** Where currencies are shared, the id of the zone ("EUR"); else the currency code. */
  currency: z.string(),
  currencyName: z.string(),
  regime: z.enum(['float', 'managed', 'peg', 'shared']),
  /** Real starting rate, units per US dollar. */
  fx0: z.number(),
  /** Units per dollar relative to the start (1 = unchanged, 2 = halved in value). */
  fx: z.number(),
  /** Real exchange rate: value against purchasing-power parity (1 = starting level). */
  reer: z.number(),
  fxHistory: z.array(z.number()),
  policyRatePct: z.number(),
  inflationTargetPct: z.number(),
  /** 0 (run by the government) to 1 (fully independent). */
  independence: z.number(),
  /** Sovereign credit score, 0-100 (ratingLabel turns it into AAA...D). */
  rating: z.number(),
  bondYieldPct: z.number(),
  /** Starting yield: average interest moves with changes from it. */
  yield0Pct: z.number(),
  foreignDebtShare: z.number(),
  defaultTurn: z.number().int().nullable(),
  /** Consumer price level (1 at the start) and the PRICE_GROUPS indices. */
  cpi: z.number(),
  prices: z.array(z.number()),
  /** GDP at starting prices. */
  realGdpUsd: z.number(),
  realGrowthPct: z.number(),
  bankCapitalPct: z.number(),
  badLoansPct: z.number(),
  creditPctGdp: z.number(),
  bankCrisisTurn: z.number().int().nullable(),
  /** Slow average of the budget balance: the gap to it is the fiscal impulse. */
  balanceAvgPct: z.number(),
  /** Share of each tax in economy.taxRatePct, in TAX_TYPES order (sums to 1). */
  taxMix: z.array(z.number()).optional(),
  /** What each tax raised at the start, % of GDP, same order. */
  taxes0: z.array(z.number()).optional(),
})
export type NationFinance = z.infer<typeof NationFinance>

// ---------------------------------------------------------------- society
/** Five-year age groups 0-4 ... 75-79, 80+. */
export const AGE_GROUPS = 17
export const NationSociety = z.object({
  /** People by age group: AGE_GROUPS males, then AGE_GROUPS females. */
  cohorts: z.array(z.number()),
  /** Children per woman. */
  tfr: z.number(),
  /** Match the model's births and deaths to the real starting rates. */
  birthCal: z.number(),
  deathCal: z.number(),
  lifeExp0: z.number(),
  lifeOffset: z.number(),
  infantMortality: z.number(),
  /** Base emigration and attraction, per 1,000 people a year. */
  outBase: z.number(),
  inBase: z.number(),
  push0: z.number(),
  pull0: z.number(),
  /** People a year, as of last month. */
  births: z.number(),
  deaths: z.number(),
  immigrants: z.number(),
  emigrants: z.number(),
  /** Refugees hosted, by country of origin. */
  refugees: z.record(z.string(), z.number()),
  /** 0 (closed borders) to 100 (open). */
  immigrationPolicy: z.number(),
  retirementAge: z.number(),
  gini: z.number(),
  gini0: z.number(),
  povertyPct: z.number(),
  poverty0: z.number(),
  educationQuality: z.number(),
  education0: z.number(),
  literacyPct: z.number(),
  physiciansPer1000: z.number(),
  bedsPer1000: z.number(),
  healthAccess: z.number(),
  health0: z.number(),
  /** Homes missing, % of households. */
  housingShortagePct: z.number(),
  housePriceIndex: z.number(),
  crime: z.number(),
  /** Worker-to-pensioner pressure relative to the start (1 = unchanged). */
  agingPressure: z.number(),
  laborGrowth0: z.number(),
  /** Which starting figures were estimated, not sourced. */
  estimated: z.boolean(),
})
export type NationSociety = z.infer<typeof NationSociety>

// ---------------------------------------------------------------- companies
export const SECTORS = ['energy', 'mining', 'industrials', 'automotive', 'semiconductors', 'technology', 'pharmaceuticals', 'food', 'consumer', 'defense', 'banking', 'telecom', 'construction', 'retail', 'logistics'] as const
export const Sector = z.enum(SECTORS)
export type Sector = z.infer<typeof Sector>

export const Company = z.object({
  id: z.string(),
  name: z.string(),
  countryId: z.string(),
  sector: Sector,
  foundedYear: z.number().int(),
  ceo: z.string(),
  /** Share of the country's output in the sector, 0-1. */
  share: z.number(),
  /** 0-100: products, technology and management. */
  quality: z.number(),
  employees: z.number(),
  /** Annual accounts, USD: profit = revenue - inputs - wages - interest - tax. */
  revenue: z.number(),
  inputs: z.number(),
  wages: z.number(),
  interest: z.number(),
  tax: z.number(),
  profit: z.number(),
  cash: z.number(),
  debt: z.number(),
  /** Plant, equipment and other fixed assets. */
  fixed: z.number(),
  /** Input cost share that gave the company its starting margin. */
  inputShare: z.number(),
  marketCap: z.number(),
  /** Market value per starting share, index (100 at the start or listing). */
  priceHistory: z.array(z.number()),
  stateShare: z.number(),
  foreignShare: z.number(),
  status: z.enum(['active', 'bankrupt', 'acquired']),
  ownerId: z.string().nullable(),
  lossMonths: z.number().int(),
  log: z.array(z.object({ turn: z.number().int(), text: z.string() })),
})
export type Company = z.infer<typeof Company>

export const NationSim = z.object({
  /** Added by later upgrades (ensureSim fills them in for older saves). */
  finance: NationFinance.optional(),
  society: NationSociety.optional(),
  /** Stock market: capitalization-weighted index, monthly, newest last. */
  stockIndex: z.array(z.number()).optional(),
  /** Industrial support, % of GDP a year by sector. */
  subsidies: z.record(z.string(), z.number()).optional(),
  /** Bills before parliament and the latest decided ones. */
  bills: z.array(Bill).optional(),
  labor: NationLabor.optional(),
  epidemic: NationEpidemic.nullable().optional(),
  climate: NationClimate.optional(),
  investment: NationInvestment.optional(),
  rescue: RescueProgramme.nullable().optional(),
  devLoans: z.array(DevelopmentLoan).optional(),
  fund: NationFund.nullable().optional(),
  devBank: DevelopmentBank.nullable().optional(),
  zones: z.array(EconomicZone).optional(),
  lobby: z.array(LobbyRequest).optional(),
  scandals: z.array(CompanyScandal).optional(),
  clusters: z.array(Cluster).optional(),
  culture: NationCulture.optional(),
  plans: z.array(NationPlan).optional(),
  conduct: Conduct.optional(),
  power: NationPower.optional(),
  trade: NationTrade,
  tech: NationTech,
  infra: NationInfra,
  demo: NationDemography,
  politics: NationPolitics,
  space: NationSpace,
  intel: NationIntel,
  ai: NationAI,
  /** Portfolio -> person id. */
  cabinet: z.record(Portfolio, z.string().nullable()),
  /** Monthly multipliers derived from technology, kept for transparency. */
  bonuses: z.record(z.string(), z.number()),
  /** What the defence plants made last month (sim/defenceIndustry.ts). */
  industryMonth: z.array(z.object({ turn: z.number().int(), unit: z.string(), made: z.number(), kept: z.number(), exported: z.number(), costUsd: z.number(), buyerId: z.string().nullable() })).optional(),
})
export type NationSim = z.infer<typeof NationSim>

// ---------------------------------------------------------------- people
export const PersonRole = z.enum([
  'head_of_state',
  'head_of_government',
  'minister',
  'opposition_leader',
  'military_commander',
  'diplomat',
  'intelligence_director',
  'scientist',
  'industrialist',
  'central_banker',
])
export type PersonRole = z.infer<typeof PersonRole>

/** How a minister is doing: a score 0-100 that follows results, the
 *  figures it is judged by as of last month, and the notable results. */
export const MinisterRecord = z.object({
  score: z.number(),
  /** Score a year ago, for the trend. */
  past: z.array(z.number()),
  base: z.record(z.string(), z.number()),
  /** The same figures when the minister took office. */
  first: z.record(z.string(), z.number()).optional(),
  months: z.number().int(),
  /** Months in a row below 30. */
  failing: z.number().int(),
  log: z.array(z.object({ turn: z.number().int(), good: z.boolean(), text: z.string() })),
})
export type MinisterRecord = z.infer<typeof MinisterRecord>

export const Person = z.object({
  id: z.string(),
  name: z.string(),
  countryId: z.string(),
  role: PersonRole,
  portfolio: Portfolio.nullable(),
  /** Position title as shown. */
  title: z.string(),
  birthYear: z.number().int(),
  ideology: z.string(),
  partyId: z.string().nullable(),
  /** 0-100. */
  competence: z.number(),
  loyalty: z.number(),
  popularity: z.number(),
  ambition: z.number(),
  personality: z.string(),
  /** Real public figure (from the leaders data) or generated. */
  real: z.boolean(),
  alive: z.boolean(),
  /** 'active' | 'retired' | 'dismissed' | 'resigned' | 'defeated' | 'deceased' */
  status: z.string(),
  allyIds: z.array(z.string()),
  rivalIds: z.array(z.string()),
  career: z.array(z.object({ turn: z.number().int(), text: z.string() })),
  /** Reputation earned from actual events. */
  reputation: z.array(z.string()),
  gender: z.enum(['m', 'f']).optional(),
  /** Turn of death, retirement or removal from office. */
  endTurn: z.number().int().nullable().optional(),
  /** A minister's record in office (sim/ministers.ts). */
  perf: MinisterRecord.optional(),
})
export type Person = z.infer<typeof Person>

// ---------------------------------------------------------------- organizations
export const IntlOrgKind = z.enum(['global', 'defense', 'economic_union', 'trade', 'development_bank', 'regional', 'energy', 'security'])
export type IntlOrgKind = z.infer<typeof IntlOrgKind>

export const IntlOrg = z.object({
  id: z.string(),
  name: z.string(),
  abbrev: z.string(),
  kind: IntlOrgKind,
  hq: z.string(),
  foundedTurn: z.number().int().nullable(),
  founderId: z.string().nullable(),
  memberIds: z.array(z.string()),
  /** Members with a veto (UN Security Council permanent members). */
  vetoIds: z.array(z.string()),
  votingRule: z.enum(['majority', 'two_thirds', 'unanimity', 'weighted']),
  /** Current chair country. */
  chairId: z.string().nullable(),
  secretaryGeneral: z.string().nullable(),
  /** Annual budget, USD, paid by members in proportion to GDP. */
  budgetUsd: z.number(),
  /** Active policies (ids from organizations.ts). */
  policies: z.array(z.string()),
  /** Treaty this organization corresponds to, if any (a defense pact). */
  treatyId: z.string().nullable(),
  active: z.boolean(),
  /** A bloc formed against one power (sim/newBlocs.ts). */
  against: z.string().optional(),
  /** An economic community neighbours set up (sim/newBlocs.ts). */
  community: z.boolean().optional(),
})
export type IntlOrg = z.infer<typeof IntlOrg>

// ---------------------------------------------------------------- conferences
export const ConferenceKind = z.enum([
  'peace',
  'economic',
  'military',
  'trade',
  'regional',
  'climate',
  'security',
  'disarmament',
  'territorial',
  'development',
])
export type ConferenceKind = z.infer<typeof ConferenceKind>

export const Vote = z.enum(['yes', 'no', 'abstain'])
export type Vote = z.infer<typeof Vote>

export const Resolution = z.object({
  id: z.string(),
  /** Effect id (conferences.ts) and its subject. */
  effect: z.string(),
  subjectIds: z.array(z.string()),
  text: z.string(),
  votes: z.record(z.string(), Vote),
  passed: z.boolean().nullable(),
})
export type Resolution = z.infer<typeof Resolution>

export const Conference = z.object({
  id: z.string(),
  kind: ConferenceKind,
  title: z.string(),
  hostId: z.string(),
  city: z.string(),
  invitedIds: z.array(z.string()),
  participantIds: z.array(z.string()),
  declinedIds: z.array(z.string()),
  agenda: z.array(z.string()),
  resolutions: z.array(Resolution),
  /** Each participant's stated position. */
  positions: z.record(z.string(), z.string()),
  status: z.enum(['scheduled', 'concluded', 'failed']),
  createdTurn: z.number().int(),
  sessionTurn: z.number().int(),
  declaration: z.string().nullable(),
  /** A regular summit (sim/summits.ts): 'G7', 'NATO', ... */
  series: z.string().optional(),
})
export type Conference = z.infer<typeof Conference>

// ---------------------------------------------------------------- crises
export const CrisisKind = z.enum([
  'border_dispute',
  'maritime_incident',
  'diplomatic_confrontation',
  'economic_collapse',
  'energy_shortage',
  'financial_crisis',
  'political_instability',
  'nuclear_proliferation',
  'refugee_crisis',
  'natural_disaster',
  'terrorism',
  'cyber_incident',
  'territorial_dispute',
  'government_collapse',
  'diplomatic_expulsion',
  'airspace_violation',
  'sanctions_dispute',
  'intelligence_scandal',
  'disputed_election',
])
export type CrisisKind = z.infer<typeof CrisisKind>

export const Crisis = z.object({
  id: z.string(),
  kind: CrisisKind,
  title: z.string(),
  startTurn: z.number().int(),
  endTurn: z.number().int().nullable(),
  /** Main parties: [instigator/affected, counterpart]. */
  partyIds: z.array(z.string()),
  /** Everyone involved, including those who joined later. */
  participantIds: z.array(z.string()),
  regionId: z.string().nullable(),
  background: z.string(),
  causes: z.array(z.string()),
  /** 0-100. */
  escalation: z.number(),
  peakEscalation: z.number(),
  /** Each country's stance: 'backs:<id>' | 'mediates' | 'neutral' | 'condemns:<id>' */
  stances: z.record(z.string(), z.string()),
  log: z.array(z.object({ turn: z.number().int(), text: z.string(), escalation: z.number() })),
  status: z.enum(['active', 'resolved', 'war', 'faded']),
  outcome: z.string().nullable(),
  /** Steps the governments took, with their reasons, newest last. */
  moves: z.array(z.object({ turn: z.number().int(), by: z.string(), opt: z.string(), why: z.string() })).optional(),
  /** Player responses used (option ids), so each is used once per crisis. */
  playerResponses: z.array(z.string()),
})
export type Crisis = z.infer<typeof Crisis>

// ---------------------------------------------------------------- newspaper
export const Masthead = z.enum(['world', 'markets', 'defense', 'regional', 'science'])
export type Masthead = z.infer<typeof Masthead>

export const Article = z.object({
  id: z.string(),
  masthead: Masthead,
  /** Publication name (e.g. "The Global Ledger"). */
  paper: z.string(),
  headline: z.string(),
  turn: z.number().int(),
  entityIds: z.array(z.string()),
  historyId: z.string().nullable(),
  category: HistoryCategory,
  importance: NewsImportance,
  lede: z.string(),
  background: z.string(),
  why: z.string(),
  reactions: z.string(),
  economic: z.string().nullable(),
  political: z.string().nullable(),
  outlook: z.string(),
})
export type Article = z.infer<typeof Article>

export const Edition = z.object({
  id: z.string(),
  turn: z.number().int(),
  fromTurn: z.number().int(),
  articles: z.array(Article),
})
export type Edition = z.infer<typeof Edition>

// ---------------------------------------------------------------- the whole layer
export const SimState = z.object({
  version: z.number().int(),
  nextId: z.number().int(),
  nations: z.record(z.string(), NationSim),
  /** By good id (GOODS). */
  markets: z.record(z.string(), MarketGood),
  history: z.array(HistoryRecord),
  /** Length of the history at which it is next pruned (sim/history.ts). */
  historyLimit: z.number().int().optional(),
  snapshots: z.array(StatSnapshot),
  people: z.record(z.string(), Person),
  orgs: z.record(z.string(), IntlOrg),
  conferences: z.record(z.string(), Conference),
  crises: z.record(z.string(), Crisis),
  editions: z.array(Edition),
  /** Supply disruptions (blockades, shipping incidents, export bans). */
  disruptions: z.array(
    z.object({ id: z.string(), goods: z.array(Good), severity: z.number(), sourceId: z.string().nullable(), cause: z.string(), untilTurn: z.number().int() }),
  ),
  companies: z.record(z.string(), Company).optional(),
  epidemics: z.array(Epidemic).optional(),
  climate: WorldClimate.optional(),
  movements: z.array(Movement).optional(),
  ownership: z.array(OwnershipRecord).optional(),
  memories: z.array(DiplomaticMemory).optional(),
  /** "holder|about" -> opinion points memories add, updated monthly. */
  grudges: z.record(z.string(), z.number()).optional(),
  talks: z.record(z.string(), Talk).optional(),
  proposals: z.array(ProposalRecord).optional(),
  obligations: z.array(Obligation).optional(),
  /** International events (sim/events), newest last. */
  events: z.array(WorldEvent).optional(),
  /** When each kind of event last happened: "kind", "kind|A|B", "A|B". */
  eventLog: z.record(z.string(), z.number()).optional(),
  order: WorldOrder.optional(),
  life: PublicLife.optional(),
  diary: Diary.optional(),
  affairs: Affairs.optional(),
  /** International Chat (sim/chat). */
  chats: z.record(z.string(), Chat).optional(),
  /** Fleets at sea (sim/navy). */
  navy: Navy.optional(),
  /** Military operations (sim/ops). */
  ops: Operations.optional(),
  /** Formations, arms programmes and agreements (sim/mil). */
  mil: MilWorld.optional(),
  /** Who owns what where (sim/fdiWorld.ts). */
  fdi: FdiWorld.optional(),
  /** Monthly: what each government thinks of the player (sim/geopolitics.ts), newest last. */
  /** Sales of the defence plants abroad (sim/defenceIndustry.ts). */
  energyDeals: z.array(EnergyDeal).optional(),
  ventures: z.array(Venture).optional(),
  cities: z.record(z.string(), CitySim).optional(),
  cityLinks: z.array(CityLink).optional(),
  urban: z.record(z.string(), UrbanState).optional(),
  armsSales: z.array(z.object({ turn: z.number().int(), sellerId: z.string(), buyerId: z.string(), unit: z.string(), quantity: z.number(), usd: z.number() })).optional(),
  relWatch: z.array(z.object({ turn: z.number().int(), op: z.record(z.string(), z.number()) })).optional(),
  /** Relations on record, postures and decisions (sim/geo). */
  geo: Geo.optional(),
  /** Turn of the last month-end processing. */
  lastMonthTurn: z.number().int(),
})
export type SimState = z.infer<typeof SimState>
