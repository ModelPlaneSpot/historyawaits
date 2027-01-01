import type { NationSim, WorldEntity, WorldState } from '@/domain/schemas'
import { clamp } from './ids'

/**
 * Where the systems meet the national budget and the economy.
 *
 * Each system writes its own named effect into nation.bonuses (tradeGrowth,
 * techGrowth, infraGrowth, ...); composeBonuses() adds them into the few
 * numbers advanceEconomy reads (growthAdd, inflationAdd), so no system can
 * silently overwrite another's effect and every effect stays inspectable.
 */
const GROWTH_PARTS = ['urbanGrowth', 'tradeGrowth', 'techGrowth', 'infraGrowth', 'politicsGrowth', 'crisisGrowth', 'orgGrowth', 'moneyGrowth', 'fiscalGrowth', 'bankGrowth', 'laborGrowth', 'skillsGrowth', 'corporateGrowth', 'fxGrowth', 'taxGrowth', 'laborLawGrowth', 'strikeGrowth', 'epidemicGrowth', 'climateGrowth', 'greenGrowth', 'fdiGrowth', 'programmeGrowth', 'zoneGrowth', 'clusterGrowth', 'regionGrowth', 'tourismGrowth', 'planGrowth', 'treatyGrowth', 'lawGrowth', 'eventGrowth', 'routeGrowth', 'talentGrowth'] as const
const INFLATION_PARTS = ['tradeInflation', 'crisisInflation', 'politicsInflation', 'moneyInflation', 'wageInflation', 'carbonInflation', 'eventInflation', 'routeInflation'] as const
/** Budget effects of the newer systems, % of GDP a year (negative = income). */
const COST_PARTS = ['laborCost', 'epidemicCost', 'climateCost', 'carbonRevenue', 'programmeCost', 'fundCost', 'zoneCost', 'regionCost', 'cultureCost', 'planCost', 'warCost', 'nukeCost', 'lawCost', 'eventCost', 'orderCost'] as const
/** Approval points from the newer systems, part of living conditions. */
const MOOD_PARTS = ['laborMood', 'epidemicMood', 'climateMood', 'programmeMood', 'regionMood', 'cultureMood', 'planMood', 'eventMood', 'orderMood'] as const
export const systemsMood = (n: NationSim): number => MOOD_PARTS.reduce((a, k) => a + (n.bonuses[k] ?? 0), 0)

export function composeBonuses(n: NationSim): void {
  const b = n.bonuses
  let g = 0
  for (const k of GROWTH_PARTS) g += b[k] ?? 0
  let i = 0
  for (const k of INFLATION_PARTS) i += b[k] ?? 0
  b.growthAdd = Math.round(clamp(g, -10, 4) * 1000) / 1000
  b.inflationAdd = Math.round(clamp(i, -2, 40) * 1000) / 1000
}

/** The ongoing budget lines of the living-world systems, % of GDP a year. */
export interface ProgramLines {
  research: number
  space: number
  intelligence: number
  maintenance: number
  organizations: number
}

export function programLines(state: WorldState, e: WorldEntity, n: NationSim, orgGdp: Map<string, number> = orgGdpTotals(state)): ProgramLines {
  const gdp = Math.max(1, e.economy.gdpUsd)
  const research = n.tech.budgetPctGdp * PUBLIC_SHARE_OF_RESEARCH
  const space = n.space.budgetPctGdp
  const intelligence = (n.intel.budgetUsd / gdp) * 100
  const maintenance = (n.bonuses.maintenanceUsd ?? 0) / gdp * 100
  let dues = 0
  for (const o of Object.values(state.sim?.orgs ?? {})) {
    if (!o.active || !o.memberIds.includes(e.id)) continue
    dues += o.budgetUsd * (e.economy.gdpUsd / Math.max(1, orgGdp.get(o.id) ?? 1))
  }
  return { research, space, intelligence, maintenance, organizations: (dues / gdp) * 100 }
}

/** Combined GDP of each organization's members (dues are shared by GDP). */
export function orgGdpTotals(state: WorldState): Map<string, number> {
  return new Map(Object.values(state.sim?.orgs ?? {}).map((o) => [o.id, memberGdp(state, o.memberIds)]))
}

/** Civilian budget decisions, aging and industrial support, % of GDP above
 *  the baseline civilian budget (sim/finance.ts, sim/society.ts). */
export function fiscalExtraPct(n: NationSim): number {
  let v = n.bonuses.agingCost ?? 0
  for (const x of n.finance?.adj ?? []) v += x
  for (const x of Object.values(n.subsidies ?? {})) v += x
  for (const k of COST_PARTS) v += n.bonuses[k] ?? 0
  return v
}

/** Only part of national research spending is public money: the rest is
 *  business R&D, which the research budget figure includes. */
export const PUBLIC_SHARE_OF_RESEARCH = 0.3

function memberGdp(state: WorldState, ids: string[]): number {
  let v = 0
  for (const id of ids) v += state.entities[id]?.economy.gdpUsd ?? 0
  return v
}

/** Monthly: books every program's cost into the country's budget. What a
 *  country already spent on these at the start is part of its real budget
 *  (and of its starting deficit), so only spending above that starting level
 *  is an extra cost -- and cutting below it saves money. */
export function updatePrograms(state: WorldState): void {
  const sim = state.sim
  if (!sim) return
  const orgGdp = orgGdpTotals(state)
  for (const e of Object.values(state.entities)) {
    const n = sim.nations[e.id]
    if (n) updateProgramsFor(state, e, n, orgGdp)
  }
}

/** One country's program costs; also called when an order changes them, so
 *  the budget on screen reflects the decision at once. */
export function updateProgramsFor(state: WorldState, e: WorldEntity, n: NationSim, orgGdp?: Map<string, number>): void {
  const l = programLines(state, e, n, orgGdp)
  const total = l.research + l.space + l.intelligence + l.maintenance + l.organizations
  if (n.bonuses.programBaseline == null) n.bonuses.programBaseline = total
  e.programSpendingPctGdp = Math.round((total - n.bonuses.programBaseline + fiscalExtraPct(n)) * 1000) / 1000
}
