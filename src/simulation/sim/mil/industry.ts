import type { ArmsProgramme, Good, ProjectType, WorldEntity, WorldState } from '@/domain/schemas'
import { adjustOpinion, isSanctioning } from '../../modules/diplomacy'
import { DOCTRINE_WEIGHTS, defenceBudgetUsd, forcesOf } from '../../modules/military'
import { plantsOf } from '../defenceIndustry'
import { GOOD_INDEX } from '../goods'
import { clamp, round } from '../ids'
import { dangersOf } from '../geopolitics'
import { tradeBlocked } from '../markets'
import { opinionOf } from '../negotiation'
import { powerOf } from '../order/base'
import { areAllied, atWarTogether } from '../relations'
import { addUnits } from './branches'
import { milOf } from './formations'

/**
 * Arms programmes: an order for a number of tanks, aircraft or ships that
 * is worked off month by month. How fast depends on the industry that
 * builds it, on steel, aluminium, chips and energy, on workers, and on the
 * money being there. Weapons come from our own works, are bought abroad,
 * are developed together with a partner, or are built under its licence.
 */
type Works = 'armour_factory' | 'vehicle_factory' | 'aircraft_factory' | 'shipyard' | 'missile_factory' | 'ammunition_plant'
export interface ArmsItem {
  name: string
  many: string
  usd: number
  /** Months until the first one. */
  months: number
  works: Works
  /** Share of weapons made at home (power.arms.home) it takes to design and build one. */
  skill: number
  needs: Good[]
  /** The arm a doctrine weighs it by. */
  arm: 'ground' | 'air' | 'sea'
  /** What a sensible order is. */
  lot: number
  add: (e: WorldEntity, n: number) => void
}
const M = 1e6
const gear = (e: WorldEntity) => (e.military.forces ??= forcesOf(e))
export const ARMS: Record<string, ArmsItem> = {
  tank: { name: 'tank', many: 'tanks', usd: 7 * M, months: 10, works: 'armour_factory', skill: 0.3, needs: ['steel', 'semiconductors', 'electricity'], arm: 'ground', lot: 60, add: (e, n) => { e.military.equipment.tanks += n } },
  ifv: { name: 'infantry fighting vehicle', many: 'infantry fighting vehicles', usd: 4 * M, months: 8, works: 'vehicle_factory', skill: 0.2, needs: ['steel', 'semiconductors'], arm: 'ground', lot: 80, add: (e, n) => { gear(e).ifv += n } },
  apc: { name: 'armoured carrier', many: 'armoured carriers', usd: 1.5 * M, months: 6, works: 'vehicle_factory', skill: 0.1, needs: ['steel'], arm: 'ground', lot: 120, add: (e, n) => { gear(e).apc += n } },
  artillery: { name: 'artillery gun', many: 'artillery guns', usd: 3 * M, months: 8, works: 'armour_factory', skill: 0.2, needs: ['steel'], arm: 'ground', lot: 60, add: (e, n) => { e.military.equipment.artillery += n } },
  rockets: { name: 'rocket launcher', many: 'rocket launchers', usd: 6 * M, months: 10, works: 'missile_factory', skill: 0.3, needs: ['steel', 'semiconductors'], arm: 'ground', lot: 24, add: (e, n) => { gear(e).rocketArtillery += n } },
  air_defence: { name: 'air defence system', many: 'air defence systems', usd: 150 * M, months: 18, works: 'missile_factory', skill: 0.4, needs: ['semiconductors', 'aluminum', 'rare_earths'], arm: 'air', lot: 6, add: (e, n) => { gear(e).airDefence += n } },
  ammunition: { name: 'point of ammunition stock', many: 'points of ammunition stock', usd: 25 * M, months: 3, works: 'ammunition_plant', skill: 0.05, needs: ['steel', 'copper'], arm: 'ground', lot: 10, add: (e, n) => { const f = gear(e); f.munitions = round(clamp(f.munitions + n, 0, 100), 1) } },
  fighter: { name: 'fighter', many: 'fighters', usd: 85 * M, months: 20, works: 'aircraft_factory', skill: 0.5, needs: ['aluminum', 'semiconductors', 'rare_earths'], arm: 'air', lot: 18, add: (e, n) => addUnits(e, 'air', 'fighter', n) },
  multirole: { name: 'multirole aircraft', many: 'multirole aircraft', usd: 95 * M, months: 22, works: 'aircraft_factory', skill: 0.5, needs: ['aluminum', 'semiconductors', 'rare_earths'], arm: 'air', lot: 18, add: (e, n) => addUnits(e, 'air', 'multirole', n) },
  bomber: { name: 'bomber', many: 'bombers', usd: 600 * M, months: 48, works: 'aircraft_factory', skill: 0.9, needs: ['aluminum', 'semiconductors', 'rare_earths'], arm: 'air', lot: 4, add: (e, n) => addUnits(e, 'air', 'bomber', n) },
  transport: { name: 'transport aircraft', many: 'transport aircraft', usd: 120 * M, months: 20, works: 'aircraft_factory', skill: 0.4, needs: ['aluminum', 'semiconductors'], arm: 'air', lot: 8, add: (e, n) => { addUnits(e, 'air', 'transport', n); const f = gear(e); f.logistics = round(clamp(f.logistics + n * 0.2, 0, 100), 1) } },
  awacs: { name: 'early-warning aircraft', many: 'early-warning aircraft', usd: 400 * M, months: 30, works: 'aircraft_factory', skill: 0.6, needs: ['aluminum', 'semiconductors'], arm: 'air', lot: 2, add: (e, n) => { addUnits(e, 'air', 'awacs', n); const f = gear(e); f.command = round(clamp(f.command + n * 0.6, 0, 100), 1) } },
  recon: { name: 'reconnaissance aircraft', many: 'reconnaissance aircraft', usd: 60 * M, months: 14, works: 'aircraft_factory', skill: 0.35, needs: ['aluminum', 'semiconductors'], arm: 'air', lot: 6, add: (e, n) => addUnits(e, 'air', 'recon', n) },
  helicopter: { name: 'helicopter', many: 'helicopters', usd: 35 * M, months: 14, works: 'aircraft_factory', skill: 0.4, needs: ['aluminum', 'semiconductors'], arm: 'air', lot: 16, add: (e, n) => { gear(e).helicopters += n } },
  carrier: { name: 'aircraft carrier', many: 'aircraft carriers', usd: 9000 * M, months: 84, works: 'shipyard', skill: 0.65, needs: ['steel', 'semiconductors', 'electricity'], arm: 'sea', lot: 1, add: (e, n) => addUnits(e, 'sea', 'carrier', n) },
  destroyer: { name: 'destroyer', many: 'destroyers', usd: 1900 * M, months: 42, works: 'shipyard', skill: 0.55, needs: ['steel', 'semiconductors'], arm: 'sea', lot: 2, add: (e, n) => addUnits(e, 'sea', 'destroyer', n) },
  frigate: { name: 'frigate', many: 'frigates', usd: 900 * M, months: 32, works: 'shipyard', skill: 0.4, needs: ['steel', 'semiconductors'], arm: 'sea', lot: 3, add: (e, n) => addUnits(e, 'sea', 'frigate', n) },
  corvette: { name: 'corvette', many: 'corvettes', usd: 350 * M, months: 22, works: 'shipyard', skill: 0.25, needs: ['steel'], arm: 'sea', lot: 4, add: (e, n) => addUnits(e, 'sea', 'corvette', n) },
  submarine: { name: 'submarine', many: 'submarines', usd: 1200 * M, months: 48, works: 'shipyard', skill: 0.6, needs: ['steel', 'semiconductors', 'copper'], arm: 'sea', lot: 2, add: (e, n) => addUnits(e, 'sea', 'submarine', n) },
  amphibious: { name: 'amphibious assault ship', many: 'amphibious assault ships', usd: 1500 * M, months: 38, works: 'shipyard', skill: 0.45, needs: ['steel'], arm: 'sea', lot: 1, add: (e, n) => addUnits(e, 'sea', 'amphibious', n) },
  support: { name: 'support ship', many: 'support ships', usd: 300 * M, months: 22, works: 'shipyard', skill: 0.25, needs: ['steel'], arm: 'sea', lot: 2, add: (e, n) => { addUnits(e, 'sea', 'support', n); const f = gear(e); f.logistics = round(clamp(f.logistics + n * 0.4, 0, 100), 1) } },
}
export const armsWord = (item: string, n: number): string => (n === 1 ? ARMS[item].name : ARMS[item].many)
export type Way = ArmsProgramme['way']
export const WAY_NAME: Record<Way, string> = { domestic: 'Built at home', import: 'Bought abroad', joint: 'Joint production', licence: 'Built under licence' }

