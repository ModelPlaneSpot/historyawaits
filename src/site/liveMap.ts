import { geoNaturalEarth1, geoPath, type GeoProjection } from 'd3-geo'
import { select } from 'd3-selection'
import 'd3-transition'
import { zoom as d3zoom, zoomIdentity, type ZoomTransform } from 'd3-zoom'
import { feature } from 'topojson-client'
import type { GeometryCollection, Topology } from 'topojson-specification'
import { resolveEntityIdForAdmin0, type Admin0Feature } from '@/ui/map/geoLookup'
import type { SiteData } from './siteData'

/** The game's map for the website: same shapes, colours, textures, outlines,
 *  zoom range and drag. The drawing rules mirror src/ui/map/MapView.tsx, so a
 *  change to the look there belongs here too. */

type Shape = GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>
type Bounds = [[number, number], [number, number]]
interface Province {
  shape: Shape
  regionId: string | null
  regionName: string
  /** The country it belongs to, and the one that holds it. */
  homeId: string
  holderId: string
}
interface Drawn extends Province {
  path: Path2D
  bounds: Bounds
}
export interface WorldMap {
  data: SiteData
  provinces: Province[]
  borders: Shape[]
}
export interface Hit {
  countryId: string
  /** "Bahia, Brazil", or just the country where it has no provinces. */
  label: string
}
export interface MapOptions {
  /** Outlined in gold, like the player's country in the game. Null until one is chosen. */
  playerId: string | null
  /** Outline the clicked province. */
  selectProvinces?: boolean
  /** Width in px covered by a panel on the left (wide screens only). */
  leftPanel?: number
  onSelect?: (hit: Hit) => void
  onHover?: (hit: Hit | null) => void
}

const ADMIN1_COUNTRY_ALIASES: Record<string, string> = { KOS: 'XKX', SDS: 'SSD' }
const WIDE = 900

let loading: Promise<WorldMap> | null = null
/** Loads the map once for the whole page; a failed load can be retried. */
export function loadWorldMap(): Promise<WorldMap> {
  loading ??= fetchWorldMap().catch((e) => {
    loading = null
    throw e
  })
  return loading
}

async function fetchWorldMap(): Promise<WorldMap> {
  const get = async (file: string) => {
    const r = await fetch(import.meta.env.BASE_URL + file)
    if (!r.ok) throw new Error(`${file}: ${r.status}`)
    return r.json()
  }
  const [topo0, topo1, palestine, data] = (await Promise.all([
    get('geo/world-admin0.topojson'),
    get('geo/world-admin1.topojson'),
    get('geo/palestine-regions.geojson'),
    get('data/site-map.json'),
  ])) as [Topology, Topology, GeoJSON.FeatureCollection, SiteData]
  const borders = (feature(topo0, topo0.objects.countries as GeometryCollection) as GeoJSON.FeatureCollection).features as Shape[]
  const admin1 = [
    ...(feature(topo1, topo1.objects.admin1 as GeometryCollection) as GeoJSON.FeatureCollection).features.filter((f) => f.properties!.countryIso3 !== 'PSX'),
    ...palestine.features,
  ] as Shape[]
  const holder = (id: string | null, homeId: string) => (id && data.countries[data.heldBy[id]] ? data.heldBy[id] : homeId)

  const provinces: Province[] = []
  const covered = new Set<string>()
  for (const shape of admin1) {
    const p = shape.properties as { id: string; name: string; countryIso3: string; optional?: boolean }
    const known = p.id in data.regions
    if (p.optional && !known) continue
    covered.add(p.countryIso3)
    const homeId = data.regions[p.id] ?? ADMIN1_COUNTRY_ALIASES[p.countryIso3] ?? p.countryIso3
    const regionId = known ? p.id : null
    provinces.push({ shape, regionId, regionName: p.name, homeId, holderId: holder(regionId, homeId) })
  }
  // Countries with no province shapes are drawn as their whole outline.
  const firstRegion: Record<string, string> = {}
  for (const [id, country] of Object.entries(data.regions)) firstRegion[country] ??= id
  for (const shape of borders) {
    const homeId = resolveEntityIdForAdmin0(shape as Admin0Feature)
    if (!homeId || covered.has(homeId) || !data.countries[homeId]) continue
    const regionId = firstRegion[homeId] ?? null
    provinces.push({ shape, regionId, regionName: '', homeId, holderId: holder(regionId, homeId) })
  }
  return { data, provinces, borders }
}

export interface LiveMap {
  setPlayer(id: string | null): void
  focus(id: string): void
  zoomBy(factor: number): void
  reset(): void
  destroy(): void
}

