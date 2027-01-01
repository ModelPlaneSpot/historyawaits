import { advanceStatecraft } from '../sim/statecraft'
import { advanceOrder } from '../sim/order'
import { advanceLife } from '../sim/life'
import { advanceDiary } from '../sim/diary'
import { advanceAffairs } from '../sim/affairs'
import { advanceChats } from '../sim/chat'
import { aiFleets, moveFleets, navalMonth, navyRng } from '../sim/navy'
import { advanceOps } from '../sim/ops'
import { advanceMil } from '../sim/mil'
import { advanceGeo } from '../sim/geo'
import { produce } from 'immer'
import type { WorldEntity, WorldState } from '@/domain/schemas'
import { advanceEconomy, applySanctionsAndTrade } from '../modules/economy'
import { advanceMilitary } from '../modules/military'
import { advanceDiplomacy } from '../modules/diplomacy'
import { advanceGovernment } from '../modules/government'
import { applyRevokeEmergency } from '../modules/nationalActions'
import { pushNews } from '../modules/news'
import { advanceProjects } from '../modules/projects'
import { advanceWars } from '../modules/war'
import { runIgpt } from '@/igpt/igpt'
import { considerCivilWar } from '../modules/civilWar'
import { advanceEvents } from '../sim/events'
import { generateWorldEvents, forceWorldEvent } from '../modules/worldEvents'
import { finalTick } from '../gameDate'
import { ensureSim, nationOf, MONTH_TICKS } from '../sim'
import { advanceDemography } from '../sim/demographics'
import { takeSnapshot } from '../sim/rankings'
import { advanceMarkets } from '../sim/markets'
import { updatePrograms } from '../sim/budget'
import { advancePeople } from '../sim/people'
import { advancePolitics } from '../sim/politics'
import { advanceMinisters } from '../sim/ministers'
import { advanceStrategy } from '../sim/strategy'
import { advanceOrganizations } from '../sim/organizations'
import { advanceConferences } from '../sim/conferences'
import { advanceNewBlocs } from '../sim/newBlocs'
import { advanceIntel } from '../sim/intel'
import { advanceCrises } from '../sim/crises'
import { advanceResearch } from '../sim/research'
import { advanceSpace } from '../sim/space'
import { advanceInfra } from '../sim/infra'
import { advanceFinance } from '../sim/finance'
import { advanceSociety } from '../sim/society'
import { advanceCompanies } from '../sim/companies'
import { advanceInvestment } from '../sim/investment'
import { advanceLending } from '../sim/lending'
import { advanceFunds } from '../sim/funds'
import { advanceLobbying } from '../sim/lobbying'
import { advanceRegions } from '../sim/regions'
import { advanceCulture } from '../sim/culture'
import { advancePlans } from '../sim/plans'
import { advanceLabor } from '../sim/labor'
import { advanceEpidemics } from '../sim/epidemics'
import { advanceClimate } from '../sim/climate'
import { advanceLaws } from '../sim/laws'
import { enactBill } from '../validators/actionValidator'

/**
 * The turn processor. One tick is 3 in-game days; every tick processes the
 * whole world in the same fixed order of stages (below), so the result of a
 * turn never depends on which country happens to come first in a list, and
 * every system reads the others' results from earlier in the same tick.
 *
 * Heavy, slow-moving systems (markets, AI strategy, rankings) run on the
 * month boundary (every MONTH_TICKS ticks) instead of every tick: they don't
 * change meaningfully in three days and would only cost time.
 *
 * Pure function: takes a state, returns a new state, never mutates its input
 * (the save system, undo, the worker message boundary depend on that).
 */
export interface TickContext {
  turn: number
  rng: () => number
  /** Countries in an active war this tick. */
  atWarIds: Set<string>
  /** True on the tick that closes a month. */
  monthEnd: boolean
  /** Countries simulated this tick (alive, or the player). */
  active: WorldEntity[]
}

export interface Stage {
  id: string
  label: string
  /** 'tick' runs every tick; 'month' only when ctx.monthEnd. */
  cadence: 'tick' | 'month'
  run: (state: WorldState, ctx: TickContext) => void
}

/** Processing order (spec part 16). Systems added by later phases register
 *  in their place in this list. */
