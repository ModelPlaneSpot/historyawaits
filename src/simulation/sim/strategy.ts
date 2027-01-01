import type { BudgetLine, IgptMove, NationSim, Objective, ObjectiveKind, WorldEntity, WorldState } from '@/domain/schemas'
import { buildWorldIndex, effectiveDefense, isAlive, type WorldIndex } from '@/igpt/context'
import { budgetBalancePct } from '../modules/economy'
import { applyCallElection } from '../modules/government'
import { pushNews } from '../modules/news'
import { BUDGET_LINES } from '@/domain/schemas'
import { updateProgramsFor } from './budget'
import { budgetLinePct, setBudgetLine } from './finance'
import { ENERGY_GOODS, FOOD_GOODS, GOOD_INDEX, GOOD_INFO } from './goods'
import { clamp, hash01, round } from './ids'
import { importDependence } from './markets'
import { parliamentAgrees } from './laws'
import { appointMinister, minister, politicalSystem } from './people'
import { releaseReserves, setBilateralTariff, stockpileGood } from './tradePolicy'
import { yearsToTicks } from '../gameDate'
import { registerUpgrade } from './core'
import { territorialIssue } from './geo/record'

/**
 * Strategic AI (spec part 1): every country holds a few objectives derived
 * from its real situation -- energy dependence, debt, a hostile neighbour,
 * a rival, an unpopular government, a lost war -- each with a priority and
 * a reason. The objectives:
 *
 * 1. bias the IGPT brain's scores for its usual moves (war, alliances,
 *    trade deals, budgets), see objectiveBias();
 * 2. unlock moves of the living world (tariff retaliation, strategic
 *    reserves, replacing a weak minister, snap elections), chosen monthly
 *    and limited by a world "event budget" so the news is not flooded.
 *
 * Every move goes through the same functions as the player's orders.
 */

const EVAL_EVERY = 30 // ticks (about three months)
const MAX_OBJECTIVES = 5
/** The most living-world moves the AI makes in one month, worldwide. */
export const MONTHLY_EVENT_BUDGET = 12

const atWar = (index: WorldIndex, id: string) => (index.wars.get(id)?.length ?? 0) > 0

function threatOf(index: WorldIndex, e: WorldEntity): { level: number; sourceId: string | null; neighbor: boolean } {
  const d = index.doctrines.get(e.id)
  const own = Math.max(1, index.strength.get(e.id) ?? 1)
  let level = 0
  let sourceId: string | null = null
  const watch = new Set([...(index.neighbors.get(e.id) ?? []), ...(d?.rivals ?? [])])
  for (const id of watch) {
    if (index.allies.get(e.id)?.has(id) || !index.strength.has(id)) continue
    const rel = e.relations.find((r) => r.otherEntityId === id)
    if (!(rel?.status === 'war' || (rel?.opinion ?? 0) < -40 || (d?.rivals ?? []).includes(id))) continue
    const t = effectiveDefense(index, id) / own
    if (t > level) {
      level = t
      sourceId = id
    }
  }
  return { level: Math.min(3, level), sourceId, neighbor: !!sourceId && (index.neighbors.get(e.id)?.includes(sourceId) ?? false) }
}

/** The objectives a country should hold now, strongest first. */
/** Tariffs each country's goods face: target -> [{ from, rate }]. */
export type TariffMap = Map<string, { from: string; rate: number }[]>
export function tariffMap(state: WorldState): TariffMap {
  const m: TariffMap = new Map()
  for (const [from, n] of Object.entries(state.sim?.nations ?? {})) {
    for (const [to, rate] of Object.entries(n.trade.tariffsOn)) {
      if (!(rate > 0)) continue
      const list = m.get(to)
      if (list) list.push({ from, rate })
      else m.set(to, [{ from, rate }])
    }
  }
  return m
}