export function mountMap(canvas: HTMLCanvasElement, world: WorldMap, options: MapOptions): LiveMap {
  const { data } = world
  const box = canvas.parentElement!
  const disputed = new Set(data.disputed)
  const atWar = new Set(data.atWar)
  let playerId = options.playerId
  let selectedRegion: Drawn | null = null
  let width = 0
  let height = 0
  let projection: GeoProjection | null = null
  let provinces: Drawn[] = []
  let worldBounds: Bounds = [[0, 0], [1, 1]]
  let borders: { path: Path2D; bounds: Bounds }[] = []
  let view: ZoomTransform = zoomIdentity
  let frame = 0
  /** Set once the visitor has moved the map, so a resize keeps their view. */
  let moved = false
  /** The wheel zooms only after the mouse has moved over the map; otherwise
   *  scrolling down the page would get stuck when a map passes under it. */
  let wheelReady = false

  function project() {
    const p = geoNaturalEarth1().scale(width / 6.2).translate([width / 2, height / 2])
    const path = geoPath(p)
    const trace = (s: Shape) => ({ path: new Path2D(path(s) ?? ''), bounds: path.bounds(s) as Bounds })
    projection = p
    const selectedShape = selectedRegion?.shape
    provinces = world.provinces.map((x) => ({ ...x, ...trace(x.shape) }))
    borders = world.borders.map(trace)
    worldBounds = path.bounds({ type: 'FeatureCollection', features: world.borders })
    // Fully zoomed out is the whole world, clear of the panel.
    zoom.scaleExtent([wholeWorld().k, 60])
    selectedRegion = provinces.find((x) => x.shape === selectedShape) ?? null
  }

  function draw() {
    frame = 0
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const dpr = window.devicePixelRatio || 1
    const w = Math.round(width * dpr)
    const h = Math.round(height * dpr)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    const k = view.k
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = '#0c1418'
    ctx.fillRect(0, 0, width, height)
    ctx.translate(view.x, view.y)
    ctx.scale(k, k)
    const [left, top] = view.invert([0, 0])
    const [right, bottom] = view.invert([width, height])
    const visible = ([[x0, y0], [x1, y1]]: Bounds) => x1 >= left && x0 <= right && y1 >= top && y0 <= bottom
    const outline = (path: Path2D, px: number, color: string, dash: number[] = []) => {
      ctx.setLineDash(dash.map((d) => d / k))
      ctx.lineWidth = px / k
      ctx.strokeStyle = color
      ctx.stroke(path)
      ctx.setLineDash([])
    }

    for (const p of provinces) {
      if (!visible(p.bounds)) continue
      ctx.fillStyle = data.countries[p.holderId]?.color ?? '#1c262b'
      ctx.fill(p.path)
      const [[x0, y0], [x1, y1]] = p.bounds
      if (p.holderId !== p.homeId) {
        // Occupied: diagonal hatching.
        ctx.save()
        ctx.clip(p.path)
        ctx.strokeStyle = 'rgba(10,10,10,0.4)'
        ctx.lineWidth = 1 / k
        const span = y1 - y0
        ctx.beginPath()
        for (let x = x0 - span; x < x1 + span; x += 4) {
          ctx.moveTo(x, y0)
          ctx.lineTo(x + span, y1)
        }
        ctx.stroke()
        ctx.restore()
      } else if (p.regionId && disputed.has(p.regionId)) {
        // Contested: dots.
        ctx.save()
        ctx.clip(p.path)
        ctx.fillStyle = 'rgba(230,180,80,0.75)'
        for (let y = y0; y < y1; y += 5) {
          for (let x = x0; x < x1; x += 5) {
            ctx.beginPath()
            ctx.arc(x, y, 0.9 / k, 0, Math.PI * 2)
            ctx.fill()
          }
        }
        ctx.restore()
      }
      outline(p.path, 0.4, 'rgba(12,20,24,0.6)')
      if (p.holderId === playerId) outline(p.path, 1.4, '#e2b23c')
      else if (atWar.has(p.holderId)) {
        if (playerId && atWar.has(playerId)) outline(p.path, 1.4, '#c0392b', [5, 3])
        else outline(p.path, 1, 'rgba(192,57,43,0.5)', [4, 4])
      }
      if (p === selectedRegion) outline(p.path, 2.2, '#f0c869')
    }
    for (const b of borders) if (visible(b.bounds)) outline(b.path, 1, 'rgba(12,20,24,0.85)')
  }
  const redraw = () => {
    frame ||= requestAnimationFrame(draw)
  }

  const zoom = d3zoom<HTMLCanvasElement, unknown>()
    .filter((e: Event) => {
      if (e.type === 'wheel') return wheelReady
      // One finger scrolls the page; two move the map.
      if (e.type.startsWith('touch')) return (e as TouchEvent).touches.length > 1
      return !(e as MouseEvent).button && !(e as MouseEvent).ctrlKey
    })
    .on('start', (e) => {
      if (!e.sourceEvent) return
      moved = true
      canvas.style.cursor = 'grabbing'
    })
    .on('end', () => {
      canvas.style.cursor = 'grab'
    })
    .on('zoom', (e) => {
      view = e.transform
      redraw()
    })
  const selection = select(canvas)
  selection.call(zoom)

  const stillMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches
  function flyTo(t: ZoomTransform, ms: number) {
    selection.interrupt()
    if (ms && !stillMotion()) selection.transition().duration(ms).call(zoom.transform, t)
    else selection.call(zoom.transform, t)
  }

  const panel = () => (width >= WIDE ? (options.leftPanel ?? 0) : 0)
  function wholeWorld(): ZoomTransform {
    const [[x0, y0], [x1, y1]] = worldBounds
    const room = width - panel()
    const k = 0.96 * Math.min(room / (x1 - x0), height / (y1 - y0))
    return zoomIdentity.translate(panel() + room / 2 - (k * (x0 + x1)) / 2, height / 2 - (k * (y0 + y1)) / 2).scale(k)
  }
  function frameCountry(id: string, fill: number, maxScale: number): ZoomTransform {
    const country = data.countries[id]
    const centre = country && projection?.([country.latlng[1], country.latlng[0]])
    if (!centre) return wholeWorld()
    const own = provinces.filter((p) => p.homeId === id)
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
    for (const { bounds: [[a, b], [c, d]] } of own) {
      // Far-off pieces (Chukotka across the date line) would zoom out to the whole planet.
      if (own.length > 1 && Math.abs((a + c) / 2 - centre[0]) > width * 0.33) continue
      x0 = Math.min(x0, a)
      y0 = Math.min(y0, b)
      x1 = Math.max(x1, c)
      y1 = Math.max(y1, d)
    }
    // Too small for the map to have a shape for it: go to where it is.
    if (!Number.isFinite(x0)) [x0, y0, x1, y1] = [centre[0], centre[1], centre[0], centre[1]]
    const room = width - panel()
    const k = Math.min(maxScale, Math.max(1.2, fill * Math.min(room / Math.max(1, x1 - x0), height / Math.max(1, y1 - y0))))
    return zoomIdentity.translate(panel() + room / 2 - (k * (x0 + x1)) / 2, height / 2 - (k * (y0 + y1)) / 2).scale(k)
  }

  function provinceAt(e: MouseEvent): Drawn | null {
    if (!projection) return null
    const rect = canvas.getBoundingClientRect()
    const [x, y] = view.invert([e.clientX - rect.left, e.clientY - rect.top])
    const lonlat = projection.invert?.([x, y])
    if (!lonlat) return null
    return (
      provinces.find(
        ({ holderId, shape, bounds: [[x0, y0], [x1, y1]] }) => data.countries[holderId] && x >= x0 && x <= x1 && y >= y0 && y <= y1 && contains(shape, lonlat),
      ) ?? null
    )
  }
  const describe = (p: Drawn): Hit => ({ countryId: p.holderId, label: [p.regionName, data.countries[p.holderId].name].filter(Boolean).join(', ') })

  const onClick = (e: MouseEvent) => {
    const p = provinceAt(e)
    if (!p) return
    if (options.selectProvinces) {
      selectedRegion = p
      redraw()
    }
    options.onSelect?.(describe(p))
  }
  const onMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return
    wheelReady = true
    if (options.onHover && !e.buttons) {
      const p = provinceAt(e)
      options.onHover(p && describe(p))
    }
  }
  const onLeave = () => {
    wheelReady = false
    options.onHover?.(null)
  }
  const onPageScroll = () => {
    wheelReady = false
  }
  canvas.addEventListener('click', onClick)
  canvas.addEventListener('pointermove', onMove)
  canvas.addEventListener('pointerleave', onLeave)
  window.addEventListener('scroll', onPageScroll, { passive: true })
  canvas.style.cursor = 'grab'

  const resize = new ResizeObserver(() => {
    const { clientWidth, clientHeight } = box
    if (!clientWidth || !clientHeight || (clientWidth === width && clientHeight === height)) return
    width = clientWidth
    height = clientHeight
    project()
    if (!moved) flyTo(wholeWorld(), 0)
    redraw()
  })
  resize.observe(box)

  return {
    setPlayer(id) {
      playerId = id
      redraw()
    },
    focus(id) {
      if (!width) return
      moved = true
      flyTo(frameCountry(id, 0.5, 6), 750)
    },
    zoomBy(factor) {
      moved = true
      if (stillMotion()) selection.call(zoom.scaleBy, factor)
      else selection.transition().duration(250).call(zoom.scaleBy, factor)
    },
    reset() {
      moved = false
      selectedRegion = null
      flyTo(wholeWorld(), 600)
      redraw()
    },
    destroy() {
      resize.disconnect()
      cancelAnimationFrame(frame)
      selection.interrupt().on('.zoom', null)
      canvas.removeEventListener('click', onClick)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerleave', onLeave)
      window.removeEventListener('scroll', onPageScroll)
    },
  }
}

function contains({ geometry }: Shape, point: [number, number]): boolean {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  return polygons.some(([outer, ...holes]) => ringContains(outer, point) && !holes.some((h) => ringContains(h, point)))
}

function ringContains(ring: number[][], [px, py]: [number, number]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
