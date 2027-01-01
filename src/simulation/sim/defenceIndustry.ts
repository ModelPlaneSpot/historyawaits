import type { ProjectType, WorldEntity, WorldState } from '@/domain/schemas'
import { isAlive } from '@/igpt/context'
import { doctrineFor } from '@/igpt/doctrines'
import { adjustOpinion, isSanctioning } from '../modules/diplomacy'
import { forcesOf } from '../modules/military'
import { pushNews } from '../modules/news'
import { applyStartProject, PROJECTS, projectProblem } from '../modules/projects'
import { dangersOf } from './geopolitics'
import { round } from './ids'
import { opinionOf } from './negotiation'
import { addUnits } from './mil/branches'
import { busy } from './mil/industry'
import { areAllied, remember } from './relations'

/**
 * The defence industry. Ammunition plants, armour works, aircraft plants
 * and shipyards are built like any project; once finished, every month
 * they turn out shells, tanks, fighters and warships, paid for from the
 * treasury at what such things cost. A country at peace with its forces
 * already well equipped does not need all of it: what its own forces do
 * not take, the plants sell abroad -- to governments that feel threatened,
 * are on good terms with the seller, are not under its sanctions and are
 * not its enemies' allies -- for money and goodwill (the arms market).
 * Governments that feel threatened and can afford it build plants too.
 */
export interface Plant {
  type: ProjectType
  /** Units a plant turns out per month. */
  perMonth: number
  unit: 'tanks' | 'aircraft' | 'ships' | 'munitions' | 'ifv' | 'airDefence'
  /** What one unit costs to make, USD. */
  unitCostUsd: number
  /** What it sells for abroad, USD. */
  priceUsd: number
  word: [string, string]
}
export const PLANTS: Plant[] = [
  { type: 'ammunition_plant', perMonth: 0.6, unit: 'munitions', unitCostUsd: 25e6, priceUsd: 0, word: ['point of ammunition stock', 'points of ammunition stock'] },
  { type: 'armour_factory', perMonth: 5, unit: 'tanks', unitCostUsd: 5e6, priceUsd: 7e6, word: ['tank', 'tanks'] },
  { type: 'aircraft_factory', perMonth: 1, unit: 'aircraft', unitCostUsd: 75e6, priceUsd: 95e6, word: ['combat aircraft', 'combat aircraft'] },
  { type: 'shipyard', perMonth: 1 / 18, unit: 'ships', unitCostUsd: 1.2e9, priceUsd: 1.5e9, word: ['warship', 'warships'] },
  { type: 'vehicle_factory', perMonth: 8, unit: 'ifv', unitCostUsd: 3e6, priceUsd: 4e6, word: ['fighting vehicle', 'fighting vehicles'] },
  { type: 'missile_factory', perMonth: 0.5, unit: 'airDefence', unitCostUsd: 110e6, priceUsd: 150e6, word: ['air defence system', 'air defence systems'] },
]
const PLANT_OF = Object.fromEntries(PLANTS.map((p) => [p.type, p])) as Record<string, Plant>
export const plantsOf = (e: WorldEntity, type: ProjectType): number => e.built?.[type] ?? 0

/** Extra ammunition stock a month from the country's ammunition plants. */
export const plantMunitions = (e: WorldEntity): number => Math.min(4, plantsOf(e, 'ammunition_plant') * 0.6 + plantsOf(e, 'missile_factory') * 0.3)

export interface IndustryMonth {
  unit: Plant['unit']
  made: number
  kept: number
  exported: number
  costUsd: number
  /** To whom the rest went this month. */
  buyerId: string | null
}

const atWarNow = (s: WorldState, id: string) => Object.values(s.wars).some((w) => w.active && (w.attackerIds.includes(id) || w.defenderIds.includes(id)))

/** How much the country's own forces still want of a kind: at war, all of
 *  it; at peace, up to half again what they had when the plants were built. */