export function deriveObjectives(state: WorldState, index: WorldIndex, e: WorldEntity, n: NationSim, turn: number, tariffs: TariffMap = tariffMap(state)): Objective[] {
  const out: Objective[] = []
  const d = index.doctrines.get(e.id)
  const ec = e.economy
  const name = (id: string | null) => (id ? (state.entities[id]?.name ?? id) : '')
  const add = (kind: ObjectiveKind, priority: number, reason: string, targetId: string | null = null, horizon: 'short' | 'long' = 'short') => {
    if (priority <= 0.05) return
    const prev = n.ai.objectives.find((o) => o.kind === kind && o.targetId === targetId)
    out.push({ kind, targetId, horizon, priority: round(clamp(priority, 0, 1), 2), sinceTurn: prev?.sinceTurn ?? turn, reason })
  }
  const energy = importDependence(n, ENERGY_GOODS)
  if (energy > 0.3) add('energy_security', energy, `${Math.round(energy * 100)}% of energy is imported${n.trade.importPartners[0] ? `, much of it from ${name(n.trade.importPartners[0])}` : ''}.`, null, 'long')
  const food = importDependence(n, FOOD_GOODS)
  if (food > 0.35) add('expand_trade', food * 0.8, `${Math.round(food * 100)}% of food is imported.`)
  if (ec.debtToGdpPct > 100 || (ec.debtToGdpPct > 70 && budgetBalancePct(e) < -4)) add('reduce_debt', clamp((ec.debtToGdpPct - 60) / 120, 0.2, 0.9), `Public debt is ${Math.round(ec.debtToGdpPct)}% of GDP and the budget balance is ${budgetBalancePct(e).toFixed(1)}%.`)
  if (ec.growthRatePct < 2 || (d?.economicFocus ?? 0) > 0.6) add('grow_economy', clamp(0.3 + (2 - ec.growthRatePct) * 0.1 + (d?.economicFocus ?? 0) * 0.3, 0.2, 0.9), `Growth is ${ec.growthRatePct.toFixed(1)}% a year.`, null, 'long')
  const pol = n.politics
  if (pol.approval < 35 || e.population.unrest > 50 || e.government.stability < 35) add('stabilize_home', clamp((50 - Math.min(pol.approval, 100 - e.population.unrest, e.government.stability)) / 40, 0.3, 1), `Approval ${Math.round(pol.approval)}%, unrest ${Math.round(e.population.unrest)}, stability ${Math.round(e.government.stability)}.`)
  const threat = threatOf(index, e)
  if (threat.level > 0.8 && threat.sourceId) {
    if (threat.neighbor) add('secure_border', clamp(threat.level / 2, 0.3, 1), `Neighbouring ${name(threat.sourceId)} is hostile and ${threat.level.toFixed(1)}× as strong.`, threat.sourceId)
    else add('counter_rival', clamp(threat.level / 2.5, 0.3, 0.9), `${name(threat.sourceId)} is a hostile power ${threat.level.toFixed(1)}× as strong.`, threat.sourceId, 'long')
  }
  const rival = (d?.rivals ?? []).find((id) => state.entities[id] && isAlive(state.entities[id]))
  if (rival) add('counter_rival', 0.3 + (d?.aggression ?? 0) * 0.4, `${name(rival)} is a long-standing rival.`, rival, 'long')
  const claim = (d?.claims ?? []).find((id) => state.entities[id] && isAlive(state.entities[id]))
  if (claim && (d?.aggression ?? 0) > 0.5) add('reclaim_territory', (d?.aggression ?? 0) * 0.6, `${e.name} claims territory held by ${name(claim)}.`, claim, 'long')
  const near = [...new Set([...(index.neighbors.get(e.id) ?? []), ...(d?.claims ?? []), ...(d?.rivals ?? [])])].filter((x) => state.entities[x] && isAlive(state.entities[x]))
  const ranks = index.ranks.get(e.id)
  if (ranks && ranks.military <= 6 && (d?.aggression ?? 0) > 0.4) add('regional_hegemony', 0.3 + (d?.aggression ?? 0) * 0.3, `One of the strongest militaries in the world (rank ${ranks.military}).`, null, 'long')
  if (e.military.techLevel < 50 && ((d?.militaryFocus ?? 0) > 0.5 || threat.level > 1)) add('modernize_military', clamp(0.25 + (50 - e.military.techLevel) / 100 + threat.level * 0.1, 0.2, 0.8), `Military technology is ${Math.round(e.military.techLevel)}/100.`, null, 'long')
  if (ec.gdpPerCapitaUsd > 30000 && n.tech.budgetPctGdp >= 2) add('tech_leadership', 0.3 + Math.min(0.4, n.tech.budgetPctGdp / 10), `Spends ${n.tech.budgetPctGdp.toFixed(1)}% of GDP on research.`, null, 'long')
  if (ec.gdpPerCapitaUsd < 8000 && e.economy.gdpUsd > 30e9) add('industrialize', 0.4, `Income is $${Math.round(ec.gdpPerCapitaUsd).toLocaleString()} per person.`, null, 'long')
  const exportShare = ec.gdpUsd > 0 ? n.trade.exportsUsd / ec.gdpUsd : 0
  const punished = (tariffs.get(e.id) ?? []).some((x) => x.rate > 10)
  if (exportShare > 0.3 || punished) add('expand_trade', clamp(exportShare + (punished ? 0.3 : 0), 0.2, 0.8), punished ? 'Its exports face foreign tariffs.' : `Exports are ${Math.round(exportShare * 100)}% of GDP.`)
  if ((n.bonuses.warDamage ?? 0) > 0.03 && !atWar(index, e.id)) add('rebuild', 0.8, 'The country is recovering from war damage.')
  if (n.space.agency && n.space.budgetPctGdp > 0.05) add('space_prestige', 0.2 + n.space.budgetPctGdp, `${n.space.agency} is a source of national prestige.`, null, 'long')
  // Land: what others hold or claim of ours, and disputes better settled than fought over.
  const held = Object.values(near).map((x) => ({ x, l: territorialIssue(state, e.id, x) })).filter((y) => y.l.serious)
  const taken = held.find((y) => y.l.heldByB > 0)
  if (taken) add('protect_integrity', 0.75, `${name(taken.x)} occupies part of its territory: ${taken.l.text}.`, taken.x, 'long')
  else if (n.politics.separatism > 45) add('protect_integrity', clamp(n.politics.separatism / 110, 0.3, 0.8), `Support for breaking away stands at ${Math.round(n.politics.separatism)}% in parts of the country.`, null, 'long')
  const open = held.find((y) => !y.l.heldByB && y.x !== claim)
  if (open && (d?.diplomacy ?? 0.5) >= 0.35) add('resolve_dispute', 0.25 + (d?.diplomacy ?? 0.5) * 0.35, `An open dispute with ${name(open.x)}: ${open.l.text}.`, open.x, 'long')
  // Neighbours that grow too strong, friends or not.
  const own = Math.max(1, index.strength.get(e.id) ?? 1)
  const big = (index.neighbors.get(e.id) ?? []).filter((x) => index.strength.has(x) && !index.allies.get(e.id)?.has(x)).map((x) => ({ x, r: index.strength.get(x)! / own, op: e.relations.find((q) => q.otherEntityId === x)?.opinion ?? 0 })).filter((y) => y.r > 2.5 && y.op < 25).sort((a, b) => b.r - a.r)[0]
  if (big) add('contain_neighbour', clamp(0.2 + Math.log10(big.r) * 0.25 - big.op / 250, 0.15, 0.7), `${name(big.x)} next door is ${big.r >= 10 ? Math.round(big.r) : big.r.toFixed(1)} times as strong.`, big.x, 'long')
  const allied = index.allies.get(e.id)?.size ?? 0
  if (!d?.neutral && allied === 0) add('regional_alliances', clamp(0.25 + threat.level * 0.15 + (d?.diplomacy ?? 0.5) * 0.2, 0.2, 0.75), 'No country has promised to defend it.', null, 'long')
  if (ranks && ranks.economy <= 25) add('economic_influence', clamp(0.55 - ranks.economy * 0.012 + (d?.economicFocus ?? 0.5) * 0.15, 0.2, 0.7), `Its economy is number ${ranks.economy} in the world, and markets abroad are its strongest lever.`, null, 'long')
  // Nobody drifts without aims: trade, standing in the region and growth come last.
  add('expand_trade', 0.16, `Exports are ${Math.round((n.trade.exportsUsd / Math.max(1, e.economy.gdpUsd)) * 100)}% of GDP; more markets mean less dependence on a few.`, null, 'long')
  if (!d?.neutral) add('regional_alliances', 0.15, `${allied} countries are bound to defend it; that backing has to be kept up.`, null, 'long')
  add('grow_economy', 0.14, `Growth is ${e.economy.growthRatePct.toFixed(1)}% a year.`, null, 'long')
  // One objective per kind, strongest first.
  const seen = new Set<string>()
  return out
    .sort((a, b) => b.priority - a.priority)
    .filter((o) => (seen.has(o.kind) ? false : (seen.add(o.kind), true)))
    .slice(0, MAX_OBJECTIVES)
}

