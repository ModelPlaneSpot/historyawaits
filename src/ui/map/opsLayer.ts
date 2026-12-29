import { geoCircle, geoPath, type GeoProjection } from 'd3-geo'
import type { WorldState } from '@/domain/schemas'
import { along, CONTROL_COLOR, rank, type Control, type MapMarker, type MarkerType, type ZoneStyle } from '@/simulation/sim/ops'
import { positionOf, SEA } from '@/simulation/sim/navy'
import { colorOf, GLYPH, isRound } from './markerGlyphs'

/** Drawing the operations: symbols, arrows, routes and zones, all worked
 *  out from the markers (sim/ops/markers.ts). */
export type XY = [number, number]
/** What a click can find: one marker, or a group. A group that zooming
 *  in would part has its box (unzoomed map units); one in a single place
 *  opens on the spot. */
export interface Hit { ids: string[]; x: number; y: number; r: number; group?: { split: boolean; box: [XY, XY]; lead: string } }

// ------------------------------------------------------------------ pictures
const sprites = new Map<string, HTMLCanvasElement>()
const DPR = () => Math.max(1, window.devicePixelRatio || 1)
function sprite(type: MarkerType, size: number): HTMLCanvasElement {
  const key = `${type}|${size}`
  const had = sprites.get(key)
  if (had) return had
  const c = document.createElement('canvas')
  const s = size * DPR()
  c.width = c.height = Math.ceil(s)
  const ctx = c.getContext('2d')!
  ctx.scale(s / 34, s / 34)
  ctx.beginPath()
  ctx.roundRect(1.5, 1.5, 31, 31, isRound(type) ? 15.5 : 6)
  ctx.fillStyle = colorOf(type)
  ctx.fill()
  ctx.lineWidth = 1.8
  ctx.strokeStyle = '#0c1418'
  ctx.stroke()
  ctx.translate(17, 17)
  ctx.scale(0.86, 0.86)
  ctx.translate(-12, -12)
  ctx.lineWidth = 2.4
  ctx.lineCap = ctx.lineJoin = 'round'
  ctx.fillStyle = ctx.strokeStyle = '#fff'
  for (const [m, d] of GLYPH[type]) { const p = new Path2D(d); if (m === 'F') ctx.fill(p); else ctx.stroke(p) }
  sprites.set(key, c)
  return c
}
const flags = new Map<string, HTMLImageElement | null>()
/** A flag from the stylesheet of the page; null until it has loaded. */
function flagOf(code: string, ready: () => void): HTMLImageElement | null {
  const had = flags.get(code)
  if (had !== undefined) return had?.complete && had.naturalWidth > 0 ? had : null
  const el = document.createElement('span')
  el.className = `fi fi-${code}`
  el.style.cssText = 'position:absolute;visibility:hidden'
  document.body.appendChild(el)
  const url = getComputedStyle(el).backgroundImage.match(/^url\("([^"]*)"\)/)?.[1]?.replace(/\\(.)/g, '$1')
  el.remove()
  if (!url) return null // its stylesheet is not there yet: ask again later
  const img = new Image()
  img.onload = ready
  img.onerror = () => flags.set(code, null)
  img.src = url
  flags.set(code, img)
  return null
}
const patterns = new Map<string, CanvasPattern>()
/** The pattern of a kind of control, laid over the colour of the holder. */
export function controlPattern(ctx: CanvasRenderingContext2D, c: Control, k: number): CanvasPattern | null {
  if (c === 'national') return null
  let p = patterns.get(c)
  if (!p) {
    const t = document.createElement('canvas')
    t.width = t.height = 16
    const g = t.getContext('2d')!
    g.strokeStyle = g.fillStyle = CONTROL_COLOR[c]
    const line = (...l: number[]) => { g.beginPath(); g.moveTo(l[0], l[1]); g.lineTo(l[2], l[3]); g.stroke() }
    const diagonal = () => { line(-4, 4, 4, -4); line(0, 16, 16, 0); line(12, 20, 20, 12) }
    const other = () => { line(-4, 12, 4, 20); line(0, 0, 16, 16); line(12, -4, 20, 4) }
    if (c === 'contested') { g.lineWidth = 6; diagonal() } else if (c === 'occupied') { g.lineWidth = 3; diagonal() } else if (c === 'rebel') { g.lineWidth = 2.4; diagonal(); other() } else if (c === 'un_admin') { g.lineWidth = 3; other() } else if (c === 'annexed') { g.lineWidth = 2; line(0, 8, 16, 8) } else if (c === 'dmz') { g.lineWidth = 2.4; line(8, 0, 8, 16) } else if (c === 'independent') { g.lineWidth = 2; line(4, 8, 12, 8); line(8, 4, 8, 12) } else {
      for (const [x, y] of [[4, 4], [12, 12]]) { g.beginPath(); g.arc(x, y, c === 'separatist' ? 2.6 : 1.9, 0, 7); g.fill() }
    }
    p = ctx.createPattern(t, 'repeat')!
    patterns.set(c, p)
  }
  p.setTransform(new DOMMatrix().scale(0.5 / k))
  return p
}

