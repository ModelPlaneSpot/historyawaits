import coastalIds from '@/data/generated/coastalRegions.json'
import type { Good, NationSim, Project, ProjectType, Venture, WorldEntity, WorldState } from '@/domain/schemas'
import { isAlive } from '@/igpt/context'
import { adjustOpinion, isSanctioning } from '../modules/diplomacy'
import { pushNews } from '../modules/news'
import { PROJECTS, applyStartProject, projectLabel, projectNeeds, projectProblem } from '../modules/projects'
import { TICKS_PER_YEAR, turnToDate } from '../gameDate'
import { sectorOutputUsd } from './companies'
import { GOOD_INDEX } from './goods'
import { clamp, nextSimId, round } from './ids'
import { transportIndex } from './infra'
import { opinionOf } from './negotiation'
import { industrialOutputUsd, snapshotValue } from './rankings'
import { atWarTogether } from './relations'

/**
 * National development (the economy 2.0 update): what each country's
 * economy is made of, the megaprojects it builds and why, the delays and
 * running costs of building, and the foreign money behind it.
 *
 * - Industries and resources are read from the simulation itself (goods
 *   produced at market prices, companies, visitors, finance), so a
 *   country's strengths change as its economy does.
 * - Every month projects under way can fall behind: too few builders,
 *   dear steel (the extra is paid), an empty treasury, unrest or war.
 *   Finished works cost upkeep every month, and some add emissions.
 * - The AI picks its next work from what its economy needs and can
 *   afford (power, transport, ports, tourism, jobs, housing, land), and
 *   a developing country may bring in a foreign partner to pay for it.
 * - Foreign companies build factories where labour is cheaper and
 *   relations are good.
 */

const B = 1e9
const val = (state: WorldState, n: NationSim, g: Good) => (n.trade.prod[GOOD_INDEX[g]] ?? 0) * (state.sim!.markets[g]?.price ?? 1) * B

// ------------------------------------------------------------ industries
export const INDUSTRIES = [
  ['automotive', 'Automotive'], ['aerospace', 'Aerospace'], ['shipbuilding', 'Shipbuilding'], ['electronics', 'Electronics'], ['semiconductors', 'Semiconductors'],
  ['agriculture', 'Agriculture'], ['pharmaceuticals', 'Pharmaceuticals'], ['steel', 'Steel and metals'], ['construction', 'Construction'], ['energy', 'Energy'],
  ['mining', 'Mining'], ['tourism', 'Tourism'], ['finance', 'Financial services'], ['telecom', 'Telecommunications'], ['defence', 'Defence manufacturing'],
] as const
export type IndustryId = (typeof INDUSTRIES)[number][0]

/** Share of machinery and high technology that is aircraft and space. */
const AERO: Record<string, number> = { USA: 0.14, FRA: 0.16, GBR: 0.12, CAN: 0.08, ISR: 0.08, RUS: 0.08, BRA: 0.05, ITA: 0.05, ESP: 0.05, DEU: 0.05, UKR: 0.04, NLD: 0.03, SWE: 0.03, TUR: 0.03, CHN: 0.02, JPN: 0.02, IRN: 0.02, IND: 0.015, KOR: 0.015 }
/** Share that is ships. */
const SHIPS: Record<string, number> = { KOR: 0.14, JPN: 0.06, CHN: 0.06, HRV: 0.05, NOR: 0.04, FIN: 0.03, VNM: 0.03, PHL: 0.03, SGP: 0.03, ITA: 0.02, TUR: 0.02, NLD: 0.02, RUS: 0.02, ROU: 0.02, TWN: 0.02, FRA: 0.015, POL: 0.015, ESP: 0.015, USA: 0.01, DEU: 0.01, BRA: 0.01, IND: 0.008 }
/** Gold mined, tonnes a year (about 2024). */
export const GOLD_T: Record<string, number> = { CHN: 380, RUS: 310, AUS: 290, CAN: 200, USA: 160, MEX: 140, KAZ: 130, GHA: 130, UZB: 120, IDN: 100, PER: 100, ZAF: 100, SDN: 80, MLI: 70, BRA: 70, BFA: 60, TZA: 60, COL: 60, GIN: 60, PNG: 50, ARG: 50, CIV: 50, ZWE: 30, CHL: 30, PHL: 30, KGZ: 20 }
const GOLD_USD_PER_T = 1e8

