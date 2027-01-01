import type { Formation, WorldState } from '@/domain/schemas'
import { forcesOf } from '../../modules/military'
import { landArea } from '../../victory'
import { GOOD_INDEX } from '../goods'
import { clamp, round } from '../ids'
import { transportIndex } from '../infra'
import { areAllied } from '../relations'
import { coastsOf, SEA } from '../navy/seas'
import { fleetsIn, fleetPower } from '../navy/fleets'
import { enemiesOf } from '../geopolitics'
import { capitalPoint, capitalRegion, km, landWay, pointOf } from '../ops/geo'
import { formationsOf, isStaff, menOf } from './field'

/**
 * Supply. What a formation gets is what the country has (fuel, ammunition,
 * food, spare parts), what it can carry (transport, roads and railways) and
 * whether the way there is open. Everything is read from what the rest of
 * the game already tracks; only the supply of each formation is stored.
 */
export interface Stocks { fuel: number; ammunition: number; food: number; spares: number; transport: number; infrastructure: number; overall: number }
export function stocksOf(s: WorldState, id: string): Stocks {
  const e = s.entities[id]
  const n = s.sim?.nations[id]
  const f = forcesOf(e)
  const r = e.military.ready
  const missing = (g: 'grain' | 'food') => (n ? n.trade.shortage[GOOD_INDEX[g]] / Math.max(0.01, n.trade.cons[GOOD_INDEX[g]]) : 0)
  const perKm2 = n ? transportIndex(n.infra) / Math.max(50, landArea(e) / 1000) : 1
  const x = {
    fuel: r?.fuel ?? 85, ammunition: f.munitions, food: clamp(96 - (missing('food') + missing('grain')) * 130, 0, 100), spares: r?.spares ?? 80, transport: f.logistics,
    infrastructure: clamp(38 + 20 * Math.log10(1 + perKm2), 10, 98),
  }
  // The scarcest of them holds everything else up.
  const l = Object.values(x)
  const overall = l.reduce((a, v) => a + v, 0) / l.length * 0.6 + Math.min(...l) * 0.4
  return { ...(Object.fromEntries(Object.entries(x).map(([k, v]) => [k, round(v, 1)])) as Omit<Stocks, 'overall'>), overall: round(overall, 1) }
}

export type RouteState = 'open' | 'strained' | 'cut'
export interface Route { state: RouteState; km: number; way: 'home' | 'land' | 'sea' | 'air'; why: string }
/** The way supplies take from home to where a formation stands. */
export function routeTo(s: WorldState, id: string, regionId: string): Route {
  const cap = capitalRegion(s, id)
  const to = pointOf(s, regionId)
  if (!cap || !to) return { state: 'open', km: 0, way: 'home', why: 'at home' }
  const d = Math.round(km(capitalPoint(s, id), to))
  if (regionId === cap) return { state: 'open', km: 0, way: 'home', why: 'at the capital' }
  if (landWay(s, cap, regionId, (c) => c === id || areAllied(s, id, c))) return { state: d > 3000 ? 'strained' : 'open', km: d, way: 'land', why: d > 3000 ? 'a very long way by road and rail' : 'by road and rail' }
  // No way over land: by sea, unless an enemy fleet stands in front of our ports.
  const ports = coastsOf(s, id)
  // The coast has to be near the region itself, not just its country's.
  const there = coastsOf(s, s.regions[regionId]?.countryId ?? id).filter((x) => km([SEA[x].lon, SEA[x].lat], to) < 1100)
  const foes = enemiesOf(s, id)
  if (ports.length && there.length) {
    const ours = [...ports, ...there].reduce((a, x) => a + fleetsIn(s, x).filter((f) => f.ownerId === id).reduce((b, f) => b + fleetPower(s, f), 0), 0)
    const theirs = [...new Set([...ports, ...there])].reduce((a, x) => a + fleetsIn(s, x).filter((f) => foes.includes(f.ownerId)).reduce((b, f) => b + fleetPower(s, f), 0), 0)
    if (theirs > ours * 2 && theirs > 0) return { state: 'cut', km: d, way: 'sea', why: 'enemy warships block the sea route' }
    return { state: theirs > 0 || d > 4000 ? 'strained' : 'open', km: d, way: 'sea', why: theirs > 0 ? 'enemy warships threaten the sea route' : 'by sea' }
  }
  return s.entities[id].military.equipment.aircraft >= 40 ? { state: 'strained', km: d, way: 'air', why: 'only by air' } : { state: 'cut', km: d, way: 'air', why: 'surrounded: no road, port or enough aircraft' }
}
const LOSS: Record<RouteState, number> = { open: 1, strained: 0.78, cut: 0.35 }

/** What reaches a formation, 0-100. */
export function supplyNow(stocks: Stocks, route: Route, f: Formation): number {
  const far = clamp(1 - Math.max(0, route.km - 500) / 9000 * (1.3 - stocks.transport / 130), 0.55, 1)
  // Heavy units need more fuel and parts than light ones.
  const heavy = ['armoured', 'mechanized', 'fighter', 'multirole', 'bomber'].includes(f.branch) ? Math.min(1, 0.75 + Math.min(stocks.fuel, stocks.spares) / 280) : 1
  return round(clamp(stocks.overall * 1.06 * LOSS[route.state] * far * heavy, 0, 100), 1)
}
/** Monthly: every formation's supply, and the country's average. */
export function advanceSupply(s: WorldState, id: string, trouble: (f: Formation, route: Route) => void): void {
  const e = s.entities[id]
  const l = formationsOf(s, id).filter((f) => !isStaff(f))
  if (!l.length) return
  const stocks = stocksOf(s, id)
  const routes = new Map<string, Route>()
  let men = 0
  let sum = 0
  for (const f of l) {
    const garrison = f.task === 'garrison' && f.regionId === f.homeRegionId
    const route = garrison ? { state: 'open' as const, km: 0, way: 'home' as const, why: 'at its base' } : (routes.get(f.regionId) ?? routeTo(s, id, f.regionId))
    routes.set(f.regionId, route)
    const goal = supplyNow(stocks, route, f)
    const was = f.supply
    f.supply = round(f.supply + (goal - f.supply) * 0.5, 1)
    if (was >= 40 && f.supply < 40 && !garrison) trouble(f, route)
    // Troops in the field weigh more than those in barracks.
    const w = Math.max(200, menOf(e, f)) * (garrison ? 1 : 3)
    men += w
    sum += f.supply * w
  }
  e.military.supplied = round(sum / men, 1)
}
/** Extra convoys and stocks: what it costs. */
export const pushCost = (s: WorldState, id: string): number => Math.round(Math.max(5e6, (s.entities[id].economy.gdpUsd * s.entities[id].economy.militarySpendingPctOfGdp) / 100 * 0.02))
export function supplyPush(s: WorldState, id: string): void {
  const e = s.entities[id]
  const f = (e.military.forces ??= forcesOf(e))
  e.economy.treasuryUsd -= pushCost(s, id)
  f.logistics = round(clamp(f.logistics + 5, 0, 100), 1)
  f.munitions = round(clamp(f.munitions + 6, 0, 100), 1)
  for (const x of formationsOf(s, id)) x.supply = round(clamp(x.supply + 8, 0, 100), 1)
}
