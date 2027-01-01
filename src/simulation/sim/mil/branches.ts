import type { AirType, LandBranch, ShipType, WorldEntity } from '@/domain/schemas'
import { defenceBudgetUsd, forcesOf } from '../../modules/military'
import { clamp } from '../ids'

/**
 * The branches of every country's forces. The totals (soldiers, tanks,
 * aircraft, ships) stay where they always were, in `entity.military`; what
 * is kept here is only what they consist of, as weights. So losses, wear
 * and deliveries are counted once, and each branch follows.
 *
 * Carriers, submarines, destroyers and frigates of the larger navies and
 * the bomber fleets are real figures (rounded, public sources, 2024-25).
 * The rest is a typical mix for a force of that size and wealth.
 */
export const LAND: Record<LandBranch, { name: string; one: string; usd: number }> = {
  infantry: { name: 'Infantry', one: 'Infantry', usd: 30e3 },
  mechanized: { name: 'Mechanized infantry', one: 'Mechanized', usd: 110e3 },
  armoured: { name: 'Armoured divisions', one: 'Armoured', usd: 160e3 },
  artillery: { name: 'Artillery', one: 'Artillery', usd: 90e3 },
  air_defence: { name: 'Air defence', one: 'Air Defence', usd: 140e3 },
  engineers: { name: 'Engineering units', one: 'Engineer', usd: 50e3 },
  special: { name: 'Special forces', one: 'Special Forces', usd: 250e3 },
}
export const AIR: Record<AirType, { name: string; one: string }> = {
  fighter: { name: 'Fighters', one: 'Fighter' }, multirole: { name: 'Multirole aircraft', one: 'Combat' }, bomber: { name: 'Bombers', one: 'Bomber' },
  transport: { name: 'Transport aircraft', one: 'Airlift' }, awacs: { name: 'Early-warning aircraft', one: 'Early Warning' }, recon: { name: 'Reconnaissance aircraft', one: 'Reconnaissance' },
}
export const SEA_TYPE: Record<ShipType, { name: string }> = {
  carrier: { name: 'Aircraft carriers' }, destroyer: { name: 'Destroyers' }, frigate: { name: 'Frigates' }, corvette: { name: 'Corvettes and patrol craft' },
  submarine: { name: 'Submarines' }, amphibious: { name: 'Amphibious assault ships' }, support: { name: 'Support vessels' },
}
export const LAND_KEYS = Object.keys(LAND) as LandBranch[]
export const AIR_KEYS = Object.keys(AIR) as AirType[]
export const SEA_KEYS = Object.keys(SEA_TYPE) as ShipType[]

/** [carriers, destroyers, frigates, submarines, amphibious ships] */
const NAVIES: Record<string, [number, number, number, number, number]> = {
  USA: [11, 75, 0, 70, 31], CHN: [3, 50, 47, 61, 12], RUS: [1, 10, 12, 63, 18], JPN: [0, 36, 10, 24, 3], KOR: [0, 13, 17, 21, 6], IND: [2, 13, 14, 18, 5], GBR: [2, 6, 8, 9, 2],
  FRA: [1, 4, 17, 9, 3], ITA: [1, 4, 13, 8, 3], ESP: [0, 0, 11, 2, 3], TUR: [0, 0, 17, 13, 6], TWN: [0, 4, 22, 4, 9], PRK: [0, 0, 2, 70, 10], IRN: [0, 0, 7, 19, 12], DEU: [0, 0, 11, 6, 0], GRC: [0, 0, 13, 10, 9],
  AUS: [0, 3, 7, 6, 3], CAN: [0, 0, 12, 4, 0], BRA: [0, 0, 7, 6, 3], EGY: [0, 0, 13, 8, 2], PAK: [0, 0, 11, 8, 0], IDN: [0, 0, 7, 4, 24], NLD: [0, 0, 6, 3, 2], NOR: [0, 0, 4, 6, 0], SWE: [0, 0, 0, 4, 0],
  VNM: [0, 0, 4, 6, 7], DZA: [0, 0, 8, 6, 3], ISR: [0, 0, 0, 5, 2], SGP: [0, 0, 6, 5, 4], THA: [1, 0, 7, 0, 3], CHL: [0, 0, 8, 4, 2], PER: [0, 0, 6, 6, 3], ZAF: [0, 0, 4, 3, 0], MYS: [0, 0, 2, 2, 0], POL: [0, 0, 2, 1, 5], PRT: [0, 0, 5, 2, 0], DNK: [0, 0, 5, 0, 0],
}
const BOMBERS: Record<string, number> = { USA: 140, RUS: 125, CHN: 210 }

