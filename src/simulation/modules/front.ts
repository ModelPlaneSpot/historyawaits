import type { War, WorldEntity, WorldState } from '@/domain/schemas'
import graphData from '@/data/generated/regionGraph.json'
import terrainData from '@/data/generated/terrain.json'
import areasData from '@/data/generated/regionAreas.json'
import { doctrineFor } from '@/igpt/doctrines'
import { advantageOf, militaryStrength, styleOf, type Advantage } from './military'
import { canCampaign, guardMen, massedMen, supplyFactor } from '../sim/mil/field'
import { homeRegions, transferRegion } from './territory'
import { landOf } from './sovereignty'
import { demilitarized } from './peace'
import { TICK_DAYS } from '../gameDate'

/**
 * The ground war. Each region is fought over: an assault builds up from 0
 * to 100% and the region falls when it gets there. How fast depends on:
 *  - the force ratio on that sector: the attacker's committed share of its
 *    strength, split over the axes it attacks on, against the defender's
 *    strength spread along its front, with the defender's advantage;
 *  - terrain (the country's ground, from the CIA World Factbook), the
 *    region's size, cities (population) and the capital;
 *  - supply: distance from the attacker's capital, and whether it can reach
 *    the region over land at all -- otherwise only by sea or air, and only
 *    with the navy or air force for it;
 *  - entrenchment: ground held a long time is dug in.
 * You can only attack regions next to ground your side holds, so a front
 * line forms and moves. Both sides take casualties every day of fighting,
 * which wears down the armies and builds war weariness.
 *
 * Without an offensive, the front is quiet: patrols and shelling, light
 * losses, and assaults lose ground. AI countries launch offensives when
 * they are clearly stronger and not worn out; the player orders them.
 */

const GRAPH = graphData as unknown as Record<string, (number | string)[]>
const TERRAIN = terrainData as unknown as Record<string, number>
const AREAS = areasData as unknown as Record<string, number>

export const DEFENDER_ADVANTAGE = 1.5
const BASE_PROGRESS = 9 // % a tick on a typical region at a 2:1 advantage
const LOG_KEPT = 14

export type Front = NonNullable<War['front']>

export function neighbours(regionId: string): string[] {
  return (GRAPH[regionId]?.slice(2) as string[] | undefined) ?? []
}

function centre(state: WorldState, regionId: string): [number, number] | null {
  const g = GRAPH[regionId]
  if (g) return [g[0] as number, g[1] as number]
  const e = state.entities[state.regions[regionId]?.countryId ?? '']
  return e ? [e.latlng[1], e.latlng[0]] : null
}

function km(a: [number, number], b: [number, number]): number {
  const r = Math.PI / 180
  const dLat = (b[1] - a[1]) * r
  const dLon = (b[0] - a[0]) * r
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLon / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}

function capitalOf(state: WorldState, id: string): [number, number] | null {
  const e = state.entities[id]
  if (!e) return null
  const cap = homeRegions(state).capital.get(id)
  return (cap ? centre(state, cap) : null) ?? [e.latlng[1], e.latlng[0]]
}

export function sideOf(war: War, id: string): string[] {
  return war.attackerIds.includes(id) ? war.attackerIds : war.defenderIds
}
export function enemySideOf(war: War, id: string): string[] {
  return war.attackerIds.includes(id) ? war.defenderIds : war.attackerIds
}

export function ensureFront(state: WorldState, war: War): Front {
  if (!war.front) {
    const startStrength: Record<string, number> = {}
    for (const id of [...war.attackerIds, ...war.defenderIds]) {
      const e = state.entities[id]
      if (e) startStrength[id] = militaryStrength(e)
    }
    war.front = { progress: {}, losses: {}, weariness: {}, takenTurn: {}, startStrength, lastOrderTurn: null, log: [] }
  }
  const f = war.front
  // Countries that joined later.
  for (const id of [...war.attackerIds, ...war.defenderIds]) {
    const e = state.entities[id]
    if (e && f.startStrength[id] === undefined) f.startStrength[id] = militaryStrength(e)
  }
  return f
}

