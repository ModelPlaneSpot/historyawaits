import type { NationSim, WorldEntity, WorldState } from '@/domain/schemas'
import { isAlive } from '@/igpt/context'
import { pushNews } from '../modules/news'
import { FOOD_GOODS, GOOD_INDEX } from './goods'
import { clamp, round } from './ids'
import { registerNationUpgrade } from './core'
import { TECHS, TECH_BY_ID, TIER_COST_B, type TechBranch, type TechNode } from './techTree'

/**
 * Research (spec part 6). A country's research budget (% of GDP, public and
 * business R&D) buys research each month, at an efficiency set by its
 * universities, research centres, science minister and the technologies it
 * already has. Knowledge spreads: a technology much of the world economy
 * already uses is far cheaper to adopt than to invent.
 *
 * Effects of a completed technology (techTree.ts):
 * - growth: a lift to the level of GDP, phased in over five years
 *   (bonuses.techGrowth, % a year while it lasts);
 * - efficiency, renewable, life: lasting bonuses (techEfficiency, which the
 *   politics stage folds into energyEfficiency; renewableShare for new power
 *   capacity; lifeExpectancy for demography);
 * - military, food, goods, demand: applied once, on completion.
 * Technologies held from the start are already part of the 2027 economy,
 * so only those completed during the campaign add bonuses.
 */

const ADOPTION_TICKS = 5 * 121.75
const MONTH_TICKS = 10

/** Share of world GDP in countries that hold each technology. */
/** Lower-cases words for use mid-sentence, keeping acronyms (AI, 5G, CBDC)
 *  as they are. With firstOnly, only the first word changes. */
function lowerWords(text: string, firstOnly = false): string {
  let n = 0
  return text.replace(/[A-Za-z0-9][\w-]*/g, (w) => {
    if (firstOnly && n++ > 0) return w
    return /[A-Z].*[A-Z0-9]|^[A-Z0-9]+$/.test(w) && w.length > 1 ? w : w.toLowerCase()
  })
}

export function knownShares(state: WorldState): Record<string, number> {
  const sim = state.sim
  const shares: Record<string, number> = {}
  if (!sim) return shares
  let world = 0
  for (const e of Object.values(state.entities)) {
    if (!isAlive(e) || !sim.nations[e.id]) continue
    world += e.economy.gdpUsd
    for (const id of sim.nations[e.id].tech.done) shares[id] = (shares[id] ?? 0) + e.economy.gdpUsd
  }
  for (const k of Object.keys(shares)) shares[k] = world > 0 ? shares[k] / world : 0
  return shares
}

/** What a technology costs this country, $B of research. */
export function techCostB(t: TechNode, shares: Record<string, number>): number {
  const known = shares[t.id] ?? 0
  return Math.round(TIER_COST_B[t.tier] * (1 - 0.8 * Math.pow(known, 0.7)))
}

export function researchEfficiency(e: WorldEntity, n: NationSim): number {
  const popM = Math.max(0.1, e.population.total / 1e6)
  const institutions = Math.min(0.25, ((n.infra.universities + n.infra.researchCenters * 2) / popM) * 0.02)
  let fromTech = 0
  for (const id of n.tech.done) fromTech += TECH_BY_ID[id]?.effects.research ?? 0
  return clamp(0.55 + e.military.techLevel / 250 + (n.bonuses.ministerResearch ?? 0) + institutions + fromTech, 0.3, 2.2)
}

/** Research bought each month, $B. */
export function researchPerMonthB(e: WorldEntity, n: NationSim): number {
  return ((n.tech.budgetPctGdp / 100) * e.economy.gdpUsd) / 12 / 1e9 * researchEfficiency(e, n)
}

export function canResearch(n: NationSim, t: TechNode): boolean {
  return !n.tech.done.includes(t.id) && t.prereqs.every((p) => n.tech.done.includes(p))
}

