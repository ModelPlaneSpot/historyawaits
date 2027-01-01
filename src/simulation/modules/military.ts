import type { Forces, MilitaryDoctrine, WorldEntity, UnitType } from '@/domain/schemas'
import { WEEK_FRACTION, TICKS_PER_YEAR } from '../gameDate'

export const UNIT_COST_USD: Record<UnitType, number> = {
  troops: 40000,
  tanks: 6000000,
  aircraft: 90000000,
  ships: 500000000,
  artillery: 1500000,
}

/** Equipment upkeep: a country can keep up hardware worth about this many
 *  years of its military budget; anything beyond that wears out at
 *  WEAR_PER_YEAR. So arms purchases raise strength, but in the long run
 *  strength follows the military budget rather than piling up forever. */
const MAINTAINABLE_BUDGET_YEARS = 6
const WEAR_PER_YEAR = 0.05
/** Share of the annual military budget that routinely goes to new
 *  equipment (the rest is pay, operations, upkeep). Already inside the
 *  military budget, so it costs the treasury nothing extra. */
const PROCUREMENT_SHARE = 0.2
const UNITS = ['tanks', 'aircraft', 'ships', 'artillery'] as const
/** Value mix for a country that has no equipment to copy the mix from. */
const DEFAULT_MIX: Record<(typeof UNITS)[number], number> = { tanks: 0.25, aircraft: 0.4, ships: 0.3, artillery: 0.05 }

export function equipmentValueUsd(entity: WorldEntity): number {
  const eq = entity.military.equipment
  return eq.tanks * UNIT_COST_USD.tanks + eq.aircraft * UNIT_COST_USD.aircraft + eq.ships * UNIT_COST_USD.ships + eq.artillery * UNIT_COST_USD.artillery
}

export function maintainableEquipmentUsd(entity: WorldEntity): number {
  return (entity.economy.gdpUsd * entity.economy.militarySpendingPctOfGdp) / 100 * MAINTAINABLE_BUDGET_YEARS
}

export function advanceMilitary(entity: WorldEntity, atWar: boolean, turn: number): void {
  const mil = entity.military
  // Wear and procurement are applied once a year: per-tick fractions would
  // round away on whole-unit counts.
  if (turn % Math.round(TICKS_PER_YEAR) === 0) annualEquipmentCycle(entity)
  // Personnel drifts toward a target implied by mobilization level.
  const targetActive = Math.round(
    entity.population.total * 0.003 * (1 + mil.mobilizationLevel / 100),
  )
  mil.personnelActive = Math.round(mil.personnelActive + (targetActive - mil.personnelActive) * 0.05 * WEEK_FRACTION)

  const moraleTarget = atWar ? 55 : 70
  mil.morale = clamp(mil.morale + (moraleTarget - mil.morale) * 0.03 * WEEK_FRACTION, 0, 100)

  if (!atWar) mil.mobilizationLevel = Math.max(10, mil.mobilizationLevel - WEEK_FRACTION)
}

/** The doctrine decides what new money buys. */
function lean(e: WorldEntity, unit: (typeof UNITS)[number]): number {
  const w = DOCTRINE_WEIGHTS[e.military.doctrine ?? 'balanced']
  return unit === 'aircraft' ? w.air : unit === 'ships' ? w.sea : w.ground
}

function annualEquipmentCycle(entity: WorldEntity): void {
  const eq = entity.military.equipment
  const value = equipmentValueUsd(entity)
  const cap = maintainableEquipmentUsd(entity)
  if (value > cap) {
    for (const unit of UNITS) eq[unit] = Math.floor(eq[unit] * (1 - WEAR_PER_YEAR))
    return
  }
  const budget = (entity.economy.gdpUsd * entity.economy.militarySpendingPctOfGdp) / 100
  const spend = Math.min(budget * PROCUREMENT_SHARE, cap - value)
  if (spend <= 0) return
  for (const unit of UNITS) {
    const share = (value > 0 ? (eq[unit] * UNIT_COST_USD[unit]) / value : DEFAULT_MIX[unit]) * lean(entity, unit)
    eq[unit] += Math.floor((spend * share) / UNIT_COST_USD[unit])
  }
}

export function applyMobilize(entity: WorldEntity, additionalTroops: number): void {
  entity.military.mobilizationLevel = clamp(entity.military.mobilizationLevel + additionalTroops / 100000 * 5, 0, 100)
  entity.military.personnelActive += Math.round(additionalTroops)
  entity.military.personnelReserve = Math.max(0, entity.military.personnelReserve - Math.round(additionalTroops))
}

export function applyDemobilize(entity: WorldEntity, troops: number): void {
  const moved = Math.min(troops, entity.military.personnelActive)
  entity.military.personnelActive -= moved
  entity.military.personnelReserve += moved
  entity.military.mobilizationLevel = clamp(entity.military.mobilizationLevel - moved / 100000 * 5, 0, 100)
}