/** How a country's objectives change the IGPT brain's score for a move. */
const BIAS: Partial<Record<ObjectiveKind, Partial<Record<IgptMove, number>>>> = {
  grow_economy: { sign_trade: 0.12, cut_military: 0.05, cut_taxes: 0.04, declare_war: -0.15, sanction: -0.05 },
  reduce_debt: { raise_taxes: 0.12, cut_military: 0.08, send_aid: -0.1, declare_war: -0.12, build_army: -0.06 },
  modernize_military: { research: 0.15, build_army: 0.08, raise_military: 0.05 },
  secure_border: { raise_military: 0.1, form_alliance: 0.12, mobilize: 0.04, cut_military: -0.15 },
  counter_rival: { sanction: 0.1, form_alliance: 0.08, raise_military: 0.04 },
  regional_hegemony: { send_aid: 0.1, form_alliance: 0.06, raise_military: 0.04 },
  energy_security: { improve_relations: 0.06, sign_trade: 0.1 },
  expand_trade: { sign_trade: 0.15, lift_sanction: 0.08, sanction: -0.08, improve_relations: 0.04 },
  stabilize_home: { cut_taxes: 0.1, declare_war: -0.2, raise_taxes: -0.1, demobilize: 0.03 },
  reclaim_territory: { declare_war: 0.08, raise_military: 0.06 },
  rebuild: { propose_peace: 0.15, declare_war: -0.3, demobilize: 0.06 },
  join_bloc: { form_alliance: 0.1 },
  tech_leadership: { research: 0.1 },
  industrialize: { sign_trade: 0.06, research: 0.04 },
  protect_integrity: { raise_military: 0.08, cut_military: -0.1, form_alliance: 0.06 },
  economic_influence: { sign_trade: 0.1, send_aid: 0.06, sanction: -0.04 },
  regional_alliances: { form_alliance: 0.14, improve_relations: 0.08 },
  resolve_dispute: { improve_relations: 0.06, declare_war: -0.12 },
  contain_neighbour: { form_alliance: 0.1, raise_military: 0.05 },
}