/** A side's fighting strength: armed forces, mobilisation, and how worn out it is. */
export function sideForce(state: WorldState, war: War, ids: string[]): number {
  const f = war.front
  let total = 0
  for (const id of ids) {
    const e = state.entities[id]
    if (!e) continue
    const mob = 0.6 + 0.4 * Math.min(100, e.military.mobilizationLevel) / 100
    const worn = 1 - 0.45 * Math.min(100, f?.weariness[id] ?? 0) / 100
    // Knowing where the enemy is, from the intelligence service.
    const enemy = (war.attackerIds.includes(id) ? war.defenderIds : war.attackerIds)[0]
    const known = 1 + 0.08 * Math.min(1, (state.sim?.nations[id]?.intel.coverage[enemy] ?? 0) / 100)
    total += militaryStrength(e) * mob * worn * known * supplyFactor(e)
  }
  // Whoever holds the skies sees more, moves freely and strikes first.
  const air = (war.air ?? 0) * (war.attackerIds.includes(ids[0]) ? 1 : -1)
  return total * (1 + 0.18 * air)
}

/** Superiority speeds an advance up; it never decides it alone. */
const PACE: Record<Advantage, number> = { even: 1, edge: 1, major: 1.1, overwhelming: 1.2, decisive: 1.3 }

/** Season and climate: how much of the usual pace is possible. */
export function weatherAt(lat: number, turn: number): { pace: number; why: string | null } {
  const month = Math.floor((((turn * TICK_DAYS) % 365.25) / 365.25) * 12)
  const season = lat >= 0 ? month : (month + 6) % 12
  const a = Math.abs(lat)
  if (a >= 47 && (season <= 1 || season === 11)) return { pace: 0.8, why: 'winter weather' }
  if (a >= 45 && (season === 2 || season === 3 || season === 9 || season === 10)) return { pace: 0.9, why: a >= 48 ? 'mud and rain' : null }
  if (a <= 25 && season >= 5 && season <= 8) return { pace: 0.87, why: 'seasonal rains' }
  return { pace: 1, why: null }
}

/** Capitals and bases abroad a country can supply its forces from. */
function supplyPoints(state: WorldState, id: string): [number, number][] {
  const home = capitalOf(state, id)
  const out: [number, number][] = home ? [home] : []
  for (const t of Object.values(state.treaties)) if (t.active && t.base?.operatorId === id) {
    const c = capitalOf(state, t.base.hostId)
    if (c) out.push(c)
  }
  return out
}

/** Enough navy or air force to fight where there is no land border. */
function canProject(e: WorldEntity | undefined): boolean {
  return !!e && (e.military.equipment.ships >= 15 || e.military.equipment.aircraft >= 200)
}

export interface FrontTarget {
  regionId: string
  /** No land route: reached by sea or air. */
  expedition: boolean
}

/** The enemy-held regions `ids`' side can attack: those next to ground it
 *  holds; failing that (no shared border), the nearest one, by sea or air,
 *  if it has the navy or air force to get there. */
export function frontTargets(state: WorldState, war: War, ids: string[]): FrontTarget[] {
  const enemy = war.attackerIds.includes(ids[0]) ? war.defenderIds : war.attackerIds
  const mine = new Set(ids)
  const enemyHeld: string[] = []
  for (const id of enemy) for (const r of state.entities[id]?.territoryRegionIds ?? []) if (state.regions[r] && enemy.includes(state.regions[r].controllerId)) enemyHeld.push(r)
  const land = enemyHeld.filter((r) => neighbours(r).some((n) => mine.has(state.regions[n]?.controllerId ?? '')))
  if (land.length) return land.map((regionId) => ({ regionId, expedition: false }))
  const lead = ids.find((id) => canProject(state.entities[id]))
  if (!lead || !enemyHeld.length) return []
  const home = capitalOf(state, lead)
  if (!home) return []
  let best: string | null = null
  let bestD = Infinity
  for (const r of enemyHeld) {
    const c = centre(state, r)
    const d = c ? km(home, c) : Infinity
    if (d < bestD) {
      bestD = d
      best = r
    }
  }
  return best ? [{ regionId: best, expedition: true }] : []
}