// ------------------------------------------------------------------ the scene
/** A marker with its place on the unzoomed map worked out once. */
export interface Placed { rank: number; m: MapMarker; at: XY; from: XY | null; zone: Path2D | null; route: Path2D | null; before: MapMarker | null; color: string; flag: string }
export function place(list: MapMarker[], state: WorldState, projection: GeoProjection, before: Map<string, MapMarker>): Placed[] {
  const svg = geoPath(projection)
  const out: Placed[] = []
  for (const m of list) {
    const at = projection(m.at)
    if (!at) continue
    const zone = m.zone ? svg(geoCircle().center(m.at).radius(m.zone.km / 111.2)()) : null
    const move = m.move
    const fleet = m.fleetId ? state.sim?.navy?.fleets.find((f) => f.id === m.fleetId) : null
    const way = move ? move.path : fleet?.route.length ? [m.at, ...fleet.route.map((r): [number, number] => [SEA[r.seaId].lon, SEA[r.seaId].lat])] : null
    const e = state.entities[m.ownerId]
    out.push({ rank: rank(m), m, at, from: m.from ? projection(m.from) : null, zone: zone ? new Path2D(zone) : null, route: way ? routePath(way, projection) : null, before: before.get(m.id) ?? null, color: e?.mapColor ?? '#8a9aa6', flag: e?.flagCode ?? 'xx' })
  }
  return out.sort((a, b) => b.rank - a.rank)
}
export function routePath(way: [number, number][], projection: GeoProjection): Path2D {
  const p = new Path2D()
  let last: number | null = null
  for (const [lon, lat] of way) {
    const q = projection([lon, lat])
    if (!q) continue
    if (last == null || Math.abs(lon - last) > 180) p.moveTo(q[0], q[1])
    else p.lineTo(q[0], q[1])
    last = lon
  }
  return p
}
const between = (a: number, b: number, f: number) => a + (b - a) * f

/** Where a marker is at a moment between the last turn and this one: along
 *  its own route, never by a jump. */