type Mix = { land: Record<string, number>; air: Record<string, number>; sea: Record<string, number> }
/** What a force of this size and wealth usually consists of. */
export function usualMix(e: WorldEntity): Mix {
  const m = e.military
  const eq = m.equipment
  const training = forcesOf(e).training
  const rich = clamp(training / 60, 0.4, 1.5)
  const soldiers = Math.max(1000, m.personnelActive * 0.7)
  const armoured = clamp((eq.tanks * 30) / soldiers, 0.01, 0.2)
  const artillery = clamp((eq.artillery * 20) / soldiers, 0.02, 0.16)
  const mechanized = clamp(0.14 * rich + armoured * 0.6, 0.04, 0.34)
  const land = { armoured, artillery, mechanized, air_defence: 0.05 * rich, engineers: 0.07, special: 0.03 * rich, infantry: 0 }
  land.infantry = Math.max(0.12, 1 - Object.values(land).reduce((a, x) => a + x, 0))

  const bomber = BOMBERS[e.id] ? Math.min(0.2, BOMBERS[e.id] / Math.max(1, eq.aircraft)) : 0
  const big = eq.aircraft >= 60
  const air = { bomber, fighter: 0.26, transport: 0.14, awacs: big ? 0.015 * rich : 0, recon: big ? 0.05 : 0.03, multirole: 0 }
  air.multirole = 1 - Object.values(air).reduce((a, x) => a + x, 0)

  const known = NAVIES[e.id]
  const T = Math.max(1, eq.ships)
  const sea = known
    ? { carrier: known[0], destroyer: known[1], frigate: known[2], submarine: known[3], amphibious: known[4], corvette: 0, support: 0 }
    : { carrier: 0, destroyer: 0, frigate: T > 30 ? T * 0.06 : 0, submarine: 0, amphibious: T > 15 ? T * 0.05 : 0, corvette: 0, support: 0 }
  const rest = Math.max(T * 0.1, T - Object.values(sea).reduce((a, x) => a + x, 0))
  sea.corvette = rest * 0.72
  sea.support = rest * 0.28
  return { land, air, sea }
}
export const mixOf = (e: WorldEntity): Mix => e.military.mix ?? usualMix(e)

/** Whole numbers that add up to the total, in proportion to the weights. */
export function spread<K extends string>(total: number, w: Record<string, number>, keys: K[]): Record<K, number> {
  const sum = keys.reduce((a, k) => a + (w[k] ?? 0), 0) || 1
  const exact = keys.map((k) => ({ k, v: (Math.max(0, total) * (w[k] ?? 0)) / sum }))
  const out = Object.fromEntries(exact.map((x) => [x.k, Math.floor(x.v + 1e-9)])) as Record<K, number>
  let left = Math.round(Math.max(0, total)) - exact.reduce((a, x) => a + out[x.k], 0)
  for (const x of [...exact].sort((a, b) => (b.v % 1) - (a.v % 1))) if (left > 0 && x.v > 0) { out[x.k] += 1; left -= 1 }
  return out
}
/** Soldiers of the army itself; the others serve in the air force and navy. */
export function landPeople(e: WorldEntity): number {
  const a = e.military.personnelActive
  const away = Math.min(a * 0.25, e.military.equipment.aircraft * 90) + Math.min(a * 0.25, e.military.equipment.ships * 150)
  return Math.round(a - away)
}
export const airCounts = (e: WorldEntity): Record<AirType, number> => spread(e.military.equipment.aircraft, mixOf(e).air, AIR_KEYS)
export const shipCounts = (e: WorldEntity): Record<ShipType, number> => spread(e.military.equipment.ships, mixOf(e).sea, SEA_KEYS)
export const landCounts = (e: WorldEntity): Record<LandBranch, number> => spread(landPeople(e), mixOf(e).land, LAND_KEYS)

/** New aircraft or ships of one kind: the total and the mix change together. */
export function addUnits(e: WorldEntity, arm: 'air' | 'sea', type: AirType | ShipType, n: number): void {
  const mix = (e.military.mix ??= usualMix(e))
  const unit = arm === 'air' ? 'aircraft' : 'ships'
  const total = e.military.equipment[unit]
  const w = mix[arm]
  const sum = Object.values(w).reduce((a, x) => a + x, 0) || 1
  for (const k of Object.keys(w)) w[k] = (w[k] / sum) * total
  w[type] = (w[type] ?? 0) + n
  e.military.equipment[unit] = total + n
}
/** Soldiers retrained from the infantry into another branch. */
export function retrain(e: WorldEntity, to: LandBranch, people: number): number {
  const mix = (e.military.mix ??= usualMix(e))
  const now = landCounts(e)
  const n = Math.min(people, Math.floor(now.infantry * 0.5))
  const w = mix.land
  for (const k of LAND_KEYS) w[k] = now[k]
  w.infantry -= n
  w[to] += n
  return n
}