function industryUsd(state: WorldState, e: WorldEntity, n: NationSim, id: IndustryId): number {
  const v = (g: Good) => val(state, n, g)
  const built = (t: ProjectType) => e.built?.[t] ?? 0
  const heavy = v('machinery') + v('high_tech')
  switch (id) {
    case 'automotive': return v('vehicles')
    case 'aerospace': return heavy * (AERO[e.id] ?? 0.005) + built('aircraft_factory') * 1.5 * B
    case 'shipbuilding': return heavy * (SHIPS[e.id] ?? 0.002) + built('shipyard') * B
    case 'electronics': return v('consumer_goods') * 0.3 + v('high_tech') * 0.6
    case 'semiconductors': return v('semiconductors')
    case 'agriculture': return v('grain') + v('food') * 0.6 + v('timber') * 0.5
    case 'pharmaceuticals': return v('pharmaceuticals')
    case 'steel': return v('steel') + v('aluminum')
    case 'construction': return e.economy.gdpUsd * 0.055 + (e.projects ?? []).filter((p) => p.status === 'in_progress').reduce((a, p) => a + p.costUsd / Math.max(1, (p.completeTurn - p.startTurn) / TICKS_PER_YEAR), 0)
    case 'energy': return v('oil') + v('gas') + v('coal') + v('electricity') + v('uranium')
    case 'mining': return v('iron_ore') + v('copper') + v('lithium') + v('rare_earths') + (GOLD_T[e.id] ?? 0) * GOLD_USD_PER_T
    case 'tourism': return (n.culture?.visitorsM ?? 0) * 1.1e9
    case 'finance': return sectorOutputUsd(state, e, n, 'banking')
    case 'telecom': return sectorOutputUsd(state, e, n, 'telecom')
    case 'defence': return sectorOutputUsd(state, e, n, 'defense') + (built('ammunition_plant') + built('armour_factory')) * 0.5 * B
  }
}

export interface IndustryRow { id: IndustryId; label: string; usd: number; sharePct: number; worldPct: number; rank: number }

const worldCache = new WeakMap<object, Map<IndustryId, { total: number; sorted: number[] }>>()
function worldOf(state: WorldState): Map<IndustryId, { total: number; sorted: number[] }> {
  const key = state.sim!.markets
  const hit = worldCache.get(key)
  if (hit) return hit
  const m = new Map<IndustryId, { total: number; sorted: number[] }>()
  const alive = Object.values(state.entities).filter((e) => isAlive(e) && state.sim!.nations[e.id])
  for (const [id] of INDUSTRIES) {
    const l = alive.map((e) => industryUsd(state, e, state.sim!.nations[e.id], id)).sort((a, b) => b - a)
    m.set(id, { total: l.reduce((a, b) => a + b, 0), sorted: l })
  }
  worldCache.set(key, m)
  return m
}

/** Every industry of a country: output a year, share of the economy, share
 *  of the world's and world rank. Biggest first. */
export function nationalIndustries(state: WorldState, id: string): IndustryRow[] {
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  if (!e || !n) return []
  const w = worldOf(state)
  return INDUSTRIES.map(([k, label]) => {
    const usd = industryUsd(state, e, n, k)
    const x = w.get(k)!
    return { id: k, label, usd, sharePct: (usd / Math.max(1, e.economy.gdpUsd)) * 100, worldPct: (usd / Math.max(1, x.total)) * 100, rank: usd > 0 ? x.sorted.findIndex((v) => v <= usd) + 1 : 0 }
  }).sort((a, b) => b.usd - a.usd)
}