type Made = Exclude<Plant['unit'], 'munitions'>
const stockOf = (e: WorldEntity, u: Made): number => (u === 'ifv' || u === 'airDefence' ? forcesOf(e)[u] : e.military.equipment[u])
function give(e: WorldEntity, u: Made, n: number): void {
  if (u === 'ifv' || u === 'airDefence') (e.military.forces ??= forcesOf(e))[u] += n
  else if (u === 'aircraft') addUnits(e, 'air', 'multirole', n)
  else if (u === 'ships') addUnits(e, 'sea', 'frigate', n)
  else e.military.equipment[u] += n
}
function wanted(s: WorldState, e: WorldEntity, unit: Made): number {
  const n = s.sim!.nations[e.id]
  const key = `plantBase_${unit}`
  n.bonuses[key] ??= stockOf(e, unit)
  if (atWarNow(s, e.id)) return Infinity
  return Math.max(0, n.bonuses[key] * 1.5 + 10 - stockOf(e, unit))
}

/** Who buys what a country's plants make beyond its own needs. */
export function armsBuyer(s: WorldState, sellerId: string, priceUsd: number): string | null {
  const seller = s.entities[sellerId]
  const foes = new Set(dangersOf(s, sellerId).map((d) => d.id))
  let best: { id: string; score: number } | null = null
  for (const b of Object.values(s.entities)) {
    if (b.id === sellerId || b.kind !== 'country' || !isAlive(b) || foes.has(b.id)) continue
    if (b.economy.treasuryUsd < priceUsd * 3 || isSanctioning(s, sellerId, b.id) || isSanctioning(s, b.id, sellerId)) continue
    const op = opinionOf(s, sellerId, b.id)
    const back = opinionOf(s, b.id, sellerId)
    if (op < 15 || back < 10) continue
    // Not to anyone at war with the seller's friends.
    if (Object.values(s.wars).some((w) => w.active && [w.attackerIds, w.defenderIds].some((side) => side.includes(b.id)) && [...w.attackerIds, ...w.defenderIds].some((x) => x !== b.id && !(w.attackerIds.includes(x) === w.attackerIds.includes(b.id)) && (areAllied(s, sellerId, x) || opinionOf(s, sellerId, x) >= 40)))) continue
    const need = dangersOf(s, b.id)[0]?.threat ?? 0
    if (need < 35) continue
    const score = need + op * 0.4 + (areAllied(s, sellerId, b.id) ? 20 : 0) + (doctrineFor(seller).protects?.includes(b.id) ? 15 : 0)
    if (!best || score > best.score) best = { id: b.id, score }
  }
  return best?.id ?? null
}

