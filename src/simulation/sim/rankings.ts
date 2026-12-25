import { companiesOf } from './companies'
import { medianAge } from './society'
import type { NationSim, WorldEntity, WorldState } from '@/domain/schemas'
import { GOODS } from '@/domain/schemas'
import { budgetBalancePct } from '../modules/economy'
import { militaryStrength } from '../modules/military'
import { campaignYear, TICKS_PER_YEAR } from '../gameDate'
import { isAlive } from '@/igpt/context'
import { workforce } from './demographics'
import { powerSupplyTwh } from './infra'

/**
 * Global statistics: every figure is computed from the live simulation
 * (nothing here is stored separately or estimated for display), and a
 * compact snapshot of the main ones is taken each month so the rankings can
 * be compared between years.
 */
export type MetricGroup = 'economy' | 'military' | 'population' | 'technology' | 'influence' | 'infrastructure'

export interface MetricDef {
  id: string
  group: MetricGroup
  label: string
  unit: 'usd' | 'pct' | 'count' | 'score' | 'km' | 'twh' | 'years' | 'per1000'
  /** Lower is better (death rate, debt). */
  lowerIsBetter?: boolean
  value: (e: WorldEntity, n: NationSim | undefined, state: WorldState) => number
}

const MANUFACTURED = new Set(['steel', 'aluminum', 'semiconductors', 'food', 'pharmaceuticals', 'vehicles', 'machinery', 'consumer_goods', 'high_tech'])
const MFG_IDX = GOODS.map((g, i) => (MANUFACTURED.has(g) ? i : -1)).filter((i) => i >= 0)

/** Industrial output, USD a year at current prices. */
export function industrialOutputUsd(n: NationSim | undefined, state: WorldState): number {
  if (!n) return 0
  const m = state.sim?.markets
  let v = 0
  for (const i of MFG_IDX) v += n.trade.prod[i] * (m?.[GOODS[i]]?.price ?? 1)
  return v * 1e9
}

export function revenueUsd(e: WorldEntity, n?: NationSim): number {
  return (e.economy.taxRatePct / 100) * e.economy.gdpUsd + (n?.trade.tariffRevenueUsd ?? 0)
}

export function expenditureUsd(e: WorldEntity, n?: NationSim): number {
  return revenueUsd(e, n) - (budgetBalancePct(e) / 100) * e.economy.gdpUsd
}

export function armyStrength(e: WorldEntity): number {
  const m = e.military
  const tech = 0.5 + m.techLevel / 200
  return Math.round((m.personnelActive / 1000 + m.equipment.tanks * 0.6 + m.equipment.artillery * 0.3) * tech)
}
export function airStrength(e: WorldEntity): number {
  return Math.round(e.military.equipment.aircraft * (0.4 + e.military.techLevel / 120))
}
export function navalStrength(e: WorldEntity): number {
  return Math.round(e.military.equipment.ships * (0.4 + e.military.techLevel / 120) * 10)
}

function allies(state: WorldState, id: string): number {
  const set = new Set<string>()
  for (const t of Object.values(state.treaties)) if (t.active && t.type === 'defense_pact' && t.memberIds.includes(id)) for (const m of t.memberIds) if (m !== id) set.add(m)
  return set.size
}

function orgMemberships(state: WorldState, id: string): number {
  return Object.values(state.sim?.orgs ?? {}).filter((o) => o.active && o.memberIds.includes(id)).length
}

let worldGdpCache = { turn: -1, value: 1 }
function worldGdp(state: WorldState): number {
  if (worldGdpCache.turn !== state.turn) {
    let v = 0
    for (const e of Object.values(state.entities)) v += e.economy.gdpUsd
    worldGdpCache = { turn: state.turn, value: Math.max(1, v) }
  }
  return worldGdpCache.value
}

/** Diplomatic influence, 0-100: economic weight, alliances, organizations,
 *  how many governments are friendly, and prestige. */
export function influence(e: WorldEntity, n: NationSim | undefined, state: WorldState): number {
  const gdpShare = e.economy.gdpUsd / worldGdp(state)
  const friendly = e.relations.filter((r) => r.opinion > 30).length
  const v = Math.sqrt(gdpShare) * 120 + allies(state, e.id) * 0.6 + orgMemberships(state, e.id) * 0.8 + friendly * 0.15 + (n?.space.prestige ?? 0) * 0.08 + Math.log10(1 + militaryStrength(e)) * 2
  return Math.round(Math.min(100, v) * 10) / 10
}