/** Moves aimed at a country an objective names: + toward a rival, - toward partners we depend on. */
export function objectiveBias(state: WorldState, actorId: string, move: IgptMove, targetId: string | null): { delta: number; reason: string | null } {
  const n = state.sim?.nations[actorId]
  if (!n) return { delta: 0, reason: null }
  let delta = 0
  let best: { v: number; o: Objective } | null = null
  for (const o of n.ai.objectives) {
    let v = (BIAS[o.kind]?.[move] ?? 0) * o.priority
    // Targeted objectives apply to their target only (and in reverse to others).
    if (o.targetId && targetId) {
      if (o.kind === 'resolve_dispute' && o.targetId !== targetId) v = 0
      if (o.kind === 'contain_neighbour' && move === 'form_alliance' && o.targetId === targetId) v = -0.2
      if ((o.kind === 'counter_rival' || o.kind === 'reclaim_territory' || o.kind === 'secure_border') && (move === 'sanction' || move === 'declare_war')) v = o.targetId === targetId ? v : 0
      if ((o.kind === 'secure_border' || o.kind === 'counter_rival') && move === 'form_alliance' && o.targetId === targetId) v = -0.3
      if (o.kind === 'counter_rival' && move === 'improve_relations' && o.targetId === targetId) v = -0.1 * o.priority
    }
    // Do not attack or sanction the countries we buy energy from.
    if (o.kind === 'energy_security' && targetId && n.trade.importPartners.slice(0, 3).includes(targetId)) {
      if (move === 'declare_war' || move === 'sanction') v = -0.2 * o.priority
      if (move === 'improve_relations' || move === 'sign_trade') v += 0.06 * o.priority
    }
    delta += v
    if (Math.abs(v) >= 0.03 && (!best || Math.abs(v) > Math.abs(best.v))) best = { v, o }
  }
  if (!best) return { delta, reason: null }
  return { delta, reason: `${best.v > 0 ? 'Objective' : 'Against objective'}: ${OBJECTIVE_LABEL[best.o.kind]} -- ${best.o.reason}` }
}

export const OBJECTIVE_LABEL: Record<ObjectiveKind, string> = {
  grow_economy: 'grow the economy',
  industrialize: 'industrialize',
  modernize_military: 'modernize the armed forces',
  secure_border: 'secure the border',
  regional_hegemony: 'dominate the region',
  counter_rival: 'counter a rival',
  join_bloc: 'join a bloc',
  energy_security: 'secure energy supplies',
  tech_leadership: 'lead in technology',
  space_prestige: 'win space prestige',
  stabilize_home: 'restore stability at home',
  reduce_debt: 'reduce the debt',
  reclaim_territory: 'reclaim territory',
  expand_trade: 'expand trade',
  rebuild: 'rebuild after war',
  protect_integrity: 'protect its territory',
  economic_influence: 'extend its economic influence',
  regional_alliances: 'build alliances in the region',
  resolve_dispute: 'settle a territorial dispute',
  contain_neighbour: 'keep a neighbour from dominating',
}

