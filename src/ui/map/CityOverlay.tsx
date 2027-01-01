import { useEffect, useMemo, useRef } from 'react'
import type { GeoProjection } from 'd3-geo'
import type { ZoomTransform } from 'd3-zoom'
import type { WorldState } from '@/domain/schemas'
import { CITIES, CITY_BY_ID, cityPop, controllerOf, migrationFlows, type CityInfo } from '@/simulation/sim/cities'
import type { MapLayer } from './mapLayers'

/** A city on the screen, for clicks and hover (MapView reads them). */
export interface CityHit { id: string; x: number; y: number; r: number; count: number }

interface Props {
  worldState: WorldState
  transform: ZoomTransform
  size: { width: number; height: number }
  projection: GeoProjection
  layer: MapLayer
  playerId: string
  selectedCityId: string | null
  onHits: (hits: CityHit[]) => void
}

const LINK_COLOR: Record<string, string> = { railway: '#e8e8e8', high_speed_rail: '#ff9f43', highway: '#7fc4f0' }

/** The smallest city shown at a zoom: the great cities first, the towns as
 *  the map comes closer. */
const minPop = (k: number) => (k < 1.6 ? 4e6 : k < 2.5 ? 1.5e6 : k < 4 ? 6e5 : k < 7 ? 2.5e5 : k < 12 ? 1.2e5 : 0)

/** Cities, the lines between them, metropolitan areas and (on the migration
 *  layer) the flows of people. It only draws: clicks go through `onHits`. */