export type Profile = 'advanced' | 'industrialising' | 'resources' | 'agricultural' | 'services' | 'developing'
export const PROFILE_LABEL: Record<Profile, string> = {
  advanced: 'Advanced industrial economy', industrialising: 'Industrialising economy', resources: 'Resource exporter',
  agricultural: 'Farming economy', services: 'Service and tourism economy', developing: 'Developing economy',
}
/** What kind of economy a country has, which decides what it builds. */
export function economicProfile(state: WorldState, id: string): Profile {
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  if (!e || !n) return 'developing'
  const gdp = Math.max(1, e.economy.gdpUsd)
  const pc = e.economy.gdpPerCapitaUsd
  const share = (id2: IndustryId) => industryUsd(state, e, n, id2) / gdp
  const factories = industrialOutputUsd(n, state) / gdp
  const resources = share('energy') + share('mining')
  if (resources > 0.18 && resources > factories) return 'resources'
  if (pc > 25000 && factories > 0.08) return 'advanced'
  if (share('agriculture') > 0.15) return 'agricultural'
  if (share('tourism') > 0.08 || (pc > 20000 && factories < 0.08)) return pc > 25000 && factories > 0.05 ? 'advanced' : 'services'
  if (factories > 0.1 && pc > 2500) return 'industrialising'
  return 'developing'
}

// ------------------------------------------------------------- resources
export interface ResourceRow { id: string; label: string; usd: number; worldPct: number; selfPct: number | null; reservesUsd: number; note?: string }
const RESOURCE_GOODS: [Good, string][] = [['oil', 'Oil'], ['gas', 'Natural gas'], ['coal', 'Coal'], ['uranium', 'Uranium'], ['lithium', 'Lithium'], ['copper', 'Copper'], ['iron_ore', 'Iron ore'], ['rare_earths', 'Rare earths'], ['aluminum', 'Aluminium'], ['timber', 'Timber'], ['grain', 'Grain'], ['food', 'Food']]

/** Strategic resources: what is produced, how much of its need that covers,
 *  stocks held, and gold and fresh water. */
export function nationalResources(state: WorldState, id: string): ResourceRow[] {
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  if (!e || !n) return []
  const m = state.sim!.markets
  const rows: ResourceRow[] = RESOURCE_GOODS.map(([g, label]) => {
    const i = GOOD_INDEX[g]
    const world = m[g]?.supply ?? 0
    const cons = n.trade.cons[i] ?? 0
    return { id: g, label, usd: val(state, n, g), worldPct: world > 0 ? ((n.trade.prod[i] ?? 0) / world) * 100 : 0, selfPct: cons > 0.01 ? ((n.trade.prod[i] ?? 0) / cons) * 100 : null, reservesUsd: (n.trade.reserves[i] ?? 0) * (m[g]?.price ?? 1) * B }
  })
  const gold = GOLD_T[id] ?? 0
  const goldWorld = Object.values(GOLD_T).reduce((a, b) => a + b, 0) * 1.25
  rows.push({ id: 'gold', label: 'Gold', usd: gold * GOLD_USD_PER_T, worldPct: (gold / goldWorld) * 100, selfPct: null, reservesUsd: 0, note: gold ? `${gold} tonnes a year` : undefined })
  const c = n.climate
  if (c) rows.push({ id: 'water', label: 'Fresh water', usd: 0, worldPct: 0, selfPct: null, reservesUsd: 0, note: `${Math.round(c.waterStress)}% of renewable water is used${c.waterStress > 80 ? ': severe stress' : c.waterStress > 40 ? ': high stress' : ''}` })
  return rows
}

// --------------------------------------------- delays, overruns and upkeep
const TICKS_PER_MONTH = TICKS_PER_YEAR / 12
const delayNews = (state: WorldState, e: WorldEntity, p: Project, turn: number, why: string) => {
  const def = PROJECTS[p.type]
  pushNews(state, turn, `Work on ${e.name}'s ${projectLabel(def, p.quantity).replace(/^an? /, '')} Falls Behind`, `The work is now ${Math.round(p.delayMonths ?? 0)} months late, because of ${why}. It should be finished in ${turnToDate(p.completeTurn).getUTCFullYear()}.`, [e.id], { category: 'economy', importance: 'minor' })
}

