import type { Project, ProjectType, ShipType, WorldEntity, WorldState } from '@/domain/schemas'
import { TICK_DAYS } from '../gameDate'
import { pushNews } from './news'
import { applyProjectToInfra } from '../sim/infra'
import { addUnits } from '../sim/mil/branches'

/** Construction projects: factories, railways, ports, power plants, bases,
 *  warships... Ordered by a country, paid for when ordered, built over a
 *  realistic time, and only when finished do they change the economy or the
 *  military. Everything is per unit (one factory, one km of railway, one
 *  carrier), so an order's cost and effect scale with its size.
 *
 *  Figures are deliberately round, order-of-magnitude real-world values
 *  (output is value added: roughly a 10-15% annual return on the cost, as
 *  for real public investment);
 *  they are the same for every country (a factory costs what a factory
 *  costs), so big economies can simply afford more of them. */
export interface ProjectDef {
  type: ProjectType
  name: string
  plural: string
  /** "km" for linear infrastructure, otherwise one item per unit. */
  unit: 'item' | 'km'
  category: 'industry' | 'infrastructure' | 'social' | 'military'
  costUsd: number
  buildMonths: number
  /** Annual economic output added on completion, per unit. */
  gdpUsd: number
  /** Permanent jobs created on completion, per unit. */
  jobs: number
  ships?: number
  readiness?: number
  morale?: number
  tech?: number
  approval?: number
  unrest?: number
  /** Most units one order may contain. */
  maxPerOrder: number
  /** Needs a coastline. */
  coastal?: boolean
  /** Minimum GDP to have the industrial base for it at all. */
  minGdpUsd?: number
  /** Technology needed first (sim/techTree.ts). */
  requiresTech?: string
  /** What it adds, for the order confirmation. */
  adds?: string
  /** Upkeep a year once built, as a share of the cost (default by category). */
  upkeepPct?: number
  /** Carbon dioxide a year once in use, million tonnes per unit (power
   *  plants are counted through the fuel they burn instead). */
  co2Mt?: number
  /** What building it does to the land or sea, if anything notable. */
  nature?: string
}

const B = 1e9
const M = 1e6