/** Months to finish a technology at the current pace. */
export function monthsToFinish(e: WorldEntity, n: NationSim, t: TechNode, shares: Record<string, number>): number {
  const have = n.tech.current?.id === t.id ? n.tech.current.progress : (n.tech.partial?.[t.id] ?? 0)
  const pace = researchPerMonthB(e, n)
  return pace > 0 ? Math.max(0, Math.ceil((techCostB(t, shares) - have) / pace)) : Infinity
}

/** Switch research to a technology, keeping the progress made on the old one. */
export function setResearch(n: NationSim, techId: string, turn: number, chosen: boolean): void {
  const cur = n.tech.current
  if (cur?.id === techId) {
    n.tech.chosen = chosen || n.tech.chosen
    return
  }
  const partial = (n.tech.partial ??= {})
  if (cur && cur.progress > 0) partial[cur.id] = cur.progress
  n.tech.current = { id: techId, progress: partial[techId] ?? 0, startTurn: turn }
  delete partial[techId]
  n.tech.queue = n.tech.queue.filter((q) => q !== techId)
  n.tech.chosen = chosen
}

/** Which branches a country's objectives favour. */
function branchWeights(n: NationSim): Record<TechBranch, number> {
  const w: Record<TechBranch, number> = { computing: 1, industry: 1, energy: 1, health: 0.8, agriculture: 0.6, transport: 0.7, military: 0.8, space: n.space.agency ? 0.5 : 0 }
  for (const o of n.ai.objectives) {
    const p = o.priority
    switch (o.kind) {
      case 'grow_economy': w.computing += p; w.industry += p; break
      case 'industrialize': w.industry += p * 1.5; w.agriculture += p * 0.5; break
      case 'modernize_military':
      case 'secure_border':
      case 'regional_hegemony':
      case 'reclaim_territory': w.military += p * 1.5; break
      case 'counter_rival': w.military += p; w.computing += p * 0.3; break
      case 'energy_security': w.energy += p * 1.5; break
      case 'stabilize_home': w.health += p; w.agriculture += p * 0.5; break
      case 'tech_leadership': w.computing += p * 1.5; w.health += p * 0.5; break
      case 'space_prestige': w.space += p * 2; break
      case 'expand_trade': w.transport += p; w.agriculture += p * 0.5; break
      case 'reduce_debt': w.computing += p * 0.3; break
      case 'rebuild': w.industry += p; w.transport += p * 0.5; break
      default: break
    }
  }
  return w
}

/** The technology a country's advisers would research next. */
export function suggestResearch(n: NationSim, shares: Record<string, number>): TechNode | null {
  const w = branchWeights(n)
  let best: TechNode | null = null
  let bestScore = -1
  for (const t of TECHS) {
    if (!canResearch(n, t)) continue
    const score = (w[t.branch] * (1 + (shares[t.id] ?? 0))) / Math.sqrt(Math.max(10, techCostB(t, shares)))
    if (score > bestScore) {
      bestScore = score
      best = t
    }
  }
  return best
}