/** One month of building: delays, dearer materials, and upkeep of what is built. */
export function advanceConstruction(state: WorldState, e: WorldEntity, turn: number, atWar: boolean): void {
  const n = state.sim?.nations[e.id]
  if (!n) return
  const live = (e.projects ?? []).filter((p) => p.status === 'in_progress' && PROJECTS[p.type].category !== 'military')
  if (live.length) {
    const labour = Math.max(1, e.population.total * 0.5)
    const workers = live.reduce((a, p) => a + projectNeeds(PROJECTS[p.type], p.quantity).workers, 0)
    const short = workers / labour > 0.012 && e.economy.unemploymentRatePct < 4.5
    const steel = state.sim!.markets.steel?.price ?? 1
    const broke = e.economy.treasuryUsd < 0
    const unrest = e.government.stability < 30 || e.population.unrest > 70
    for (const p of live) {
      const reasons: [number, string][] = []
      if (short) reasons.push([0.35, 'a shortage of builders'])
      if (broke) reasons.push([1, 'an empty treasury: the contractors have not been paid'])
      if (unrest) reasons.push([0.4, 'unrest and strikes'])
      if (atWar) reasons.push([0.5, 'the war'])
      // Dearer steel is paid for, not waited out, while there is money.
      if (steel > 1.3 && !broke) {
        const extra = ((p.costUsd * 0.1) / Math.max(1, (p.completeTurn - p.startTurn) / TICKS_PER_MONTH)) * (steel - 1)
        e.economy.treasuryUsd -= extra
        p.overrunUsd = Math.round((p.overrunUsd ?? 0) + extra)
      }
      if (!reasons.length) continue
      const months = reasons.reduce((a, r) => a + r[0], 0)
      const was = p.delayMonths ?? 0
      p.delayMonths = round(was + months, 1)
      p.delayReason = reasons.sort((a, b) => b[0] - a[0])[0][1]
      const ticks = Math.floor(p.delayMonths * TICKS_PER_MONTH) - Math.floor(was * TICKS_PER_MONTH)
      p.completeTurn += ticks
      if (was < 3 && p.delayMonths >= 3 && (e.isPlayerControlled || p.costUsd >= 10 * B)) delayNews(state, e, p, turn, p.delayReason)
    }
  }
  // Upkeep of the works finished during the game.
  let upkeep = 0
  for (const [t, q] of Object.entries(e.built ?? {})) {
    const def = PROJECTS[t as ProjectType]
    if (def && def.category !== 'military' && q > 0) upkeep += projectNeeds(def, q).upkeepUsd
  }
  if (upkeep > 0) {
    e.economy.treasuryUsd -= upkeep / 12
    n.bonuses.upkeepUsd = Math.round(upkeep)
  }
}

// ------------------------------------------------------------ where
const COASTAL = new Set(coastalIds as string[])
/** A region on the sea (from the map outlines: scripts/build-coastal-regions.mjs). */
export const isCoastalRegion = (regionId: string): boolean => COASTAL.has(regionId)
const BY_PEOPLE: ProjectType[] = ['metro', 'new_city', 'airport', 'high_speed_rail', 'research_center', 'university', 'hospital', 'data_center']
/** Where in the country a work goes: ports and islands on the coast,
 *  metros and airports where the people and money are, the rest anywhere. */
export function siteFor(state: WorldState, e: WorldEntity, type: ProjectType, rng: () => number): string | null {
  const regions = e.territoryRegionIds.map((id) => state.regions[id]).filter(Boolean)
  if (!regions.length) return null
  const coastal = PROJECTS[type].coastal || type === 'port' ? regions.filter((r) => isCoastalRegion(r.id)) : regions
  const pool = coastal.length ? coastal : regions
  if (BY_PEOPLE.includes(type)) {
    // City works go to the capital most of the time, else a big region.
    const capital = pool.find((r) => r.isCapitalRegion)
    if (capital && rng() < 0.6) return capital.id
    const big = [...pool].sort((a, b) => b.populationShare - a.populationShare).slice(0, 3)
    return big[Math.floor(rng() * big.length)].id
  }
  const weight = (r: (typeof regions)[number]) => 0.02 + r.populationShare
  const total = pool.reduce((a, r) => a + weight(r), 0)
  let pick = rng() * total
  return (pool.find((r) => (pick -= weight(r)) <= 0) ?? pool[0]).id
}

// ------------------------------------------------------- AI choices
/** Builders of land from the sea: small, rich, crowded coasts. */
const RECLAIMERS = new Set(['ARE', 'QAT', 'SGP', 'BHR', 'NLD', 'MDV', 'CHN', 'JPN', 'KOR', 'SAU', 'KWT', 'MCO'])

export interface WorkChoice { type: ProjectType; qty: number; score: number; why: string; partnerId?: string; partnerUsd?: number }