function whereAt(p: Placed, state: WorldState, prev: WorldState | null, t: number, projection: GeoProjection): { xy: XY; heading: number | null } {
  const { m, before } = p
  if (m.fleetId) {
    const now = state.sim?.navy?.fleets.find((f) => f.id === m.fleetId)
    const old = prev?.sim?.navy?.fleets.find((f) => f.id === m.fleetId)
    // The way it sailed is in the state it left from.
    const f = t < state.turn && old?.route.length ? walk(old, t) : now ? positionOf(now, t) : null
    const xy = f ? projection([f.lon, f.lat]) : null
    return xy ? { xy, heading: f!.heading } : { xy: p.at, heading: null }
  }
  if (t < state.turn && before) {
    const way = before.move && t < before.move.arrive ? before.move : m.move
    if (way) { const w = along(way, t); const xy = projection(w.at); if (xy) return { xy, heading: w.heading } }
    const a = projection(before.at)
    if (a && prev) { const f = (t - prev.turn) / Math.max(1, state.turn - prev.turn); return { xy: [between(a[0], p.at[0], f), between(a[1], p.at[1], f)], heading: null } }
  }
  if (m.move) { const w = along(m.move, t); const xy = projection(w.at); if (xy) return { xy, heading: w.heading } }
  return { xy: p.at, heading: m.heading ?? null }
}
type Sailing = Parameters<typeof positionOf>[0]
function walk(f: Sailing, t: number): ReturnType<typeof positionOf> {
  let cur = f
  while (cur.route.length > 1 && t > cur.route[0].turn) cur = { ...cur, seaId: cur.route[0].seaId, departedTurn: cur.route[0].turn, route: cur.route.slice(1) }
  return positionOf(cur, t)
}

const ZONE: Record<ZoneStyle, { line: string; fill: string; dash: number[] }> = {
  strike: { line: '#ff4a3d', fill: 'rgba(255, 60, 45, 0.2)', dash: [] },
  nofly: { line: '#ffb03a', fill: 'rgba(255, 176, 58, 0.13)', dash: [8, 5] },
  defence: { line: '#7fd18b', fill: 'rgba(127, 209, 139, 0.1)', dash: [] },
  patrol: { line: '#ffd27a', fill: 'rgba(255, 210, 122, 0.07)', dash: [3, 5] },
  recon: { line: '#c9d4dd', fill: 'rgba(201, 212, 221, 0.06)', dash: [2, 6] },
  deploy: { line: '#ffd27a', fill: 'rgba(0,0,0,0)', dash: [3, 5] },
  blockade: { line: '#ff5a6e', fill: 'rgba(255, 90, 110, 0.12)', dash: [10, 4] },
  exclusion: { line: '#5ab4ff', fill: 'rgba(90, 180, 255, 0.12)', dash: [10, 4, 2, 4] },
  sub: { line: '#6f93b5', fill: 'rgba(111, 147, 181, 0.08)', dash: [2, 5] },
  peace: { line: '#58b7f2', fill: 'rgba(88, 183, 242, 0.14)', dash: [] },
  human: { line: '#5fd896', fill: 'rgba(95, 216, 150, 0.16)', dash: [] },
  watch: { line: '#58b7f2', fill: 'rgba(88, 183, 242, 0.06)', dash: [4, 4] },
}
/** From what zoom a marker is worth its room. */
const zoomFor = (w: number) => (w >= 40 ? 1 : w >= 24 ? 2 : w >= 12 ? 5 : 16)

export interface Scene {
  state: WorldState
  prev: WorldState | null
  placed: Placed[]
  fronts: { path: Path2D; quiet: boolean }[]
  projection: GeoProjection
  /** Everything, however small: a filter asks for it. */
  all: boolean
  selected: string | null
  outline: Path2D | null
  /** Markers the camera has not shown yet, and the one it just reached. */
  hidden?: Set<string>
  spotlight?: { id: string; at: number } | null
  /** A group opened on the spot (its leading marker). */
  expanded?: string | null
}
/** Draws one frame; `t` is the moment (a turn, or a fraction between two).
 *  Returns what can be clicked, and whether something moves on its own. */