interface StrategyMove {
  actorId: string
  kind: string
  score: number
  run: () => void
}

/** Monthly: refresh objectives (every few months) and make the best few
 *  living-world moves, within the world event budget. */
export function advanceStrategy(state: WorldState, turn: number, rng: () => number): void {
  const sim = state.sim
  if (!sim) return
  const index = buildWorldIndex(state, turn)
  const moves: StrategyMove[] = []
  const tariffs = tariffMap(state)
  for (const e of Object.values(state.entities)) {
    if (!isAlive(e)) continue
    const n = sim.nations[e.id]
    if (!n) continue
    const isPlayer = e.id === state.playerEntityId && !state.igpt.autopilot
    if (n.ai.lastEvalTurn < 0 || turn - n.ai.lastEvalTurn >= EVAL_EVERY) {
      n.ai.objectives = deriveObjectives(state, index, e, n, turn, tariffs)
      n.ai.lastEvalTurn = turn
    }
    if (isPlayer) continue
    fiscalPolicy(state, e, n, turn, atWar(index, e.id))
    moves.push(...candidateMoves(state, index, e, n, turn, tariffs))
  }
  // The world event budget: the best moves first, one per country.
  const done = new Set<string>()
  let made = 0
  for (const m of moves.sort((a, b) => b.score + rng() * 0.05 - (a.score + rng() * 0.05))) {
    if (made >= MONTHLY_EVENT_BUDGET) break
    if (done.has(m.actorId) || m.score < 0.35) continue
    m.run()
    sim.nations[m.actorId].ai.cooldowns[m.kind] = turn
    done.add(m.actorId)
    made++
  }
}

/** The yearly budget round of an AI government: savings when the deficit is
 *  too large to last, support in a recession it can afford, and the slow
 *  problems (aging, few births, a labour shortage) once there is room.
 *  Only decisions of large countries make the news. */