/** How hard a region is to take, as a multiple of open ground. */
export function defenceOf(state: WorldState, war: War, regionId: string, turn: number): { mult: number; slow: number; why: string[] } {
  const r = state.regions[regionId]
  const why: string[] = []
  const terrain = TERRAIN[landOf(r)] ?? 1
  if (terrain >= 1.25) why.push('mountains')
  else if (terrain > 1.05) why.push('rough ground')
  // Built-up ground: street fighting is slow, and worse the denser it is.
  const owner = state.entities[r?.countryId ?? '']
  const people = (r?.populationShare ?? 0) * (owner?.population.total ?? 0)
  const density = people / Math.max(30, AREAS[regionId] ?? 20000)
  let urban = 1 + Math.max(0, Math.min(2, Math.log10(Math.max(1, density) / 150)))
  if (urban > 1.3) why.push(density > 2000 ? 'dense urban fighting' : 'cities')
  if (r?.isCapitalRegion) {
    urban *= 1.3
    why.push('the capital')
  }
  const since = turn - (war.front?.takenTurn[regionId] ?? war.startTurn - 15)
  const dug = 1 + Math.min(0.5, Math.max(0, since) / 240)
  if (dug > 1.25) why.push('entrenched defenders')
  const guard = guardOf(state, war, regionId)
  if (guard > 1.05) why.push('reinforced positions')
  // Ground its owner had to leave without fortifications.
  if (r && demilitarized(state, regionId)) {
    why.push('a demilitarised zone')
    return { mult: terrain * urban * 0.75, slow: urban ** 1.4 * Math.sqrt(terrain), why }
  }
  // Streets and mountains take time to clear whatever the odds.
  return { mult: terrain * urban * dug * guard, slow: urban ** 1.4 * Math.sqrt(terrain), why }
}

/** Troops sent there on purpose (sim/ops): up to a quarter harder to take. */
function guardOf(state: WorldState, war: War, regionId: string): number {
  const holder = state.regions[regionId]?.controllerId ?? ''
  const side = sideOf(war, holder)
  let men = 0
  for (const o of state.sim?.ops?.list ?? []) if (o.status === 'active' && o.regionIds[0] === regionId && side.includes(o.ownerId) && ['border', 'staging', 'reinforcement', 'air_defence'].includes(o.kind)) men += o.personnel
  // Divisions that stand there (sim/mil).
  for (const id of side) men += guardMen(state, id, regionId) * 0.5
  return 1 + 0.25 * Math.min(1, men / 20000)
}

/** Progress a tick takes on a region of this size, relative to a typical one. */
function sizeFactor(regionId: string): number {
  const a = AREAS[regionId] ?? 20000
  return Math.max(0.35, Math.min(2.2, Math.sqrt(20000 / Math.max(50, a))))
}

function supplyFor(state: WorldState, byId: string, regionId: string, expedition: boolean): number {
  const c = centre(state, regionId)
  const points = c ? supplyPoints(state, byId).map((p) => km(p, c)) : []
  const d = points.length ? Math.min(...points) : 0
  const logistics = state.entities[byId]?.military.forces?.logistics ?? 60
  const s = (0.9 + logistics / 600) * Math.max(0.5, Math.min(1, 1.1 - d / 4000))
  return expedition ? s * 0.45 : s
}

export interface AssaultResult {
  regionId: string
  before: number
  after: number
  captured: boolean
  ratio: number
  attackerLost: number
  defenderLost: number
  why: string[]
}

function addLoss(state: WorldState, war: War, ids: string[], personnel: number): number {
  const f = ensureFront(state, war)
  const people = ids.map((id) => state.entities[id]).filter((e): e is WorldEntity => !!e)
  const total = people.reduce((s, e) => s + e.military.personnelActive, 0)
  if (total <= 0 || personnel <= 0) return 0
  let lost = 0
  for (const e of people) {
    const share = e.military.personnelActive / total
    const p = Math.min(e.military.personnelActive, Math.round(personnel * share))
    const frac = p / Math.max(1, e.military.personnelActive)
    const q = e.military.equipment
    const t = Math.round(q.tanks * frac * 1.6)
    const a = Math.round(q.artillery * frac * 1.2)
    const air = Math.round(q.aircraft * frac * 0.5)
    e.military.personnelActive -= p
    q.tanks = Math.max(0, q.tanks - t)
    q.artillery = Math.max(0, q.artillery - a)
    q.aircraft = Math.max(0, q.aircraft - air)
    const rest = e.military.forces
    if (rest) for (const k of ['ifv', 'apc', 'rocketArtillery', 'airDefence', 'helicopters'] as const) rest[k] = Math.max(0, Math.round(rest[k] * (1 - Math.min(0.9, frac * 1.2))))
    const l = (f.losses[e.id] ??= { personnel: 0, tanks: 0, artillery: 0, aircraft: 0 })
    l.personnel += p
    l.tanks += t
    l.artillery += a
    l.aircraft += air
    // Weariness: losses against the size of the army, and a steady toll.
    f.weariness[e.id] = Math.min(100, (f.weariness[e.id] ?? 0) + (p / Math.max(1000, e.military.personnelActive + p)) * 90)
    lost += p
  }
  return lost
}