let medianCache: { key: object; v: number } | null = null
function transportMedian(state: WorldState): number {
  const key = state.sim!.markets
  if (medianCache?.key === key) return medianCache.v
  const l = Object.values(state.entities).filter((e) => isAlive(e) && state.sim!.nations[e.id]?.infra && e.economy.gdpUsd > 1e9).map((e) => transportIndex(state.sim!.nations[e.id].infra) / (e.economy.gdpUsd / B)).sort((a, b) => a - b)
  const v = l[Math.floor(l.length / 2)] ?? 1
  medianCache = { key, v }
  return v
}

/** Every work a country might want now, with how much it needs it and why. */
export function developmentNeeds(state: WorldState, e: WorldEntity): { type: ProjectType; score: number; why: string }[] {
  const n = state.sim?.nations[e.id]
  if (!n?.infra) return []
  const pc = e.economy.gdpPerCapitaUsd
  const gdp = e.economy.gdpUsd
  const pop = e.population.total
  const i = n.infra
  const elec = GOOD_INDEX.electricity
  const power = clamp(((n.trade.shortage[elec] ?? 0) / Math.max(0.01, n.trade.cons[elec] ?? 0)) * 6 + (n.bonuses.energyShortage ?? 0) * 2 + (e.economy.growthRatePct > 4 ? 0.3 : 0), 0, 1.6)
  const green = (n.climate?.carbonPrice ?? 0) > 30 || !!n.climate?.netZeroYear
  const transport = clamp(1 - transportIndex(i) / (gdp / B) / transportMedian(state), 0, 1)
  const exportsShare = n.trade.exportsUsd / Math.max(1, gdp)
  const visitors = n.culture?.visitorsM ?? 0
  const unemp = e.economy.unemploymentRatePct
  const profile = economicProfile(state, e.id)
  const out: { type: ProjectType; score: number; why: string }[] = []
  const add = (type: ProjectType, score: number, why: string) => { if (score > 0.15) out.push({ type, score, why }) }
  if (power > 0) {
    add('dam', i.hydroGw > 0.5 ? power * 0.9 : 0, 'power is short and the rivers can give more')
    add('nuclear_plant', gdp > 4e11 && (i.nuclearGw > 0 || pc > 20000) ? power * 1.05 + (green ? 0.3 : 0) : 0, 'power is short and it wants clean, steady supply')
    add('solar_farm', power * 0.8 + (green ? 0.4 : 0), 'power is short')
    add('power_plant', pc < 12000 ? power * 0.95 : 0, 'power is short')
  } else if (green) add('wind_farm', 0.45, 'its climate pledge')
  add('highway', transport * (pc < 15000 ? 1.15 : 0.55), 'its roads lag behind its economy')
  add('railway', transport * 0.85, 'its railways lag behind its economy')
  add('high_speed_rail', pc >= 9000 && pop >= 15e6 ? transport * 0.6 + (pc > 25000 ? 0.4 : 0.2) : 0, 'fast trains between its big cities')
  add('metro', pop >= 20e6 && pc >= 6000 ? 0.45 + (pc > 15000 ? 0.25 : 0) : 0, 'its crowded cities')
  add('port', exportsShare > 0.2 && !!i.commercialPorts ? 0.45 + exportsShare : 0, 'its exports need more port room')
  add('airport', visitors > 5 ? 0.25 + Math.min(0.55, visitors / 70) + (pc > 10000 ? 0.1 : 0) : 0, `${visitors.toFixed(0)} million visitors a year`)
  add('industrial_corridor', pc > 2500 && pc < 25000 && unemp > 5 && profile !== 'resources' ? 0.55 + (unemp - 5) * 0.06 + (profile === 'industrialising' ? 0.3 : 0) : 0, `jobs: ${unemp.toFixed(0)}% are out of work`)
  add('industrial_zone', pc < 6000 && unemp > 6 ? 0.5 + (unemp - 6) * 0.05 : 0, `jobs: ${unemp.toFixed(0)}% are out of work`)
  add('infrastructure', profile === 'agricultural' || profile === 'developing' ? 0.55 : 0, profile === 'agricultural' ? 'irrigation, storage and farm roads' : 'basic roads, water and power')
  add('new_city', (pop > 40e6 && e.population.growthRatePct > 1 && gdp > 4e11 ? 0.85 : 0) + (profile === 'resources' && pc > 20000 && gdp > 5e11 ? 0.8 : 0), profile === 'resources' ? 'to build a future beyond oil' : 'a fast-growing population needs homes')
  add('artificial_island', RECLAIMERS.has(e.id) && pc > 25000 ? 0.7 : 0, 'it is short of land on the coast')
  add('launch_site', gdp > 1e12 && !i.launchSites ? 0.5 : 0, 'a place of its own in space')
  add('research_center', profile === 'advanced' ? 0.4 : 0, 'to keep its industry ahead')
  return out
}

