import type { LonLat, Operation, WorldState } from '@/domain/schemas'
import graphData from '@/data/generated/regionGraph.json'
import { TICK_DAYS } from '../../gameDate'
import { homeRegions } from '../../modules/territory'
import { coastsOf, distanceKm, routeBetween, SEA } from '../navy/seas'
import { areAllied } from '../relations'

/** Where things are, and the way from one place to another. */
const GRAPH = graphData as unknown as Record<string, (number | string)[]>
const r2 = (v: number) => Math.round(v * 100) / 100
export const next = (regionId: string): string[] => (GRAPH[regionId]?.slice(2) as string[] | undefined) ?? []
export const km = (a: LonLat, b: LonLat): number => distanceKm(a[1], a[0], b[1], b[0])

export function pointOf(state: WorldState, regionId: string): LonLat | null {
  const g = GRAPH[regionId]
  if (g) return [r2(g[0] as number), r2(g[1] as number)]
  const e = state.entities[state.regions[regionId]?.countryId ?? '']
  return e ? [r2(e.latlng[1]), r2(e.latlng[0])] : null
}
export const capitalRegion = (state: WorldState, id: string): string | null => homeRegions(state).capital.get(id) ?? state.entities[id]?.territoryRegionIds[0] ?? null
export function capitalPoint(state: WorldState, id: string): LonLat {
  const cap = capitalRegion(state, id)
  const p = cap ? pointOf(state, cap) : null
  if (p) return p
  const e = state.entities[id]
  return e ? [r2(e.latlng[1]), r2(e.latlng[0])] : [0, 0]
}
/** Regions `id` holds that touch ground held by `other`, nearest the middle first. */
export function borderRegions(state: WorldState, id: string, other: string): string[] {
  const l = (state.entities[id]?.territoryRegionIds ?? []).filter((r) => next(r).some((n) => state.regions[n]?.controllerId === other))
  if (l.length < 3) return l
  const pts = l.map((r) => pointOf(state, r)!)
  const mid: LonLat = [pts.reduce((s, p) => s + p[0], 0) / l.length, pts.reduce((s, p) => s + p[1], 0) / l.length]
  return l.map((r, i) => ({ r, d: km(pts[i], mid) })).sort((a, b) => a.d - b.d).map((x) => x.r)
}
/** Countries with a land border, from who holds which region now. */
export function neighboursOf(state: WorldState, id: string): string[] {
  const out = new Set<string>()
  for (const r of state.entities[id]?.territoryRegionIds ?? []) for (const n of next(r)) {
    const c = state.regions[n]?.controllerId
    if (c && c !== id && state.entities[c]) out.add(c)
  }
  return [...out]
}

/** The shortest way over land through countries that let the troops pass. */
export function landWay(state: WorldState, from: string, to: string, ok: (controllerId: string) => boolean): LonLat[] | null {
  const goal = pointOf(state, to)
  const start = pointOf(state, from)
  if (!goal || !start || !GRAPH[from] || !GRAPH[to]) return null
  const dist = new Map<string, number>([[from, 0]])
  const prev = new Map<string, string>()
  const done = new Set<string>()
  // A small heap ordered by distance so far plus distance to go.
  const heap: [number, string][] = [[km(start, goal), from]]
  const push = (x: [number, string]) => {
    heap.push(x)
    for (let i = heap.length - 1; i > 0;) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p }
  }
  const pop = () => {
    const top = heap[0]
    const last = heap.pop()!
    if (heap.length) {
      heap[0] = last
      for (let i = 0; ;) { let s = i; for (const c of [2 * i + 1, 2 * i + 2]) if (c < heap.length && heap[c][0] < heap[s][0]) s = c; if (s === i) break; [heap[s], heap[i]] = [heap[i], heap[s]]; i = s }
    }
    return top
  }
  while (heap.length) {
    const cur = pop()[1]
    if (cur === to) break
    if (done.has(cur)) continue
    done.add(cur)
    const p = pointOf(state, cur)!
    for (const n of next(cur)) {
      const r = state.regions[n]
      if (!r || done.has(n) || (n !== to && !ok(r.controllerId))) continue
      const q = pointOf(state, n)!
      const d = dist.get(cur)! + km(p, q)
      if (d < (dist.get(n) ?? Infinity)) { dist.set(n, d); prev.set(n, cur); push([d + km(q, goal), n]) }
    }
  }
  if (!dist.has(to)) return null
  const way = [to]
  while (way[0] !== from) way.unshift(prev.get(way[0])!)
  return thin(way.map((r) => pointOf(state, r)!))
}
/** At most 14 points: a route needs its shape, not every district. */
function thin(l: LonLat[]): LonLat[] {
  const step = Math.ceil(l.length / 13)
  return step <= 1 ? l : l.filter((_, i) => i % step === 0 || i === l.length - 1)
}
const lengthOf = (path: LonLat[]): number => path.slice(1).reduce((s, p, i) => s + km(path[i], p), 0)
const LAND_KM_DAY = 130
const SEA_KM_DAY = 700
const ticks = (days: number) => Math.max(2, Math.ceil(days / TICK_DAYS))