export const STAGES: Stage[] = [
  { id: 'budgets', label: 'National budgets and growth', cadence: 'tick', run: (s, c) => {
    applySanctionsAndTrade(s)
    for (const e of c.active) advanceEconomy(e, s.sim?.nations[e.id])
  } },
  { id: 'programs', label: 'Program budgets (research, space, intelligence, upkeep, dues)', cadence: 'month', run: (s) => updatePrograms(s) },
  { id: 'technology', label: 'Research, space missions and infrastructure', cadence: 'month', run: (s, c) => {
    advanceResearch(s, c.turn)
    advanceSpace(s, c.turn, c.rng)
    advanceInfra(s)
  } },
  { id: 'markets', label: 'Production, global markets and international trade', cadence: 'month', run: (s, c) => advanceMarkets(s, c.turn, c.atWarIds) },
  { id: 'climate', label: 'Emissions, warming, air and water', cadence: 'month', run: (s, c) => advanceClimate(s, c.turn, c.rng) },
  { id: 'finance', label: 'Central banks, currencies, public debt and banks', cadence: 'month', run: (s, c) => advanceFinance(s, c.turn, c.rng) },
  { id: 'investment', label: 'Foreign investment and capital flows', cadence: 'month', run: (s, c) => advanceInvestment(s, c.turn) },
  { id: 'lending', label: 'IMF programmes and World Bank loans', cadence: 'month', run: (s, c) => advanceLending(s, c.turn) },
  { id: 'funds', label: 'Wealth funds, development banks and economic zones', cadence: 'month', run: (s, c) => advanceFunds(s, c.turn) },
  { id: 'companies', label: 'Companies and stock exchanges', cadence: 'month', run: (s, c) => advanceCompanies(s, c.turn, c.rng) },
  { id: 'lobbying', label: 'Lobbying, company scandals and industrial clusters', cadence: 'month', run: (s, c) => advanceLobbying(s, c.turn, c.rng) },
  { id: 'society', label: 'Births, deaths, migration and living conditions', cadence: 'month', run: (s, c) => advanceSociety(s, c.turn, c.atWarIds) },
  { id: 'labor', label: 'Wages, unions and strikes', cadence: 'month', run: (s, c) => advanceLabor(s, c.turn, c.rng) },
  { id: 'epidemics', label: 'Epidemics', cadence: 'tick', run: (s, c) => advanceEpidemics(s, c.turn, c.monthEnd, c.rng) },
  { id: 'population', label: 'Population and demographics', cadence: 'tick', run: (s, c) => {
    for (const e of c.active) {
      const n = nationOf(s, e.id)
      if (n) advanceDemography(e, n, c.atWarIds.has(e.id))
    }
  } },
  { id: 'construction', label: 'Construction projects', cadence: 'tick', run: (s, c) => {
    for (const e of c.active) advanceProjects(s, e, c.turn)
  } },
  { id: 'domestic', label: 'Domestic politics, elections and leadership', cadence: 'tick', run: (s, c) => {
    for (const e of c.active) {
      advanceGovernment(s, e, c.turn, c.rng)
      considerCivilWar(s, e, c.turn, c.rng)
      if (e.emergency?.untilTurn != null && e.emergency.untilTurn <= c.turn) {
        const kind = e.emergency.kind
        applyRevokeEmergency(s, e)
        pushNews(s, c.turn, `${e.name} Ends ${kind === 'martial_law' ? 'Martial Law' : 'State of Emergency'}`, `The ${kind === 'martial_law' ? 'period of martial law' : 'state of emergency'} declared by the government of ${e.name} has expired and normal rule has resumed.`, [e.id], { category: 'politics', importance: 'minor' })
      }
    }
  } },
  { id: 'politics', label: 'Approval, ministers, scandals, aging and succession', cadence: 'month', run: (s, c) => {
    advancePeople(s, c.turn, c.rng)
    advancePolitics(s, c.turn, c.rng)
    advanceMinisters(s, c.turn)
  } },
  { id: 'regions', label: 'Regions, separatism and referendums', cadence: 'month', run: (s, c) => advanceRegions(s, c.turn, c.rng) },
  { id: 'culture', label: 'Tourism, religion, language and influence abroad', cadence: 'month', run: (s, c) => advanceCulture(s, c.turn, c.atWarIds) },
  { id: 'plans', label: 'National plans', cadence: 'month', run: (s, c) => advancePlans(s, c.turn, c.rng) },
  { id: 'diplomacy', label: 'Diplomatic relationships', cadence: 'tick', run: (s, c) => {
    for (const e of c.active) advanceDiplomacy(s, e)
  } },
  { id: 'statecraft', label: 'Treaties, memories, threats and agreements between governments', cadence: 'month', run: (s, c) => advanceStatecraft(s, c.turn, c.rng) },
  { id: 'organizations', label: 'International organizations and conferences', cadence: 'month', run: (s, c) => {
    advanceOrganizations(s, c.turn, c.rng)
    advanceConferences(s, c.turn, c.rng)
    advanceNewBlocs(s, c.turn, c.rng)
  } },
  { id: 'intelligence', label: 'Intelligence agencies and covert operations', cadence: 'month', run: (s, c) => advanceIntel(s, c.turn, c.rng) },
  { id: 'crises', label: 'International and domestic crises', cadence: 'month', run: (s, c) => advanceCrises(s, c.turn, c.rng) },
  { id: 'order', label: 'Leaders, blocs, rivalries, armed forces, straits, the UN and national ambitions', cadence: 'month', run: (s, c) => advanceOrder(s, c.turn, c.rng) },
  { id: 'geo', label: 'Relations on record, national postures, territorial talks and shifts between countries', cadence: 'month', run: (s, c) => advanceGeo(s, c.turn) },
  { id: 'strategy', label: 'National objectives and strategic moves', cadence: 'month', run: (s, c) => advanceStrategy(s, c.turn, c.rng) },
  { id: 'ai', label: 'AI national decisions', cadence: 'tick', run: (s, c) => runIgpt(s, c.turn, c.rng) },
  { id: 'navy', label: 'Fleets at sea: voyages, presence, escorts, blockades and naval battles', cadence: 'tick', run: (s, c) => {
    moveFleets(s, c.turn)
    if (c.monthEnd) { const rng = navyRng(c.turn); aiFleets(s, c.turn, rng); navalMonth(s, c.turn, rng) }
  } },
  { id: 'military', label: 'Military readiness and conflicts', cadence: 'tick', run: (s, c) => {
    for (const e of c.active) advanceMilitary(e, c.atWarIds.has(e.id), c.turn)
    advanceWars(s, c.turn, c.rng)
  } },
  { id: 'events', label: 'World events', cadence: 'tick', run: (s, c) => {
    advanceEvents(s, c.turn, c.monthEnd, c.rng)
    generateWorldEvents(s, c.turn, c.rng)
    // Every tick is an event round -- guarantee at least one event.
    if (!s.news.some((n) => n.turn === c.turn)) forceWorldEvent(s, c.turn, c.rng)
  } },
  { id: 'armies', label: 'Formations, supply, alert levels and arms programmes', cadence: 'tick', run: (s, c) => advanceMil(s, c.turn, c.monthEnd) },
  { id: 'operations', label: 'Military operations: deployments, zones, missions and withdrawals', cadence: 'tick', run: (s, c) => advanceOps(s, c.turn, c.monthEnd) },
  { id: 'life', label: 'Visits, embassies, national days, statements, aid and public works', cadence: 'tick', run: (s, c) => advanceLife(s, c.turn, c.monthEnd, c.rng) },
  { id: 'diary', label: 'Meetings, deliveries, openings, sport and other entries of the world diary', cadence: 'month', run: (s, c) => advanceDiary(s, c.turn, c.rng) },
  { id: 'affairs', label: 'Trust, mediation, ministers, polls, forecasts, flags and other public affairs', cadence: 'month', run: (s, c) => advanceAffairs(s, c.turn, c.rng) },
  { id: 'chat', label: 'Answers and messages of other governments in International Chat', cadence: 'tick', run: (s, c) => advanceChats(s, c.turn, c.rng) },
  { id: 'rankings', label: 'Global rankings snapshot', cadence: 'month', run: (s) => takeSnapshot(s) },
  // Last: carrying out a law replaces parts of the state.
  { id: 'laws', label: 'Votes in parliament', cadence: 'tick', run: (s, c) => advanceLaws(s, c.turn, enactBill) },
]