export function drawScene(ctx: CanvasRenderingContext2D, scene: Scene, v: { x: number; y: number; k: number; width: number; height: number }, t: number, dash: number, ready: () => void): { hits: Hit[]; lively: boolean; busy: boolean } {
  const { state, projection } = scene
  const { k } = v
  const dpr = DPR()
  const me = state.playerEntityId
  const toWorld = () => ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * v.x, dpr * v.y)
  const toScreen = () => ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  const sx = (p: XY): XY => [p[0] * k + v.x, p[1] * k + v.y]
  toScreen()
  ctx.clearRect(0, 0, v.width, v.height)
  let lively = false

  const seen = scene.placed.filter(({ m }) => scene.all || m.id === scene.selected || k >= zoomFor(m.weight))
  // Zones lie under everything else.
  toWorld()
  for (const { m, zone } of seen) {
    if (!zone || !m.zone) continue
    const z = ZONE[m.zone.style]
    ctx.fillStyle = z.fill
    ctx.fill(zone)
    ctx.setLineDash(z.dash.map((d) => d / k))
    ctx.lineWidth = (m.id === scene.selected ? 2.4 : 1.2) / k
    ctx.strokeStyle = z.line
    ctx.stroke(zone)
  }
  ctx.setLineDash([])
  if (scene.outline) { ctx.lineWidth = 2.6 / k; ctx.strokeStyle = '#f0c869'; ctx.stroke(scene.outline) }
  // The front lines.
  ctx.lineJoin = ctx.lineCap = 'round'
  for (const f of scene.fronts) {
    ctx.setLineDash(f.quiet ? [7 / k, 6 / k] : [])
    ctx.lineWidth = Math.min(5, 2.6 + k * 0.3) / k
    ctx.strokeStyle = 'rgba(12, 10, 10, 0.75)'
    ctx.stroke(f.path)
    ctx.lineWidth = Math.min(3, 1.4 + k * 0.2) / k
    ctx.strokeStyle = f.quiet ? '#ffc7b8' : '#ff3b2f'
    ctx.stroke(f.path)
  }
  // Routes of forces under way.
  for (const { m, route, color } of seen) {
    if (!route || !(m.id === scene.selected || m.ownerId === me || k >= 2.5)) continue
    lively = true
    ctx.setLineDash([])
    ctx.lineWidth = 3.4 / k
    ctx.strokeStyle = 'rgba(12, 20, 24, 0.65)'
    ctx.stroke(route)
    ctx.setLineDash([7 / k, 6 / k])
    ctx.lineDashOffset = -dash / k
    ctx.lineWidth = 1.8 / k
    ctx.strokeStyle = m.ownerId === me ? '#e8b95a' : color
    ctx.stroke(route)
  }
  ctx.setLineDash([])
  ctx.lineDashOffset = 0
  toScreen()

  // Arrows of attacks and retreats, when there is room to see them.
  for (const { m, at, from, color } of seen) {
    if (!from) continue
    const a = sx(from)
    const b = sx(at)
    const tip: XY = [between(a[0], b[0], m.progress ?? 1), between(a[1], b[1], m.progress ?? 1)]
    if (Math.hypot(tip[0] - a[0], tip[1] - a[1]) < 16 || Math.max(a[0], b[0]) < -50 || Math.min(a[0], b[0]) > v.width + 50) continue
    if (m.type === 'amphibious') { ctx.setLineDash([8, 6]); arrow(ctx, a, tip, color, 3); ctx.setLineDash([]) } else arrow(ctx, a, tip, color, m.type === 'invasion' ? 9 : m.type === 'retreat' ? 4 : 6)
  }

  // Symbols. Markers close together on the screen form a group, its most
  // important marker in front. A few, close enough in, stand around their
  // places on a small ring; more, or further out, make a bubble with their
  // number that opens with a click. Only the drawing moves: the place of a
  // marker stays where it is, marked by a dot and a thin line.
  const size = k >= 4 ? 25 : k >= 2 ? 22 : 19
  const near = size * 1.15
  const hidden = scene.hidden ?? EMPTY
  const pts: Pt[] = []
  for (const p of seen) {
    if (hidden.has(p.m.id)) continue
    const w = whereAt(p, state, scene.prev, t, projection)
    let [x, y] = sx(w.xy)
    if (p.from && p.m.type !== 'retreat') { const a = sx(p.from); const f = (p.m.progress ?? 1) * 0.55; if (Math.hypot(x - a[0], y - a[1]) > 30) { x = between(a[0], x, f); y = between(a[1], y, f) } }
    if (x < -60 || y < -60 || x > v.width + 60 || y > v.height + 60) continue
    pts.push({ p, x, y, heading: w.heading })
  }
  // The selection leads its group, then the most important.
  pts.sort((a, b) => Number(b.p.m.id === scene.selected) - Number(a.p.m.id === scene.selected) || b.p.rank - a.p.rank)
  const grid = new Map<string, Group[]>()
  const groups: Group[] = []
  for (const q of pts) {
    const cx = Math.floor(q.x / near)
    const cy = Math.floor(q.y / near)
    let host: Group | null = null
    for (let i = -1; i <= 1 && !host; i++) for (let j = -1; j <= 1 && !host; j++) for (const g of grid.get(`${cx + i}|${cy + j}`) ?? []) if (Math.abs(g.x - q.x) < near && Math.abs(g.y - q.y) < near) { host = g; break }
    if (host) { host.members.push(q); continue }
    const g: Group = { x: q.x, y: q.y, members: [q] }
    const key = `${cx}|${cy}`
    grid.set(key, [...(grid.get(key) ?? []), g])
    groups.push(g)
  }
  const hits: Hit[] = []
  const goal = new Map<string, { x: number; y: number; alpha: number; scale: number }>()
  const extras: { g: Group; ring: boolean; cx: number; cy: number; split: boolean }[] = []
  for (const g of groups) {
    const lead = g.members[0]
    if (g.members.length === 1) { goal.set(lead.p.m.id, { x: lead.x, y: lead.y, alpha: 1, scale: 1 }); hits.push({ ids: [lead.p.m.id], x: lead.x, y: lead.y, r: size * 0.62 }); continue }
    const cx = g.members.reduce((a, q) => a + q.x, 0) / g.members.length
    const cy = g.members.reduce((a, q) => a + q.y, 0) / g.members.length
    // Would zooming in part them? Places a few metres apart never do.
    const spread = Math.max(...g.members.map((q) => Math.hypot(q.x - lead.x, q.y - lead.y))) / k
    const split = spread * MAX_ZOOM > near * 1.5 && k < MAX_ZOOM * 0.8
    const n = g.members.length
    const ring = scene.expanded === lead.p.m.id || (n <= RING_MAX && k >= RING_ZOOM) || (n <= 12 && k >= 8)
    if (ring) {
      const r = Math.max(size * 0.95, (n * size * 1.08) / (2 * Math.PI))
      g.members.forEach((q, i) => {
        const a = -Math.PI / 2 + (i * 2 * Math.PI) / n
        const x = cx + Math.cos(a) * r
        const y = cy + Math.sin(a) * r
        goal.set(q.p.m.id, { x, y, alpha: 1, scale: 1 })
        hits.push({ ids: [q.p.m.id], x, y, r: size * 0.55 })
      })
    } else {
      for (const q of g.members) goal.set(q.p.m.id, { x: cx, y: cy, alpha: q === lead ? 1 : 0, scale: 1 })
      hits.push({ ids: g.members.map((q) => q.p.m.id), x: cx, y: cy, r: size * 0.75, group: { split, box: box(g.members.map((q) => [(q.x - v.x) / k, (q.y - v.y) / k])), lead: lead.p.m.id } })
    }
    extras.push({ g, ring, cx, cy, split })
  }

  // Each symbol glides to its new place rather than jumping.
  const clock = performance.now()
  const dt = Math.min(80, clock - (memo.clock || clock))
  memo.clock = clock
  const ease = 1 - Math.exp(-dt / 70)
  const drawn = new Map<string, { x: number; y: number; alpha: number; scale: number }>()
  let gliding = false
  for (const q of pts) {
    const id = q.p.m.id
    const want = goal.get(id)!
    // Offsets from the true place, so panning moves everything together.
    const was = memo.off.get(id)
    const tx = want.x - q.x
    const ty = want.y - q.y
    const cur = was ?? { dx: tx, dy: ty, alpha: want.alpha }
    const dx = cur.dx + (tx - cur.dx) * ease
    const dy = cur.dy + (ty - cur.dy) * ease
    const alpha = cur.alpha + (want.alpha - cur.alpha) * ease
    if (Math.abs(tx - dx) > 0.5 || Math.abs(ty - dy) > 0.5 || Math.abs(want.alpha - alpha) > 0.02) gliding = true
    memo.off.set(id, { dx, dy, alpha })
    drawn.set(id, { x: q.x + dx, y: q.y + dy, alpha, scale: 1 })
  }
  if (memo.off.size > pts.length * 3 + 200) for (const id of memo.off.keys()) if (!goal.has(id)) memo.off.delete(id)

  // Rings: a thin line from each symbol to its place.
  for (const e of extras) {
    if (!e.ring) continue
    ctx.lineWidth = 1
    for (const q of e.g.members) {
      const d = drawn.get(q.p.m.id)!
      ctx.strokeStyle = 'rgba(243, 239, 226, 0.55)'
      ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(d.x, d.y); ctx.stroke()
      ctx.beginPath(); ctx.arc(q.x, q.y, 2.2, 0, 7); ctx.fillStyle = '#f3efe2'; ctx.fill(); ctx.strokeStyle = '#0c1418'; ctx.stroke()
    }
  }
  // The entrance of a marker the camera has just arrived at.
  const spot = scene.spotlight && clock - scene.spotlight.at < SPOT_MS ? scene.spotlight : null
  let busy = gliding
  for (let i = pts.length - 1; i >= 0; i--) {
    const q = pts[i]
    const d = drawn.get(q.p.m.id)!
    if (d.alpha < 0.03) continue
    let scale = 1
    let alpha = d.alpha
    if (spot && spot.id === q.p.m.id) {
      const f = (clock - spot.at) / SPOT_MS
      const s = Math.min(1, f * 4)
      scale = 1 + 0.55 * Math.sin(Math.min(1, f * 2.2) * Math.PI) * (1 - f) + (s < 1 ? (s - 1) * 0.6 : 0)
      alpha *= Math.min(1, f * 5)
      for (const r of [0, 0.33, 0.66]) {
        const g = (f * 2.4 + r) % 1
        ctx.beginPath(); ctx.arc(d.x, d.y, size * (0.7 + g * 2.2), 0, 7)
        ctx.lineWidth = 2.5 * (1 - g); ctx.strokeStyle = `rgba(240, 200, 105, ${0.8 * (1 - g) * (1 - f)})`; ctx.stroke()
      }
      ctx.save(); ctx.shadowColor = 'rgba(240, 200, 105, 0.9)'; ctx.shadowBlur = 18 * (1 - f); ctx.beginPath(); ctx.arc(d.x, d.y, size * 0.55, 0, 7); ctx.fillStyle = `rgba(240, 200, 105, ${0.35 * (1 - f)})`; ctx.fill(); ctx.restore()
      busy = true
    }
    ctx.globalAlpha = alpha
    symbol(ctx, { x: d.x, y: d.y, heading: q.heading }, q.p, size * scale, q.p.m.id === scene.selected, me, ready)
    ctx.globalAlpha = 1
  }
  // Names of fleets, close in: the weightiest first, none over another.
  if (size >= 25) {
    ctx.font = '11px system-ui, sans-serif'
    const taken: [number, number, number, number][] = []
    for (const q of pts) {
      if (!q.p.m.fleetId) continue
      const d = drawn.get(q.p.m.id)!
      if (d.alpha < 0.5) continue
      const w = ctx.measureText(q.p.m.title).width
      const box: [number, number, number, number] = [d.x + size * 0.85, d.y - 8, d.x + size * 0.85 + w, d.y + 6]
      if (taken.some((t) => box[0] < t[2] + 4 && box[2] + 4 > t[0] && box[1] < t[3] + 2 && box[3] + 2 > t[1])) continue
      taken.push(box)
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(12, 20, 24, 0.8)'; ctx.strokeText(q.p.m.title, box[0], d.y + 4)
      ctx.fillStyle = '#e6edf3'; ctx.fillText(q.p.m.title, box[0], d.y + 4)
    }
  }
  // The number in each bubble.
  for (const e of extras) {
    if (e.ring) continue
    const lead = drawn.get(e.g.members[0].p.m.id)!
    const text = `${e.g.members.length}`
    ctx.font = '700 10px system-ui, sans-serif'
    const w = Math.max(15, ctx.measureText(text).width + 8)
    const bx = lead.x + size * 0.18
    const by = lead.y - size * 0.8
    ctx.beginPath(); ctx.arc(lead.x, lead.y, size * 0.74, 0, 7); ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(243, 239, 226, 0.7)'; ctx.setLineDash(e.split ? [] : [3, 3]); ctx.stroke(); ctx.setLineDash([])
    ctx.beginPath(); ctx.roundRect(bx, by, w, 15, 7.5); ctx.fillStyle = '#f3efe2'; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = '#0c1418'; ctx.stroke()
    ctx.fillStyle = '#12191d'; ctx.textAlign = 'center'; ctx.fillText(text, bx + w / 2, by + 11); ctx.textAlign = 'left'
  }
  return { hits, lively, busy }
}

