import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { geoPath, type GeoProjection } from 'd3-geo'
import type { ZoomTransform } from 'd3-zoom'
import { mesh } from 'topojson-client'
import type { GeometryCollection, Topology } from 'topojson-specification'
import type { WorldState } from '@/domain/schemas'
import { filterMarkers, findOp, frontOf, markersOf, visibleMarkers } from '@/simulation/sim/ops'
import { useLocalFacts } from '@/data/localFacts'
import { useGameStore } from '@/state/gameStore'
import { filtersOn, markersFor, selectedMarker, useOpsStore } from '@/state/opsStore'
import { useCinema } from '@/state/cinemaStore'
import { drawScene, place, type Hit, type Scene } from './opsLayer'

/** How long forces take on the screen from one turn to the next. */
const TRAVEL_MS = 1800
const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

interface Props {
  worldState: WorldState
  transform: ZoomTransform
  size: { width: number; height: number }
  projection: GeoProjection
  topology: Topology | null
  shapeOf: (regionId: string) => GeoJSON.Feature | null
  hits: RefObject<Hit[]>
}

/** The operations of the world, on a canvas above the map. It only draws:
 *  clicks are handled by MapView, through `hits`. */
export function OpsOverlay({ worldState, transform, size, projection, topology, shapeOf, hits }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const facts = useLocalFacts()
  const sites = facts?.regions ?? null
  const { countryId, sides, groups, occupation, selected, standing, expanded } = useOpsStore()
  const hidden = useCinema((c) => c.hidden)
  const spotlight = useCinema((c) => c.spotlight)
  const showFleets = useGameStore((s) => s.showFleets)
  // The state before this one, to travel from. A jump back (another save) is not a journey.
  const [pair, setPair] = useState<{ now: WorldState; prev: WorldState | null }>({ now: worldState, prev: null })
  if (pair.now !== worldState) setPair({ now: worldState, prev: worldState.turn > pair.now.turn ? pair.now : worldState.turn === pair.now.turn ? pair.prev : null })
  const prev = pair.now === worldState ? pair.prev : null

  const all = useMemo(() => markersFor(worldState, sites), [worldState, sites])
  const filter = useMemo(() => ({ countryId, sides, groups, occupation }), [countryId, sides, groups, occupation])
  const before = useMemo(() => new Map((prev ? markersBefore(prev) : []).map((m) => [m.id, m])), [prev])
  const chosen = selectedMarker(all, selected)

  const fronts = useMemo(() => {
    if (!topology) return []
    const svg = geoPath(projection)
    const geoms = (topology.objects.admin1 as GeometryCollection<{ id: string }>).geometries
    return Object.values(worldState.wars).filter((w) => w.active).flatMap((w) => {
      const f = frontOf(worldState, w.attackerIds, w.defenderIds)
      const ids = new Set([...f.ours, ...f.theirs])
      if (!ids.size) return []
      const side = (g: { properties?: { id: string } }) => w.attackerIds.includes(worldState.regions[g.properties?.id ?? '']?.controllerId ?? '')
      const line = mesh(topology, { type: 'GeometryCollection', geometries: geoms.filter((g) => ids.has((g.properties as { id?: string } | undefined)?.id ?? '')) } as never, (a, b) => a !== b && side(a as never) !== side(b as never))
      const d = svg(line)
      return d ? [{ path: new Path2D(d), quiet: (w.ceasefireUntil ?? -1) > worldState.turn }] : []
    })
  }, [topology, worldState, projection])

  const scene = useMemo<Scene>(() => {
    // A new game shows only what the campaign has set in motion (sim/ops/visibility.ts).
    let list = filterMarkers(worldState, visibleMarkers(worldState, all, standing), filter)
    if (!showFleets) list = list.filter((m) => !m.fleetId)
    // What is selected stays in sight, whatever the filters say.
    if (chosen && !list.includes(chosen)) list = [...list, chosen]
    const regions = chosen?.regionIds ?? (selected?.opId ? findOp(worldState, selected.opId)?.regionIds : null) ?? []
    let outline: Path2D | null = null
    if (regions.length && regions.length < 80) {
      const svg = geoPath(projection)
      outline = new Path2D()
      for (const r of regions) { const f = shapeOf(r); const d = f ? svg(f as never) : null; if (d) outline.addPath(new Path2D(d)) }
    }
    return { state: worldState, prev, placed: place(list, worldState, projection, before), fronts, projection, all: filtersOn(filter) > 0, selected: chosen?.id ?? null, outline, hidden, spotlight, expanded }
  }, [worldState, all, filter, showFleets, chosen, selected, prev, before, projection, fronts, shapeOf, standing, hidden, spotlight, expanded])

  // Everything a frame needs, for the animation that outlives a render.
  const now = useRef({ scene, transform, size })
  const startedAt = useRef(0)
  const frame = useRef<() => void>(() => undefined)
  useEffect(() => { now.current = { scene, transform, size } }, [scene, transform, size])
  // Forces set out when the summary of the turn no longer covers the map.
  const covered = useGameStore((s) => s.showTurnSummary)
  const waiting = useRef(false)
  useEffect(() => { waiting.current = covered && !!prev && !still(); startedAt.current = prev && !still() && !covered ? performance.now() : 0; frame.current() }, [prev, worldState.turn, covered])

  useEffect(() => {
    let raf = 0
    let timer: ReturnType<typeof setTimeout> | null = null
    let gone = false
    const next = (ms: number) => {
      if (gone) return
      if (timer) clearTimeout(timer)
      timer = null
      if (ms > 0) timer = setTimeout(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw) }, ms)
      else { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw) }
    }
    const draw = () => {
      const canvas = canvasRef.current
      const ctx = canvas?.getContext('2d')
      if (!canvas || !ctx) return
      const { scene: s, transform: v, size: z } = now.current
      const dpr = Math.max(1, window.devicePixelRatio || 1)
      const [w, h] = [Math.round(z.width * dpr), Math.round(z.height * dpr)]
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
      const f = waiting.current && s.prev ? 0 : startedAt.current && s.prev ? Math.min(1, (performance.now() - startedAt.current) / TRAVEL_MS) : 1
      const eased = f < 0.5 ? 2 * f * f : 1 - (2 - 2 * f) ** 2 / 2
      const t = s.prev && f < 1 ? s.prev.turn + (s.state.turn - s.prev.turn) * eased : s.state.turn
      const quiet = still()
      const r = drawScene(ctx, s, { x: v.x, y: v.y, k: v.k, ...z }, t, quiet ? 0 : (performance.now() / 55) % 13, () => next(0))
      hits.current = r.hits
      if (import.meta.env.DEV) (window as unknown as { __opsHits: typeof r.hits }).__opsHits = r.hits
      if (waiting.current) return
      if (f < 1 || r.busy) next(0)
      else if (r.lively && !quiet && !document.hidden) next(85) // a gentle flow along the routes
    }
    frame.current = () => next(0)
    const wake = () => { if (!document.hidden) next(0) }
    document.addEventListener('visibilitychange', wake)
    next(0)
    return () => { gone = true; cancelAnimationFrame(raf); if (timer) clearTimeout(timer); document.removeEventListener('visibilitychange', wake) }
  }, [hits])
  useEffect(() => { frame.current() }, [scene, transform, size])

  return <canvas ref={canvasRef} className="ops-overlay" style={{ width: size.width, height: size.height }} />

}
/** Positions of the last turn; bases and other fixed places do not matter. */
const cache = new WeakMap<WorldState, ReturnType<typeof markersFor>>()
function markersBefore(s: WorldState) {
  let l = cache.get(s)
  if (!l) { l = markersOf(s, null); cache.set(s, l) }
  return l
}