export function fiscalPolicy(state: WorldState, e: WorldEntity, n: NationSim, turn: number, war: boolean): void {
  const f = n.finance
  const s = n.society
  // Every six months, each country in its own month.
  if (!f || !s || (Math.round(turn / 10) + Math.floor(hash01(e.id) * 6)) % 6 !== 0) return
  // Kept apart from ai.cooldowns, which counts moves of the event budget.
  const due = (key: string, years: number) => n.bonuses[`turn_${key}`] == null || turn - n.bonuses[`turn_${key}`] >= yearsToTicks(years)
  const ec = e.economy
  const balance = budgetBalancePct(e)
  // What it can sustain: with growth near 2%, debt settles near fifty
  // times the deficit, so high debt calls for a small deficit and then a surplus.
  // Issuers of a reserve currency get more patience from their lenders.
  const limit = -clamp(3 - Math.max(0, ec.debtToGdpPct - 40) * 0.03 + (f.currency === 'USD' || f.currency === 'JPY' ? 1 : 0), -1, 3) - (war ? 2 : 0)
  const change = (line: BudgetLine, by: number) => setBudgetLine(n, e, line, budgetLinePct(e, n, line) + by)
  const big = ec.gdpUsd > 1e12
  const news = (key: string, headline: string, body: string, causes: string[], consequences: string[]) => {
    if (!big || !due(`news_${key}`, 4)) return
    n.bonuses[`turn_news_${key}`] = turn
    pushNews(state, turn, headline, body, [e.id], { category: 'economy', importance: 'minor', historyCategory: 'government', causes, consequences })
  }
  if (s.agingPressure > 1.08 + (n.bonuses.retireRaised ?? 0) * 0.08 && s.retirementAge < 70 && due('retirement', 5) && due('retireBill', 1) && (parliamentAgrees(state, e, n, 'Pension Reform', -0.6, turn, big) || ((n.bonuses.turn_retireBill = turn), false))) {
    s.retirementAge += 1
    n.bonuses.retireRaised = (n.bonuses.retireRaised ?? 0) + 1
    n.bonuses.turn_retirement = turn
    n.politics.decisionMood -= 3
    news('retirement', `${e.name} Raises Retirement Age to ${s.retirementAge}`, `With ${Math.round((s.agingPressure - 1) * 100)}% more pensioners per worker than in 2027, ${e.name} is raising its retirement age to ${s.retirementAge}. Unions are furious.`, ['An aging population'], ['More people at work', 'Lower approval'])
  }
  if (balance < limit - 0.5) {
    const cut = clamp((limit - balance) * 0.35, 0.2, 1.5)
    // Small savings are in every budget; a harsh package needs a vote.
    if (cut > 1 && !parliamentAgrees(state, e, n, 'Spending Cuts', -0.6, turn, big)) return
    change('administration', -cut * 0.25)
    change('infrastructure', -cut * 0.25)
    change('welfare', -cut * 0.25)
    change('pensions', -cut * 0.15)
    change('healthcare', -cut * 0.1)
    updateProgramsFor(state, e, n)
    if (cut > 0.8) news('austerity', `${e.name} Announces Spending Cuts`, `Facing a deficit of ${(-balance).toFixed(1)}% of GDP and debt at ${Math.round(ec.debtToGdpPct)}%, ${e.name} is cutting public spending by ${cut.toFixed(1)}% of GDP, mostly in welfare, public works and administration.`, [`A deficit of ${(-balance).toFixed(1)}% of GDP`], ['Slower growth for now', 'A smaller deficit', 'Poorer public services'])
    return
  }
  const room = balance - limit
  if (f.realGrowthPct < 0.3 && ec.unemploymentRatePct > 6 && room > 1 && f.rating > 55) {
    change('infrastructure', 0.4)
    change('welfare', 0.3)
    news('stimulus', `${e.name} Launches Stimulus Plan`, `With the economy ${f.realGrowthPct < 0 ? 'shrinking' : 'stagnant'} and unemployment at ${ec.unemploymentRatePct.toFixed(1)}%, ${e.name} is spending an extra 0.7% of GDP a year on public works and support for the jobless.`, ['A weak economy'], ['More demand and jobs', 'More public debt'])
  } else if (room > 1) {
    // Undo old cuts first, then deal with the slow problems.
    let restored = false
    BUDGET_LINES.forEach((_, i) => {
      if (f.adj[i] < -0.05) {
        f.adj[i] = round(f.adj[i] * 0.85, 4)
        restored = true
      }
    })
    if (!restored && s.tfr < 1.5 && f.adj[BUDGET_LINES.indexOf('family')] < 1.2) {
      change('family', 0.2)
      news('family', `${e.name} Expands Support for Families`, `Women in ${e.name} now have ${s.tfr.toFixed(2)} children on average. The government is spending more on childcare and child benefits in the hope of more births.`, [`Fertility of ${s.tfr.toFixed(2)}`], ['Births may rise over the coming years'])
    } else if (!restored && s.education0 < 45 && f.adj[BUDGET_LINES.indexOf('education')] < 1.5) change('education', 0.2)
  } else if (room < 0.5) {
    BUDGET_LINES.forEach((_, i) => { if (f.adj[i] > 0.05) f.adj[i] = round(f.adj[i] * 0.9, 4) })
  }
  // Countries short of workers open up; high unemployment closes doors.
  const labor = n.bonuses.laborGrowth ?? 0
  if (e.government.type !== 'failed_state') s.immigrationPolicy = Math.round(clamp(s.immigrationPolicy + (labor < -0.25 && ec.unemploymentRatePct < 7 ? 1 : 0) - (ec.unemploymentRatePct > 9 || n.demo.migrationRate > 9 ? 1 : 0), 5, 90))
  updateProgramsFor(state, e, n)
}

function cooled(n: NationSim, kind: string, turn: number, ticks: number): boolean {
  const last = n.ai.cooldowns[kind]
  return last == null || turn - last >= ticks
}