export const PROJECTS: Record<ProjectType, ProjectDef> = {
  residential_district: { type: 'residential_district', name: 'residential district', plural: 'residential districts', unit: 'item', category: 'social', costUsd: 3 * B, buildMonths: 36, gdpUsd: 150 * M, jobs: 2000, approval: 0.5, maxPerOrder: 10, upkeepPct: 1, adds: 'homes for about 60,000 people' },
  commercial_district: { type: 'commercial_district', name: 'commercial district', plural: 'commercial districts', unit: 'item', category: 'industry', costUsd: 2 * B, buildMonths: 30, gdpUsd: 350 * M, jobs: 12000, maxPerOrder: 10, upkeepPct: 1.5, adds: 'shops, offices and services' },
  industrial_district: { type: 'industrial_district', name: 'industrial district', plural: 'industrial districts', unit: 'item', category: 'industry', costUsd: 2.5 * B, buildMonths: 30, gdpUsd: 450 * M, jobs: 15000, maxPerOrder: 10, upkeepPct: 2, co2Mt: 0.3, adds: 'factories and workshops with their roads and power' },
  financial_district: { type: 'financial_district', name: 'financial district', plural: 'financial districts', unit: 'item', category: 'industry', costUsd: 5 * B, buildMonths: 48, gdpUsd: 1.1 * B, jobs: 25000, maxPerOrder: 3, minGdpUsd: 100 * B, upkeepPct: 1.2, adds: 'towers for banks, insurers and head offices' },
  tech_park: { type: 'tech_park', name: 'technology park', plural: 'technology parks', unit: 'item', category: 'industry', costUsd: 3 * B, buildMonths: 36, gdpUsd: 600 * M, jobs: 12000, tech: 0.3, maxPerOrder: 5, upkeepPct: 2, adds: 'laboratories and offices for technology companies' },
  university_district: { type: 'university_district', name: 'university district', plural: 'university districts', unit: 'item', category: 'social', costUsd: 2 * B, buildMonths: 48, gdpUsd: 200 * M, jobs: 6000, approval: 0.4, maxPerOrder: 5, upkeepPct: 4, adds: 'campuses for about 40,000 students' },
  logistics_district: { type: 'logistics_district', name: 'logistics centre', plural: 'logistics centres', unit: 'item', category: 'infrastructure', costUsd: 1.5 * B, buildMonths: 24, gdpUsd: 300 * M, jobs: 8000, maxPerOrder: 10, upkeepPct: 2, adds: 'warehouses, rail sidings and lorry depots' },
  tourism_district: { type: 'tourism_district', name: 'tourism district', plural: 'tourism districts', unit: 'item', category: 'industry', costUsd: 2 * B, buildMonths: 36, gdpUsd: 400 * M, jobs: 14000, maxPerOrder: 5, upkeepPct: 1.5, adds: 'hotels, a waterfront and attractions for about 1.5 million more visitors a year' },
  government_district: { type: 'government_district', name: 'government district', plural: 'government districts', unit: 'item', category: 'social', costUsd: 2.5 * B, buildMonths: 48, gdpUsd: 100 * M, jobs: 10000, maxPerOrder: 2, upkeepPct: 2, adds: 'ministries and public offices moved together' },
  regional_programme: { type: 'regional_programme', name: 'regional development programme', plural: 'regional development programmes', unit: 'item', category: 'infrastructure', costUsd: 2 * B, buildMonths: 60, gdpUsd: 350 * M, jobs: 12000, approval: 0.5, maxPerOrder: 1, upkeepPct: 0.5, adds: 'roads, schools, clinics and business grants in a poorer region' },
  artificial_island: { type: 'artificial_island', name: 'artificial island', plural: 'artificial islands', unit: 'item', category: 'infrastructure', costUsd: 15 * B, buildMonths: 72, gdpUsd: 1.6 * B, jobs: 20000, maxPerOrder: 3, coastal: true, minGdpUsd: 150 * B, upkeepPct: 1, co2Mt: 0.3, nature: 'reclaimed seabed buries reefs and fishing grounds', adds: 'new land for homes, offices, resorts and ports' },
  new_city: { type: 'new_city', name: 'new city', plural: 'new cities', unit: 'item', category: 'social', costUsd: 25 * B, buildMonths: 84, gdpUsd: 2.8 * B, jobs: 100000, approval: 1.5, unrest: -1, maxPerOrder: 3, minGdpUsd: 200 * B, upkeepPct: 1.2, co2Mt: 1.2, nature: 'farmland and open country are built over', adds: 'the first phase: homes and offices for about 300,000 people' },
  industrial_corridor: { type: 'industrial_corridor', name: 'industrial corridor', plural: 'industrial corridors', unit: 'item', category: 'industry', costUsd: 8 * B, buildMonths: 48, gdpUsd: 1.3 * B, jobs: 30000, maxPerOrder: 5, upkeepPct: 2, co2Mt: 1.5, nature: 'a belt of factories, roads and rail along a trade route', adds: 'factory land, roads, rail and power along a trade route' },
  metro: { type: 'metro', name: 'km of metro line', plural: 'km of metro line', unit: 'km', category: 'infrastructure', costUsd: 250 * M, buildMonths: 60, gdpUsd: 24 * M, jobs: 40, approval: 0.02, maxPerOrder: 400, upkeepPct: 2.5, co2Mt: -0.004, adds: 'underground lines that take cars off city roads' },
  factory: { type: 'factory', name: 'factory', plural: 'factories', unit: 'item', category: 'industry', costUsd: 400 * M, buildMonths: 18, gdpUsd: 160 * M, jobs: 1500, maxPerOrder: 500 },
  railway: { type: 'railway', name: 'km of railway', plural: 'km of railway', unit: 'km', category: 'infrastructure', costUsd: 20 * M, buildMonths: 36, gdpUsd: 2 * M, jobs: 4, maxPerOrder: 10000 },
  highway: { type: 'highway', name: 'km of highway', plural: 'km of highway', unit: 'km', category: 'infrastructure', costUsd: 10 * M, buildMonths: 24, gdpUsd: 1 * M, jobs: 2, maxPerOrder: 20000 },
  port: { type: 'port', name: 'port', plural: 'ports', unit: 'item', category: 'infrastructure', costUsd: 2 * B, buildMonths: 36, gdpUsd: 250 * M, jobs: 3000, maxPerOrder: 20, coastal: true },
  airport: { type: 'airport', name: 'airport', plural: 'airports', unit: 'item', category: 'infrastructure', costUsd: 3 * B, buildMonths: 36, gdpUsd: 300 * M, jobs: 4000, maxPerOrder: 20 },
  power_plant: { type: 'power_plant', name: 'power plant', plural: 'power plants', unit: 'item', category: 'infrastructure', costUsd: 2.5 * B, buildMonths: 36, gdpUsd: 300 * M, jobs: 800, maxPerOrder: 50 },
  infrastructure: { type: 'infrastructure', name: 'infrastructure package', plural: 'infrastructure packages', unit: 'item', category: 'infrastructure', costUsd: 1 * B, buildMonths: 24, gdpUsd: 120 * M, jobs: 1500, maxPerOrder: 2000 },
  hospital: { type: 'hospital', name: 'hospital', plural: 'hospitals', unit: 'item', category: 'social', costUsd: 500 * M, buildMonths: 24, gdpUsd: 40 * M, jobs: 1500, approval: 0.3, unrest: -0.3, maxPerOrder: 200 },
  school: { type: 'school', name: 'school', plural: 'schools', unit: 'item', category: 'social', costUsd: 50 * M, buildMonths: 12, gdpUsd: 4 * M, jobs: 60, approval: 0.02, unrest: -0.02, maxPerOrder: 5000 },
  university: { type: 'university', name: 'university', plural: 'universities', unit: 'item', category: 'social', costUsd: 1 * B, buildMonths: 36, gdpUsd: 100 * M, jobs: 3000, approval: 0.3, tech: 0.2, maxPerOrder: 50 },
  military_base: { type: 'military_base', name: 'military base', plural: 'military bases', unit: 'item', category: 'military', costUsd: 1 * B, buildMonths: 18, gdpUsd: 0, jobs: 2000, readiness: 1.5, morale: 1, maxPerOrder: 20 },
  air_base: { type: 'air_base', name: 'air base', plural: 'air bases', unit: 'item', category: 'military', costUsd: 1.5 * B, buildMonths: 18, gdpUsd: 0, jobs: 2500, readiness: 1.5, morale: 1, maxPerOrder: 20 },
  naval_base: { type: 'naval_base', name: 'naval base', plural: 'naval bases', unit: 'item', category: 'military', costUsd: 2 * B, buildMonths: 24, gdpUsd: 0, jobs: 3000, readiness: 1.5, morale: 1.5, maxPerOrder: 10, coastal: true },
  aircraft_carrier: { type: 'aircraft_carrier', name: 'aircraft carrier', plural: 'aircraft carriers', unit: 'item', category: 'military', costUsd: 13 * B, buildMonths: 60, gdpUsd: 0, jobs: 5000, ships: 1, tech: 0.5, morale: 1, maxPerOrder: 4, coastal: true, minGdpUsd: 500 * B },
  submarine: { type: 'submarine', name: 'submarine', plural: 'submarines', unit: 'item', category: 'military', costUsd: 3 * B, buildMonths: 36, gdpUsd: 0, jobs: 1000, ships: 1, tech: 0.2, maxPerOrder: 12, coastal: true, minGdpUsd: 100 * B },
  high_speed_rail: { type: 'high_speed_rail', name: 'km of high-speed rail', plural: 'km of high-speed rail', unit: 'km', category: 'infrastructure', costUsd: 35 * M, buildMonths: 48, gdpUsd: 3 * M, jobs: 5, maxPerOrder: 5000, adds: 'high-speed rail capacity' },
  nuclear_plant: { type: 'nuclear_plant', name: 'nuclear power plant', plural: 'nuclear power plants', unit: 'item', category: 'infrastructure', costUsd: 9 * B, buildMonths: 84, gdpUsd: 500 * M, jobs: 800, maxPerOrder: 10, minGdpUsd: 50 * B, adds: '1.1 GW of round-the-clock power each' },
  smr_plant: { type: 'smr_plant', name: 'small modular reactor', plural: 'small modular reactors', unit: 'item', category: 'infrastructure', costUsd: 1.5 * B, buildMonths: 36, gdpUsd: 140 * M, jobs: 200, maxPerOrder: 40, requiresTech: 'smr', adds: '0.3 GW of nuclear power each' },
  fusion_plant: { type: 'fusion_plant', name: 'fusion power plant', plural: 'fusion power plants', unit: 'item', category: 'infrastructure', costUsd: 12 * B, buildMonths: 60, gdpUsd: 600 * M, jobs: 1000, maxPerOrder: 10, requiresTech: 'fusion_power', adds: '1 GW of clean power each' },
  solar_farm: { type: 'solar_farm', name: 'solar farm', plural: 'solar farms', unit: 'item', category: 'infrastructure', costUsd: 350 * M, buildMonths: 12, gdpUsd: 30 * M, jobs: 50, maxPerOrder: 500, adds: '0.5 GW of solar capacity each' },
  wind_farm: { type: 'wind_farm', name: 'wind farm', plural: 'wind farms', unit: 'item', category: 'infrastructure', costUsd: 600 * M, buildMonths: 18, gdpUsd: 40 * M, jobs: 60, maxPerOrder: 300, adds: '0.4 GW of wind capacity each' },
  research_center: { type: 'research_center', name: 'research centre', plural: 'research centres', unit: 'item', category: 'social', costUsd: 500 * M, buildMonths: 24, gdpUsd: 50 * M, jobs: 800, tech: 0.05, maxPerOrder: 100, adds: 'more productive national research' },
  data_center: { type: 'data_center', name: 'data centre', plural: 'data centres', unit: 'item', category: 'infrastructure', costUsd: 2 * B, buildMonths: 24, gdpUsd: 300 * M, jobs: 300, maxPerOrder: 100, adds: 'digital infrastructure (telecom coverage)' },
  industrial_zone: { type: 'industrial_zone', name: 'industrial zone', plural: 'industrial zones', unit: 'item', category: 'industry', costUsd: 3 * B, buildMonths: 36, gdpUsd: 1.2 * B, jobs: 12000, maxPerOrder: 50, adds: 'industrial land, utilities and logistics' },
  logistics_hub: { type: 'logistics_hub', name: 'logistics hub', plural: 'logistics hubs', unit: 'item', category: 'infrastructure', costUsd: 1 * B, buildMonths: 24, gdpUsd: 150 * M, jobs: 2000, maxPerOrder: 50, adds: 'freight capacity' },
  launch_site: { type: 'launch_site', name: 'spaceport', plural: 'spaceports', unit: 'item', category: 'infrastructure', costUsd: 2 * B, buildMonths: 48, gdpUsd: 50 * M, jobs: 1500, maxPerOrder: 3, minGdpUsd: 30 * B, adds: 'an own orbital launch site' },
  ammunition_plant: { type: 'ammunition_plant', name: 'ammunition plant', plural: 'ammunition plants', unit: 'item', category: 'military', costUsd: 600 * M, buildMonths: 18, gdpUsd: 60 * M, jobs: 1500, maxPerOrder: 20, minGdpUsd: 5 * B, adds: 'shells and missiles: refills the ammunition stocks faster' },
  armour_factory: { type: 'armour_factory', name: 'armour works', plural: 'armour works', unit: 'item', category: 'military', costUsd: 1.5 * B, buildMonths: 24, gdpUsd: 200 * M, jobs: 4000, maxPerOrder: 10, minGdpUsd: 30 * B, adds: 'about 5 tanks a month each (made at $5 million apiece)' },
  aircraft_factory: { type: 'aircraft_factory', name: 'combat aircraft plant', plural: 'combat aircraft plants', unit: 'item', category: 'military', costUsd: 4 * B, buildMonths: 36, gdpUsd: 500 * M, jobs: 8000, tech: 0.3, maxPerOrder: 5, minGdpUsd: 150 * B, adds: 'about one fighter a month each (made at $75 million apiece)' },
  shipyard: { type: 'shipyard', name: 'naval shipyard', plural: 'naval shipyards', unit: 'item', category: 'military', costUsd: 3 * B, buildMonths: 36, gdpUsd: 300 * M, jobs: 6000, maxPerOrder: 5, coastal: true, minGdpUsd: 60 * B, adds: 'a warship every year and a half each (made at $1.2 billion apiece)' },
  vehicle_factory: { type: 'vehicle_factory', name: 'military vehicle factory', plural: 'military vehicle factories', unit: 'item', category: 'military', costUsd: 800 * M, buildMonths: 18, gdpUsd: 120 * M, jobs: 2500, maxPerOrder: 10, minGdpUsd: 15 * B, adds: 'about 8 armoured vehicles a month each (made at $3 million apiece)' },
  missile_factory: { type: 'missile_factory', name: 'missile factory', plural: 'missile factories', unit: 'item', category: 'military', costUsd: 2 * B, buildMonths: 30, gdpUsd: 250 * M, jobs: 3000, tech: 0.2, maxPerOrder: 5, minGdpUsd: 60 * B, adds: 'air defence systems and ammunition every month' },
  electronics_plant: { type: 'electronics_plant', name: 'military electronics plant', plural: 'military electronics plants', unit: 'item', category: 'military', costUsd: 1.2 * B, buildMonths: 24, gdpUsd: 220 * M, jobs: 2000, tech: 0.4, maxPerOrder: 5, minGdpUsd: 60 * B, adds: 'radars, sensors and guidance: every other arms factory works faster' },
  dam: { type: 'dam', name: 'hydroelectric dam', plural: 'hydroelectric dams', unit: 'item', category: 'infrastructure', costUsd: 4 * B, buildMonths: 60, gdpUsd: 250 * M, jobs: 1500, maxPerOrder: 10, adds: '0.8 GW of hydro power each, and water storage' },
  destroyer: { type: 'destroyer', name: 'destroyer', plural: 'destroyers', unit: 'item', category: 'military', costUsd: 2 * B, buildMonths: 30, gdpUsd: 0, jobs: 800, ships: 1, tech: 0.1, maxPerOrder: 20, coastal: true, minGdpUsd: 50 * B },
}