// ---------------------------------------------------------------- capacity
/** What the existing arms industry of a country splits its work into. */
const SPLIT: Record<Works, number> = { armour_factory: 0.15, vehicle_factory: 0.13, aircraft_factory: 0.34, shipyard: 0.25, missile_factory: 0.08, ammunition_plant: 0.05 }
/** What a state plant of each kind turns out a month, USD. */
const PLANT_USD: Record<Works, number> = { armour_factory: 30 * M, vehicle_factory: 24 * M, aircraft_factory: 80 * M, shipyard: 70 * M, missile_factory: 90 * M, ammunition_plant: 15 * M }
const homeShare = (s: WorldState, id: string): number => powerOf(s, id)?.arms.home ?? 0
export interface Capacity { usd: number; electronics: number; workers: number; workersNeeded: number; workerFactor: number }
/** What a country's works of one kind can build in a month. */
export function capacityOf(s: WorldState, id: string, works: Works): Capacity {
  const e = s.entities[id]
  const n = s.sim?.nations[id]
  const electronics = 1 + Math.min(0.4, plantsOf(e, 'electronics_plant' as ProjectType) * 0.1)
  const raw = (homeShare(s, id) * defenceBudgetUsd(e) * 0.08 * SPLIT[works]) / 12 + plantsOf(e, works) * PLANT_USD[works]
  // Skilled people: short where nearly everyone has a job already, or where
  // schooling is thin.
  const force = e.population.total * (n?.demo.workingAgeShare ?? 0.62) * (n?.demo.participation ?? 0.65)
  const workers = Math.round(force * 0.004 * (0.5 + e.military.techLevel / 100) * clamp(0.6 + e.economy.unemploymentRatePct / 10, 0.7, 1.3))
  const workersNeeded = Math.round((raw * 12) / 160e3)
  const workerFactor = clamp(workers / Math.max(1, workersNeeded), 0.3, 1)
  return { usd: raw * electronics * workerFactor, electronics, workers, workersNeeded, workerFactor }
}
/** How much of the materials an item needs can be had: 1 when all. */
export function materialsFor(s: WorldState, id: string, item: string): { factor: number; missing: Good | null; dearer: number } {
  const n = s.sim?.nations[id]
  let factor = 1
  let missing: Good | null = null
  let price = 0
  for (const g of ARMS[item].needs) {
    const i = GOOD_INDEX[g]
    const short = n ? n.trade.shortage[i] / Math.max(0.01, n.trade.cons[i]) : 0
    const k = clamp(1 - short * 2, 0.1, 1)
    if (k < factor) { factor = k; if (k < 0.85) missing = g }
    price += s.sim?.markets[g]?.price ?? 1
  }
  return { factor, missing, dearer: 1 + 0.15 * clamp(price / ARMS[item].needs.length - 1, -0.5, 2) }
}