/** Apply a completed technology's one-time effects. */
function completeTech(state: WorldState, e: WorldEntity, n: NationSim, t: TechNode, turn: number, shares: Record<string, number>): void {
  n.tech.done.push(t.id)
  ;(n.tech.doneTurns ??= {})[t.id] = turn
  const fx = t.effects
  if (fx.military) e.military.techLevel = clamp(e.military.techLevel + fx.military, 0, 100)
  const prod = n.trade.prod
  if (fx.food) for (const g of FOOD_GOODS) prod[GOOD_INDEX[g]] *= 1 + fx.food
  for (const [g, v] of Object.entries(fx.goods ?? {})) if (prod[GOOD_INDEX[g as keyof typeof GOOD_INDEX]] > 0) prod[GOOD_INDEX[g as keyof typeof GOOD_INDEX]] *= 1 + v
  for (const [g, v] of Object.entries(fx.demand ?? {})) n.trade.cons[GOOD_INDEX[g as keyof typeof GOOD_INDEX]] *= 1 + v
  if (fx.efficiency) for (const g of ['oil', 'gas', 'coal'] as const) n.trade.cons[GOOD_INDEX[g]] *= 1 - fx.efficiency
  const first = (shares[t.id] ?? 0) === 0
  const holders = Object.values(state.sim!.nations).filter((x) => x.tech.done.includes(t.id)).length
  const big = first || t.tier >= 4 || e.economy.gdpUsd > 2e12
  if (first || e.id === state.playerEntityId || big) {
    pushNews(
      state,
      turn,
      first ? `${e.name} Achieves World First: ${t.name}` : `${e.name} Masters ${t.name}`,
      `${first ? `In a world first, ${e.name}` : `${e.name}`} has developed ${lowerWords(t.name)}: ${lowerWords(t.description, true)}${first ? '' : ` It is the ${ordinal(holders)} country to do so.`}`,
      [e.id],
      { category: 'economy', importance: first && t.tier >= 3 ? 'major' : first || t.tier >= 4 ? 'medium' : 'minor', historyCategory: 'technology', causes: [`Research budget of ${n.tech.budgetPctGdp.toFixed(1)}% of GDP`], consequences: effectSummary(t) },
    )
  }
}

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'
  return `${n}${s}`
}

/** Plain-English effects of a technology, for the news and the UI. */
export function effectSummary(t: TechNode): string[] {
  const fx = t.effects
  const out: string[] = []
  if (fx.growth) out.push(`economy +${fx.growth}% over five years`)
  if (fx.research) out.push(`research ${Math.round(fx.research * 100)}% more productive`)
  if (fx.efficiency) out.push(`${Math.round(fx.efficiency * 100)}% less energy per unit of output`)
  if (fx.renewable) out.push(`${Math.round(fx.renewable * 100)}% more of new power capacity renewable`)
  if (fx.military) out.push(`military technology +${fx.military}`)
  if (fx.life) out.push(`life expectancy +${fx.life} years`)
  if (fx.food) out.push(`farm output +${Math.round(fx.food * 100)}%`)
  for (const [g, v] of Object.entries(fx.goods ?? {})) out.push(`${g.replace('_', ' ')} output +${Math.round(v * 100)}%`)
  for (const [g, v] of Object.entries(fx.demand ?? {})) out.push(`${g.replace('_', ' ')} use ${Math.round(v * 100)}%`)
  if (t.unlocks?.length) out.push(`unlocks ${t.unlocks.map((u) => u.replace(/_/g, ' ')).join(', ')}`)
  return out
}

/** The lasting bonuses of technologies completed during the campaign. */
function techBonuses(n: NationSim, turn: number): void {
  let growth = 0
  let efficiency = 0
  let renewable = 0
  let life = 0
  for (const [id, done] of Object.entries(n.tech.doneTurns ?? {})) {
    const t = TECH_BY_ID[id]
    if (!t) continue
    if (t.effects.growth && turn - done < ADOPTION_TICKS) growth += t.effects.growth / 5
    efficiency += t.effects.efficiency ?? 0
    renewable += t.effects.renewable ?? 0
    life += t.effects.life ?? 0
  }
  n.bonuses.techGrowth = round(clamp(growth, 0, 2), 3)
  n.bonuses.techEfficiency = round(clamp(efficiency, 0, 0.3), 3)
  n.bonuses.renewableShare = round(clamp(renewable, 0, 0.5), 3)
  n.bonuses.lifeExpectancy = round(clamp(life, 0, 10), 2)
}