/** Countries with no sea coast (geography, not game balance). */
export const LANDLOCKED = new Set([
  'AFG', 'AND', 'ARM', 'AUT', 'AZE', 'BDI', 'BFA', 'BLR', 'BOL', 'BTN', 'BWA', 'CAF', 'CHE', 'CZE', 'ETH', 'HUN', 'KAZ', 'KGZ', 'LAO', 'LIE', 'LSO', 'LUX',
  'MDA', 'MKD', 'MLI', 'MNG', 'MWI', 'NER', 'NPL', 'PRY', 'RWA', 'SMR', 'SRB', 'SSD', 'SVK', 'SWZ', 'TCD', 'TJK', 'TKM', 'UGA', 'UZB', 'VAT', 'XKX', 'ZMB', 'ZWE',
])

export function ticksForMonths(months: number): number {
  return Math.max(1, Math.round((months * 30.44) / TICK_DAYS))
}

export function projectLabel(def: ProjectDef, quantity: number): string {
  if (def.unit === 'km') return `${quantity.toLocaleString()} ${def.name}`
  if (quantity === 1) return `${/^[aeiou]/i.test(def.name) ? 'an' : 'a'} ${def.name}`
  return `${quantity.toLocaleString()} ${def.plural}`
}

/** Why `entity` cannot order this project, or null if it can. */
export function projectProblem(entity: WorldEntity, def: ProjectDef, quantity: number): string | null {
  if (!Number.isFinite(quantity) || quantity < 1) return `Build how many ${def.plural}?`
  if (quantity > def.maxPerOrder) return `${projectLabel(def, quantity)} is more than can be built in one program (at most ${def.maxPerOrder.toLocaleString()} at a time).`
  if (def.coastal && LANDLOCKED.has(entity.id)) return `${entity.name} has no coastline, so it cannot build ${def.plural}.`
  if (def.minGdpUsd && entity.economy.gdpUsd < def.minGdpUsd) return `${entity.name} lacks the shipyards and industrial base to build ${def.plural} (it needs an economy of at least $${(def.minGdpUsd / B).toFixed(0)}B).`
  const cost = def.costUsd * quantity
  if (entity.economy.treasuryUsd < cost) return `${projectLabel(def, quantity)} would cost $${(cost / B).toFixed(1)}B, but the treasury holds $${(entity.economy.treasuryUsd / B).toFixed(1)}B.`
  return null
}