// ------------------------------------------------------------ who can do what
/** Whether a country can design and build something itself. */
export function canBuild(s: WorldState, id: string, item: string): boolean {
  const a = ARMS[item]
  const plants = plantsOf(s.entities[id], a.works)
  return homeShare(s, id) + Math.min(0.3, plants * 0.1) >= a.skill && capacityOf(s, id, a.works).usd > 0
}
export const pactBetween = (s: WorldState, seller: string, buyer: string): boolean => !!s.sim?.mil?.pacts.some((p) => p.sellerId === seller && p.buyerId === buyer)
/** Why a partner does not agree, or null if it does. */
export function partnerRefuses(s: WorldState, id: string, partner: string, item: string, way: Exclude<Way, 'domestic'>): string | null {
  const P = s.entities[partner]
  const name = P?.name ?? partner
  if (!P || partner === id || !P.territoryRegionIds.length) return 'Choose another country as partner.'
  if (atWarTogether(s, id, partner)) return `We are at war with ${name}.`
  if (isSanctioning(s, partner, id) || isSanctioning(s, id, partner) || tradeBlocked(s, partner, id)) return `Sanctions stand between us and ${name}.`
  if (!canBuild(s, partner, item) && way !== 'joint') return `${name} does not build ${ARMS[item].many} itself.`
  if (way === 'joint' && homeShare(s, partner) < ARMS[item].skill * 0.6) return `The arms industry of ${name} is too small for a joint programme.`
  const op = opinionOf(s, partner, id)
  const need = { import: pactBetween(s, partner, id) ? -15 : 0, licence: 15, joint: 25 }[way] - (areAllied(s, id, partner) ? 20 : 0)
  if (op < need) return `${name} does not trust us enough (its opinion of us is ${Math.round(op)}, and it asks for ${need}).`
  // Not to the enemy of a friend.
  if (Object.values(s.wars).some((w) => w.active && ([w.attackerIds, w.defenderIds] as const).some((side, i) => side.includes(id) && (i ? w.attackerIds : w.defenderIds).some((x) => areAllied(s, partner, x))))) return `${name} does not arm countries that fight its allies.`
  return null
}
/** Price of one, in this way, before materials. */
export function unitPrice(s: WorldState, id: string, item: string, way: Way, partner: string | null): number {
  const k = way === 'import' ? (partner && pactBetween(s, partner, id) ? 1.1 : 1.25) : way === 'joint' ? 0.88 : way === 'licence' ? 1.05 : 1
  return Math.round(ARMS[item].usd * k * materialsFor(s, way === 'import' && partner ? partner : id, item).dearer)
}
export const licenceFee = (usd: number): number => Math.round(usd * 0.08)
/** Months the whole order takes, if nothing goes wrong. */
export function monthsFor(s: WorldState, id: string, item: string, way: Way, partner: string | null, quantity: number): number {
  const rate = monthlyUsd(s, { ownerId: id, item, way, partnerId: partner }) * materialsFor(s, way === 'import' && partner ? partner : id, item).factor
  return Math.ceil(ARMS[item].months * (way === 'joint' ? 1.2 : way === 'licence' ? 1.15 : 1) + (quantity * ARMS[item].usd) / Math.max(1, rate))
}
/** Work a month that can go into one programme, USD. */
function monthlyUsd(s: WorldState, p: Pick<ArmsProgramme, 'ownerId' | 'item' | 'way' | 'partnerId'>): number {
  const w = ARMS[p.item].works
  const mine = capacityOf(s, p.ownerId, w).usd
  const theirs = p.partnerId && s.entities[p.partnerId] ? capacityOf(s, p.partnerId, w).usd : 0
  return p.way === 'domestic' ? mine : p.way === 'import' ? theirs * 0.6 : p.way === 'joint' ? mine + theirs * 0.5 : Math.max(mine, ARMS[p.item].usd / 8) * 0.9
}