const PATRONS = ['CHN', 'USA', 'JPN', 'DEU', 'KOR', 'SAU', 'ARE', 'QAT', 'FRA', 'GBR', 'IND', 'TUR']

/** A foreign government that would share the cost, or null. */
export function patronFor(state: WorldState, e: WorldEntity, usd: number): string | null {
  const l = PATRONS.filter((id) => {
    const p = state.entities[id]
    if (!p || id === e.id || !isAlive(p) || p.isPlayerControlled || p.economy.treasuryUsd < usd * 4) return false
    return opinionOf(state, id, e.id) >= 20 && opinionOf(state, e.id, id) >= 10 && !atWarTogether(state, id, e.id) && !isSanctioning(state, id, e.id) && !isSanctioning(state, e.id, id)
  })
  return l.sort((a, b) => opinionOf(state, b, e.id) + state.entities[b].economy.gdpUsd / 1e12 - (opinionOf(state, a, e.id) + state.entities[a].economy.gdpUsd / 1e12))[0] ?? null
}

/** The work an AI country would start now, or null. It weighs need, the
 *  money it has, its debt, free workers and the price of steel. */
export function chooseWork(state: WorldState, e: WorldEntity, rng: () => number): WorkChoice | null {
  const pc = e.economy.gdpPerCapitaUsd
  const heavyDebt = e.economy.debtToGdpPct > (pc > 20000 ? 130 : 75)
  const budget = Math.min(e.economy.treasuryUsd * 0.2, e.economy.gdpUsd * 0.006) * (heavyDebt ? 0.3 : 1)
  // A megaproject is a national decision, with a budget of its own.
  const mega = Math.min(e.economy.treasuryUsd * 0.35, e.economy.gdpUsd * 0.03) * (heavyDebt ? 0.2 : 1)
  const steel = state.sim!.markets.steel?.price ?? 1
  const labour = Math.max(1, e.population.total * 0.5)
  let best: WorkChoice | null = null
  for (const need of developmentNeeds(state, e)) {
    const def = PROJECTS[need.type]
    if (def.requiresTech && !state.sim!.nations[e.id]?.tech.done.includes(def.requiresTech)) continue
    // Each one already built this game makes the next less pressing.
    let score = (need.score * (0.7 + rng() * 0.6)) / (1 + 0.6 * Math.min(5, (e.built?.[need.type] ?? 0) / (def.unit === 'km' ? 100 : 1)))
    if (steel > 1.5) score *= 0.75
    const big = def.costUsd >= 5 * B
    const most = def.type.endsWith('_farm') ? 20 : big || def.type === 'airport' || def.type === 'port' ? 1 : e.economy.gdpUsd > 3e12 ? 3 : e.economy.gdpUsd > 5e11 ? 2 : 1
    const fit = (usd: number) => (def.unit === 'km' ? Math.floor(Math.min(usd, 2.5e10) / def.costUsd / 10) * 10 : Math.min(most, Math.floor(usd / def.costUsd)))
    const own = big ? mega : budget
    let qty = Math.min(def.maxPerOrder, fit(own))
    let partnerId: string | undefined
    let partnerUsd: number | undefined
    if (qty < 1 && pc < 15000 && score > 0.6 && def.costUsd <= own * 3) {
      // Too dear alone: a friendly power may pay most of it.
      const patron = patronFor(state, e, def.costUsd)
      if (patron) { qty = 1; partnerId = patron; partnerUsd = Math.round(def.costUsd * 0.65); score *= 0.9 }
    }
    if (qty < 1) continue
    const needs = projectNeeds(def, qty)
    if (needs.workers / labour > 0.004 && e.economy.unemploymentRatePct < 3.5) score *= 0.6
    if (!partnerId && projectProblem(e, def, qty)) continue
    if (!best || score > best.score) best = { type: need.type, qty, score, why: need.why, partnerId, partnerUsd }
  }
  return best
}

