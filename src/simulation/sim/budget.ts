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
const GROWTH_PARTS = ['tradeGrowth', 'techGrowth', 'infraGrowth', 'politicsGrowth', 'crisisGrowth', 'orgGrowth'] as const
const INFLATION_PARTS = ['tradeInflation', 'crisisInflation', 'politicsInflation'] as const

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

export function programLines(state: WorldState, e: WorldEntity, n: NationSim): ProgramLines {
  const gdp = Math.max(1, e.economy.gdpUsd)
  const research = n.tech.budgetPctGdp * PUBLIC_SHARE_OF_RESEARCH
  const space = n.space.budgetPctGdp
  const intelligence = (n.intel.budgetUsd / gdp) * 100
  const maintenance = (n.bonuses.maintenanceUsd ?? 0) / gdp * 100
  let dues = 0
  for (const o of Object.values(state.sim?.orgs ?? {})) {
    if (!o.active || !o.memberIds.includes(e.id)) continue
    dues += o.budgetUsd * (e.economy.gdpUsd / Math.max(1, memberGdp(state, o.memberIds)))
  }
  return { research, space, intelligence, maintenance, organizations: (dues / gdp) * 100 }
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
  for (const e of Object.values(state.entities)) {
    const n = sim.nations[e.id]
    if (!n) continue
    const l = programLines(state, e, n)
    const total = l.research + l.space + l.intelligence + l.maintenance + l.organizations
    if (n.bonuses.programBaseline == null) n.bonuses.programBaseline = total
    e.programSpendingPctGdp = Math.round((total - n.bonuses.programBaseline) * 1000) / 1000
  }
}