// --------------------------------------------------------------- programmes
export const programmesOf = (s: WorldState, id: string): ArmsProgramme[] => (s.sim?.mil?.programmes ?? []).filter((p) => p.ownerId === id)
export const openProgrammes = (s: WorldState, id: string): ArmsProgramme[] => programmesOf(s, id).filter((p) => p.status === 'active')
export const MAX_OPEN = 8
export function programmeProblem(s: WorldState, id: string, item: string, way: Way, partner: string | null, quantity: number): string | null {
  const a = ARMS[item]
  if (!a) return 'Say what to build: tanks, fighters, frigates, submarines...'
  if (!(quantity >= 1)) return 'Say how many.'
  if (openProgrammes(s, id).length >= MAX_OPEN) return `The ministry can run ${MAX_OPEN} arms programmes at once. End one first.`
  if (way === 'domestic' && !canBuild(s, id, item)) return `Our industry cannot build ${a.many} by itself yet. Buy them abroad, build them under licence or find a partner, or build ${a.works.replace('_', ' ')} capacity first.`
  if (way === 'licence' && homeShare(s, id) < 0.05 && !plantsOf(s.entities[id], a.works)) return 'We have no arms industry that could build under licence.'
  if (way !== 'domestic') { if (!partner) return 'Say with which country.'; const no = partnerRefuses(s, id, partner, item, way); if (no) return no }
  if (a.works === 'shipyard' && item !== 'support' && quantity > 24) return 'No more than 24 ships in one programme.'
  const fee = way === 'licence' ? licenceFee(unitPrice(s, id, item, way, partner) * quantity) : 0
  if (fee > s.entities[id].economy.treasuryUsd) return 'The licence costs more than the treasury holds.'
  if (monthsFor(s, id, item, way, partner, quantity) > 360) return 'At the present capacity this would take more than thirty years. Order fewer, or build factories first.'
  return null
}
export function startProgramme(s: WorldState, id: string, item: string, way: Way, partner: string | null, quantity: number, turn: number): ArmsProgramme {
  const w = milOf(s)
  const a = ARMS[item]
  const unitUsd = unitPrice(s, id, item, way, partner)
  const p: ArmsProgramme = { id: `ARM-${w.nextId++}`, ownerId: id, item, way, partnerId: way === 'domestic' ? null : partner, quantity: Math.round(quantity), done: 0, part: 0, unitUsd, paidUsd: 0, startTurn: turn, firstTurn: turn + Math.round(a.months * (way === 'joint' ? 1.2 : way === 'licence' ? 1.15 : 1)) * 10, endTurn: null, status: 'active', stalled: null }
  w.programmes.push(p)
  if (way === 'licence' && partner) {
    const fee = licenceFee(unitUsd * quantity)
    s.entities[id].economy.treasuryUsd -= fee
    s.entities[partner].economy.treasuryUsd += fee
    p.paidUsd += fee
  }
  if (partner) adjustOpinion(s, partner, id, way === 'joint' ? 4 : 2)
  // Finished ones are kept for a while, as a record.
  const old = w.programmes.filter((x) => x.status !== 'active')
  if (old.length > 120) { const drop = new Set(old.slice(0, old.length - 120).map((x) => x.id)); w.programmes = w.programmes.filter((x) => !drop.has(x.id)) }
  return p
}
/** How much of a kind of state plant is busy with programmes, 0-1: that
 *  part does not turn out its usual product (sim/defenceIndustry.ts). */