/** Starts a chosen work, with its foreign partner paying their part. */
export function startWork(state: WorldState, e: WorldEntity, c: WorkChoice, turn: number, note: string | null): Project {
  if (c.partnerId && c.partnerUsd) e.economy.treasuryUsd += c.partnerUsd
  const p = applyStartProject(e, c.type, c.qty, turn, note)
  if (c.partnerId && c.partnerUsd) {
    const partner = state.entities[c.partnerId]
    partner.economy.treasuryUsd -= c.partnerUsd
    p.partnerId = c.partnerId
    p.partnerUsd = c.partnerUsd
    const loan = e.economy.gdpPerCapitaUsd < 6000
    if (loan) e.economy.debtToGdpPct = round(e.economy.debtToGdpPct + (c.partnerUsd / Math.max(1, e.economy.gdpUsd)) * 100, 2)
    investIn(state, c.partnerId, e.id, c.partnerUsd)
    adjustOpinion(state, e.id, c.partnerId, 3)
    recordVenture(state, { kind: loan ? 'development_loan' : 'joint_venture', investorId: c.partnerId, hostId: e.id, title: projectLabel(PROJECTS[c.type], c.qty), usd: c.partnerUsd, turn, projectId: p.id })
  }
  return p
}

function investIn(state: WorldState, investorId: string, hostId: string, usd: number): void {
  const a = state.sim!.nations[investorId]?.investment
  const b = state.sim!.nations[hostId]?.investment
  if (a) a.outStock += usd
  if (b) b.inStock += usd
}

function recordVenture(state: WorldState, v: Omit<Venture, 'id'>): Venture {
  const l = (state.sim!.ventures ??= [])
  const x = { id: nextSimId(state, 'VEN-'), ...v }
  l.push(x)
  if (l.length > 200) l.splice(0, l.length - 200)
  return x
}

export const venturesOf = (state: WorldState, id: string): Venture[] => (state.sim?.ventures ?? []).filter((v) => v.hostId === id || v.investorId === id)

// -------------------------------------------------- foreign-owned factories
const FACTORY_INVESTORS = ['USA', 'DEU', 'JPN', 'KOR', 'CHN', 'FRA', 'GBR', 'TWN', 'ITA', 'NLD', 'CHE', 'SWE', 'CAN', 'ESP']

/** Once a month a foreign company may build factories abroad: where wages
 *  are lower, investors are welcome and relations are good. The host does
 *  not pay; it gains the jobs and the output. */
export function foreignFactories(state: WorldState, turn: number, rng: () => number): void {
  if (rng() > 0.45) return
  const from = FACTORY_INVESTORS.map((id) => state.entities[id]).filter((x) => x && isAlive(x))
  const inv = from[Math.floor(rng() * from.length)]
  if (!inv) return
  const hosts = Object.values(state.entities).filter((h) => {
    const n = state.sim!.nations[h.id]
    if (!n?.investment || h.id === inv.id || !isAlive(h) || !h.territoryRegionIds.length) return false
    const pc = h.economy.gdpPerCapitaUsd
    return pc < inv.economy.gdpPerCapitaUsd * 0.55 && pc > 1200 && n.investment.openness >= 40 && !n.investment.controls && h.government.stability >= 35 && opinionOf(state, inv.id, h.id) >= 10 && opinionOf(state, h.id, inv.id) >= 0 && !atWarTogether(state, inv.id, h.id) && !isSanctioning(state, inv.id, h.id) && !isSanctioning(state, h.id, inv.id) && !state.sim!.nations[inv.id]?.trade.embargoes.includes(h.id) && !(h.projects ?? []).some((p) => p.partnerId === inv.id && p.status === 'in_progress')
  })
  if (!hosts.length) return
  const weight = (h: WorldEntity) => Math.sqrt(h.economy.gdpUsd / B) * (1 + opinionOf(state, inv.id, h.id) / 50) * (1 + h.economy.unemploymentRatePct / 20) * (h.economy.gdpPerCapitaUsd < 15000 ? 1.4 : 1)
  const total = hosts.reduce((a, h) => a + weight(h), 0)
  let pick = rng() * total
  const host = hosts.find((h) => (pick -= weight(h)) <= 0) ?? hosts[0]
  const def = PROJECTS.factory
  const qty = clamp(Math.round(Math.sqrt(inv.economy.gdpUsd / 1e12) * 3 * (0.5 + rng())), 1, 12)
  const cost = def.costUsd * qty
  host.economy.treasuryUsd += cost
  const p = applyStartProject(host, 'factory', qty, turn, `owned by companies from ${inv.name}`)
  p.partnerId = inv.id
  p.partnerUsd = cost
  investIn(state, inv.id, host.id, cost)
  adjustOpinion(state, host.id, inv.id, 1)
  recordVenture(state, { kind: 'foreign_factory', investorId: inv.id, hostId: host.id, title: projectLabel(def, qty), usd: cost, turn, projectId: p.id })
  if (host.isPlayerControlled || inv.isPlayerControlled || cost >= 3 * B) {
    pushNews(state, turn, `Companies From ${inv.name} to Build ${qty === 1 ? 'a New Factory' : `${qty} Factories`} in ${host.name}`, `An investment of $${(cost / B).toFixed(1)}B, with about ${(def.jobs * qty).toLocaleString()} jobs when the plants open in ${turnToDate(p.completeTurn).getUTCFullYear()}. Lower costs and good relations brought them.`, [host.id, inv.id], { category: 'economy', importance: cost >= 3 * B ? 'medium' : 'minor' })
  }
}