export type Move = NonNullable<Operation['move']>
/** How forces of `id` get to a region: by road and rail where they may
 *  pass, by sea when they are many, otherwise by air. They set out from the
 *  capital, or from `start`. */
export function wayTo(state: WorldState, id: string, regionId: string, people: number, turn: number, air = false, start: { regionId: string; at: LonLat } | null = null): Move {
  const home = start?.regionId ?? capitalRegion(state, id)
  const from = start?.at ?? capitalPoint(state, id)
  const to = pointOf(state, regionId) ?? from
  const host = state.regions[regionId]?.controllerId ?? id
  if (!air && home) {
    const path = landWay(state, home, regionId, (c) => c === id || c === host || areAllied(state, id, c))
    if (path && lengthOf(path) < 4500) return { path, depart: turn, arrive: turn + ticks(2 + lengthOf(path) / LAND_KM_DAY), mode: 'land' }
    if (people >= 3000) {
      let best: { path: string[]; km: number } | null = null
      for (const a of coastsOf(state, id)) for (const b of coastsOf(state, host)) { const r = routeBetween(a, b); if (r && (!best || r.km < best.km)) best = r }
      if (best) {
        const p: LonLat[] = [from, ...best.path.map((s): LonLat => [SEA[s].lon, SEA[s].lat]), to]
        return { path: p, depart: turn, arrive: turn + ticks(3 + lengthOf(p) / SEA_KM_DAY), mode: 'sea' }
      }
    }
  }
  return { path: [from, to], depart: turn, arrive: turn + 2, mode: 'air' }
}

/** Where on its way a movement is at a moment (turns may be fractions, so
 *  the map can show it moving between two turns). */
export function along(m: Move, turn: number): { at: LonLat; heading: number } {
  const total = lengthOf(m.path)
  const f = Math.min(1, Math.max(0, (turn - m.depart) / Math.max(1, m.arrive - m.depart)))
  let left = total * f
  for (let i = 1; i < m.path.length; i++) {
    const a = m.path[i - 1]
    const b = m.path[i]
    const d = km(a, b)
    if (left <= d || i === m.path.length - 1) {
      const t = d > 0 ? Math.min(1, left / d) : 1
      let dLon = b[0] - a[0]
      if (dLon > 180) dLon -= 360
      if (dLon < -180) dLon += 360
      let lon = a[0] + dLon * t
      if (lon > 180) lon -= 360
      if (lon < -180) lon += 360
      return { at: [lon, a[1] + (b[1] - a[1]) * t], heading: Math.atan2(-(b[1] - a[1]), dLon) }
    }
    left -= d
  }
  return { at: m.path[m.path.length - 1], heading: 0 }
}
/** Where an operation is now. */
export const placeOf = (o: Operation, turn: number): { at: LonLat; heading: number | null } => (o.move && (o.status === 'moving' || o.status === 'returning') ? along(o.move, turn) : { at: o.at, heading: null })