export function busy(s: WorldState, id: string, works: string): number {
  return Math.min(1, openProgrammes(s, id).filter((p) => p.way !== 'import' && !p.stalled && ARMS[p.item].works === works).length * 0.5)
}

export type Told = (p: ArmsProgramme, what: 'done' | 'first' | 'stalled', why?: string) => void
/** Monthly work on every programme. */
export function advanceProgrammes(s: WorldState, turn: number, tell: Told): void {
  const w = milOf(s)
  const live = w.programmes.filter((p) => p.status === 'active')
  for (const p of live) {
    const e = s.entities[p.ownerId]
    const a = ARMS[p.item]
    if (!e?.territoryRegionIds.length || !a || (p.partnerId && !s.entities[p.partnerId]?.territoryRegionIds.length)) { p.status = 'cancelled'; p.endTurn = turn; p.stalled = 'the partner no longer exists'; continue }
    const stall = (why: string) => { if (p.stalled !== why) { const fresh = !p.stalled; p.stalled = why; if (fresh) tell(p, 'stalled', why) } }
    if (p.partnerId && (atWarTogether(s, p.ownerId, p.partnerId) || isSanctioning(s, p.partnerId, p.ownerId) || isSanctioning(s, p.ownerId, p.partnerId))) { stall(`relations with ${s.entities[p.partnerId].name} have broken down`); continue }
    // Works are shared between the programmes that use them.
    const maker = p.way === 'import' ? p.partnerId! : p.ownerId
    const sharing = live.filter((x) => x.status === 'active' && !(x.stalled && x !== p) && ARMS[x.item]?.works === a.works && (x.way === 'import' ? x.partnerId : x.ownerId) === maker).length
    const mat = materialsFor(s, maker, p.item)
    const work = (monthlyUsd(s, p) / Math.max(1, sharing)) * mat.factor
    // Building starts well before the first one is handed over.
    const left = p.quantity - p.done - p.part
    const step = Math.min(left, work / a.usd)
    const bill = Math.round(step * p.unitUsd * (e.isPlayerControlled ? 1 : 0.5)) // other governments pay half of it from the yearly procurement in their budget
    if (e.economy.treasuryUsd < bill) { stall('the treasury cannot pay for it'); continue }
    if (mat.factor <= 0.15 && mat.missing) { stall(`there is no ${mat.missing.replace('_', ' ')} to be had`); continue }
    p.stalled = null
    e.economy.treasuryUsd -= bill
    p.paidUsd += bill
    if (p.way === 'import') s.entities[p.partnerId!].economy.treasuryUsd += bill * 0.15
    p.part = round(p.part + step, 4)
    if (turn < p.firstTurn) continue
    const ready = Math.min(p.quantity - p.done, Math.floor(p.part + 1e-3))
    if (ready <= 0) continue
    const first = p.done === 0
    a.add(e, ready)
    p.part = round(Math.max(0, p.part - ready), 4)
    p.done += ready
    if (p.done < p.quantity) { if (first) tell(p, 'first'); continue }
    p.status = 'completed'
    p.endTurn = turn
    learn(s, p)
    tell(p, 'done')
  }
}
/** What a finished programme leaves behind: know-how, and ties. */
function learn(s: WorldState, p: ArmsProgramme): void {
  const arms = powerOf(s, p.ownerId)?.arms
  const e = s.entities[p.ownerId]
  const weight = clamp((p.quantity * p.unitUsd) / Math.max(1, defenceBudgetUsd(e)), 0.02, 1)
  if (arms && p.way !== 'import') arms.home = round(clamp(arms.home + weight * { domestic: 0.02, joint: 0.05, licence: 0.06 }[p.way], 0, 0.97), 3)
  if (arms && p.way === 'import' && p.partnerId) { const by = Math.min(0.1, weight * 0.15); for (const k of Object.keys(arms.from)) arms.from[k] = round(arms.from[k] * (1 - by), 3); arms.home = round(arms.home * (1 - by), 3); arms.from[p.partnerId] = round((arms.from[p.partnerId] ?? 0) + by, 3) }
  const other = p.partnerId ? s.entities[p.partnerId] : null
  const gap = other ? Math.max(0, other.military.techLevel - e.military.techLevel) : 0
  e.military.techLevel = round(clamp(e.military.techLevel + weight * 1.2 + gap * 0.05, 0, 100), 2)
  if (other && p.way === 'joint') other.military.techLevel = round(clamp(other.military.techLevel + 0.3, 0, 100), 2)
  if (p.partnerId) adjustOpinion(s, p.ownerId, p.partnerId, 3)
}