/** One tick (or one ordered push, intensity > 1) of an assault on a region. */
export function assault(state: WorldState, war: War, byId: string, target: FrontTarget, share: number, intensity: number, turn: number, frontWidth: number): AssaultResult {
  const f = ensureFront(state, war)
  const mine = sideOf(war, byId)
  const enemy = enemySideOf(war, byId)
  const { mult, slow, why } = defenceOf(state, war, target.regionId, turn)
  const supply = supplyFor(state, byId, target.regionId, target.expedition)
  // Divisions gathered next to the target, and how the army is taught to attack.
  const near = neighbours(target.regionId)
  const massed = 1 + 0.12 * Math.min(1, mine.reduce((n, id) => n + massedMen(state, id, near), 0) / 30000)
  const fa = sideForce(state, war, mine) * share * supply * massed * styleOf(state.entities[byId]).attack
  // The defender spreads its army along the front, keeping some in reserve.
  const spread = Math.max(1, frontWidth) ** 0.8
  const fd = (sideForce(state, war, enemy) * DEFENDER_ADVANTAGE * mult * styleOf(state.entities[state.regions[target.regionId]?.controllerId ?? '']).defend) / spread
  const ratio = fd > 0 ? fa / fd : 10
  const p = f.progress[target.regionId]
  const before = p && mine.includes(p.by) ? p.pct : 0
  const sky = weatherAt(centre(state, target.regionId)?.[1] ?? 0, turn)
  if (sky.why) why.push(sky.why)
  const pace = PACE[advantageOf(sideForce(state, war, mine) / Math.max(1, sideForce(state, war, enemy)))] * sky.pace
  const gain = BASE_PROGRESS * pace * Math.max(-0.5, Math.min(2.5, (ratio - 0.9) / 1.1)) * sizeFactor(target.regionId) * intensity / slow
  const after = Math.max(0, Math.min(100, before + gain))
  if (target.expedition) why.push('no land route (by sea and air)')
  if (supply < 0.8 && !target.expedition) why.push('long supply lines')
  if ((state.entities[byId]?.military.forces?.munitions ?? 100) < 25) why.push('ammunition running short')

  // Casualties among the troops actually in contact; the side with the
  // worse odds bleeds more.
  const committed = mine.reduce((s, id) => s + (state.entities[id]?.military.personnelActive ?? 0), 0) * share
  const holding = enemy.reduce((s, id) => s + (state.entities[id]?.military.personnelActive ?? 0), 0) / spread
  const attackers = Math.min(committed, holding * 4 + 2000)
  const defenders = Math.min(holding, committed + 1000)
  const k = Math.max(0.3, Math.min(3, ratio))
  const attackerLost = addLoss(state, war, mine, attackers * 0.0011 * intensity * Math.min(3, 1 / Math.sqrt(k)))
  const defenderLost = addLoss(state, war, enemy, defenders * 0.0011 * intensity * Math.sqrt(k))

  let captured = false
  if (after >= 100) {
    captured = true
    transferRegion(state, target.regionId, byId)
    delete f.progress[target.regionId]
    f.takenTurn[target.regionId] = turn
    if (!war.contestedRegionIds.includes(target.regionId)) war.contestedRegionIds.push(target.regionId)
    // The people of a lost home region feel it.
    const r = state.regions[target.regionId]
    const owner = r?.countryId
    if (owner && enemy.includes(owner)) f.weariness[owner] = Math.min(100, (f.weariness[owner] ?? 0) + (r.populationShare ?? 0) * 40 + (r.isCapitalRegion ? 15 : 0))
  } else if (after > 0) f.progress[target.regionId] = { by: byId, pct: after }
  else delete f.progress[target.regionId]
  return { regionId: target.regionId, before, after, captured, ratio, attackerLost, defenderLost, why }
}