/** Inserts a stage before another (by id); used by systems added later. */
export function stageIndex(id: string): number {
  return STAGES.findIndex((s) => s.id === id)
}

/** Advances `draft` (an immer draft, or a private plain copy) by one tick, in place. */
function runTick(draft: WorldState, rng: () => number): void {
  ensureSim(draft)
  const nextTurn = draft.turn + 1
  const atWarIds = new Set(
    Object.values(draft.wars)
      .filter((w) => w.active)
      .flatMap((w) => [...w.attackerIds, ...w.defenderIds]),
  )
  // A country with no territory left (a defeated rebel state, an annexed
  // nation) has nothing to govern; keep it for history, skip simulating.
  const active = Object.values(draft.entities).filter((e) => e.territoryRegionIds.length > 0 || e.isPlayerControlled)
  const sim = draft.sim!
  const monthEnd = nextTurn - sim.lastMonthTurn >= MONTH_TICKS
  const ctx: TickContext = { turn: nextTurn, rng, atWarIds, monthEnd, active }
  for (const stage of STAGES) {
    if (stage.cadence === 'month' && !monthEnd) continue
    stage.run(draft, ctx)
  }
  // Read again: a law carried out this tick may have replaced draft.sim.
  if (monthEnd) draft.sim!.lastMonthTurn = nextTurn
  draft.turn = nextTurn
}

export function advanceTurn(state: WorldState, rng: () => number = Math.random): WorldState {
  return produce(state, (draft) => runTick(draft, rng))
}

/** Advances `count` ticks (a multi-day player turn), stopping at the end of
 *  the campaign (100 years after its start; see gameDate.ts). Every AI country acts on every tick, after
 *  the player's commands for the turn have already been applied.
 *
 *  Several ticks run on one private deep copy of the state instead of an
 *  immer draft each: tracking every read and write through proxies cost more
 *  than the simulation itself. The input is still never mutated, and the
 *  result is identical (turnEngine.test.ts compares the two). */
export function advanceTurns(state: WorldState, count: number, rng: () => number = Math.random): WorldState {
  if (count <= 0 || state.turn >= finalTick()) return state
  // JSON, not structuredClone: the state is plain save data, and this also
  // separates any object referenced from two places, as a save and load does.
  const next = JSON.parse(JSON.stringify(state)) as WorldState
  for (let i = 0; i < count && next.turn < finalTick(); i++) runTick(next, rng)
  return next
}