// ---------------------------------------------------------- other governments
/** What a country most needs, can pay for and can get: requirement times
 *  affordability, in the cheapest way open to it. */
export function choosePurchase(s: WorldState, e: WorldEntity, rng: () => number): { item: string; way: Way; partner: string | null; quantity: number } | null {
  const budget = defenceBudgetUsd(e)
  const purse = Math.min(e.economy.treasuryUsd * 0.25, budget * 0.5)
  if (purse < 2e7) return null
  const w = DOCTRINE_WEIGHTS[e.military.doctrine ?? 'balanced']
  const f = forcesOf(e)
  const q = e.military.equipment
  const people = Math.max(5, e.military.personnelActive / 1000)
  const threat = (dangersOf(s, e.id)[0]?.threat ?? 20) / 50
  // How thin each kind is against an army of this size.
  const thin: Record<string, number> = {
    tank: 5 / (1 + q.tanks / people), ifv: 7 / (2 + f.ifv / people), apc: 5 / (2 + f.apc / people), artillery: 5 / (1 + q.artillery / people), rockets: 1 / (0.3 + f.rocketArtillery / people), air_defence: 1.6 / (0.4 + f.airDefence / people),
    ammunition: f.munitions < 45 ? 4 : 0.2, multirole: 2.4 / (0.6 + q.aircraft / people), fighter: 2 / (0.6 + q.aircraft / people), helicopter: 1.5 / (0.6 + f.helicopters / people), transport: f.logistics < 55 ? 1.2 : 0.4, recon: 0.4, awacs: q.aircraft > 100 ? 0.5 : 0,
    frigate: q.ships >= 8 ? 1 : 0, corvette: q.ships >= 3 ? 1.1 : 0, submarine: q.ships >= 25 ? 0.9 : 0, destroyer: q.ships >= 60 ? 1 : 0, amphibious: q.ships >= 60 && e.military.doctrine === 'expeditionary' ? 0.7 : 0, support: q.ships >= 30 ? 0.4 : 0, carrier: q.ships >= 200 ? 0.25 : 0,
  }
  const l = Object.entries(thin).map(([item, need]) => ({ item, v: need * w[ARMS[item].arm] ** 3 * (0.6 + threat * 0.5) * (0.6 + rng() * 0.8) })).filter((x) => x.v > 0.15 && ARMS[x.item].usd <= purse).sort((a, b) => b.v - a.v)
  for (const { item } of l.slice(0, 4)) {
    const quantity = Math.max(1, Math.min(ARMS[item].lot * 3, Math.floor(purse / (ARMS[item].usd * 1.25))))
    const way = wayFor(s, e.id, item, quantity)
    if (way && !programmeProblem(s, e.id, item, way.way, way.partner, quantity)) return { item, ...way, quantity }
  }
  return null
}
function wayFor(s: WorldState, id: string, item: string, quantity: number): { way: Way; partner: string | null } | null {
  const sellers = bestPartners(s, id, item, 'import').slice(0, 4)
  if (canBuild(s, id, item)) {
    // Allies of the same rank share the cost of what is expensive.
    const mate = ARMS[item].usd >= 80 * M && quantity >= 6 ? bestPartners(s, id, item, 'joint').find((x) => areAllied(s, id, x)) : null
    return mate ? { way: 'joint', partner: mate } : { way: 'domestic', partner: null }
  }
  if (homeShare(s, id) >= 0.12 && quantity >= 10) { const l = bestPartners(s, id, item, 'licence')[0]; if (l) return { way: 'licence', partner: l } }
  return sellers[0] ? { way: 'import', partner: sellers[0] } : null
}
const MAKERS = ['USA', 'CHN', 'RUS', 'FRA', 'DEU', 'GBR', 'KOR', 'ITA', 'ISR', 'TUR', 'ESP', 'SWE', 'JPN', 'IND', 'BRA', 'UKR', 'POL', 'IRN']
/** Countries that would agree, the best offer first. */
export function bestPartners(s: WorldState, id: string, item: string, way: Exclude<Way, 'domestic'>): string[] {
  const from = powerOf(s, id)?.arms.from ?? {}
  return [...new Set([...MAKERS, ...Object.keys(from)])].filter((x) => s.entities[x] && x !== id && !partnerRefuses(s, id, x, item, way))
    .map((x) => ({ x, v: opinionOf(s, x, id) / 50 + (from[x] ?? 0) * 3 + (pactBetween(s, x, id) ? 1 : 0) + s.entities[x].military.techLevel / 60 }))
    .sort((a, b) => b.v - a.v).map((x) => x.x)
}