/** What kind of ship a naval project is (sim/mil/branches.ts). */
const SHIP_OF: Partial<Record<ProjectType, ShipType>> = { aircraft_carrier: 'carrier', submarine: 'submarine', destroyer: 'destroyer' }

let seq = 0

/** Orders a project: payment now, completion later. Returns it. */
export function applyStartProject(entity: WorldEntity, type: ProjectType, quantity: number, turn: number, note: string | null = null): Project {
  const def = PROJECTS[type]
  const cost = def.costUsd * quantity
  entity.economy.treasuryUsd -= cost
  seq += 1
  const project: Project = {
    id: `PRJ-${entity.id}-${turn}-${seq}`,
    type,
    quantity,
    costUsd: cost,
    startTurn: turn,
    completeTurn: turn + ticksForMonths(def.buildMonths),
    status: 'in_progress',
    note,
  }
  ;(entity.projects ??= []).push(project)
  return project
}

/** Effects of a finished project. Exported so reports can preview them. */
/** Workers, materials and running costs of an order (sim/development.ts
 *  delays it when the workers or materials are short). */
export function projectNeeds(def: ProjectDef, quantity: number) {
  const cost = def.costUsd * quantity
  const years = Math.max(0.5, def.buildMonths / 12)
  const upkeep = def.upkeepPct ?? { industry: 3, infrastructure: 1.8, social: 3.5, military: 5 }[def.category]
  return {
    /** Builders on site at once. */
    workers: Math.round(cost / years / 160000),
    /** Tonnes of steel over the whole job (a tenth of the cost, at about $800 a tonne). */
    steelT: Math.round((cost * (def.category === 'military' ? 0.05 : 0.1)) / 800),
    copperT: Math.round((cost * (def.type.includes('plant') || def.type.includes('farm') || def.type === 'dam' ? 0.03 : 0.008)) / 9000),
    upkeepUsd: (cost * upkeep) / 100,
    co2Mt: (def.co2Mt ?? 0) * quantity,
    nature: def.nature ?? null,
  }
}