export function tradeInfluence(n: NationSim | undefined, state: WorldState): number {
  if (!n) return 0
  let world = 0
  for (const x of Object.values(state.sim?.nations ?? {})) world += x.trade.exportsUsd
  return world > 0 ? Math.round((n.trade.exportsUsd / world) * 1000) / 10 : 0
}

export function prestige(e: WorldEntity, n: NationSim | undefined, state: WorldState): number {
  const v = (n?.space.prestige ?? 0) * 0.35 + (n?.tech.done.length ?? 0) * 0.5 + Math.sqrt(e.economy.gdpUsd / worldGdp(state)) * 60 + Math.log10(1 + militaryStrength(e)) * 3
  return Math.round(Math.min(100, v) * 10) / 10
}

export const METRICS: MetricDef[] = [
  // Economy
  { id: 'gdp', group: 'economy', label: 'Nominal GDP', unit: 'usd', value: (e) => e.economy.gdpUsd },
  { id: 'gdp_pc', group: 'economy', label: 'GDP per capita', unit: 'usd', value: (e) => e.economy.gdpPerCapitaUsd },
  { id: 'growth', group: 'economy', label: 'GDP growth', unit: 'pct', value: (e) => e.economy.growthRatePct },
  { id: 'revenue', group: 'economy', label: 'Government revenue', unit: 'usd', value: (e, n) => revenueUsd(e, n) },
  { id: 'expenditure', group: 'economy', label: 'Government expenditure', unit: 'usd', value: (e, n) => expenditureUsd(e, n) },
  { id: 'debt', group: 'economy', label: 'National debt', unit: 'usd', lowerIsBetter: true, value: (e) => (e.economy.debtToGdpPct / 100) * e.economy.gdpUsd },
  { id: 'debt_pct', group: 'economy', label: 'Debt (% of GDP)', unit: 'pct', lowerIsBetter: true, value: (e) => e.economy.debtToGdpPct },
  { id: 'industry', group: 'economy', label: 'Industrial output', unit: 'usd', value: (_e, n, s) => industrialOutputUsd(n, s) },
  { id: 'exports', group: 'economy', label: 'Exports', unit: 'usd', value: (_e, n) => n?.trade.exportsUsd ?? 0 },
  { id: 'imports', group: 'economy', label: 'Imports', unit: 'usd', value: (_e, n) => n?.trade.importsUsd ?? 0 },
  { id: 'reserves', group: 'economy', label: 'Foreign reserves', unit: 'usd', value: (_e, n) => n?.trade.foreignReservesUsd ?? 0 },
  { id: 'inflation', group: 'economy', label: 'Inflation', unit: 'pct', lowerIsBetter: true, value: (e) => e.economy.inflationPct },
  { id: 'unemployment', group: 'economy', label: 'Unemployment', unit: 'pct', lowerIsBetter: true, value: (e) => e.economy.unemploymentRatePct },
  { id: 'rating', group: 'economy', label: 'Credit score (0-100)', unit: 'score', value: (_e, n) => n?.finance?.rating ?? 0 },
  { id: 'bond_yield', group: 'economy', label: 'Government bond yield', unit: 'pct', lowerIsBetter: true, value: (_e, n) => n?.finance?.bondYieldPct ?? 0 },
  { id: 'market_cap', group: 'economy', label: 'Stock market value', unit: 'usd', value: (e, _n, s) => companiesOf(s, e.id).reduce((a, c) => a + c.marketCap, 0) },
  // Military
  { id: 'defense', group: 'military', label: 'Defense spending', unit: 'usd', value: (e) => (e.economy.militarySpendingPctOfGdp / 100) * e.economy.gdpUsd },
  { id: 'strength', group: 'military', label: 'Overall military strength', unit: 'score', value: (e) => Math.round(militaryStrength(e)) },
  { id: 'active', group: 'military', label: 'Active personnel', unit: 'count', value: (e) => e.military.personnelActive },
  { id: 'reserve', group: 'military', label: 'Reserve personnel', unit: 'count', value: (e) => e.military.personnelReserve },
  { id: 'army', group: 'military', label: 'Army strength', unit: 'score', value: (e) => armyStrength(e) },
  { id: 'air', group: 'military', label: 'Air force strength', unit: 'score', value: (e) => airStrength(e) },
  { id: 'navy', group: 'military', label: 'Naval strength', unit: 'score', value: (e) => navalStrength(e) },
  { id: 'mil_tech', group: 'military', label: 'Military technology', unit: 'score', value: (e) => Math.round(e.military.techLevel) },
  { id: 'readiness', group: 'military', label: 'Military readiness', unit: 'pct', value: (e) => Math.round(e.military.mobilizationLevel) },
  // Population
  { id: 'population', group: 'population', label: 'Total population', unit: 'count', value: (e) => e.population.total },
  { id: 'pop_growth', group: 'population', label: 'Population growth', unit: 'pct', value: (e) => e.population.growthRatePct },
  { id: 'births', group: 'population', label: 'Birth rate', unit: 'per1000', value: (_e, n) => n?.demo.birthRate ?? 0 },
  { id: 'deaths', group: 'population', label: 'Death rate', unit: 'per1000', lowerIsBetter: true, value: (_e, n) => n?.demo.deathRate ?? 0 },
  { id: 'life', group: 'population', label: 'Life expectancy', unit: 'years', value: (_e, n) => n?.demo.lifeExpectancy ?? 0 },
  { id: 'median_age', group: 'population', label: 'Median age', unit: 'years', value: (_e, n) => (n?.society ? medianAge(n.society) : 0) },
  { id: 'fertility', group: 'population', label: 'Children per woman', unit: 'score', value: (_e, n) => n?.society?.tfr ?? 0 },
  { id: 'migration', group: 'population', label: 'Net migration', unit: 'per1000', value: (_e, n) => n?.demo.migrationRate ?? 0 },
  { id: 'schooling', group: 'population', label: 'Quality of schooling', unit: 'score', value: (_e, n) => n?.society?.educationQuality ?? 0 },
  { id: 'health', group: 'population', label: 'Access to healthcare', unit: 'score', value: (_e, n) => n?.society?.healthAccess ?? 0 },
  { id: 'inequality', group: 'population', label: 'Inequality (Gini)', unit: 'score', lowerIsBetter: true, value: (_e, n) => n?.society?.gini ?? 0 },
  { id: 'urban', group: 'population', label: 'Urbanization', unit: 'pct', value: (e) => e.population.urbanizationPct },
  { id: 'workforce', group: 'population', label: 'Workforce', unit: 'count', value: (e, n) => Math.round(workforce(e, n)) },
  // Technology
  { id: 'research', group: 'technology', label: 'Research expenditure', unit: 'usd', value: (e, n) => ((n?.tech.budgetPctGdp ?? 0) / 100) * e.economy.gdpUsd },
  { id: 'techs', group: 'technology', label: 'Technologies developed', unit: 'count', value: (_e, n) => n?.tech.done.length ?? 0 },
  { id: 'science', group: 'technology', label: 'Scientific output', unit: 'score', value: (e, n) => scientificOutput(e, n) },
  { id: 'patents', group: 'technology', label: 'Patents granted', unit: 'count', value: (_e, n) => Math.round(n?.tech.patents ?? 0) },
  { id: 'innovation', group: 'technology', label: 'Industrial innovation', unit: 'score', value: (e, n, s) => innovation(e, n, s) },
  // Influence
  { id: 'influence', group: 'influence', label: 'Diplomatic influence', unit: 'score', value: (e, n, s) => influence(e, n, s) },
  { id: 'alliances', group: 'influence', label: 'Alliance network (allies)', unit: 'count', value: (e, _n, s) => allies(s, e.id) },
  { id: 'trade_infl', group: 'influence', label: 'Share of world exports', unit: 'pct', value: (_e, n, s) => tradeInfluence(n, s) },
  { id: 'orgs', group: 'influence', label: 'International organizations', unit: 'count', value: (e, _n, s) => orgMemberships(s, e.id) },
  { id: 'prestige', group: 'influence', label: 'Global prestige', unit: 'score', value: (e, n, s) => prestige(e, n, s) },
  { id: 'space', group: 'influence', label: 'Space prestige', unit: 'score', value: (_e, n) => n?.space.prestige ?? 0 },
  // Infrastructure
  { id: 'rail', group: 'infrastructure', label: 'Railway network', unit: 'km', value: (_e, n) => (n?.infra.railKm ?? 0) + (n?.infra.hsrKm ?? 0) },
  { id: 'hsr', group: 'infrastructure', label: 'High-speed rail', unit: 'km', value: (_e, n) => n?.infra.hsrKm ?? 0 },
  { id: 'highway', group: 'infrastructure', label: 'Highway network', unit: 'km', value: (_e, n) => n?.infra.highwayKm ?? 0 },
  { id: 'ports', group: 'infrastructure', label: 'Port capacity (ports)', unit: 'count', value: (_e, n) => n?.infra.commercialPorts ?? 0 },
  { id: 'airports', group: 'infrastructure', label: 'Airport capacity (international)', unit: 'count', value: (_e, n) => n?.infra.intlAirports ?? 0 },
  { id: 'power', group: 'infrastructure', label: 'Electricity production', unit: 'twh', value: (_e, n) => (n ? Math.round(powerSupplyTwh(n.infra)) : 0) },
  { id: 'ind_cap', group: 'infrastructure', label: 'Industrial capacity (zones)', unit: 'count', value: (_e, n) => n?.infra.industrialZones ?? 0 },
]