/** Number of axes an offensive can attack on at once. */
export function axesFor(commitmentPct: number): number {
  return 1 + Math.floor(Math.min(100, commitmentPct) / 35)
}

/** Picks the regions an offensive attacks: assaults already under way,
 *  the objectives (or the front regions nearest them), then the weakest
 *  points nearest the enemy capital. */
export function chooseTargets(state: WorldState, war: War, byId: string, axes: number, turn: number): FrontTarget[] {
  const targets = frontTargets(state, war, sideOf(war, byId))
  if (targets.length <= axes) return targets
  const f = war.front
  const objectives = war.offensive?.byId === byId ? war.offensive.objectiveRegionIds.filter((id) => state.regions[id]) : []
  const enemyCap = capitalOf(state, enemySideOf(war, byId)[0])
  const score = (t: FrontTarget) => {
    let s = 0
    const p = f?.progress[t.regionId]
    if (p && sideOf(war, byId).includes(p.by)) s += 50 + p.pct
    const c = centre(state, t.regionId)
    for (const o of objectives) {
      if (o === t.regionId) s += 400
      const oc = centre(state, o)
      if (c && oc) s += Math.max(0, 200 - km(c, oc) / 5)
    }
    if (c && enemyCap) s += Math.max(0, 60 - km(c, enemyCap) / 20)
    s -= defenceOf(state, war, t.regionId, turn).mult * 20
    return s
  }
  return [...targets].sort((a, b) => score(b) - score(a)).slice(0, axes)
}

export function logFront(war: War, turn: number, text: string): void {
  const f = war.front
  if (!f) return
  f.log.push({ turn, text })
  if (f.log.length > LOG_KEPT) f.log.splice(0, f.log.length - LOG_KEPT)
}

export interface TickResult {
  captures: { regionId: string; byId: string }[]
  offensiveStarted: string | null
}

/** One tick of the ground war. */
export function stepFront(state: WorldState, war: War, turn: number, rng: () => number): TickResult {
  const f = ensureFront(state, war)
  const out: TickResult = { captures: [], offensiveStarted: null }
  const offensiveOn = !!war.offensive && war.offensive.untilTurn >= turn && !!state.entities[war.offensive.byId]

  // AI commanders go on the offensive when clearly stronger and not worn out.
  if (!offensiveOn) {
    for (const side of [war.attackerIds, war.defenderIds]) {
      const lead = side.find((id) => state.entities[id] && !state.entities[id].isPlayerControlled)
      if (!lead || side.some((id) => state.entities[id]?.isPlayerControlled)) continue
      const other = side === war.attackerIds ? war.defenderIds : war.attackerIds
      const odds = sideForce(state, war, side) / Math.max(1, sideForce(state, war, other) * DEFENDER_ADVANTAGE)
      const worn = f.weariness[lead] ?? 0
      const d = doctrineFor(state.entities[lead])
      const wants = odds >= 1.05 && worn < 70 && canCampaign(state.entities[lead]) && rng() < (0.05 + d.aggression * 0.1) * Math.min(2, odds - 0.6) * styleOf(state.entities[lead]).offensive
      if (!wants || !frontTargets(state, war, side).length) continue
      const pct = Math.round(Math.min(80, 30 + 25 * Math.min(2, odds - 1)))
      war.offensive = { byId: lead, sinceTurn: turn, untilTurn: turn + 20, commitmentPct: pct, objectiveRegionIds: [] }
      out.offensiveStarted = lead
      logFront(war, turn, `${state.entities[lead].name} launched an offensive with ${pct}% of its forces.`)
      break
    }
  }

  const attacked = new Set<string>()
  const o = war.offensive && war.offensive.untilTurn >= turn ? war.offensive : null
  if (o && state.entities[o.byId]) {
    const axes = axesFor(o.commitmentPct)
    const targets = chooseTargets(state, war, o.byId, axes, turn)
    const width = frontTargets(state, war, enemySideOf(war, o.byId)).length || targets.length
    for (const t of targets) {
      const r = assault(state, war, o.byId, t, o.commitmentPct / 100 / Math.max(1, targets.length), 1, turn, width)
      attacked.add(t.regionId)
      if (r.captured) {
        out.captures.push({ regionId: t.regionId, byId: o.byId })
        o.objectiveRegionIds = o.objectiveRegionIds.filter((x) => x !== t.regionId)
      }
    }
  } else {
    // A quiet front: shelling and patrols.
    const a = war.attackerIds.reduce((s, id) => s + (state.entities[id]?.military.personnelActive ?? 0), 0)
    const d = war.defenderIds.reduce((s, id) => s + (state.entities[id]?.military.personnelActive ?? 0), 0)
    const front = Math.min(a, d) * 0.00025
    addLoss(state, war, war.attackerIds, front)
    addLoss(state, war, war.defenderIds, front)
  }
  // Assaults not kept up lose ground as defenders regroup.
  for (const [id, p] of Object.entries(f.progress)) {
    if (attacked.has(id)) continue
    p.pct -= 2
    if (p.pct <= 0) delete f.progress[id]
  }
  // A long war wears everyone down; losing it, more so.
  for (const id of [...war.attackerIds, ...war.defenderIds]) {
    const e = state.entities[id]
    if (!e) continue
    f.weariness[id] = Math.min(100, (f.weariness[id] ?? 0) + 0.04)
    const w = f.weariness[id]
    e.military.morale += ((80 - w * 0.5) - e.military.morale) * 0.02
    if (w > 40) e.government.stability = Math.max(0, e.government.stability - (w - 40) * 0.0015)
  }
  return out
}