// ------------------------------------------------------ economic events
const yearAgoSnap = (state: WorldState) => (state.sim?.snapshots ?? []).filter((s) => state.turn - s.turn >= 100 && state.turn - s.turn <= 160).sort((a, b) => Math.abs(state.turn - a.turn - 122) - Math.abs(state.turn - b.turn - 122))[0] ?? null

/** Industrial booms and inflation crises, as they happen. */
export function economicEvents(state: WorldState, e: WorldEntity, turn: number): void {
  const n = state.sim!.nations[e.id]
  const b = n.bonuses
  const infl = e.economy.inflationPct
  const before = b.inflSeen ?? infl
  b.inflSeen = round(infl, 2)
  if (infl >= 20 && before < 20 && turn - (b.inflCrisisTurn ?? -9999) > 2 * TICKS_PER_YEAR) {
    b.inflCrisisTurn = turn
    e.government.stability = clamp(e.government.stability - 3, 0, 100)
    const ruling = e.parties.find((p) => p.ruling)
    if (ruling) ruling.approval = clamp(ruling.approval - 3, 0, 100)
    if (e.isPlayerControlled || e.economy.gdpUsd > 5e10) pushNews(state, turn, `Inflation Crisis in ${e.name}`, `Prices are rising ${infl.toFixed(0)}% a year. Savings lose value, wages fall behind, and the government is blamed.`, [e.id], { category: 'economy', importance: e.economy.gdpUsd > 5e11 || e.isPlayerControlled ? 'major' : 'medium', historyCategory: 'economic_crisis' })
  }
  const snap = yearAgoSnap(state)
  const was = snap && snapshotValue(snap, e.id, 'industry')
  if (!was || e.economy.gdpUsd < 1e11 || turn - (b.boomTurn ?? -9999) < 3 * TICKS_PER_YEAR) return
  const now = industrialOutputUsd(n, state)
  const yoy = (now / was - 1) * 100
  if (yoy < 9) return
  b.boomTurn = turn
  e.economy.unemploymentRatePct = clamp(e.economy.unemploymentRatePct - 0.4, 0.5, 100)
  pushNews(state, turn, `Industrial Boom in ${e.name}`, `Factory output is up ${yoy.toFixed(0)}% in a year. Plants are hiring and investors are taking notice.`, [e.id], { category: 'economy', importance: e.economy.gdpUsd > 1e12 || e.isPlayerControlled ? 'major' : 'medium' })
}

/** The monthly development step for every country. */
export function advanceDevelopment(state: WorldState, turn: number, rng: () => number, atWar: Set<string>): void {
  for (const e of Object.values(state.entities)) {
    if (!isAlive(e) || !state.sim!.nations[e.id]) continue
    advanceConstruction(state, e, turn, atWar.has(e.id))
    economicEvents(state, e, turn)
  }
  foreignFactories(state, turn, rng)
}
