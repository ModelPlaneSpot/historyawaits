import type { MilitaryDoctrine, NationPower, Readiness, Tender, WorldEntity, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { defenceBudgetUsd, equipmentValueUsd, forcesOf, maintainableEquipmentUsd, UNIT_COST_USD } from '../../modules/military'
import { adjustOpinion } from '../../modules/diplomacy'
import { usdText } from '../civicOrders'
import { ENERGY_GOODS, GOOD_INDEX } from '../goods'
import { clamp, hash01, nextSimId, round } from '../ids'
import { importDependence, tradeBlocked } from '../markets'
import { opinionOf } from '../negotiation'
import { atWarTogether } from '../relations'
import { heat, heatBetween, isNeutral, rivalriesOf, sameBloc } from './blocs'
import { shipOut } from '../diary/store'
import { living, nameOf, op, orderOf, powerOf, report, tell, unit, type Round } from './base'

/**
 * The state of the armed forces: how a country plans to fight, how much of
 * its equipment works, who supplies its weapons, who wins the big orders,
 * and the balance between nuclear powers.
 */

// -------------------------------------------------------------- doctrine
export const DOCTRINE: Record<MilitaryDoctrine, { name: string; text: string }> = {
  balanced: { name: 'Balanced forces', text: 'A bit of everything, no special strength.' },
  defensive: { name: 'Defensive warfare', text: 'Prepared positions, artillery and reserves; the army fights best on its own ground and attacks less well.' },
  territorial: { name: 'Territorial defence', text: 'Every region defends itself with trained reservists; hard to conquer, but poor on the offensive.' },
  mobile: { name: 'Mobile warfare', text: 'Fast attacks with tanks, helicopters and aircraft; strong on the attack, thinner when it must hold a line.' },
  mechanized: { name: 'Mechanized warfare', text: 'Heavy armoured divisions decide the battle; strong on land, weak at sea, and hungry for fuel.' },
  expeditionary: { name: 'Expeditionary forces', text: 'Fleet, aircraft and supply for operations far from home; fewer heavy ground forces.' },
  air: { name: 'Air superiority', text: 'Money goes to aircraft and air defence; the army is thinner.' },
  naval: { name: 'Naval supremacy', text: 'Control of the sea comes first; the army comes last.' },
  mass: { name: 'Mass mobilization', text: 'Huge numbers of soldiers and artillery; weak in the air and at sea.' },
  deterrence: { name: 'Nuclear deterrence', text: 'Nuclear weapons keep attackers away; smaller conventional forces.' },
}
const USUAL: Record<string, MilitaryDoctrine> = { USA: 'expeditionary', CHN: 'naval', RUS: 'mass', GBR: 'expeditionary', FRA: 'expeditionary', ISR: 'air', PRK: 'mass', IRN: 'defensive', JPN: 'naval', TWN: 'defensive', KOR: 'balanced', FIN: 'defensive', CHE: 'defensive', SWE: 'defensive', SGP: 'air', UKR: 'mass', POL: 'balanced', AUS: 'naval', GRC: 'naval', VNM: 'defensive', ARE: 'air', SAU: 'air', PAK: 'deterrence', IDN: 'naval', EGY: 'balanced' }

function fitting(state: WorldState, e: WorldEntity): MilitaryDoctrine {
  if (USUAL[e.id]) return USUAL[e.id]
  const eq = e.military.equipment
  const value = Math.max(1, equipmentValueUsd(e))
  if (isNeutral(e)) return 'defensive'
  if ((eq.ships * UNIT_COST_USD.ships) / value > 0.62 && eq.ships > 20) return 'naval'
  if ((eq.aircraft * UNIT_COST_USD.aircraft) / value > 0.62 && eq.aircraft > 60) return 'air'
  if (rivalriesOf(state, e.id).length && doctrineFor(e).aggression < 0.35) return 'defensive'
  return 'balanced'
}
/** A new doctrine takes years to learn: training and readiness suffer. */
export function setDoctrine(e: WorldEntity, d: MilitaryDoctrine): void {
  if (e.military.doctrine === d) return
  e.military.doctrine = d
  const f = (e.military.forces ??= forcesOf(e))
  f.training = round(clamp(f.training - 8, 0, 100), 1)
  if (e.military.ready) e.military.ready.overall = round(unit(e.military.ready.overall - 6), 1)
}

// ---------------------------------------------------------- who supplies
/** Main foreign suppliers and home production (SIPRI, 2020-24, rounded). */
const ARMS: Record<string, [number, Record<string, number>]> = {
  USA: [0.96, { GBR: 0.03 }], RUS: [0.95, { PRK: 0.03, IRN: 0.02 }], CHN: [0.94, { RUS: 0.05 }], FRA: [0.9, { USA: 0.06 }], DEU: [0.62, { USA: 0.3, ISR: 0.06 }], GBR: [0.68, { USA: 0.28 }],
  IND: [0.48, { RUS: 0.2, FRA: 0.18, USA: 0.07, ISR: 0.07 }], ISR: [0.62, { USA: 0.27, DEU: 0.1 }], KOR: [0.7, { USA: 0.25, DEU: 0.04 }], JPN: [0.6, { USA: 0.39 }], TUR: [0.68, { ESP: 0.08, ITA: 0.08, DEU: 0.08, USA: 0.06 }], ITA: [0.66, { USA: 0.28, DEU: 0.05 }], ESP: [0.6, { USA: 0.18, FRA: 0.12, DEU: 0.08 }], SWE: [0.7, { USA: 0.18, DEU: 0.1 }],
  POL: [0.25, { USA: 0.34, KOR: 0.32, ITA: 0.05 }], UKR: [0.4, { USA: 0.28, DEU: 0.12, POL: 0.1, FRA: 0.05 }], SAU: [0.05, { USA: 0.7, FRA: 0.1, ESP: 0.1 }], ARE: [0.15, { USA: 0.38, FRA: 0.17, TUR: 0.1, KOR: 0.08 }], QAT: [0.02, { USA: 0.46, FRA: 0.24, ITA: 0.2 }], KWT: [0.02, { USA: 0.62, ITA: 0.28 }], EGY: [0.12, { DEU: 0.28, FRA: 0.18, ITA: 0.2, USA: 0.12, RUS: 0.08 }], PAK: [0.2, { CHN: 0.65, NLD: 0.04, TUR: 0.05 }],
  IRN: [0.78, { RUS: 0.17, CHN: 0.05 }], PRK: [0.88, { RUS: 0.08, CHN: 0.04 }], TWN: [0.4, { USA: 0.58 }], AUS: [0.22, { USA: 0.62, GBR: 0.05, DEU: 0.05 }], CAN: [0.35, { USA: 0.5, ESP: 0.05 }], NLD: [0.2, { USA: 0.72 }], NOR: [0.22, { USA: 0.62, DEU: 0.1 }], GRC: [0.12, { FRA: 0.42, USA: 0.28, DEU: 0.1 }], VNM: [0.1, { RUS: 0.6, ISR: 0.12, KOR: 0.1 }], IDN: [0.2, { FRA: 0.2, USA: 0.18, KOR: 0.16, ITA: 0.12 }],
  DZA: [0.05, { RUS: 0.6, CHN: 0.18, DEU: 0.1 }], MAR: [0.03, { USA: 0.62, FRA: 0.14, ISR: 0.12 }], BRA: [0.45, { FRA: 0.22, SWE: 0.12, USA: 0.1 }], SGP: [0.3, { USA: 0.3, DEU: 0.18, FRA: 0.1 }], THA: [0.12, { CHN: 0.38, USA: 0.18, KOR: 0.14 }], PHL: [0.05, { KOR: 0.34, ISR: 0.26, USA: 0.18 }], KAZ: [0.15, { RUS: 0.7, TUR: 0.08 }], BLR: [0.15, { RUS: 0.82 }], SRB: [0.35, { CHN: 0.38, RUS: 0.12, FRA: 0.1 }], MMR: [0.1, { RUS: 0.42, CHN: 0.34 }], BGD: [0.05, { CHN: 0.72 }], FIN: [0.35, { USA: 0.4, ISR: 0.08, KOR: 0.08 }], CHE: [0.3, { USA: 0.35, DEU: 0.12 }], ZAF: [0.5, { DEU: 0.1, SWE: 0.12 }], AZE: [0.1, { ISR: 0.4, TUR: 0.2, RUS: 0.14 }], ARM: [0.05, { IND: 0.42, FRA: 0.24, RUS: 0.24 }], NGA: [0.05, { CHN: 0.3, FRA: 0.1, TUR: 0.12, USA: 0.12 }], VEN: [0.05, { RUS: 0.5, CHN: 0.35 }], CUB: [0.05, { RUS: 0.8 }], ROU: [0.12, { USA: 0.55, KOR: 0.12, FRA: 0.08 }],
}
const SELLERS = ['USA', 'FRA', 'RUS', 'CHN', 'DEU', 'KOR', 'ITA', 'GBR', 'ISR', 'TUR', 'ESP', 'SWE']
/** Points of defence industry: what a country could offer others. */
export function armsIndustry(e: WorldEntity, pw: NationPower | undefined): number {
  return ((pw?.arms.home ?? 0) * defenceBudgetUsd(e)) ** 0.5 * (0.5 + e.military.techLevel / 100)
}
function startingArms(state: WorldState, e: WorldEntity): NationPower['arms'] {
  const known = ARMS[e.id]
  if (known) return { home: known[0], from: { ...known[1] }, plan: null }
  const home = clamp(Math.log10(Math.max(1, defenceBudgetUsd(e) / 1e9)) * 0.12 + e.military.techLevel * 0.001, 0, 0.3)
  const pole = powerOf(state, e.id)?.bloc
  const pool = SELLERS.filter((s) => s !== e.id && state.entities[s]).map((s) => ({ s, v: Math.max(0.05, 1 + opinionOf(state, e.id, s) / 50 + (s === pole ? 2 : 0) + (sameBloc(state, e.id, s) ? 0.7 : 0) + hash01(`${e.id}|${s}|arms`) * 0.8 - SELLERS.indexOf(s) * 0.05) })).sort((a, b) => b.v - a.v).slice(0, 3)
  const sum = pool.reduce((a, x) => a + x.v, 0)
  return { home: round(home, 2), from: Object.fromEntries(pool.map((x) => [x.s, round(((1 - home) * 0.9 * x.v) / sum, 3)])), plan: null }
}
export function seedForces(r: Round): void {
  for (const e of r.alive) {
    const pw = powerOf(r.state, e.id)
    e.military.doctrine ??= fitting(r.state, e)
    if (pw && !pw.arms.home && !Object.keys(pw.arms.from).length) pw.arms = startingArms(r.state, e)
    e.military.ready ??= goalReadiness(r.state, e, false)
  }
}

/** Whether a supplier still delivers. */
const cutOff = (state: WorldState, seller: string, buyer: string): boolean => !living(state, seller) || atWarTogether(state, seller, buyer) || !!state.sanctions[`SANC-${seller}-${buyer}`] || !!state.sim!.nations[seller]?.trade.embargoes.includes(buyer) || tradeBlocked(state, seller, buyer)
export function suppliersOf(state: WorldState, id: string): { id: string; share: number; cut: boolean; risk: 'safe' | 'watch' | 'cut' }[] {
  return Object.entries(powerOf(state, id)?.arms.from ?? {}).filter(([, v]) => v >= 0.01).sort((a, b) => b[1] - a[1]).map(([s, share]) => {
    const cut = cutOff(state, s, id)
    return { id: s, share, cut, risk: cut ? 'cut' : opinionOf(state, s, id) < -10 || heatBetween(state, s, id) > 25 ? 'watch' : 'safe' }
  })
}

// ------------------------------------------------------------- readiness
function goalReadiness(state: WorldState, e: WorldEntity, war: boolean): Readiness {
  const n = state.sim?.nations[e.id]
  const m = e.military
  const up = m.upkeep ?? 1
  // Hardware beyond what the budget can keep up stands idle.
  const load = equipmentValueUsd(e) / Math.max(1, maintainableEquipmentUsd(e))
  const maintenance = unit(86 * Math.min(1.12, up) - Math.max(0, load - 0.7) * 26 + (e.government.stability - 60) * 0.08 - (n?.politics.corruption ?? 40) * 0.14)
  // Everything neither made at home nor delivered from abroad is missing.
  const arms = powerOf(state, e.id)?.arms
  const lost = arms ? Math.max(0, 0.92 - arms.home - suppliersOf(state, e.id).filter((s) => !s.cut).reduce((a, s) => a + s.share, 0)) : 0
  const spares = unit(88 - lost * 95 - (war ? 12 : 0) + (up - 1) * 25)
  const short = n ? n.trade.shortage[GOOD_INDEX.oil] / Math.max(0.01, n.trade.cons[GOOD_INDEX.oil]) : 0
  const fuel = unit(94 - short * 180 - (n ? importDependence(n, ENERGY_GOODS) * 6 : 0) - (war ? 8 : 0))
  const people = e.population.total * 0.003 * (1 + m.mobilizationLevel / 100)
  const staffing = unit(52 + Math.min(1.1, m.personnelActive / Math.max(1, people)) * 22 + (m.morale - 60) * 0.45 - (e.population.unrest - 30) * 0.08)
  const equipment = unit(maintenance * 0.55 + spares * 0.35 + 9 - (war ? 7 : 0))
  return finish({ equipment, maintenance, staffing, fuel, spares, overall: 0 }, e)
}
function finish(x: Readiness, e: WorldEntity): Readiness {
  const f = forcesOf(e)
  const overall = unit(x.equipment * 0.38 + x.staffing * 0.2 + x.fuel * 0.12 + x.maintenance * 0.1 + f.training * 0.12 + f.munitions * 0.08)
  return { equipment: round(x.equipment, 1), maintenance: round(x.maintenance, 1), staffing: round(x.staffing, 1), fuel: round(x.fuel, 1), spares: round(x.spares, 1), overall: round(overall, 1) }
}
/** Equipment that could be used tomorrow. */
export const usable = (e: WorldEntity): Record<'tanks' | 'aircraft' | 'ships' | 'artillery', number> => {
  const s = (e.military.ready?.equipment ?? 70) / 100
  const q = e.military.equipment
  return { tanks: Math.round(q.tanks * s), aircraft: Math.round(q.aircraft * s * 0.97), ships: Math.round(q.ships * Math.min(1, s * 0.95)), artillery: Math.round(q.artillery * Math.min(1, s * 1.05)) }
}
export const readyWord = (v: number): string => (v >= 80 ? 'Excellent' : v >= 65 ? 'Good' : v >= 50 ? 'Patchy' : v >= 38 ? 'Poor' : 'Critical')
/** What is wrong, worst first. */
export function readyProblems(state: WorldState, e: WorldEntity): string[] {
  const x = e.military.ready
  if (!x) return []
  const cut = suppliersOf(state, e.id).filter((s) => s.cut)
  const out: [number, string][] = [[x.maintenance, 'there is not enough money for maintenance'], [x.spares, cut.length ? `${nameOf(state, cut[0].id)} no longer delivers spare parts` : 'spare parts are scarce'], [x.staffing, 'units are short of trained people'], [x.fuel, 'fuel is short'], [forcesOf(e).munitions + 10, 'ammunition stocks are low']]
  return out.filter(([v]) => v < 58).sort((a, b) => a[0] - b[0]).map(([, t]) => t)
}

function advanceReadiness(r: Round): void {
  for (const e of r.alive) {
    const m = e.military
    const n = r.state.sim!.nations[e.id]
    if (!n) continue
    const goal = goalReadiness(r.state, e, r.atWar.has(e.id))
    const now = (m.ready ??= goal)
    const was = now.overall
    const step = (a: number, b: number) => a + (b - a) * (b < a ? 0.12 : 0.07)
    m.ready = finish({ equipment: step(now.equipment, goal.equipment), maintenance: step(now.maintenance, goal.maintenance), staffing: step(now.staffing, goal.staffing), fuel: step(now.fuel, goal.fuel), spares: step(now.spares, goal.spares), overall: 0 }, e)
    // Extra maintenance costs a share of the defence budget.
    const extra = ((m.upkeep ?? 1) - 1) * e.economy.militarySpendingPctOfGdp * 0.3
    n.bonuses.orderCost = round(extra + (powerOf(r.state, e.id)?.arms.plan === 'home' ? 0.06 : 0) + (powerOf(r.state, e.id)?.talent.programme ? 0.08 : 0), 3)
    if (!e.isPlayerControlled) {
      if (m.ready.overall < 52 && (m.upkeep ?? 1) < 1.2 && e.economy.debtToGdpPct < 160) m.upkeep = 1.2
      else if (m.ready.overall > 68 && (m.upkeep ?? 1) > 1) m.upkeep = 1
    }
    const line = e.isPlayerControlled ? 50 : 42
    if (was >= line && m.ready.overall < line && (e.isPlayerControlled || (defenceBudgetUsd(e) > 6e9 && (n.bonuses.turn_ready == null || r.turn - n.bonuses.turn_ready > 600)))) {
      const why = readyProblems(r.state, e)
      const u = usable(e)
      n.bonuses.turn_ready = r.turn
      m.morale = clamp(m.morale - 2, 0, 100)
      report(r, `Much of ${e.name}'s Military Equipment Cannot Be Used`, `An internal review found that only ${u.aircraft.toLocaleString('en-US')} of ${m.equipment.aircraft.toLocaleString('en-US')} aircraft and ${u.tanks.toLocaleString('en-US')} of ${m.equipment.tanks.toLocaleString('en-US')} tanks of ${e.name} are fit for use. The reason: ${why.slice(0, 2).join(' and ') || 'years of neglect'}.`, [e.id], { category: 'military', importance: e.isPlayerControlled ? 'major' : 'medium', historyCategory: 'military', causes: why.length ? why : ['Years of neglect'], consequences: ['The forces are weaker than they look on paper', 'Pressure for more maintenance money'] })
    }
  }
}

// ------------------------------------------------ where the arms come from
function advanceSuppliers(r: Round): void {
  if (r.turn % 60 >= 10) return
  for (const e of r.alive) {
    const pw = powerOf(r.state, e.id)
    if (!pw) continue
    const a = pw.arms
    // Building up an industry at home is slow, and limited by its size.
    const top = clamp(0.1 + Math.log10(Math.max(1, defenceBudgetUsd(e) / 1e9)) * 0.28 + e.military.techLevel * 0.002, 0, 0.96)
    const add = Math.min(Math.max(0, top - a.home), a.plan === 'home' ? 0.02 : 0.002)
    const from = a.from
    const gone: string[] = []
    for (const s of Object.keys(from)) {
      if (cutOff(r.state, s, e.id)) { const lose = Math.min(from[s], 0.03); from[s] -= lose; if (from[s] > 0.2) gone.push(s) }
      else { const lose = from[s] * add; from[s] -= lose }
      if (from[s] < 0.005) delete from[s]
    }
    a.home = round(Math.min(0.97, a.home + add), 3)
    const missing = clamp(1 - a.home - Object.values(from).reduce((x, y) => x + y, 0), 0, 1)
    if (missing > 0.06) {
      const next = bestSeller(r, e, Object.keys(from))
      if (next) from[next] = (from[next] ?? 0) + Math.min(missing - 0.02, 0.04)
    }
    for (const s of Object.keys(from)) from[s] = round(from[s], 3)
    const n = r.state.sim!.nations[e.id]
    if (gone.length && (n.bonuses.turn_arms == null || r.turn - n.bonuses.turn_arms > 730) && (e.isPlayerControlled || defenceBudgetUsd(e) > 4e9)) {
      n.bonuses.turn_arms = r.turn
      report(r, `${e.name} Cut Off From ${nameOf(r.state, gone[0])}'s Arms`, `${e.name} buys ${Math.round(from[gone[0]] * 100)}% of its weapons and spare parts from ${nameOf(r.state, gone[0])}, which no longer delivers. Its forces are taking parts from some vehicles to keep others running.`, [e.id, gone[0]], { category: 'military', importance: 'medium', historyCategory: 'military', causes: ['Sanctions, war or a trade ban between the two'], consequences: ['Readiness falls', 'A search for new suppliers'] })
    }
  }
}
function bestSeller(r: Round, e: WorldEntity, have: string[]): string | null {
  return SELLERS.filter((s) => s !== e.id && living(r.state, s) && !cutOff(r.state, s, e.id) && op(r, e.id, s) > -35).map((s) => ({ s, v: op(r, e.id, s) / 40 + (sameBloc(r.state, e.id, s) ? 1 : 0) + (have.includes(s) ? 0.8 : 0) - SELLERS.indexOf(s) * 0.06 })).sort((a, b) => b.v - a.v)[0]?.s ?? null
}

// --------------------------------------------------------------- tenders
export const ITEM: Record<Tender['item'], { name: string; usd: number; sellers: string[] }> = {
  fighters: { name: 'fighter jets', usd: 1.1e8, sellers: ['USA', 'FRA', 'SWE', 'GBR', 'RUS', 'CHN', 'KOR', 'TUR'] },
  tanks: { name: 'battle tanks', usd: 1.4e7, sellers: ['DEU', 'USA', 'KOR', 'RUS', 'CHN', 'TUR', 'FRA', 'ITA'] },
  frigates: { name: 'frigates', usd: 7e8, sellers: ['FRA', 'ITA', 'ESP', 'DEU', 'GBR', 'KOR', 'CHN', 'TUR', 'USA'] },
  submarines: { name: 'submarines', usd: 9e8, sellers: ['DEU', 'FRA', 'KOR', 'SWE', 'ESP', 'RUS', 'CHN'] },
  air_defence: { name: 'air defence systems', usd: 1.5e8, sellers: ['USA', 'DEU', 'FRA', 'ISR', 'RUS', 'KOR', 'CHN', 'TUR'] },
}
export const TERMS = { standard: 'at the usual price', discount: 'at a 15% discount', technology: 'with production in your country' } as const
const canSell = (state: WorldState, id: string, item: Tender['item']): boolean => {
  const e = state.entities[id]
  const pw = powerOf(state, id)
  return !!e && living(state, id) && (ITEM[item].sellers.includes(id) || ((pw?.arms.home ?? 0) > 0.55 && defenceBudgetUsd(e) > 8e9))
}
export function openTender(state: WorldState, buyer: string, item: Tender['item'], quantity: number, turn: number): Tender {
  const o = orderOf(state)
  const t: Tender = { id: nextSimId(state, 'TND'), buyerId: buyer, item, quantity, usd: Math.round(quantity * ITEM[item].usd), turn, dueTurn: turn + 30, bids: {}, winnerId: null, why: null }
  for (const s of new Set([...ITEM[item].sellers, state.playerEntityId])) {
    if (s === buyer || s === state.playerEntityId || !canSell(state, s, item) || cutOff(state, s, buyer) || opinionOf(state, s, buyer) < -30 || heatBetween(state, s, buyer) > 40) continue
    const k = hash01(`${t.id}|${s}`)
    t.bids[s] = k < 0.45 ? 'standard' : k < 0.75 ? 'discount' : 'technology'
  }
  o.tenders.push(t)
  if (o.tenders.length > 60) o.tenders.splice(0, o.tenders.length - 60)
  return t
}
/** What speaks for an offer, best offers first. */
export function rankBids(state: WorldState, t: Tender): { id: string; score: number; why: string[] }[] {
  const b = state.entities[t.buyerId]
  return Object.entries(t.bids).filter(([s]) => living(state, s) && !cutOff(state, s, t.buyerId)).map(([s, terms]) => {
    const e = state.entities[s]
    const why: [number, string][] = [
      [e.military.techLevel * 0.35 + (ITEM[t.item].sellers.includes(s) ? 12 - ITEM[t.item].sellers.indexOf(s) * 1.5 : 0), 'proven technology'],
      [terms === 'discount' ? 13 : 0, 'the lowest price'],
      [terms === 'technology' ? 9 + (b.economy.gdpUsd > 2e11 ? 6 : 0) : 0, 'production at home and know-how'],
      [opinionOf(state, t.buyerId, s) * 0.35, 'good relations'],
      [sameBloc(state, t.buyerId, s) ? 14 : 0, 'it stands on the same side'],
      [(powerOf(state, t.buyerId)?.arms.from[s] ?? 0) * 22, 'its forces already use this equipment'],
      [(state.sim!.order?.influence[t.buyerId]?.[s] ?? 0) * 0.12, 'political influence'],
    ]
    return { id: s, score: round(why.reduce((a, [v]) => a + v, 0) + hash01(`${t.id}|${s}|luck`) * 6, 1), why: why.filter(([v]) => v >= 6).sort((x, y) => y[0] - x[0]).map(([, w]) => w) }
  }).sort((x, y) => y.score - x.score)
}
export function awardTender(state: WorldState, t: Tender, winner: string, turn: number, why: string[]): string {
  const B = state.entities[t.buyerId]
  const S = state.entities[winner]
  const terms = t.bids[winner] ?? 'standard'
  const price = t.usd * (terms === 'discount' ? 0.85 : 1)
  t.winnerId = winner
  t.why = why.slice(0, 3).join(', ') || 'the best offer'
  t.usd = Math.round(price)
  B.economy.treasuryUsd -= price * (B.isPlayerControlled ? 1 : 0.35) // AI buyers pay most of it from their yearly procurement
  S.economy.treasuryUsd += price * (terms === 'technology' ? 0.08 : 0.15)
  shipOut(state, t.buyerId, winner, t.item, t.quantity, price, turn) // arrives in batches (sim/diary/forces.ts)
  B.military.techLevel = round(unit(B.military.techLevel + Math.max(0, S.military.techLevel - B.military.techLevel) * 0.03), 1)
  const a = powerOf(state, t.buyerId)?.arms
  if (a) {
    const by = clamp(price / Math.max(1, defenceBudgetUsd(B)) * 0.25, 0.02, 0.15)
    a.home = round(a.home * (1 - by) + (terms === 'technology' ? by * 0.4 : 0), 3)
    for (const s of Object.keys(a.from)) a.from[s] = round(a.from[s] * (1 - by), 3)
    a.from[winner] = round((a.from[winner] ?? 0) + by * (terms === 'technology' ? 0.6 : 1), 3)
  }
  adjustOpinion(state, t.buyerId, winner, 5)
  for (const s of Object.keys(t.bids)) if (s !== winner && s !== t.buyerId) adjustOpinion(state, t.buyerId, s, -1.5)
  const inf = (orderOf(state).influence[t.buyerId] ??= {})
  inf[winner] = round(unit((inf[winner] ?? 0) + 4), 1)
  const losers = Object.keys(t.bids).filter((s) => s !== winner)
  tell(state, turn, `${B.name} Buys ${t.quantity.toLocaleString('en-US')} ${ITEM[t.item].name.replace(/\b\w/g, (c) => c.toUpperCase())} From ${S.name}`, `${S.name} has won the contract worth ${usdText(price)}${losers.length ? ` against ${losers.length} other bidder${losers.length > 1 ? 's' : ''}, among them ${nameOf(state, losers[0])}` : ''}. What decided it: ${t.why}.`, [t.buyerId, winner, ...losers.slice(0, 2)], { category: 'military', importance: t.buyerId === state.playerEntityId || winner === state.playerEntityId ? 'major' : 'medium', historyCategory: 'military', causes: [t.why], consequences: [`${B.name} will depend on ${S.name} for spare parts`, 'Closer ties between the two'] })
  return `${S.name} wins the order: ${t.quantity.toLocaleString('en-US')} ${ITEM[t.item].name} for ${usdText(price)}, ${terms === 'technology' ? `with production in ${B.name}` : TERMS[terms]}. The first of it arrives in about two months.`
}
function advanceTenders(r: Round): void {
  for (const t of r.order.tenders) {
    if (t.winnerId || t.why || t.dueTurn > r.turn) continue
    const list = rankBids(r.state, t)
    // The player decides their own, with two more months to think.
    if (t.buyerId === r.state.playerEntityId && list.length && r.turn < t.dueTurn + 20) continue
    if (!living(r.state, t.buyerId) || !list.length || t.buyerId === r.state.playerEntityId) { t.why = list.length ? 'the offers ran out' : 'no acceptable offers'; continue }
    awardTender(r.state, t, list[0].id, r.turn, list[0].why)
  }
  if (r.rng() > 0.28) return
  const buyers = r.alive.filter((e) => !e.isPlayerControlled && defenceBudgetUsd(e) > 3e9 && (powerOf(r.state, e.id)?.arms.home ?? 1) < 0.75 && e.economy.debtToGdpPct < 130 && !r.order.tenders.some((t) => t.buyerId === e.id && r.turn - t.turn < 480))
  if (!buyers.length) return
  const weights = buyers.map((e) => Math.sqrt(defenceBudgetUsd(e) / 1e9) * (1 + (rivalriesOf(r.state, e.id)[0]?.heat ?? 0) / 60))
  let x = r.rng() * weights.reduce((a, v) => a + v, 0)
  const b = buyers[Math.max(0, weights.findIndex((v) => (x -= v) <= 0))]
  const eq = b.military.equipment
  const items: Tender['item'][] = eq.ships > 25 ? ['fighters', 'tanks', 'frigates', 'submarines', 'air_defence'] : ['fighters', 'tanks', 'air_defence']
  const item = items[Math.floor(r.rng() * items.length)]
  const quantity = Math.max(2, Math.floor((defenceBudgetUsd(b) * (0.12 + r.rng() * 0.2)) / ITEM[item].usd))
  const t = openTender(r.state, b.id, item, Math.min(quantity, item === 'fighters' ? 90 : item === 'tanks' ? 400 : item === 'air_defence' ? 40 : 8), r.turn)
  if (canBid(r.state, t)) tell(r.state, r.turn, `${b.name} Is Looking for ${ITEM[item].name.replace(/\b\w/g, (c) => c.toUpperCase())}`, `${b.name} wants to buy ${t.quantity} ${ITEM[item].name} for about ${usdText(t.usd)} and has invited offers. Your defence industry can bid until the end of next quarter: see the Armed forces page.`, [b.id, r.state.playerEntityId], { category: 'military', importance: 'medium' })
}
export const canBid = (state: WorldState, t: Tender): boolean => t.buyerId !== state.playerEntityId && !t.winnerId && !t.why && !t.bids[state.playerEntityId] && canSell(state, state.playerEntityId, t.item) && !cutOff(state, state.playerEntityId, t.buyerId)

// ----------------------------------------------------- nuclear deterrence
export interface Standoff { a: string; b: string; warheads: [number, number]; stability: number; risk: string; why: string[]; limit: number | null }
/** The balance between two nuclear powers, 0 (a hair trigger) to 100. */
export function standoff(state: WorldState, a: string, b: string): Standoff {
  const A = state.entities[a]
  const B = state.entities[b]
  const w: [number, number] = [forcesOf(A).warheads, forcesOf(B).warheads]
  const lim = state.sim?.order?.limits.find((l) => l.untilTurn > state.turn && ((l.aId === a && l.bId === b) || (l.aId === b && l.bId === a)))
  const parts: [number, string][] = [
    [Math.min(1, Math.min(w[0], w[1]) / 200) * 18, 'each could strike back after an attack'],
    [-heatBetween(state, a, b) * 0.35, 'a bitter rivalry'],
    [Math.max(-50, Math.min(50, (opinionOf(state, a, b) + opinionOf(state, b, a)) / 2)) * 0.25, 'the state of relations'],
    [-((A.military.alert ?? 0) + (B.military.alert ?? 0)) * 5, 'nuclear forces on raised alert'],
    [atWarTogether(state, a, b) ? -30 : 0, 'open war'],
    [lim ? 16 : 0, 'an arms control agreement'],
    [-(doctrineFor(A).riskTolerance + doctrineFor(B).riskTolerance - 0.9) * 16, 'how much risk the leaders accept'],
  ]
  const stability = Math.round(unit(64 + parts.reduce((s, [v]) => s + v, 0)))
  return { a, b, warheads: w, stability, risk: stability >= 70 ? 'Low' : stability >= 50 ? 'Moderate' : stability >= 30 ? 'High' : 'Extreme', why: parts.filter(([v]) => Math.abs(v) >= 4).sort((x, y) => Math.abs(y[0]) - Math.abs(x[0])).map(([v, t]) => `${v > 0 ? 'Safer' : 'Riskier'} because of ${t.replace('each could strike back after an attack', 'the certainty of retaliation').replace('how much risk the leaders accept', v > 0 ? 'cautious leaders' : 'leaders who take risks')}`), limit: lim?.cap ?? null }
}
export function standoffs(state: WorldState): Standoff[] {
  const armed = Object.values(state.entities).filter((e) => living(state, e.id) && forcesOf(e).warheads > 0).map((e) => e.id)
  const out: Standoff[] = []
  for (const a of armed) for (const b of armed) if (a < b && (heatBetween(state, a, b) > 15 || opinionOf(state, a, b) < -25)) out.push(standoff(state, a, b))
  return out.sort((x, y) => x.stability - y.stability)
}
function advanceNuclearBalance(r: Round): void {
  for (const l of r.order.limits) {
    if (l.untilTurn <= r.turn) continue
    for (const id of [l.aId, l.bId]) { const f = r.state.entities[id]?.military.forces; if (f && f.warheads > l.cap) f.warheads = Math.max(l.cap, Math.round(f.warheads - Math.max(1, (f.warheads - l.cap) * 0.02))) }
  }
  for (const l of r.order.limits.filter((x) => x.untilTurn <= r.turn && x.untilTurn > r.turn - 10)) report(r, `Nuclear Arms Agreement Between ${nameOf(r.state, l.aId)} and ${nameOf(r.state, l.bId)} Runs Out`, `The agreement that kept both arsenals at ${l.cap.toLocaleString('en-US')} warheads or fewer has ended without a successor.`, [l.aId, l.bId], { category: 'military', importance: 'major', historyCategory: 'military', causes: ['The agreed term is over'], consequences: ['Both are free to add warheads'] })
  const list = standoffs(r.state)
  const hot = new Set<string>()
  for (const s of list) for (const id of [s.a, s.b]) {
    const e = r.state.entities[id]
    if (s.stability < 34) hot.add(id)
    if (e.isPlayerControlled || s.stability >= 26 || (e.military.alert ?? 0) >= 2 || r.rng() > 0.05 + (atWarTogether(r.state, s.a, s.b) ? 0.1 : 0)) continue
    // An alert cannot be kept up for years, nor repeated every month.
    const b = r.state.sim!.nations[id].bonuses
    if (b.turn_alert != null && r.turn - b.turn_alert < 730 && !atWarTogether(r.state, s.a, s.b)) continue
    b.turn_alert = r.turn
    e.military.alert = (e.military.alert ?? 0) + 1
    const foe = id === s.a ? s.b : s.a
    heat(r, id, foe, 5)
    report(r, `${e.name} Raises the Alert Level of Its Nuclear Forces`, `${e.name} has put part of its nuclear forces on ${e.military.alert > 1 ? 'high' : 'raised'} alert as tension with ${nameOf(r.state, foe)} grows. Other governments are calling for calm.`, [id, foe], { category: 'military', importance: 'critical', historyCategory: 'crisis', causes: s.why.slice(0, 2).map((x) => x.slice(2)), consequences: ['A greater risk of miscalculation', 'Pressure for talks'] })
  }
  for (const e of r.alive) if (e.military.alert && !e.isPlayerControlled && r.rng() < (hot.has(e.id) ? 0.06 : 0.2)) e.military.alert -= 1
  // Rivals with large arsenals sometimes agree to limit them.
  if (r.turn % 120 >= 10) return
  for (const s of list) {
    if (s.limit || Math.min(...s.warheads) < 100 || s.a === r.state.playerEntityId || s.b === r.state.playerEntityId) continue
    if (r.rng() < clamp((s.stability - 35) / 160, 0, 0.2)) { const cap = limitArms(r.state, s.a, s.b, r.turn); report(r, `${nameOf(r.state, s.a)} and ${nameOf(r.state, s.b)} Agree to Limit Nuclear Arms`, `Both sides will keep no more than ${cap.toLocaleString('en-US')} warheads for ten years and let the other check.`, [s.a, s.b], { category: 'military', importance: 'critical', historyCategory: 'peace', causes: ['The cost and danger of an arms race'], consequences: ['Smaller arsenals', 'A calmer relationship'] }); break }
  }
}
export function limitArms(state: WorldState, a: string, b: string, turn: number): number {
  const top = Math.max(forcesOf(state.entities[a]).warheads, forcesOf(state.entities[b]).warheads)
  const cap = Math.max(10, Math.round((top * 0.75) / 10) * 10)
  const o = orderOf(state)
  o.limits = [...o.limits.filter((l) => !((l.aId === a && l.bId === b) || (l.aId === b && l.bId === a))), { aId: a, bId: b, cap, turn, untilTurn: turn + 1220 }]
  adjustOpinion(state, a, b, 8)
  return cap
}

/** A new threat, a lost war or simply time: doctrines are reviewed. */
function reviewDoctrine(r: Round): void {
  if (r.turn % 120 >= 10) return
  for (const e of r.alive) {
    if (e.isPlayerControlled || r.atWar.has(e.id) || r.rng() > 0.02) continue
    const d = doctrineFor(e)
    const top = rivalriesOf(r.state, e.id)[0]
    const foe = top ? r.state.entities[top.a === e.id ? top.b : top.a] : null
    const weaker = foe ? (r.strength.get(foe.id) ?? 0) > (r.strength.get(e.id) ?? 0) * 1.8 : false
    const eq = e.military.equipment
    const want: MilitaryDoctrine = forcesOf(e).warheads > 0 && weaker ? 'deterrence' : weaker && d.aggression < 0.45 ? 'defensive' : r.order.poles.some((p) => p.id === e.id) && eq.ships > 150 ? 'expeditionary' : d.aggression > 0.6 && eq.aircraft > 250 ? 'air' : e.military.doctrine ?? 'balanced'
    if (want === e.military.doctrine) continue
    setDoctrine(e, want)
    if (defenceBudgetUsd(e) > 8e9) report(r, `${e.name} Adopts a New Military Doctrine`, `${e.name} is reorganizing its forces: ${DOCTRINE[want].name.toLowerCase()}. ${DOCTRINE[want].text}`, [e.id, ...(foe ? [foe.id] : [])], { category: 'military', importance: 'medium', historyCategory: 'military', causes: [foe ? `The balance with ${foe.name}` : 'A review of its defences'], consequences: ['Years of retraining', 'New priorities for weapons'] })
  }
}

export function advanceForcesOrder(r: Round): void {
  advanceReadiness(r)
  advanceSuppliers(r)
  advanceTenders(r)
  advanceNuclearBalance(r)
  reviewDoctrine(r)
}