/** Share (by population) of `ownerIds`' home regions held by `holderIds`. */
export function heldPopShare(state: WorldState, ownerIds: string[], holderIds: string[]): number {
  let total = 0
  let held = 0
  const home = homeRegions(state).home
  for (const owner of ownerIds) for (const id of home.get(owner) ?? []) {
    const r = state.regions[id]
    if (!r) continue
    const w = Math.max(0.001, r.populationShare)
    total += w
    if (holderIds.includes(r.controllerId)) held += w
  }
  return total > 0 ? held / total : 0
}

export function capitalHeldBy(state: WorldState, ownerId: string, holderIds: string[]): boolean {
  const cap = state.regions[homeRegions(state).capital.get(ownerId) ?? '']
  return !!cap && holderIds.includes(cap.controllerId)
}

/** The war score from the ground held, the capital and the losses. */
export function scoreWar(state: WorldState, war: War): number {
  const f = ensureFront(state, war)
  const gain = heldPopShare(state, war.defenderIds, war.attackerIds)
  const loss = heldPopShare(state, war.attackerIds, war.defenderIds)
  const lostBy = (ids: string[]) => ids.reduce((s, id) => s + (f.losses[id]?.personnel ?? 0), 0)
  const la = lostBy(war.attackerIds)
  const ld = lostBy(war.defenderIds)
  const lossTerm = la + ld > 0 ? ((ld - la) / (la + ld)) * Math.min(1, (la + ld) / 20000) : 0
  const cap = capitalHeldBy(state, war.defenderIds[0], war.attackerIds) ? 12 : 0
  const capLost = capitalHeldBy(state, war.attackerIds[0], war.defenderIds) ? 12 : 0
  const target = 75 * (gain - loss) + 25 * lossTerm + cap - capLost
  return Math.max(-100, Math.min(100, target))
}

/** How a side's army stands against its strength when the war began. */
export function armyLeft(state: WorldState, war: War, ids: string[]): number {
  const f = ensureFront(state, war)
  const start = ids.reduce((s, id) => s + (f.startStrength[id] ?? 0), 0)
  const now = ids.reduce((s, id) => s + (state.entities[id] ? militaryStrength(state.entities[id]) : 0), 0)
  return start > 0 ? now / start : 1
}

/** Short description of the odds for reports. */
export function oddsText(ratio: number): string {
  if (ratio >= 3) return 'your forces heavily outmatch the defenders on this sector'
  if (ratio >= 1.8) return 'your forces have a clear edge on this sector'
  if (ratio >= 1.1) return 'your forces have a slight edge'
  if (ratio >= 0.9) return 'the sides are evenly matched'
  return 'the defenders are holding: your forces are outmatched here'
}