const EMPTY = new Set<string>()
const MAX_ZOOM = 60
/** Up to this many markers stand on a ring once zoomed in this far. */
const RING_MAX = 6
const RING_ZOOM = 3
const SPOT_MS = 2400
interface Pt { p: Placed; x: number; y: number; heading: number | null }
interface Group { x: number; y: number; members: Pt[] }
const memo = { clock: 0, off: new Map<string, { dx: number; dy: number; alpha: number }>() }
const box = (l: XY[]): [XY, XY] => [[Math.min(...l.map((p) => p[0])), Math.min(...l.map((p) => p[1]))], [Math.max(...l.map((p) => p[0])), Math.max(...l.map((p) => p[1]))]]

/** One symbol: its picture, its flag, the selection. */
function symbol(ctx: CanvasRenderingContext2D, h: { x: number; y: number; heading: number | null }, p: Placed, size: number, selected: boolean, me: string, ready: () => void): void {
  const { m, color, flag } = p
  const mine = m.ownerId === me
  if (selected) { ctx.beginPath(); ctx.arc(h.x, h.y, size * 0.85, 0, 7); ctx.lineWidth = 2.5; ctx.strokeStyle = '#f0c869'; ctx.stroke(); ctx.fillStyle = 'rgba(240, 200, 105, 0.25)'; ctx.fill() }
  if (m.fleetId) hull(ctx, h, m, color, mine, size)
  else {
    const s = m.weight < 12 ? size * 0.76 : size // a place, not a force
    ctx.drawImage(sprite(m.type, 32), h.x - s / 2, h.y - s / 2, s, s)
    if (mine && s === size) { ctx.beginPath(); ctx.roundRect(h.x - size / 2, h.y - size / 2, size, size, isRound(m.type) ? size / 2 : 5); ctx.lineWidth = 1.8; ctx.strokeStyle = '#e8b95a'; ctx.stroke() }
    if (h.heading != null) { ctx.save(); ctx.translate(h.x, h.y); ctx.rotate(h.heading); ctx.beginPath(); ctx.moveTo(size * 0.85, 0); ctx.lineTo(size * 0.58, -4); ctx.lineTo(size * 0.58, 4); ctx.closePath(); ctx.fillStyle = '#fff'; ctx.fill(); ctx.restore() }
  }
  // Whose it is.
  const fx = h.x + size * 0.12
  const fy = h.y + size * 0.2
  if (m.org) {
    ctx.fillStyle = m.org === 'UN' ? '#4b9cd3' : '#1f4e8c'
    ctx.fillRect(fx, fy, 15, 10)
    ctx.fillStyle = '#fff'
    ctx.font = '700 8px system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText(m.org.slice(0, 3), fx + 7.5, fy + 8)
    ctx.textAlign = 'left'
  } else {
    const img = flagOf(flag, ready)
    if (img) ctx.drawImage(img, fx, fy, 14, 10)
    else { ctx.fillStyle = color; ctx.fillRect(fx, fy, 14, 10) }
    ctx.lineWidth = 0.8
    ctx.strokeStyle = '#0c1418'
    ctx.strokeRect(fx, fy, 14, 10)
  }
}