export const METRIC_BY_ID = Object.fromEntries(METRICS.map((m) => [m.id, m])) as Record<string, MetricDef>

export function scientificOutput(e: WorldEntity, n: NationSim | undefined): number {
  if (!n) return 0
  const spend = ((n.tech.budgetPctGdp / 100) * e.economy.gdpUsd) / 1e9
  return Math.round(Math.sqrt(Math.max(0, spend)) * 10 + n.infra.universities * 0.05 + n.infra.researchCenters * 0.3)
}

function innovation(_e: WorldEntity, n: NationSim | undefined, s: WorldState): number {
  if (!n) return 0
  const ind = industrialOutputUsd(n, s) / 1e9
  return Math.round(Math.min(100, Math.log10(1 + ind) * 8 + n.tech.done.length * 0.8 + (n.bonuses.productivity ?? 0) * 200))
}

/** The metrics kept in monthly snapshots (order matters: it is the column order). */
export const SNAPSHOT_FIELDS = ['gdp', 'gdp_pc', 'growth', 'debt_pct', 'exports', 'imports', 'industry', 'defense', 'strength', 'active', 'population', 'life', 'research', 'techs', 'influence', 'prestige', 'rail', 'power'] as const

/** Ranking of every living country on one metric, best first. */
export function rankMetric(state: WorldState, metricId: string): { id: string; value: number }[] {
  const m = METRIC_BY_ID[metricId]
  if (!m) return []
  const rows: { id: string; value: number }[] = []
  for (const e of Object.values(state.entities)) {
    if (!isAlive(e)) continue
    rows.push({ id: e.id, value: m.value(e, state.sim?.nations[e.id], state) })
  }
  rows.sort((a, b) => (m.lowerIsBetter ? a.value - b.value : b.value - a.value))
  return rows
}

