import type { Good, NationSim, Strait, WorldEntity, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { adjustOpinion } from '../../modules/diplomacy'
import { ENERGY_GOODS, FOOD_GOODS, GOOD_INDEX, GOOD_INFO } from '../goods'
import { clamp, round } from '../ids'
import { changeProduction, importDependence, tradeBlocked } from '../markets'
import { changeConduct, remember } from '../relations'
import { composeBonuses } from '../budget'
import { STRAIT_KEEPERS } from './blocs'
import { listed, living, nameOf, op, orderOf, powerOf, report, tell, unit, type Round } from './base'

// ------------------------------------------------ straits and canals
export interface StraitDef {
  id: string
  name: string
  re: RegExp
  /** What passes, for the text. */
  carries: string
  /** Prices: points of inflation at full closure for the most exposed. */
  weight: number
  /** Exposure of a region (country region or subregion), 0-1. */
  exposed: Record<string, number>
  /** Producers whose exports of `goods` depend on it, and how much. */
  exporters: Record<string, number>
  goods: Good[]
  /** What can go wrong without anybody's intent, and its yearly chance. */
  accident: { chance: number; cause: string; blocked: number; months: number }
}
export const STRAITS: StraitDef[] = [
  { id: 'suez', name: 'the Suez Canal', re: /\bsuez\b/i, carries: 'about 12% of world trade, mostly between Asia and Europe', weight: 1.1, exposed: { Europe: 1, 'Southern Asia': 0.7, 'Eastern Asia': 0.6, 'Northern Africa': 0.8, 'Western Asia': 0.6, 'South-Eastern Asia': 0.5, 'Eastern Africa': 0.6 }, exporters: {}, goods: [], accident: { chance: 0.05, cause: 'a container ship ran aground across the canal', blocked: 70, months: 1 } },
  { id: 'hormuz', name: 'the Strait of Hormuz', re: /\bhormuz\b/i, carries: 'a fifth of the world\'s oil and liquefied gas', weight: 1.6, exposed: { 'Eastern Asia': 1, 'Southern Asia': 1, 'South-Eastern Asia': 0.7, Europe: 0.5, 'Western Asia': 0.6, 'Northern America': 0.2, Africa: 0.4 }, exporters: { KWT: 0.95, QAT: 0.95, BHR: 0.8, IRQ: 0.8, IRN: 0.85, ARE: 0.45, SAU: 0.45 }, goods: ['oil', 'gas'], accident: { chance: 0.03, cause: 'mines were found in the shipping lanes', blocked: 25, months: 2 } },
  { id: 'malacca', name: 'the Strait of Malacca', re: /\bmalacca\b/i, carries: 'a quarter of world trade and most of East Asia\'s oil', weight: 1.2, exposed: { 'Eastern Asia': 1, 'South-Eastern Asia': 1, 'Southern Asia': 0.6, Europe: 0.4, 'Western Asia': 0.3 }, exporters: {}, goods: [], accident: { chance: 0.04, cause: 'a wave of pirate attacks', blocked: 20, months: 3 } },
  { id: 'panama', name: 'the Panama Canal', re: /\bpanama\s+canal\b/i, carries: 'about 5% of world trade, mostly to and from the Americas', weight: 0.7, exposed: { Americas: 0.8, 'North America': 1, 'South America': 0.8, 'Central America': 1, Caribbean: 0.8, 'Eastern Asia': 0.35 }, exporters: {}, goods: [], accident: { chance: 0.09, cause: 'a drought lowered the lakes that feed the canal', blocked: 40, months: 5 } },
  { id: 'bab', name: 'the Bab el-Mandeb', re: /\bbab\s*[- ]?\s*(?:el|al)\b|\bred\s+sea\b/i, carries: 'the ships bound for the Suez Canal', weight: 0.9, exposed: { Europe: 0.9, 'Eastern Africa': 0.8, 'Southern Asia': 0.6, 'Eastern Asia': 0.5, 'Western Asia': 0.5, 'Northern Africa': 0.7 }, exporters: {}, goods: [], accident: { chance: 0.12, cause: 'armed groups on the coast fired on merchant ships', blocked: 45, months: 5 } },
  { id: 'bosporus', name: 'the Turkish Straits', re: /\bbosph?orus\b|\bdardanelles\b|\bturkish\s+straits?\b/i, carries: 'grain and oil from the Black Sea', weight: 0.7, exposed: { 'Eastern Europe': 1, 'Northern Africa': 0.8, 'Southeast Europe': 0.8, 'Western Asia': 0.6, 'Southern Europe': 0.4 }, exporters: { RUS: 0.3, UKR: 0.6, ROU: 0.4, BGR: 0.4, KAZ: 0.4 }, goods: ['grain', 'oil'], accident: { chance: 0.03, cause: 'two tankers collided', blocked: 50, months: 1 } },
  { id: 'gibraltar', name: 'the Strait of Gibraltar', re: /\bgibraltar\b/i, carries: 'all traffic between the Atlantic and the Mediterranean', weight: 0.8, exposed: { Europe: 0.8, 'Southern Europe': 1, 'Northern Africa': 1, 'Northern America': 0.3 }, exporters: {}, goods: [], accident: { chance: 0.01, cause: 'a collision between tankers', blocked: 30, months: 1 } },
  { id: 'taiwan', name: 'the Taiwan Strait', re: /\btaiwan\s+strait\b/i, carries: 'much of East Asia\'s trade and most advanced computer chips', weight: 1.4, exposed: { 'Eastern Asia': 1, 'South-Eastern Asia': 0.7, 'Northern America': 0.6, Europe: 0.5, 'Southern Asia': 0.4 }, exporters: { TWN: 0.8, CHN: 0.1 }, goods: ['semiconductors', 'high_tech'], accident: { chance: 0.01, cause: 'large military exercises closed the sea lanes', blocked: 25, months: 1 } },
  { id: 'danish', name: 'the Danish Straits', re: /\bdanish\s+straits?\b|\boresund\b|\bbaltic\s+sea\b/i, carries: 'the trade of the Baltic, including Russian oil', weight: 0.5, exposed: { 'Northern Europe': 1, 'Eastern Europe': 0.7, 'Central Europe': 0.6 }, exporters: { RUS: 0.35 }, goods: ['oil'], accident: { chance: 0.01, cause: 'an old tanker leaked oil in the narrows', blocked: 25, months: 1 } },
]
export const STRAIT = Object.fromEntries(STRAITS.map((s) => [s.id, s])) as Record<string, StraitDef>
export const straitIn = (t: string): StraitDef | null => STRAITS.find((s) => s.re.test(t)) ?? null
export const keepersOf = (id: string): string[] => STRAIT_KEEPERS[id] ?? []
const place = (e: WorldEntity): [string, string] => { const g = e as { region?: string; subregion?: string }; return [g.region ?? '', g.subregion ?? ''] }
export function exposure(s: StraitDef, e: WorldEntity): number {
  const [reg, sub] = place(e)
  return Math.max(s.exposed[sub] ?? 0, s.exposed[reg] ?? 0, s.exporters[e.id] ?? 0)
}
/** Traffic held up now, after what the escorts achieve. */
export function blockedNow(state: WorldState, id: string): number {
  const x = state.sim?.order?.straits[id]
  if (!x || x.untilTurn <= state.turn) return 0
  return Math.round(x.blocked * (1 - Math.min(0.6, x.escorts.reduce((a, c) => a + Math.min(0.3, (state.entities[c]?.military.equipment.ships ?? 0) / 700), 0))))
}

export function blockStrait(state: WorldState, id: string, blocked: number, cause: string, byId: string | null, untilTurn: number): void {
  const o = orderOf(state)
  const now = o.straits[id]
  o.straits[id] = { blocked: Math.max(blocked, now && now.untilTurn > state.turn ? now.blocked : 0), cause, byId, untilTurn, escorts: now?.escorts ?? [] }
  applyStraits(state)
}
export function openStrait(state: WorldState, id: string): void {
  delete orderOf(state).straits[id]
  applyStraits(state)
}

/** Detours, delays and dearer freight, for every country by how much of its
 *  trade goes that way; exporters behind the strait sell less. */
export function applyStraits(state: WorldState): void {
  const sim = state.sim!
  const active = STRAITS.map((s) => ({ s, x: sim.order?.straits[s.id], b: blockedNow(state, s.id) / 100 })).filter((z): z is { s: StraitDef; x: Strait; b: number } => !!z.x && z.b > 0)
  sim.disruptions = sim.disruptions.filter((d) => !d.id.startsWith('STRAIT-'))
  for (const { s, x, b } of active) if (s.goods.length) for (const [ex, share] of Object.entries(s.exporters)) if (state.entities[ex]) sim.disruptions.push({ id: `STRAIT-${s.id}-${ex}`, goods: s.goods, severity: round(Math.min(0.9, share * b), 3), sourceId: ex, cause: `${s.name[0].toUpperCase()}${s.name.slice(1)} blocked: ${x.cause}`, untilTurn: x.untilTurn })
  for (const [id, n] of Object.entries(sim.nations)) {
    const e = state.entities[id]
    let infl = 0
    for (const { s, b } of active) infl += exposure(s, e) * b * s.weight
    const open = clamp(0.5 + (n.trade.importsUsd / Math.max(1, e.economy.gdpUsd)) * 1.5, 0.5, 1.4)
    if (infl > 0 || n.bonuses.routeInflation) { n.bonuses.routeInflation = round(infl * open, 3); n.bonuses.routeGrowth = round(-infl * open * 0.55, 3); composeBonuses(n) }
  }
}

/** The countries a closure hurts most. */
export const worstHit = (state: WorldState, s: StraitDef): WorldEntity[] => Object.values(state.entities).filter((e) => living(state, e.id)).map((e) => ({ e, v: exposure(s, e) * Math.sqrt(state.sim!.nations[e.id]?.trade.importsUsd ?? 0) })).sort((a, b) => b.v - a.v).slice(0, 8).map((x) => x.e)

/** A government closes a strait it controls. */
export function closeStrait(state: WorldState, s: StraitDef, by: string, turn: number): string {
  blockStrait(state, s.id, 80, `closed by ${nameOf(state, by)}`, by, turn + 60)
  const hurt = worstHit(state, s).filter((e) => e.id !== by)
  for (const e of hurt) { adjustOpinion(state, e.id, by, -12); remember(state, e.id, by, 'threat', -14, `Closed ${s.name} to our shipping`, turn) }
  changeConduct(state, by, { aggression: 14, prestige: -4 })
  tell(state, turn, `${nameOf(state, by)} Closes ${s.name.replace(/^the /, 'the ')}`, `${nameOf(state, by)} has closed ${s.name}, which carries ${s.carries}. Ships are turning back or taking long detours, and prices are rising. ${listed(hurt.slice(0, 3).map((e) => e.name))} are hit hardest and demand that it be reopened at once.`, [by, ...hurt.slice(0, 3).map((e) => e.id)], { category: 'economy', importance: 'critical', historyCategory: 'crisis', causes: [`A decision by the government of ${nameOf(state, by)}`], consequences: ['Dearer freight and energy', 'Anger among trading nations'] })
  return listed(hurt.slice(0, 4).map((e) => e.name))
}

function advanceStraits(r: Round): void {
  const { state, turn, order } = r
  for (const s of STRAITS) {
    const x = order.straits[s.id]
    const keepers = keepersOf(s.id).filter((k) => living(state, k))
    if (x) {
      if (x.untilTurn <= turn) {
        const by = x.byId && living(state, x.byId) ? x.byId : null
        const stay = by && !state.entities[by].isPlayerControlled && r.atWar.has(by)
        if (stay) x.untilTurn = turn + 40
        else { delete order.straits[s.id]; report(r, `Ships Pass Through ${s.name.replace(/^the /, 'the ')} Again`, `Traffic through ${s.name} is back to normal.`, [...keepers.slice(0, 2)], { category: 'economy', importance: 'medium', historyCategory: 'trade', causes: [x.cause], consequences: ['Freight rates fall'] }) }
        continue
      }
      // Sea powers whose trade suffers send escorts.
      if (x.escorts.length < 3 && r.rng() < 0.35) {
        const navy = r.alive.filter((e) => !e.isPlayerControlled && !x.escorts.includes(e.id) && e.id !== x.byId && !keepers.includes(e.id) && e.military.equipment.ships >= 60 && !doctrineFor(e).neutral && exposure(s, e) > 0.15 && (!x.byId || op(r, e.id, x.byId) < 25)).sort((a, b) => b.military.equipment.ships * exposure(s, b) - a.military.equipment.ships * exposure(s, a))[0]
        if (navy) { x.escorts.push(navy.id); report(r, `${navy.name} Escorts Ships Through ${s.name.replace(/^the /, 'the ')}`, `Warships of ${navy.name} are accompanying merchant ships through ${s.name}, where ${x.cause}. More traffic gets through.`, [navy.id, ...keepers.slice(0, 1)], { category: 'military', importance: 'medium', historyCategory: 'military', causes: [x.cause], consequences: ['Fewer delays'] }) }
      }
      continue
    }
    // War on its shores.
    const war = Object.values(state.wars).find((w) => w.active && !w.isCivilWar && keepers.some((k) => w.attackerIds.includes(k) || w.defenderIds.includes(k)))
    if (war) {
      const k = keepers.find((id) => war.attackerIds.includes(id) || war.defenderIds.includes(id))!
      const foes = war.attackerIds.includes(k) ? war.defenderIds : war.attackerIds
      const strong = foes.some((f) => (r.strength.get(f) ?? 0) > (r.strength.get(k) ?? 0) * 1.5)
      if (!state.entities[k].isPlayerControlled && strong && doctrineFor(state.entities[k]).aggression > 0.45 && r.rng() < 0.08) { closeStrait(state, s, k, turn); continue }
      if (r.rng() < 0.12) { blockStrait(state, s.id, 35, `the war involving ${nameOf(state, k)} makes the passage unsafe`, null, turn + 60); report(r, `War Threatens Shipping in ${s.name.replace(/^the /, 'the ')}`, `Insurers have raised their rates and some shipping lines avoid ${s.name}, which carries ${s.carries}, because of the war involving ${nameOf(state, k)}.`, [k], { category: 'economy', importance: 'major', historyCategory: 'trade', causes: [`War involving ${nameOf(state, k)}`], consequences: ['Dearer freight and energy'] }); continue }
    }
    const shaky = keepers.some((k) => state.entities[k].government.stability < 30) ? 1 : 0.5
    const p = (s.accident.chance / 12) * (s.id === 'bab' || s.id === 'malacca' ? shaky : 1)
    if (r.rng() >= p) continue
    blockStrait(state, s.id, s.accident.blocked, s.accident.cause, null, turn + s.accident.months * 10)
    const hurt = worstHit(state, s)
    report(r, `Shipping Held Up in ${s.name.replace(/^the /, 'the ')}`, `Traffic through ${s.name}, which carries ${s.carries}, is down by about ${s.accident.blocked}%: ${s.accident.cause}. ${listed(hurt.slice(0, 3).map((e) => e.name))} feel it most.`, [...keepers.slice(0, 1), ...hurt.slice(0, 2).map((e) => e.id)], { category: 'economy', importance: 'major', historyCategory: 'trade', causes: [s.accident.cause[0].toUpperCase() + s.accident.cause.slice(1)], consequences: ['Longer routes and dearer freight', 'Pressure on prices'] })
  }
  applyStraits(state)
}

// --------------------------------------------------------- supply chains
export const CHAINS: Record<string, { name: string; goods: Good[]; re: RegExp }> = {
  chips: { name: 'Semiconductors', goods: ['semiconductors'], re: /\b(?:semiconductors?|(?:computer |micro)?chips?)\b/i },
  food: { name: 'Food', goods: FOOD_GOODS, re: /\b(?:food|grain|wheat)\b/i },
  energy: { name: 'Energy', goods: ENERGY_GOODS, re: /\b(?:energy|oil|gas|coal|fuel)\b/i },
  medicines: { name: 'Medicines', goods: ['pharmaceuticals'], re: /\b(?:medicines?|drugs|pharmaceuticals?|vaccines?)\b/i },
  materials: { name: 'Industrial materials', goods: ['steel', 'aluminum', 'copper', 'iron_ore', 'lithium', 'rare_earths'], re: /\b(?:rare earths?|lithium|copper|steel|alumini?um|minerals|materials|metals)\b/i },
  machines: { name: 'Machines and electronics', goods: ['machinery', 'high_tech', 'vehicles'], re: /\b(?:machine(?:s|ry)|electronics|vehicles)\b/i },
}
/** What a country sells abroad beyond what it buys. Fuels and foods stand in
 *  for one another, so there only the balance over all of them counts. */
function netOut(x: NationSim, goods: Good[], together: boolean): number {
  const each = goods.map((g) => x.trade.exports[GOOD_INDEX[g]] - x.trade.imports[GOOD_INDEX[g]])
  return together ? Math.max(0, each.reduce((a, v) => a + v, 0)) : each.reduce((a, v) => a + Math.max(0, v), 0)
}
export interface ChainRisk { id: string; name: string; dependence: number; suppliers: { id: string; share: number; cut: boolean; doubt: boolean }[]; short: number; risk: number; word: string }
/** How exposed a country is to losing foreign supplies of each kind. */
export function supplyRisks(state: WorldState, id: string): ChainRisk[] {
  const n = state.sim?.nations[id]
  if (!n) return []
  return Object.entries(CHAINS).map(([key, c]) => {
    const dependence = importDependence(n, c.goods)
    const sellers = Object.entries(state.sim!.nations).filter(([o]) => o !== id && living(state, o)).map(([o, x]) => ({ id: o, v: netOut(x, c.goods, key === 'energy' || key === 'food') * (n.trade.importPartners.includes(o) ? 3 : 1) })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v).slice(0, 4)
    const sum = sellers.reduce((a, x) => a + x.v, 0)
    const suppliers = sellers.map((s) => ({ id: s.id, share: Math.round((s.v / Math.max(0.001, sum)) * 100), cut: tradeBlocked(state, s.id, id), doubt: (state.entities[id].relations.find((x) => x.otherEntityId === s.id)?.opinion ?? 0) < -20 }))
    const cons = c.goods.reduce((a, g) => a + n.trade.cons[GOOD_INDEX[g]], 0)
    const short = cons > 0 ? clamp(c.goods.reduce((a, g) => a + n.trade.shortage[GOOD_INDEX[g]], 0) / cons, 0, 1) : 0
    const conc = suppliers.reduce((a, s) => a + (s.share / 100) ** 2, 0)
    const bad = suppliers.reduce((a, s) => a + (s.cut ? s.share : s.doubt ? s.share * 0.5 : 0), 0) / 100
    const risk = Math.round(unit(dependence * 100 * (0.35 + conc * 0.5 + bad * 0.5) + short * 120))
    return { id: key, name: c.name, dependence: Math.round(dependence * 100), suppliers, short: Math.round(short * 100), risk, word: risk >= 55 ? 'High' : risk >= 28 ? 'Moderate' : 'Low' }
  })
}
/** Factories, mines and stores at home, and more suppliers abroad. */
export function secureSupply(state: WorldState, id: string, chain: string, turn: number): { usd: number; gain: number } {
  const e = state.entities[id]
  const n = state.sim!.nations[id]
  const c = CHAINS[chain]
  const usd = Math.round(e.economy.gdpUsd * 0.003)
  e.economy.treasuryUsd -= usd
  for (const g of c.goods) {
    const i = GOOD_INDEX[g]
    const need = Math.max(0, n.trade.cons[i] - n.trade.prod[i])
    const add = Math.min(need * 0.3, (usd / 1e9) * (0.6 / c.goods.length) * (0.7 + e.military.techLevel / 200))
    if (n.trade.prod[i] > 0.001) changeProduction(state, id, g, clamp(1 + add / n.trade.prod[i], 1, 2.5))
    else n.trade.prod[i] = round(add, 3)
    n.trade.reserves[i] = round(n.trade.reserves[i] + n.trade.cons[i] * 0.08, 3)
  }
  n.bonuses[`turn_secure_${chain}`] = turn
  return { usd, gain: c.goods.length }
}
function aiSecure(r: Round): void {
  if (r.turn % 30 >= 10) return
  const list = r.alive.filter((e) => !e.isPlayerControlled && e.economy.gdpUsd > 3e11 && e.economy.debtToGdpPct < 120 && e.economy.treasuryUsd > e.economy.gdpUsd * 0.012)
  const e = list[Math.floor(r.rng() * list.length)]
  if (!e || r.rng() > 0.5) return
  const n = r.state.sim!.nations[e.id]
  const worst = supplyRisks(r.state, e.id).filter((x) => x.risk >= 40 && !(r.turn - (n.bonuses[`turn_secure_${x.id}`] ?? -9999) < 730)).sort((a, b) => b.risk - a.risk)[0]
  if (!worst) return
  secureSupply(r.state, e.id, worst.id, r.turn)
  report(r, `${e.name} Moves to Secure Its Supply of ${worst.name}`, `${e.name} imports ${worst.dependence}% of what it needs${worst.suppliers[0] ? `, much of it from ${nameOf(r.state, worst.suppliers[0].id)}` : ''}. The government is paying for new production at home and larger stores.`, [e.id, ...worst.suppliers.slice(0, 1).map((s) => s.id)], { category: 'economy', importance: 'minor', historyCategory: 'trade', causes: [`Dependence on imports of ${worst.name.toLowerCase()}`], consequences: ['Less exposed to foreign shocks'] })
}

// ------------------------------------------------------------- industry
export interface Industry { capacity: number; rank: number; skills: number; technology: number; energy: number; weak: string[]; strong: string[] }
const MADE: Good[] = ['steel', 'aluminum', 'semiconductors', 'pharmaceuticals', 'vehicles', 'machinery', 'consumer_goods', 'high_tech']
const outputOf = (n: NationSim): number => MADE.reduce((a, g) => a + n.trade.prod[GOOD_INDEX[g]], 0)
export function industryOf(state: WorldState, id: string): Industry | null {
  const n = state.sim?.nations[id]
  const e = state.entities[id]
  if (!n || !e) return null
  const all = Object.entries(state.sim!.nations).filter(([o]) => living(state, o)).map(([o, x]) => ({ o, v: outputOf(x) })).sort((a, b) => b.v - a.v)
  const mine = outputOf(n)
  const skills = Math.round(unit((n.society?.education0 ?? 50) * 0.75 + (powerOf(state, id)?.talent.index ?? 100) * 0.2))
  const fuel = Math.round(unit(100 - importDependence(n, ENERGY_GOODS) * 55 - (n.trade.shortage[GOOD_INDEX.electricity] / Math.max(0.01, n.trade.cons[GOOD_INDEX.electricity])) * 200))
  const tech = Math.round(unit(e.military.techLevel * 0.4 + Math.min(60, n.tech.done.length * 2.5)))
  const bal = MADE.map((g) => ({ g, v: (n.trade.prod[GOOD_INDEX[g]] - n.trade.cons[GOOD_INDEX[g]]) / Math.max(0.01, n.trade.cons[GOOD_INDEX[g]]) }))
  const weak = [...(skills < 45 ? ['too few skilled workers'] : []), ...(fuel < 50 ? ['depends on foreign energy'] : []), ...(tech < 35 ? ['old technology'] : []), ...((n.bonuses.laborGrowth ?? 0) < -0.2 ? ['not enough workers'] : []), ...bal.filter((x) => x.v < -0.5).sort((a, b) => a.v - b.v).slice(0, 3).map((x) => `makes little ${GOOD_INFO[x.g].label.toLowerCase()}`)]
  const strong = bal.filter((x) => x.v > 0.15).sort((a, b) => b.v - a.v).slice(0, 3).map((x) => GOOD_INFO[x.g].label.toLowerCase())
  return { capacity: Math.round(unit(38 + Math.log10(Math.max(0.05, mine)) * 17)), rank: all.findIndex((x) => x.o === id) + 1, skills, technology: tech, energy: fuel, weak, strong }
}

// --------------------------------------------------------------- talent
/** Yearly balance of skilled people, per 1,000 inhabitants. */
export function talentParts(state: WorldState, e: WorldEntity, worldPc: number): [number, string][] {
  const n = state.sim!.nations[e.id]
  const l = Math.log10(Math.max(300, e.economy.gdpPerCapitaUsd) / worldPc)
  const out: [number, string][] = [
    [clamp(l * 0.9, -0.8, 0.9), l > 0 ? 'good salaries' : 'low salaries'],
    [clamp((e.government.stability - 55) * 0.008, -0.4, 0.25), e.government.stability >= 55 ? 'stability' : 'an unstable country'],
    [clamp((n.tech.budgetPctGdp - 1.2) * 0.12, -0.12, 0.25), n.tech.budgetPctGdp >= 1.2 ? 'research and universities' : 'little research'],
    [clamp((6.5 - e.economy.unemploymentRatePct) * 0.03, -0.3, 0.1), e.economy.unemploymentRatePct > 6.5 ? 'few jobs' : 'plenty of jobs'],
    [clamp(((n.society?.immigrationPolicy ?? 50) - 45) * 0.005, -0.15, 0.2), (n.society?.immigrationPolicy ?? 50) > 45 ? 'open doors' : 'closed doors'],
    [e.government.type === 'democracy' ? 0.05 : -0.12, e.government.type === 'democracy' ? 'freedom' : 'little freedom'],
    [n.power?.talent.programme ? 0.35 : 0, 'the talent programme'],
  ]
  return out.filter(([v]) => Math.abs(v) >= 0.02)
}
function advanceTalent(r: Round): void {
  const people = r.alive.reduce((a, e) => a + e.population.total, 0)
  const worldPc = r.alive.reduce((a, e) => a + e.economy.gdpUsd, 0) / Math.max(1, people) * 1.2
  for (const e of r.alive) {
    const n = r.state.sim!.nations[e.id]
    const t = n?.power?.talent
    if (!t) continue
    const net = clamp(talentParts(r.state, e, worldPc).reduce((a, [v]) => a + v, 0) - (r.atWar.has(e.id) ? 0.4 : 0), -2, 1.6)
    t.net = round(net, 2)
    // Each year's flow adds to the stock; schools slowly make up for losses.
    t.index = round(clamp(t.index + net * 0.1 + (100 - t.index) * 0.006, 55, 150), 2)
    n.bonuses.talentGrowth = round(clamp((t.index - 100) * 0.008, -0.25, 0.25), 3)
    if (!e.isPlayerControlled && r.turn % 120 < 10) t.programme = net < -0.35 && e.economy.gdpUsd > 1e11 && e.economy.debtToGdpPct < 100
  }
}

export function advanceSupply(r: Round): void {
  advanceStraits(r)
  aiSecure(r)
  advanceTalent(r)
}