function arrow(ctx: CanvasRenderingContext2D, a: XY, b: XY, color: string, w: number): void {
  const d = Math.hypot(b[0] - a[0], b[1] - a[1])
  const width = Math.min(w, d / 5)
  const u: XY = [(b[0] - a[0]) / d, (b[1] - a[1]) / d]
  const n: XY = [-u[1], u[0]]
  // A slight bend, as on a staff map.
  const c: XY = [(a[0] + b[0]) / 2 + n[0] * d * 0.12, (a[1] + b[1]) / 2 + n[1] * d * 0.12]
  const e = Math.atan2(b[1] - c[1], b[0] - c[0])
  const eu: XY = [Math.cos(e), Math.sin(e)]
  const en: XY = [-eu[1], eu[0]]
  const neck: XY = [b[0] - eu[0] * width * 2.2, b[1] - eu[1] * width * 2.2]
  ctx.beginPath()
  ctx.moveTo(a[0] + n[0] * width * 0.35, a[1] + n[1] * width * 0.35)
  ctx.quadraticCurveTo(c[0] + n[0] * width * 0.5, c[1] + n[1] * width * 0.5, neck[0] + en[0] * width * 0.7, neck[1] + en[1] * width * 0.7)
  ctx.lineTo(neck[0] + en[0] * width * 1.5, neck[1] + en[1] * width * 1.5)
  ctx.lineTo(b[0], b[1])
  ctx.lineTo(neck[0] - en[0] * width * 1.5, neck[1] - en[1] * width * 1.5)
  ctx.lineTo(neck[0] - en[0] * width * 0.7, neck[1] - en[1] * width * 0.7)
  ctx.quadraticCurveTo(c[0] - n[0] * width * 0.5, c[1] - n[1] * width * 0.5, a[0] - n[0] * width * 0.35, a[1] - n[1] * width * 0.35)
  ctx.closePath()
  ctx.globalAlpha = 0.9
  ctx.fillStyle = color
  ctx.fill()
  ctx.globalAlpha = 1
  ctx.lineWidth = 1.6
  ctx.strokeStyle = '#fff4ee'
  ctx.stroke()
}
/** A ship seen from above, its bow where it sails. */
function hull(ctx: CanvasRenderingContext2D, h: { x: number; y: number; heading: number | null }, m: MapMarker, color: string, mine: boolean, size: number): void {
  const s = size * (m.type === 'carrier' ? 0.5 : 0.42)
  ctx.save()
  ctx.translate(h.x, h.y)
  ctx.rotate(h.heading ?? 0)
  ctx.beginPath()
  ctx.moveTo(s * 1.5, 0); ctx.lineTo(s * 0.4, -s * 0.6); ctx.lineTo(-s * 1.2, -s * 0.6); ctx.lineTo(-s * 1.2, s * 0.6); ctx.lineTo(s * 0.4, s * 0.6)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
  ctx.lineWidth = mine ? 2 : 1.3
  ctx.strokeStyle = mine ? '#e8b95a' : m.type === 'blockade' ? '#ff5a6e' : '#0c1418'
  ctx.stroke()
  // A flight deck, or a gun turret.
  ctx.strokeStyle = ctx.fillStyle = 'rgba(255,255,255,0.9)'
  ctx.lineWidth = 1.2
  ctx.beginPath()
  if (m.type === 'carrier') { ctx.moveTo(-s, s * 0.25); ctx.lineTo(s * 0.7, -s * 0.25); ctx.stroke() } else { ctx.arc(-s * 0.1, 0, s * 0.2, 0, 7); ctx.fill() }
  ctx.restore()
}