/** Takes the month's snapshot and trims old ones: the last 24 monthly ones,
 *  then one per campaign year for the whole game. */
export function takeSnapshot(state: WorldState): void {
  const sim = state.sim
  if (!sim) return
  const rows: Record<string, number[]> = {}
  for (const e of Object.values(state.entities)) {
    if (!isAlive(e)) continue
    const n = sim.nations[e.id]
    rows[e.id] = SNAPSHOT_FIELDS.map((f) => compact(METRIC_BY_ID[f].value(e, n, state)))
  }
  sim.snapshots.push({ turn: state.turn, rows })
  const recentFrom = state.turn - Math.round(TICKS_PER_YEAR * 2)
  const seenYears = new Set<number>()
  sim.snapshots = sim.snapshots.filter((s) => {
    if (s.turn >= recentFrom) return true
    const y = campaignYear(s.turn)
    if (seenYears.has(y)) return false
    seenYears.add(y)
    return true
  })
}

/** Keeps 4 significant digits: enough to rank and chart, much smaller saved. */
function compact(v: number): number {
  if (!Number.isFinite(v) || v === 0) return 0
  const mag = Math.floor(Math.log10(Math.abs(v)))
  const f = 10 ** (mag - 3)
  return Math.round(v / f) * f
}

/** A snapshot value: the figure for `entityId` on `field` in snapshot `s`. */
export function snapshotValue(s: { rows: Record<string, number[]> }, entityId: string, field: string): number | null {
  const i = (SNAPSHOT_FIELDS as readonly string[]).indexOf(field)
  if (i < 0) return null
  return s.rows[entityId]?.[i] ?? null
}

/** The snapshot closest to the start of a campaign year, if any. */
export function snapshotForYear(state: WorldState, year: number): { turn: number; rows: Record<string, number[]> } | null {
  const list = state.sim?.snapshots ?? []
  let best: (typeof list)[number] | null = null
  for (const s of list) if (campaignYear(s.turn) === year && (!best || s.turn < best.turn)) best = s
  return best
}