export function completionEffects(def: ProjectDef, quantity: number) {
  return {
    gdpUsd: def.gdpUsd * quantity,
    jobs: def.jobs * quantity,
    ships: (def.ships ?? 0) * quantity,
    readiness: Math.min(15, (def.readiness ?? 0) * quantity),
    morale: Math.min(10, (def.morale ?? 0) * quantity),
    tech: Math.min(10, (def.tech ?? 0) * quantity),
    approval: Math.max(-10, Math.min(10, (def.approval ?? 0) * quantity)),
    unrest: Math.max(-10, Math.min(10, (def.unrest ?? 0) * quantity)),
  }
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

/** Called when any project is finished (sim/cities.ts adds districts and lines). */
export const onProjectComplete: ((state: WorldState, entity: WorldEntity, project: Project) => void)[] = []

function completeProject(state: WorldState, entity: WorldEntity, project: Project, turn: number): void {
  const def = PROJECTS[project.type]
  const fx = completionEffects(def, project.quantity)
  const e = entity.economy
  e.gdpUsd += fx.gdpUsd
  if (fx.jobs > 0 && entity.population.total > 0) {
    const labourForce = entity.population.total * 0.5
    e.unemploymentRatePct = clamp(e.unemploymentRatePct - (fx.jobs / labourForce) * 100, 0.5, 100)
  }
  e.gdpPerCapitaUsd = entity.population.total > 0 ? e.gdpUsd / entity.population.total : 0
  if (fx.ships) addUnits(entity, 'sea', SHIP_OF[project.type] ?? 'support', fx.ships)
  entity.military.mobilizationLevel = clamp(entity.military.mobilizationLevel + fx.readiness, 0, 100)
  entity.military.morale = clamp(entity.military.morale + fx.morale, 0, 100)
  entity.military.techLevel = clamp(entity.military.techLevel + fx.tech, 0, 100)
  const ruling = entity.parties.find((p) => p.ruling)
  if (ruling && fx.approval) ruling.approval = clamp(ruling.approval + fx.approval, 0, 100)
  if (fx.unrest) entity.population.unrest = clamp(entity.population.unrest + fx.unrest, 0, 100)
  project.status = 'completed'
  const n = state.sim?.nations[entity.id]
  if (n) applyProjectToInfra(n.infra, project.type, project.quantity)
  if (n?.climate && def.co2Mt) n.climate.co20 = Math.max(0.1, Math.round((n.climate.co20 + def.co2Mt * project.quantity) * 100) / 100)
  const built = (entity.built ??= {})
  built[project.type] = (built[project.type] ?? 0) + project.quantity
  for (const f of onProjectComplete) f(state, entity, project)

  // Only notable completions make the world news.
  const notable = entity.isPlayerControlled || project.costUsd >= 5 * B
  if (notable) {
    const what = `${projectLabel(def, project.quantity)}${project.cityId || project.regionId ? ` ${project.note ?? ''}`.trimEnd() : ''}`
    const effects = [
      fx.gdpUsd > 0 && `adding about $${(fx.gdpUsd / B).toFixed(1)}B a year to the economy`,
      fx.jobs > 0 && `${fx.jobs.toLocaleString()} permanent jobs`,
      fx.ships > 0 && `${fx.ships} new ${fx.ships === 1 ? 'vessel' : 'vessels'} for the navy`,
    ].filter(Boolean)
    const partner = project.partnerId ? state.entities[project.partnerId]?.name : null
    pushNews(state, turn, `${entity.name} Completes ${what[0].toUpperCase()}${what.slice(1)}`, `Construction of ${what} ${project.note?.startsWith('owned by') ? project.note : `ordered by the government of ${entity.name}`} has been completed${project.delayMonths ? `, ${Math.round(project.delayMonths)} months late` : ''}${effects.length ? `, ${effects.join(', ')}` : ''}.${partner && !project.note?.startsWith('owned by') ? ` ${partner} paid part of the cost.` : ''}`, [entity.id], {
      category: def.category === 'military' ? 'military' : 'economy',
      importance: project.costUsd >= 20 * B ? 'major' : 'minor',
    })
  }
}

/** Each tick: finish whatever is due, and keep the completed list short. */
export function advanceProjects(state: WorldState, entity: WorldEntity, turn: number): void {
  const list = entity.projects
  if (!list?.length) return
  for (const p of list) if (p.status === 'in_progress' && p.completeTurn <= turn) completeProject(state, entity, p, turn)
  const done = list.filter((p) => p.status !== 'in_progress')
  if (done.length > 30) entity.projects = [...list.filter((p) => p.status === 'in_progress'), ...done.slice(-30)]
}

/** Cancelling refunds half of the cost; the rest is already spent. */
export function applyCancelProject(entity: WorldEntity, projectId: string): Project | null {
  const p = entity.projects?.find((x) => x.id === projectId && x.status === 'in_progress')
  if (!p) return null
  p.status = 'cancelled'
  entity.economy.treasuryUsd += p.costUsd * 0.5
  return p
}

/** 0..1 progress of an in-progress project. */
export function projectProgress(p: Project, turn: number): number {
  if (p.status !== 'in_progress') return 1
  return Math.min(1, Math.max(0, (turn - p.startTurn) / Math.max(1, p.completeTurn - p.startTurn)))
}