/** "Increase/reduce readiness" -- moves mobilization level directly without
 *  changing headcount (advanceMilitary will drift personnel toward it). */
export function applySetReadiness(entity: WorldEntity, percent: number): void {
  entity.military.mobilizationLevel = clamp(percent, 0, 100)
}

export function applyBuildUnits(entity: WorldEntity, unit: UnitType, quantity: number): boolean {
  const cost = UNIT_COST_USD[unit] * quantity
  if (unit === 'troops') {
    entity.military.personnelActive += quantity
    return true
  }
  if (entity.economy.treasuryUsd < cost) return false
  entity.economy.treasuryUsd -= cost
  entity.military.equipment[unit] += quantity
  return true
}

/** Nuclear warheads (SIPRI Yearbook 2025, rounded). */
const WARHEADS: Record<string, number> = { RUS: 5459, USA: 5177, CHN: 600, FRA: 290, GBR: 225, IND: 180, PAK: 170, ISR: 90, PRK: 50 }

export const defenceBudgetUsd = (e: WorldEntity): number => (e.economy.gdpUsd * e.economy.militarySpendingPctOfGdp) / 100

/** Money per soldier decides how well troops are trained and led: a small
 *  professional army is worth more, man for man, than a large poor one. */
export function trainingFor(e: WorldEntity): number {
  const perSoldier = defenceBudgetUsd(e) / Math.max(1000, e.military.personnelActive)
  return clamp(50 + 22 * Math.log10(Math.max(1000, perSoldier) / 60000), 15, 95)
}

/** What an army of this size, wealth and mix usually has besides its
 *  tanks, guns, aircraft and ships. */
export function usualForces(e: WorldEntity): Forces {
  const eq = e.military.equipment
  const training = trainingFor(e)
  const rich = clamp(training / 60, 0.4, 1.5)
  return {
    ifv: Math.round(eq.tanks * 1.1 * rich),
    apc: Math.round(eq.tanks * 1.2 + e.military.personnelActive * 0.004),
    rocketArtillery: Math.round(eq.artillery * 0.12),
    airDefence: Math.round(eq.aircraft * 0.2 * rich + e.military.personnelActive * 0.0005),
    helicopters: Math.round(eq.aircraft * 0.4 * rich),
    warheads: WARHEADS[e.id] ?? 0,
    munitions: clamp(25 + training * 0.7, 20, 95),
    training,
    logistics: clamp(20 + training * 0.6 + e.government.stability * 0.15, 10, 95),
    command: clamp(15 + training * 0.6 + e.government.stability * 0.25, 10, 95),
  }
}
export const forcesOf = (e: WorldEntity): Forces => e.military.forces ?? usualForces(e)

/** Monthly: the rest of the army follows the headline figures and the
 *  budget; industry refills the ammunition stocks. */
export function advanceForces(e: WorldEntity): void {
  const goal = usualForces(e)
  const f = (e.military.forces ??= goal)
  for (const k of ['ifv', 'apc', 'rocketArtillery', 'airDefence', 'helicopters'] as const) f[k] = goal[k] >= f[k] ? Math.round(f[k] + (goal[k] - f[k]) * 0.05 + Math.sign(goal[k] - f[k]) * 0.5) : Math.max(0, Math.ceil(f[k] - (f[k] - goal[k]) * 0.01)) // what was bought on top wears out slowly
  f.training = tenth(f.training + (goal.training - f.training) * 0.04)
  f.logistics = tenth(f.logistics + (goal.logistics - f.logistics) * 0.05)
  f.command = tenth(f.command + (goal.command - f.command) * 0.05)
  f.munitions = tenth(clamp(f.munitions + Math.min(munitionsOutput(e), Math.max(0, Math.max(goal.munitions, 60) - f.munitions)), 0, 100))
}
/** Points of ammunition stock the defence industry can add a month. */
export function munitionsOutput(e: WorldEntity): number {
  const perSoldier = defenceBudgetUsd(e) / Math.max(1000, e.military.personnelActive)
  // Plus what the country's own ammunition plants make (sim/defenceIndustry.ts).
  return clamp(1 + 2 * Math.log10(Math.max(1, perSoldier / 5000)), 1, 6) + Math.min(4, (e.built?.ammunition_plant ?? 0) * 0.6 + (e.built?.missile_factory ?? 0) * 0.3)
}

/** Fighting power from the whole force: every arm of it, times how modern,
 *  trained, motivated, well led and well supplied it is. */