/** Monthly, for every country with plants. */
export function advanceDefenceIndustry(s: WorldState, e: WorldEntity, turn: number): IndustryMonth[] {
  const n = s.sim?.nations[e.id]
  if (!n || !e.built) return []
  const out: IndustryMonth[] = []
  for (const p of PLANTS) {
    const count = plantsOf(e, p.type)
    if (!count || p.unit === 'munitions') continue
    const key = `plantAcc_${p.unit}`
    // What works on an ordered programme (sim/mil) does not make its usual product; electronics plants speed it up.
    const acc = (n.bonuses[key] ?? 0) + count * p.perMonth * (1 - busy(s, e.id, p.type)) * (1 + Math.min(0.4, plantsOf(e, 'electronics_plant') * 0.1))
    const made = Math.floor(acc)
    n.bonuses[key] = round(acc - made, 3)
    if (!made) continue
    // Production is paid for; an empty treasury stops the lines.
    const cost = made * p.unitCostUsd
    if (e.economy.treasuryUsd < cost) { n.bonuses[key] = round(acc, 3); continue }
    e.economy.treasuryUsd -= cost
    const kept = Math.min(made, wanted(s, e, p.unit))
    give(e, p.unit, kept)
    let exported = 0
    let buyerId: string | null = null
    if (made > kept) {
      buyerId = armsBuyer(s, e.id, p.priceUsd * (made - kept))
      if (buyerId) {
        const b = s.entities[buyerId]
        exported = made - kept
        const price = exported * p.priceUsd
        b.economy.treasuryUsd -= price
        e.economy.treasuryUsd += price
        give(b, p.unit, exported)
        adjustOpinion(s, buyerId, e.id, 2)
        remember(s, buyerId, e.id, 'support', 3, `Sold us ${exported} ${exported === 1 ? p.word[0] : p.word[1]}`, turn)
        const log = (s.sim!.armsSales ??= [])
        log.push({ turn, sellerId: e.id, buyerId, unit: p.unit, quantity: exported, usd: price })
        if (log.length > 60) log.splice(0, log.length - 60)
        if (price >= 1e9 || e.isPlayerControlled || b.isPlayerControlled)
          pushNews(s, turn, `${e.name} Sells ${exported} ${exported === 1 ? p.word[0] : p.word[1]} to ${b.name}`, `Plants in ${e.name} delivered ${exported} ${exported === 1 ? p.word[0] : p.word[1]} to ${b.name} for $${(price / 1e9).toFixed(2)} billion. ${b.name} feels threatened by ${s.entities[dangersOf(s, b.id)[0]?.id ?? '']?.name ?? 'its neighbours'}.`, [e.id, b.id], { category: 'military', importance: price >= 3e9 ? 'medium' : 'minor' })
      } else give(e, p.unit, made - kept)
    }
    out.push({ unit: p.unit, made, kept: buyerId ? kept : made, exported, costUsd: cost, buyerId })
  }
  if (out.length) n.industryMonth = out.map((x) => ({ ...x, turn }))
  return out
}

/** AI governments that feel threatened and can afford it build plants. */
export function aiDefencePlants(s: WorldState, alive: WorldEntity[], turn: number, rng: () => number): void {
  let left = 1
  for (let i = 0; i < 10 && left > 0; i++) {
    const e = alive[Math.floor(rng() * alive.length)]
    if (!e || e.isPlayerControlled || e.economy.gdpUsd < 80e9) continue
    const n = s.sim?.nations[e.id]
    if (!n || turn - (n.bonuses.turn_plant ?? -9999) < 365) continue
    const threat = dangersOf(s, e.id)[0]?.threat ?? 0
    if (threat < 55 && !atWarNow(s, e.id)) continue
    const type: ProjectType = (e.military.forces?.munitions ?? 60) < 45 ? 'ammunition_plant' : e.economy.gdpUsd > 600e9 && rng() < 0.3 ? (plantsOf(e, 'electronics_plant') ? 'missile_factory' : 'electronics_plant') : rng() < 0.25 ? 'vehicle_factory' : e.military.equipment.tanks < 1500 ? 'armour_factory' : e.economy.gdpUsd > 400e9 && rng() < 0.4 ? 'aircraft_factory' : 'ammunition_plant'
    const def = PROJECTS[type]
    if (projectProblem(e, def, 1) || e.economy.treasuryUsd < def.costUsd * 4) continue
    left -= 1
    n.bonuses.turn_plant = turn
    applyStartProject(e, type, 1, turn, `against the threat from ${s.entities[dangersOf(s, e.id)[0]?.id ?? '']?.name ?? 'its neighbours'}`)
    if (e.economy.gdpUsd > 300e9) pushNews(s, turn, `${e.name} Builds a New ${def.name.replace(/\b[a-z]/g, (c) => c.toUpperCase())}`, `Feeling threatened by ${s.entities[dangersOf(s, e.id)[0]?.id ?? '']?.name ?? 'its neighbours'}, the government of ${e.name} is spending $${(def.costUsd / 1e9).toFixed(1)} billion on a ${def.name}.`, [e.id], { category: 'military', importance: 'minor' })
  }
}

export const plantOf = (type: string): Plant | undefined => PLANT_OF[type]