function candidateMoves(state: WorldState, index: WorldIndex, e: WorldEntity, n: NationSim, turn: number, tariffs: TariffMap): StrategyMove[] {
  const out: StrategyMove[] = []
  const d = index.doctrines.get(e.id)
  const sim = state.sim!
  const obj = (k: ObjectiveKind) => n.ai.objectives.find((o) => o.kind === k)?.priority ?? 0

  // 1. Retaliate against tariffs on our goods (tit for tat), or lift ours on friends.
  if (cooled(n, 'tariff', turn, 60)) {
    // Only countries with tariffs one way or the other.
    const facing = new Map((tariffs.get(e.id) ?? []).map((x) => [x.from, x.rate]))
    for (const otherId of new Set([...facing.keys(), ...Object.keys(n.trade.tariffsOn)])) {
      const theirs = facing.get(otherId) ?? 0
      const ours = n.trade.tariffsOn[otherId] ?? 0
      const o = state.entities[otherId]
      if (!o || !isAlive(o)) continue
      const opinion = e.relations.find((r) => r.otherEntityId === otherId)?.opinion ?? 0
      if (theirs >= 10 && ours < theirs * 0.8 && !index.allies.get(e.id)?.has(otherId)) {
        const rate = Math.round(theirs)
        out.push({
          actorId: e.id,
          kind: 'tariff',
          score: 0.4 + (d?.aggression ?? 0.3) * 0.3 + theirs / 200 - obj('expand_trade') * 0.2,
          run: () => {
            setBilateralTariff(state, e.id, otherId, rate)
            pushNews(state, turn, `${e.name} Retaliates With ${rate}% Tariffs on ${o.name}`, `${e.name} has answered ${o.name}'s ${Math.round(theirs)}% duties on its exports with tariffs of its own on goods from ${o.name}.`, [e.id, otherId], { category: 'economy', importance: e.economy.gdpUsd > 1e12 || o.economy.gdpUsd > 1e12 ? 'major' : 'medium', historyCategory: 'trade', causes: [`${o.name} imposed ${Math.round(theirs)}% tariffs on ${e.name}'s goods`], consequences: ['Less trade between the two countries', 'Higher prices for consumers in both'] })
          },
        })
      } else if (ours > 0 && opinion > 50 && theirs === 0) {
        out.push({
          actorId: e.id,
          kind: 'tariff',
          score: 0.35 + obj('expand_trade') * 0.3,
          run: () => {
            setBilateralTariff(state, e.id, otherId, 0)
            pushNews(state, turn, `${e.name} Drops Tariffs on ${o.name}`, `With relations warming, ${e.name} has lifted its ${ours}% tariffs on goods from ${o.name}.`, [e.id, otherId], { category: 'economy', importance: 'minor', historyCategory: 'trade', causes: ['Improved relations'], consequences: ['Trade recovers'] })
          },
        })
      }
    }
  }

  // 1b. Protect industry from a rival it buys far more from than it sells to.
  const rivalObj = n.ai.objectives.find((o) => o.kind === 'counter_rival' && o.targetId)
  if (rivalObj && cooled(n, 'tariff', turn, 240) && !(n.trade.tariffsOn[rivalObj.targetId!] > 0) && n.trade.importPartners.includes(rivalObj.targetId!) && (d?.aggression ?? 0) > 0.45 && obj('expand_trade') < 0.5) {
    const r = state.entities[rivalObj.targetId!]
    const rate = Math.round(10 + (d?.aggression ?? 0.5) * 20)
    out.push({
      actorId: e.id,
      kind: 'tariff',
      score: 0.3 + rivalObj.priority * 0.4 + (d?.aggression ?? 0) * 0.2,
      run: () => {
        setBilateralTariff(state, e.id, r.id, rate)
        pushNews(state, turn, `${e.name} Imposes ${rate}% Tariffs on ${r.name}`, `Citing unfair competition and national security, ${e.name} has put ${rate}% duties on imports from ${r.name}, one of its largest suppliers.`, [e.id, r.id], { category: 'economy', importance: e.economy.gdpUsd > 1e12 ? 'major' : 'medium', historyCategory: 'trade', causes: [rivalObj.reason, `${r.name} is a major supplier`], consequences: [`${r.name} may retaliate`, 'Higher import prices'] })
      },
    })
  }

  // 2. Strategic reserves: release into a price spike, buy when cheap.
  for (const g of ['oil', 'gas', 'grain'] as const) {
    const gi = GOOD_INDEX[g]
    const m = sim.markets[g]
    if (!m) continue
    const imports = n.trade.imports[gi] - n.trade.exports[gi]
    if (m.price > 1.3 && n.trade.reserves[gi] > n.trade.cons[gi] * 0.05 && imports > 0 && cooled(n, `release_${g}`, turn, 90)) {
      out.push({
        actorId: e.id,
        kind: `release_${g}`,
        score: 0.4 + (m.price - 1.3) + importDependence(n, [g]) * 0.3,
        run: () => {
          const r = releaseReserves(state, e.id, g)
          pushNews(state, turn, `${e.name} Taps Strategic ${GOOD_INFO[g].label} Reserves`, `With ${GOOD_INFO[g].label.toLowerCase()} prices ${Math.round((r.priceBefore - 1) * 100)}% above normal, ${e.name} is releasing half of its strategic reserve onto the market.`, [e.id], { category: 'economy', importance: e.economy.gdpUsd > 1e12 ? 'major' : 'medium', historyCategory: 'trade', causes: [`${GOOD_INFO[g].label} price spike`], consequences: ['World prices ease', 'Lower reserves for future shocks'] })
        },
      })
    }
    const want = obj('energy_security') + (g === 'grain' ? importDependence(n, FOOD_GOODS) : 0)
    const months = n.trade.cons[gi] > 0 ? (n.trade.reserves[gi] / n.trade.cons[gi]) * 12 : 99
    const spend = e.economy.gdpUsd * 0.001
    if (want > 0.4 && m.price < 0.97 && months < 4 && imports > 0 && e.economy.treasuryUsd > spend * 5 && cooled(n, `stock_${g}`, turn, 180)) {
      out.push({
        actorId: e.id,
        kind: `stock_${g}`,
        score: 0.3 + want * 0.4 + (0.97 - m.price),
        run: () => {
          stockpileGood(state, e.id, g, spend)
          pushNews(state, turn, `${e.name} Builds Up ${GOOD_INFO[g].label} Reserves`, `Taking advantage of low prices, ${e.name} has bought ${GOOD_INFO[g].label.toLowerCase()} for its strategic reserve.`, [e.id], { category: 'economy', importance: 'minor', historyCategory: 'trade', causes: ['Low world prices', `Dependence on imported ${GOOD_INFO[g].label.toLowerCase()}`], consequences: ['A larger buffer against supply shocks'] })
        },
      })
    }
  }

  // 3. Replace a weak finance or economy minister when the economy suffers.
  for (const pf of ['finance', 'economy'] as const) {
    const m = minister(state, e.id, pf)
    if (!m || m.competence >= 48 || m.real || !cooled(n, 'minister', turn, 240)) continue
    if (e.economy.growthRatePct > 1.5 && obj('grow_economy') < 0.5) continue
    out.push({
      actorId: e.id,
      kind: 'minister',
      score: 0.35 + (48 - m.competence) / 60 + obj('grow_economy') * 0.2,
      run: () => {
        const next = appointMinister(state, e, pf, turn, { reason: 'poor economic results' })
        pushNews(state, turn, `${e.name} Replaces Its ${m.title}`, `${m.name} has been replaced as ${m.title} of ${e.name} after a period of weak growth (${e.economy.growthRatePct.toFixed(1)}% a year). ${next.name} takes over.`, [e.id], { category: 'politics', importance: 'minor', historyCategory: 'government', causes: [`Growth of ${e.economy.growthRatePct.toFixed(1)}%`], consequences: [`${next.name} appointed ${next.title}`] })
      },
    })
  }

  // 4. A popular parliamentary government calls an early election to win a majority.
  const pol = n.politics
  const due = e.government.electionDueTurn
  const ruling = e.government.rulingPartyId
  if (e.government.type === 'democracy' && politicalSystem(e) === 'parliamentary' && pol.approval > 58 && due != null && due - turn > yearsToTicks(1.5) && ruling && (pol.seats[ruling] ?? 100) < 50 && cooled(n, 'election', turn, yearsToTicks(4))) {
    out.push({
      actorId: e.id,
      kind: 'election',
      score: 0.35 + (pol.approval - 58) / 40,
      run: () => {
        pushNews(state, turn, `${e.name} Calls Snap Election`, `Riding high in the polls at ${Math.round(pol.approval)}% approval, the government of ${e.name} has called an early election in search of a majority.`, [e.id], { category: 'politics', importance: 'medium', historyCategory: 'election', causes: [`Approval at ${Math.round(pol.approval)}%`, 'No parliamentary majority'], consequences: ['An early general election'] })
        applyCallElection(state, e, turn)
      },
    })
  }
  return out
}

// New games and old saves start with objectives already assessed.
registerUpgrade(5, (state) => {
  const index = buildWorldIndex(state, state.turn)
  const tariffs = tariffMap(state)
  for (const e of Object.values(state.entities)) {
    const n = state.sim?.nations[e.id]
    if (!n || !isAlive(e)) continue
    n.ai.objectives = deriveObjectives(state, index, e, n, state.turn, tariffs)
    n.ai.lastEvalTurn = state.turn
  }
})