export function militaryStrength(entity: WorldEntity): number {
  const eq = entity.military.equipment
  const f = forcesOf(entity)
  const ground = eq.tanks * 3 + f.ifv * 1.2 + f.apc * 0.4 + eq.artillery * 2 + f.rocketArtillery * 4 + f.airDefence * 3
  const air = eq.aircraft * 8 + f.helicopters * 3
  const people = entity.military.personnelActive * 0.01 + entity.military.personnelReserve * 0.001 * (0.5 + entity.military.mobilizationLevel / 100)
  const tech = 0.5 + entity.military.techLevel / 100
  const morale = 0.5 + entity.military.morale / 100
  const quality = 0.4 + f.training / 100
  const support = (0.7 + 0.2 * (f.logistics / 100) + 0.2 * (f.command / 100)) * (0.6 + 0.4 * Math.min(1, f.munitions / 60))
  const w = DOCTRINE_WEIGHTS[entity.military.doctrine ?? 'balanced']
  return (ground * w.ground + air * w.air + eq.ships * 12 * w.sea + people * w.people) * 0.75 * tech * morale * quality * support * readyFactor(entity)
}

/** What a doctrine makes of the same forces: strong in one arm, weaker in others. */
export const DOCTRINE_WEIGHTS: Record<MilitaryDoctrine, { ground: number; air: number; sea: number; people: number }> = {
  balanced: { ground: 1, air: 1, sea: 1, people: 1 },
  defensive: { ground: 1.08, air: 0.98, sea: 0.92, people: 1.05 },
  expeditionary: { ground: 0.95, air: 1.05, sea: 1.1, people: 0.95 },
  air: { ground: 0.93, air: 1.14, sea: 0.95, people: 0.95 },
  naval: { ground: 0.92, air: 1.02, sea: 1.25, people: 0.95 },
  mass: { ground: 1.08, air: 0.92, sea: 0.9, people: 1.35 },
  deterrence: { ground: 0.94, air: 1.04, sea: 1.02, people: 0.9 },
  mobile: { ground: 1.05, air: 1.05, sea: 0.92, people: 0.95 },
  mechanized: { ground: 1.13, air: 0.97, sea: 0.9, people: 0.92 },
  territorial: { ground: 1.01, air: 0.95, sea: 0.9, people: 1.28 },
}
/** How a doctrine fights: on the attack, in defence, and how often its
 *  commanders go on the offensive. */
export const DOCTRINE_STYLE: Record<MilitaryDoctrine, { attack: number; defend: number; offensive: number }> = {
  balanced: { attack: 1, defend: 1, offensive: 1 },
  defensive: { attack: 0.94, defend: 1.07, offensive: 0.7 },
  territorial: { attack: 0.9, defend: 1.1, offensive: 0.5 },
  expeditionary: { attack: 1.02, defend: 0.99, offensive: 1.1 },
  air: { attack: 1, defend: 1, offensive: 1 },
  naval: { attack: 1, defend: 0.99, offensive: 0.9 },
  mass: { attack: 1.01, defend: 1.02, offensive: 1.1 },
  deterrence: { attack: 0.97, defend: 1.02, offensive: 0.6 },
  mobile: { attack: 1.07, defend: 0.97, offensive: 1.4 },
  mechanized: { attack: 1.05, defend: 1, offensive: 1.2 },
}
export const styleOf = (e: WorldEntity | undefined) => DOCTRINE_STYLE[e?.military.doctrine ?? 'balanced']
/** Forces that cannot be used count for less: 1 at the usual readiness of 70. */
export const readyFactor = (e: WorldEntity): number => (e.military.ready ? clamp(0.72 + e.military.ready.overall * 0.004, 0.75, 1.1) : 1)

/** Strength in the air alone: combat aircraft and ground-based defences. */
export function airPower(e: WorldEntity): number {
  const f = forcesOf(e)
  return (e.military.equipment.aircraft * 8 + f.airDefence * 3) * (0.5 + e.military.techLevel / 100) * (0.4 + f.training / 100) * DOCTRINE_WEIGHTS[e.military.doctrine ?? 'balanced'].air * readyFactor(e)
}

/** How lopsided a contest is. It decides how likely and how fast the
 *  stronger side gains ground, never the whole war by itself. */
export type Advantage = 'even' | 'edge' | 'major' | 'overwhelming' | 'decisive'
export const ADVANTAGE_LABEL: Record<Advantage, string> = { even: 'Evenly matched', edge: 'Clear edge', major: 'Major military advantage', overwhelming: 'Overwhelming military advantage', decisive: 'Decisive military superiority' }
export function advantageOf(ratio: number): Advantage {
  return ratio >= 20 ? 'decisive' : ratio >= 10 ? 'overwhelming' : ratio >= 5 ? 'major' : ratio >= 1.6 ? 'edge' : 'even'
}

const tenth = (v: number) => Math.round(v * 10) / 10

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v))
}