/** Monthly: every country researches; completed technologies take effect. */
export function advanceResearch(state: WorldState, turn: number): void {
  const sim = state.sim
  if (!sim) return
  const shares = knownShares(state)
  for (const e of Object.values(state.entities)) {
    if (!isAlive(e)) continue
    const n = sim.nations[e.id]
    if (!n) continue
    let points = researchPerMonthB(e, n)
    n.tech.patents = Math.round(n.tech.patents + points * 300)
    // Up to two completions a month (leftover research carries over).
    for (let i = 0; i < 2 && points > 0; i++) {
      if (!n.tech.current) {
        const next = n.tech.queue.map((id) => TECH_BY_ID[id]).find((t) => t && canResearch(n, t)) ?? suggestResearch(n, shares)
        if (!next) break
        setResearch(n, next.id, turn, n.tech.queue.includes(next.id))
      }
      const cur = n.tech.current!
      const t = TECH_BY_ID[cur.id]
      if (!t || !canResearch(n, t)) {
        n.tech.current = null
        continue
      }
      const cost = techCostB(t, shares)
      const need = cost - cur.progress
      if (points < need) {
        cur.progress = round(cur.progress + points, 2)
        points = 0
      } else {
        points -= need
        n.tech.current = null
        completeTech(state, e, n, t, turn, shares)
        shares[t.id] = (shares[t.id] ?? 0) + 1e-6
      }
    }
    techBonuses(n, turn)
  }
}

/** Gross spending on research and development, % of GDP (UNESCO / OECD, latest). */
export const RD_PCT_GDP: Record<string, number> = {
  ISR: 6.0, KOR: 5.0, TWN: 3.8, USA: 3.5, JPN: 3.4, SWE: 3.4, BEL: 3.4, CHE: 3.3, AUT: 3.2, DEU: 3.1, FIN: 3.0, DNK: 2.9, GBR: 2.7,
  CHN: 2.6, ISL: 2.5, NLD: 2.3, FRA: 2.2, SGP: 2.2, NOR: 2.0, CZE: 2.0, SVN: 2.1, EST: 1.8, CAN: 1.7, AUS: 1.7, HUN: 1.4, PRT: 1.7,
  POL: 1.5, ARE: 1.5, ITA: 1.4, ESP: 1.4, NZL: 1.5, IRL: 1.0, TUR: 1.3, GRC: 1.5, BRA: 1.2, MYS: 1.0, RUS: 1.0, EGY: 1.0, THA: 1.2,
  IRN: 0.8, IND: 0.65, ZAF: 0.6, ARG: 0.5, SAU: 0.5, CHL: 0.35, MEX: 0.3, IDN: 0.3, COL: 0.3, VNM: 0.4, PAK: 0.2, NGA: 0.1, KEN: 0.4,
  UKR: 0.4, ROU: 0.5, BGR: 0.8, SRB: 1.0, HRV: 1.3, SVK: 1.0, LTU: 1.1, LVA: 0.8, QAT: 0.7, MAR: 0.8, TUN: 0.7, JOR: 0.7, PHL: 0.3,
}

/** Starting technologies (2027) and the research each country is working on. */
registerNationUpgrade(6, (_state, e, n) => {
  if (RD_PCT_GDP[e.id] != null) n.tech.budgetPctGdp = RD_PCT_GDP[e.id]
  const done = new Set(n.tech.done)
  for (const t of TECHS) {
    // Named holders are real; the income rule only applies where the prerequisites are held.
    if (t.startWith?.includes(e.id)) done.add(t.id)
    else if (t.startIf?.(e) && t.prereqs.every((p) => done.has(p))) done.add(t.id)
  }
  n.tech.done = TECHS.filter((t) => done.has(t.id)).map((t) => t.id)
  n.tech.doneTurns ??= {}
  n.tech.partial ??= {}
  // A space agency starts with a year's worth of mission money.
  if (n.space.agency && n.space.fundUsd == null) n.space.fundUsd = Math.round((n.space.budgetPctGdp / 100) * e.economy.gdpUsd * 0.5)
})

export const RESEARCH_MONTH_TICKS = MONTH_TICKS