export function CityOverlay({ worldState, transform, size, projection, layer, playerId, selectedCityId, onHits }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  // Where each city stands on the unzoomed map, and how many live there now.
  const places = useMemo(() => CITIES.map((c) => {
    const p = projection([c.lon, c.lat])
    return p ? { c, x: p[0], y: p[1], pop: cityPop(worldState, c) } : null
  }).filter((p) => !!p).sort((a, b) => b.pop - a.pop), [worldState, projection])
  const building = useMemo(() => {
    const at = new Set<string>()
    const lines: [string, string, string][] = []
    for (const e of Object.values(worldState.entities)) for (const p of e.projects ?? []) {
      if (p.status !== 'in_progress' || !p.cityId) continue
      if (p.toCityId) lines.push([p.cityId, p.toCityId, p.type])
      else at.add(p.cityId)
    }
    return { at, lines }
  }, [worldState])
  const flows = useMemo(() => (layer === 'migration' ? migrationFlows(worldState) : []), [layer, worldState])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = Math.max(1, window.devicePixelRatio || 1)
    canvas.width = size.width * dpr
    canvas.height = size.height * dpr
    canvas.style.width = `${size.width}px`
    canvas.style.height = `${size.height}px`
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, size.width, size.height)
    const k = transform.k
    const sx = (x: number) => x * k + transform.x
    const sy = (y: number) => y * k + transform.y
    const at = (c: CityInfo) => {
      const p = projection([c.lon, c.lat])
      return p ? [sx(p[0]), sy(p[1])] as const : null
    }
    const onScreen = (x: number, y: number, m = 40) => x > -m && y > -m && x < size.width + m && y < size.height + m
    // Pixels per kilometre at this zoom (the projection's scale is per radian).
    const pxKm = (projection.scale() * k) / 6371

    // Migration: arrows from where people leave to where they settle.
    if (flows.length) {
      const top = flows[0].people
      for (const f of flows) {
        const a = worldState.entities[f.from]?.latlng
        const b = worldState.entities[f.to]?.latlng
        const pa = a && projection([a[1], a[0]])
        const pb = b && projection([b[1], b[0]])
        if (!pa || !pb) continue
        const [x0, y0, x1, y1] = [sx(pa[0]), sy(pa[1]), sx(pb[0]), sy(pb[1])]
        const mx = (x0 + x1) / 2 - (y1 - y0) * 0.2
        const my = (y0 + y1) / 2 + (x1 - x0) * 0.2
        ctx.strokeStyle = f.refugees ? 'rgba(240, 128, 96, 0.8)' : 'rgba(120, 190, 240, 0.7)'
        ctx.lineWidth = 1.2 + 4 * Math.sqrt(f.people / top)
        ctx.beginPath()
        ctx.moveTo(x0, y0)
        ctx.quadraticCurveTo(mx, my, x1, y1)
        ctx.stroke()
        const ang = Math.atan2(y1 - my, x1 - mx)
        ctx.fillStyle = ctx.strokeStyle
        ctx.beginPath()
        ctx.moveTo(x1, y1)
        ctx.lineTo(x1 - 9 * Math.cos(ang - 0.4), y1 - 9 * Math.sin(ang - 0.4))
        ctx.lineTo(x1 - 9 * Math.cos(ang + 0.4), y1 - 9 * Math.sin(ang + 0.4))
        ctx.fill()
      }
    }

    // Lines between cities: built solid, being built dashed.
    const line = (a: string, b: string, kind: string, dashed: boolean) => {
      const ca = CITY_BY_ID.get(a)
      const cb = CITY_BY_ID.get(b)
      const pa = ca && at(ca)
      const pb = cb && at(cb)
      if (!pa || !pb) return
      // A dark casing first, so the line shows on any country's colour.
      ctx.setLineDash([])
      ctx.strokeStyle = 'rgba(8, 12, 16, 0.9)'
      ctx.lineWidth = kind === 'high_speed_rail' ? 5.5 : 4.5
      ctx.beginPath()
      ctx.moveTo(pa[0], pa[1])
      ctx.lineTo(pb[0], pb[1])
      ctx.stroke()
      ctx.strokeStyle = LINK_COLOR[kind] ?? '#c8c8c8'
      ctx.lineWidth = kind === 'high_speed_rail' ? 2.5 : 2
      ctx.setLineDash(dashed ? [6, 4] : [])
      ctx.stroke()
    }
    for (const l of worldState.sim?.cityLinks ?? []) line(l.a, l.b, l.kind, false)
    for (const [a, b, kind] of building.lines) line(a, b, kind, true)
    ctx.setLineDash([])

    // Cities: the largest first; a smaller one too close joins it.
    const floor = minPop(k)
    const shown: { p: (typeof places)[number]; x: number; y: number; r: number; count: number }[] = []
    for (const p of places) {
      const sel = p.c.id === selectedCityId
      if (p.pop < floor && !(p.c.capital && k >= 1.6) && !sel) continue
      const x = sx(p.x)
      const y = sy(p.y)
      if (!onScreen(x, y)) continue
      const r = Math.max(2, Math.min(9, 1.2 + Math.log10(Math.max(1e4, p.pop) / 1e4) * 1.6)) * Math.min(1.5, 0.75 + k / 12)
      const near = shown.find((s) => Math.hypot(s.x - x, s.y - y) < s.r + r + 3)
      if (near && !sel) { near.count += 1; continue }
      shown.push({ p, x, y, r, count: 1 })
    }
    // Metropolitan areas, when close enough to see their size.
    if (k >= 3) for (const s of shown) {
      const sim = worldState.sim?.cities?.[s.p.c.id]
      if (!sim) continue
      const rad = Math.sqrt(sim.area / Math.PI) * pxKm
      if (rad < s.r * 1.6) continue
      ctx.fillStyle = 'rgba(255, 214, 140, 0.10)'
      ctx.strokeStyle = 'rgba(255, 214, 140, 0.35)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.arc(s.x, s.y, rad, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
    const out: CityHit[] = []
    const labels: [number, number, number, number][] = []
    ctx.font = '600 11px system-ui, sans-serif'
    ctx.textBaseline = 'middle'
    for (const s of shown) {
      const { c } = s.p
      const mine = controllerOf(worldState, c) === playerId
      const sel = c.id === selectedCityId
      // Development zones: a city with building under way wears an orange ring.
      if (building.at.has(c.id)) {
        ctx.strokeStyle = '#f0a040'
        ctx.lineWidth = 1.5
        ctx.setLineDash([3, 2])
        ctx.beginPath()
        ctx.arc(s.x, s.y, s.r + 3.5, 0, Math.PI * 2)
        ctx.stroke()
        ctx.setLineDash([])
      }
      ctx.fillStyle = mine ? '#ffd166' : '#f2f2f2'
      ctx.strokeStyle = '#0c1418'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      if (c.capital) ctx.rect(s.x - s.r, s.y - s.r, s.r * 2, s.r * 2)
      else ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      if (sel) {
        ctx.strokeStyle = '#ffffff'
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.arc(s.x, s.y, s.r + 5, 0, Math.PI * 2)
        ctx.stroke()
      }
      out.push({ id: c.id, x: s.x, y: s.y, r: Math.max(8, s.r + 3), count: s.count })
      // Names where there is room for them.
      if (k < 1.6 && !sel && s.p.pop < 1e7) continue
      const text = s.count > 1 && k < 4 ? `${c.name} +${s.count - 1}` : c.name
      const w = ctx.measureText(text).width
      const box: [number, number, number, number] = [s.x + s.r + 3, s.y - 7, w, 14]
      if (!sel && labels.some((b) => box[0] < b[0] + b[2] && b[0] < box[0] + box[2] && box[1] < b[1] + b[3] && b[1] < box[1] + box[3])) continue
      labels.push(box)
      ctx.lineWidth = 3
      ctx.strokeStyle = 'rgba(8, 12, 16, 0.85)'
      ctx.strokeText(text, box[0], s.y)
      ctx.fillStyle = mine ? '#ffe4a0' : '#e6e6e6'
      ctx.fillText(text, box[0], s.y)
    }
    onHits(out)
    // For the browser checks (scripts/smoke-test-cities.mjs).
    if (import.meta.env.DEV) Object.assign(window, { __cityHits: out, __cityLines: building.lines.length + (worldState.sim?.cityLinks?.length ?? 0) })
  }, [places, building, flows, transform, size, projection, worldState, playerId, selectedCityId, onHits])

  return <canvas ref={canvasRef} className="city-overlay" aria-hidden="true" />
}