export interface BranchRow { id: string; arm: 'land' | 'air' | 'sea'; name: string; people: number | null; units: number | null; equipment: string; ready: number; maintenance: number; training: number; budgetUsd: number }
/** Every branch with its people, equipment, state and share of the budget. */
export function branchTable(e: WorldEntity): BranchRow[] {
  const f = forcesOf(e)
  const q = e.military.equipment
  const r = e.military.ready ?? { equipment: 70, maintenance: 70, staffing: 80, fuel: 85, spares: 80, overall: 70 }
  const land = landCounts(e)
  const air = airCounts(e)
  const sea = shipCounts(e)
  const n = (v: number) => Math.round(v).toLocaleString('en-US')
  const avg = (...l: number[]) => clamp(l.reduce((a, x) => a + x, 0) / l.length, 0, 100)
  const gear: Record<LandBranch, string> = {
    infantry: `${n(f.apc * 0.6)} armoured carriers`, mechanized: `${n(f.ifv)} fighting vehicles, ${n(f.apc * 0.4)} carriers`, armoured: `${n(q.tanks)} tanks`, artillery: `${n(q.artillery)} guns, ${n(f.rocketArtillery)} rocket launchers`,
    air_defence: `${n(f.airDefence)} air defence systems`, engineers: 'bridges, mine clearing, earthworks', special: 'light weapons, helicopters on call',
  }
  const ready: Record<LandBranch, number> = {
    infantry: avg(r.staffing, r.overall, f.munitions), mechanized: avg(r.equipment, r.fuel, r.spares), armoured: avg(r.equipment, r.fuel, r.spares, r.maintenance), artillery: avg(r.equipment, f.munitions, f.munitions),
    air_defence: avg(r.equipment, r.spares, f.munitions), engineers: avg(r.staffing, r.equipment), special: avg(r.overall, 90, f.training),
  }
  // What each costs to run, as shares of the whole budget.
  const AIR_COST: Record<AirType, number> = { fighter: 7, multirole: 6, bomber: 22, transport: 4, awacs: 20, recon: 5 }
  const SEA_COST: Record<ShipType, number> = { carrier: 900, destroyer: 130, frigate: 70, corvette: 12, submarine: 120, amphibious: 110, support: 15 }
  const weight = (arm: 'land' | 'air' | 'sea' | 'heli', k: string): number => (arm === 'land' ? land[k as LandBranch] * LAND[k as LandBranch].usd : arm === 'air' ? air[k as AirType] * AIR_COST[k as AirType] * 1e6 : arm === 'heli' ? f.helicopters * 2.5e6 : sea[k as ShipType] * SEA_COST[k as ShipType] * 1e6)
  const all = LAND_KEYS.reduce((a, k) => a + weight('land', k), 0) + AIR_KEYS.reduce((a, k) => a + weight('air', k), 0) + SEA_KEYS.reduce((a, k) => a + weight('sea', k), 0) + weight('heli', '') || 1
  const usd = defenceBudgetUsd(e)
  const special = (k: LandBranch) => clamp(f.training + (k === 'special' ? 18 : k === 'infantry' ? -3 : 2), 0, 100)
  return [
    ...LAND_KEYS.map((k): BranchRow => ({ id: k, arm: 'land', name: LAND[k].name, people: land[k], units: null, equipment: gear[k], ready: ready[k], maintenance: k === 'infantry' || k === 'special' ? avg(r.maintenance, 90) : r.maintenance, training: special(k), budgetUsd: (usd * weight('land', k)) / all })),
    ...AIR_KEYS.map((k): BranchRow => ({ id: k, arm: 'air', name: AIR[k].name, people: null, units: air[k], equipment: `${n(air[k])} aircraft`, ready: avg(r.equipment, r.fuel, r.spares), maintenance: clamp(r.maintenance - (k === 'bomber' || k === 'awacs' ? 6 : 0), 0, 100), training: f.training, budgetUsd: (usd * weight('air', k)) / all })),
    { id: 'helicopter', arm: 'air', name: 'Helicopters', people: null, units: f.helicopters, equipment: `${n(f.helicopters)} helicopters`, ready: avg(r.equipment, r.fuel, r.spares), maintenance: r.maintenance, training: f.training, budgetUsd: (usd * weight('heli', '')) / all },
    ...SEA_KEYS.map((k): BranchRow => ({ id: k, arm: 'sea', name: SEA_TYPE[k].name, people: null, units: sea[k], equipment: `${n(sea[k])} ships`, ready: avg(r.equipment, r.maintenance, r.fuel), maintenance: clamp(r.maintenance - (k === 'submarine' || k === 'carrier' ? 5 : 0), 0, 100), training: f.training, budgetUsd: (usd * weight('sea', k)) / all })),
  ]
}
