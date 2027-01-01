import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { geoPath, geoNaturalEarth1, type GeoPath, type GeoProjection } from 'd3-geo'
import { zoom as d3zoom, zoomIdentity, type ZoomTransform } from 'd3-zoom'
import { select } from 'd3-selection'
import 'd3-transition'
import { feature } from 'topojson-client'
import type { Topology, GeometryCollection } from 'topojson-specification'
import RBush, { type BBox } from 'rbush'
import type { WorldState } from '@/domain/schemas'
import { MapLegend } from './MapLegend'
import { OpsOverlay } from './OpsOverlay'
import { CityOverlay, type CityHit } from './CityOverlay'
import { CityPanel } from './CityPanel'
import { CITY_BY_ID, cityPop, controllerOf } from '@/simulation/sim/cities'
import { useCinemaCamera } from './cinema'
import { CinemaNotice } from './CinemaNotice'
import { useCinema } from '@/state/cinemaStore'
import { OpsDetail, OpsFilters } from './OpsControls'
import { controlPattern, type Hit } from './opsLayer'
import { controlMap } from '@/simulation/sim/ops'
import { useOpsStore, markersFor } from '@/state/opsStore'
import { FOCUS_LAYERS, MAP_LAYERS, RAMPS, computeLayer } from './mapLayers'
import { useGameStore } from '@/state/gameStore'
import { useLocalFacts } from '@/data/localFacts'
import { resolveEntityIdForAdmin0, type Admin0Feature } from './geoLookup'

interface Admin1Feature extends GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> {
  /** optional: drawn only when the loaded game has this region (Gaza's
   *  governorates in new games, the single Gaza Strip shape in older saves). */
  properties: { id: string; name: string; countryIso3: string; countryIso2: string; regionType: string; optional?: boolean }
}

interface RegionIndexItem extends BBox {
  regionId: string
  feature: Admin1Feature
}
interface EntityIndexItem extends BBox {
  entityId: string
  feature: Admin0Feature
}

/** Admin-1 shapes the source map files under a code with no game country
 *  of its own, where the land does belong to one (Natural Earth's codes for
 *  Kosovo and South Sudan). Without this, those shapes caught clicks but
 *  selected nothing. */
const ADMIN1_COUNTRY_ALIASES: Record<string, string> = { KOS: 'XKX', SDS: 'SSD' }
/** Natural Earth's own Gaza/West Bank shapes ("PSX") duplicate the game's
 *  Palestinian regions (palestine-regions.geojson) and would sit on top of
 *  them, so they are dropped. */
const DROPPED_ADMIN1_COUNTRIES = new Set(['PSX'])



/** Must use the same projected path generator as rendering -- bounds computed
 *  in unprojected lon/lat space would be incomparable with the pixel-space
 *  coordinates click/hover events query the spatial index with. */
function bboxOf(f: GeoJSON.Feature, projectedPath: GeoPath): BBox {
  const b = projectedPath.bounds(f as never)
  return { minX: b[0][0], minY: b[0][1], maxX: b[1][0], maxY: b[1][1] }
}

export interface FocusTarget {
  entityId: string | null
  regionId: string | null
  /** The operation (sim/ops) to open, and places to frame ([lon, lat]). */
  opId?: string
  points?: [number, number][]
}

export interface MapViewProps {
  worldState: WorldState
  selectedEntityId: string | null
  selectedRegionId: string | null
  onSelectEntity: (id: string) => void
  onSelectRegion: (id: string, entityId: string) => void
  focusTarget?: FocusTarget | null
  focusNonce?: number
  /** Automatic camera tour over the countries involved in an order. */
  cameraTour?: CameraTour | null
  cameraTourNonce?: number
  /** Called when the player drags/zooms the map themselves (cancels a tour). */
  onUserCamera?: () => void
}

export type HighlightRole = 'player' | 'target' | 'ally' | 'hostile' | 'event'
export interface CameraTour {
  ids: string[]
  roles: Record<string, HighlightRole>
}

const ROLE_COLORS: Record<HighlightRole, string> = {
  player: '#e2b23c',
  target: '#5aa9e6',
  ally: '#3f9e6d',
  hostile: '#e05a4a',
  event: '#b48ead',
}
/** Camera tour pacing: fly to each country, pause, then frame them all. */
const TOUR_FLIGHT_MS = 850
const TOUR_PAUSE_MS = 450
const TOUR_HIGHLIGHT_LINGER_MS = 2500

const UNKNOWN_COLOR = '#1c262b'
const PLAYER_OUTLINE = '#e2b23c'
const SELECTED_REGION_OUTLINE = '#f0c869'
const FRONTLINE_COLOR = '#c0392b'
const FRONTLINE_COLOR_DIM = 'rgba(192,57,43,0.5)'
const SELECTED_ENTITY_OUTLINE = 'rgba(255,255,255,0.55)'
const HIGHLIGHT_FLASH_COLOR = '#ffe98a'
const HIGHLIGHT_FLASH_MS = 1600

/** Every country/disputed-entity has a fixed mapColor from generation time
 *  (see scripts/data/country-colors.json) -- this is never computed here. */
function baseColorFor(worldState: WorldState, entityId: string): string {
  return worldState.entities[entityId]?.mapColor ?? UNKNOWN_COLOR
}

function isAtWarWithPlayer(worldState: WorldState, entityId: string): boolean {
  if (entityId === worldState.playerEntityId) return false
  return Object.values(worldState.wars).some(
    (w) =>
      w.active &&
      ((w.attackerIds.includes(worldState.playerEntityId) && w.defenderIds.includes(entityId)) ||
        (w.defenderIds.includes(worldState.playerEntityId) && w.attackerIds.includes(entityId))),
  )
}

/** Any active war, anywhere -- used to give wars the player isn't even part
 *  of a visible (if subtler) frontline, since the world keeps fighting
 *  whether or not the player is watching. */
function isAtWarWithAnyone(worldState: WorldState, entityId: string): boolean {
  return Object.values(worldState.wars).some((w) => w.active && (w.attackerIds.includes(entityId) || w.defenderIds.includes(entityId)))
}

export function MapView({
  worldState,
  selectedEntityId,
  selectedRegionId,
  onSelectEntity,
  onSelectRegion,
  focusTarget = null,
  focusNonce = 0,
  cameraTour = null,
  cameraTourNonce = 0,
  onUserCamera,
}: MapViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const zoomBehaviorRef = useRef<ReturnType<typeof d3zoom<HTMLCanvasElement, unknown>> | null>(null)
  const [admin0, setAdmin0] = useState<Admin0Feature[] | null>(null)
  const [admin1, setAdmin1] = useState<Admin1Feature[] | null>(null)
  const [transform, setTransform] = useState<ZoomTransform>(zoomIdentity)
  /** Countries outlined by role during (and briefly after) a camera tour. */
  const [tourHighlights, setTourHighlights] = useState<Record<string, HighlightRole> | null>(null)
  const tourTimers = useRef<ReturnType<typeof setTimeout>[]>([])
  /** When the tour of an order's countries is over (the tour of new markers waits). */
  const tourUntil = useRef(0)
  const onUserCameraRef = useRef(onUserCamera)
  useEffect(() => {
    onUserCameraRef.current = onUserCamera
  }, [onUserCamera])
  const [size, setSize] = useState({ width: 960, height: 540 })
  /** What's under the cursor: a province/region (with its controller) or a whole country. */
  const [hover, setHover] = useState<{ region: string | null; entityId: string | null; marker?: string; more?: number } | null>(null)
  const opsHits = useRef<Hit[]>([])
  const cityHits = useRef<CityHit[]>([])
  const onCityHits = useCallback((h: CityHit[]) => { cityHits.current = h }, [])
  const showCities = useGameStore((s) => s.showCities)
  const setShowCities = useGameStore((s) => s.setShowCities)
  const cityId = useGameStore((s) => s.cityId)
  const [topology, setTopology] = useState<Topology | null>(null)
  const showFleets = useGameStore((s) => s.showFleets)
  const setShowFleets = useGameStore((s) => s.setShowFleets)
  const setOps = useOpsStore((s) => s.set)
  const legendOpen = useOpsStore((s) => s.panel === 'legend')
  const territory = useOpsStore((s) => s.territory)
  const selectMarker = useOpsStore((s) => s.select)
  const control = useMemo(() => (territory ? controlMap(worldState) : null), [worldState, territory])
  const [highlightRegionId, setHighlightRegionId] = useState<string | null>(null)
  const layer = useGameStore((s) => s.mapLayer)
  const setLayer = useGameStore((s) => s.setMapLayer)
  const mapOrgId = useGameStore((s) => s.mapOrgId)
  const setMapOrgId = useGameStore((s) => s.setMapOrgId)
  const layerData = useMemo(() => computeLayer(worldState, layer, mapOrgId, selectedEntityId), [worldState, layer, mapOrgId, selectedEntityId])
  const orgChoices = useMemo(() => Object.values(worldState.sim?.orgs ?? {}).filter((o) => o.active && o.memberIds.length > 1).sort((a, b) => (a.id === 'UN' ? 1 : 0) - (b.id === 'UN' ? 1 : 0) || b.memberIds.length - a.memberIds.length), [worldState.sim?.orgs])

  useEffect(() => {
    let cancelled = false
    Promise.all([
      fetch(`${import.meta.env.BASE_URL}geo/world-admin0.topojson`).then((r) => r.json()),
      fetch(`${import.meta.env.BASE_URL}geo/world-admin1.topojson`).then((r) => r.json()),
      fetch(`${import.meta.env.BASE_URL}geo/palestine-regions.geojson`).then((r) => r.json()),
    ]).then(([topo0, topo1, palestineGeo]) => {
      if (cancelled) return
      const admin0Topology = topo0 as unknown as Topology
      const admin1Topology = topo1 as unknown as Topology
      const admin0FC = feature(
        admin0Topology,
        admin0Topology.objects.countries as GeometryCollection,
      ) as unknown as GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon>
      const admin1FC = feature(
        admin1Topology,
        admin1Topology.objects.admin1 as GeometryCollection,
      ) as unknown as GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon>
      setAdmin0(admin0FC.features as Admin0Feature[])
      setTopology(admin1Topology)
      const admin1Features = (admin1FC.features as Admin1Feature[]).filter((f) => !DROPPED_ADMIN1_COUNTRIES.has(f.properties.countryIso3))
      setAdmin1([...admin1Features, ...palestineGeo.features])
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const projection = useMemo<GeoProjection>(() => {
    return geoNaturalEarth1().scale(size.width / 6.2).translate([size.width / 2, size.height / 2])
  }, [size.width, size.height])

  const path = useMemo<GeoPath>(() => geoPath(projection), [projection])

  // Every admin-1 region on Earth, colored purely from live worldState.regions[id].controllerId
  // at draw time -- this map holds no ownership data of its own, and the index below
  // only depends on geometry (admin1/path), never on worldState, so annexing a region
  // never requires rebuilding the spatial index, only a redraw.
  const admin1ById = useMemo(() => {
    const map = new Map<string, Admin1Feature>()
    if (admin1) for (const f of admin1) map.set(f.properties.id, f)
    return map
  }, [admin1])

  const shapeOf = useCallback((id: string): GeoJSON.Feature | null => admin1ById.get(id) ?? null, [admin1ById])

  // Countries/disputed entities whose regions have no real admin-1 geometry
  // (a handful: South Sudan, Kosovo, Western Sahara) fall back to their
  // admin-0 country outline, still colored by that region's live controller.
  const admin0FallbackIds = useMemo(() => {
    const covered = new Set<string>()
    if (admin1) for (const f of admin1) covered.add(f.properties.countryIso3)
    const fallback = new Set<string>()
    for (const entity of Object.values(worldState.entities)) {
      if (!covered.has(entity.id)) fallback.add(entity.id)
    }
    return fallback
  }, [admin1, worldState.entities])

  const regionSpatialIndex = useMemo(() => {
    if (!admin1) return null
    const tree = new RBush<RegionIndexItem>()
    const items: RegionIndexItem[] = admin1.map((f) => ({
      ...bboxOf(f, path),
      regionId: f.properties.id,
      feature: f,
    }))
    tree.load(items)
    return tree
  }, [admin1, path])

  const entitySpatialIndex = useMemo(() => {
    if (!admin0) return null
    const tree = new RBush<EntityIndexItem>()
    const items: EntityIndexItem[] = admin0
      .map((f) => {
        const entityId = resolveEntityIdForAdmin0(f)
        if (!entityId) return null
        const item: EntityIndexItem = { ...bboxOf(f, path), entityId, feature: f }
        return item
      })
      .filter((x): x is EntityIndexItem => x !== null)
    tree.load(items)
    return tree
  }, [admin0, path])

  // Draw.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !admin0) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = size.width * dpr
    canvas.height = size.height * dpr
    canvas.style.width = `${size.width}px`
    canvas.style.height = `${size.height}px`
    const ctx2d = canvas.getContext('2d')
    if (!ctx2d) return
    const ctx: CanvasRenderingContext2D = ctx2d
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, size.width, size.height)
    ctx.save()
    ctx.translate(transform.x, transform.y)
    ctx.scale(transform.k, transform.k)

    ctx.fillStyle = '#0c1418'
    ctx.fillRect(-transform.x / transform.k, -transform.y / transform.k, size.width / transform.k, size.height / transform.k)

    const renderPath = path.context(ctx)
    const k = transform.k

    function paintRegion(f: GeoJSON.Feature, region: WorldState['regions'][string] | undefined, homeEntityId: string) {
      const controllerIsState = !!(region && worldState.entities[region.controllerId])
      const controllerId = controllerIsState ? region!.controllerId : homeEntityId
      ctx.beginPath()
      renderPath(f as never)
      ctx.fillStyle = layerData ? (layerData.colors.get(controllerId) ?? '#262c33') : baseColorFor(worldState, controllerId)
      ctx.fill()

      // Who really controls it: occupied, annexed, contested and the rest.
      const held = region && control?.get(region.id)
      const over = held ? controlPattern(ctx, held.status, k) : null
      if (over) { ctx.save(); ctx.globalAlpha = 0.72; ctx.fillStyle = over; ctx.fill(); ctx.restore() }

      ctx.lineWidth = 0.4 / k
      ctx.strokeStyle = 'rgba(12,20,24,0.6)'
      ctx.stroke()

      if (controllerId === worldState.playerEntityId) {
        ctx.lineWidth = 1.4 / k
        ctx.strokeStyle = PLAYER_OUTLINE
        ctx.stroke()
      } else if (isAtWarWithPlayer(worldState, controllerId)) {
        ctx.save()
        ctx.setLineDash([5 / k, 3 / k])
        ctx.lineWidth = 1.4 / k
        ctx.strokeStyle = FRONTLINE_COLOR
        ctx.stroke()
        ctx.restore()
      } else if (isAtWarWithAnyone(worldState, controllerId)) {
        // A war happening elsewhere in the world, not involving the player --
        // still worth a visible (subtler) frontline so the world reads as
        // active even when the player isn't part of the fighting.
        ctx.save()
        ctx.setLineDash([4 / k, 4 / k])
        ctx.lineWidth = 1 / k
        ctx.strokeStyle = FRONTLINE_COLOR_DIM
        ctx.stroke()
        ctx.restore()
      } else if (controllerId === selectedEntityId) {
        ctx.lineWidth = 1 / k
        ctx.strokeStyle = SELECTED_ENTITY_OUTLINE
        ctx.stroke()
      }

      const role = tourHighlights?.[controllerId]
      if (role) {
        ctx.save()
        ctx.lineWidth = 2.4 / k
        ctx.strokeStyle = ROLE_COLORS[role]
        ctx.shadowColor = ROLE_COLORS[role]
        ctx.shadowBlur = 8 / k
        ctx.stroke()
        ctx.restore()
      }

      if (region?.id === selectedRegionId) {
        ctx.lineWidth = 2.2 / k
        ctx.strokeStyle = SELECTED_REGION_OUTLINE
        ctx.stroke()
      }

      if (region?.id === highlightRegionId) {
        ctx.save()
        ctx.lineWidth = 3 / k
        ctx.strokeStyle = HIGHLIGHT_FLASH_COLOR
        ctx.shadowColor = HIGHLIGHT_FLASH_COLOR
        ctx.shadowBlur = 12 / k
        ctx.stroke()
        ctx.restore()
      }
    }

    // Base layer: every admin-1 region, live-colored by its current controller.
    for (const f of admin1ById.values()) {
      const region = worldState.regions[f.properties.id]
      if (f.properties.optional && !region) continue
      paintRegion(f, region, ADMIN1_COUNTRY_ALIASES[f.properties.countryIso3] ?? f.properties.countryIso3)
    }

    // Fallback layer: entities with no admin-1 geometry render as their whole
    // admin-0 outline instead, still driven by their single region's live controller.
    for (const f of admin0) {
      const homeEntityId = resolveEntityIdForAdmin0(f)
      if (!homeEntityId || !admin0FallbackIds.has(homeEntityId)) continue
      const home = worldState.entities[homeEntityId]
      const regionId = home?.territoryRegionIds[0]
      const region = regionId ? worldState.regions[regionId] : undefined
      paintRegion(f, region, homeEntityId)
    }

    // Political (admin-0) borders drawn as a bolder overlay on top of the
    // region fills, purely for visual country grouping -- not a data source.
    ctx.lineWidth = 1 / k
    ctx.strokeStyle = 'rgba(12,20,24,0.85)'
    for (const f of admin0) {
      ctx.beginPath()
      renderPath(f as never)
      ctx.stroke()
    }

    // Markers: scheduled conferences (gold diamonds), active crises (orange
    // rings), the player's construction projects (small squares).
    const at = (id: string, dx = 0) => {
      const e = worldState.entities[id]
      const p = e ? projection([e.latlng[1], e.latlng[0]]) : null
      return p ? [p[0] + dx / k, p[1]] : null
    }
    const r = 4 / k
    for (const c of Object.values(worldState.sim?.conferences ?? {})) {
      if (c.status !== 'scheduled') continue
      const p = at(c.hostId)
      if (!p) continue
      ctx.beginPath()
      ctx.moveTo(p[0], p[1] - r * 1.4); ctx.lineTo(p[0] + r, p[1]); ctx.lineTo(p[0], p[1] + r * 1.4); ctx.lineTo(p[0] - r, p[1]); ctx.closePath()
      ctx.fillStyle = '#e8b95a'; ctx.fill(); ctx.lineWidth = 1.2 / k; ctx.strokeStyle = '#0c1418'; ctx.stroke()
    }
    for (const c of Object.values(worldState.sim?.crises ?? {})) {
      if (c.status !== 'active') continue
      const p = at(c.partyIds[0], 6)
      if (!p) continue
      ctx.beginPath(); ctx.arc(p[0], p[1], r * (1 + c.escalation / 100), 0, Math.PI * 2)
      ctx.lineWidth = 2 / k; ctx.strokeStyle = '#f0905a'; ctx.stroke()
    }
    const mine = (worldState.entities[worldState.playerEntityId]?.projects ?? []).filter((p) => p.status === 'in_progress').slice(0, 4)
    mine.forEach((_, n) => {
      const p = at(worldState.playerEntityId, -8 - n * 7)
      if (!p) return
      ctx.fillStyle = '#9fd3a8'; ctx.fillRect(p[0] - r * 0.7, p[1] - r * 0.7, r * 1.4, r * 1.4)
      ctx.lineWidth = 1 / k; ctx.strokeStyle = '#0c1418'; ctx.strokeRect(p[0] - r * 0.7, p[1] - r * 0.7, r * 1.4, r * 1.4)
    })

    ctx.restore()
  }, [admin0, admin1ById, admin0FallbackIds, path, projection, transform, size, selectedRegionId, selectedEntityId, worldState, highlightRegionId, tourHighlights, layerData, control])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const zoomBehavior = d3zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([1, 60])
      .on('start', (event) => {
        // A real drag/wheel/pinch (not our own animated transform) takes over the camera.
        if (event.sourceEvent) {
          for (const t of tourTimers.current) clearTimeout(t)
          tourTimers.current = []
          onUserCameraRef.current?.()
          useOpsStore.getState().set({ followId: null })
          // The player takes the camera: the tour of new markers ends here.
          useCinema.getState().stop()
        }
      })
      .on('zoom', (event) => setTransform(event.transform))
    zoomBehaviorRef.current = zoomBehavior
    select(canvas).call(zoomBehavior)
    return () => {
      select(canvas).on('.zoom', null)
    }
  }, [])

  /** Projected bounds of a whole country: all its regions (or its admin-0
   *  outline). Pieces more than ~a third of the map away from the country's
   *  own centre (e.g. Russia's Chukotka across the date line) are left out so
   *  the camera frames the country rather than the whole planet. */
  function entityBounds(entityId: string): [[number, number], [number, number]] | null {
    const entity = worldState.entities[entityId]
    if (!entity || !admin0) return null
    const features: GeoJSON.Feature[] = []
    for (const rid of entity.territoryRegionIds) {
      const f = admin1ById.get(rid)
      if (f) features.push(f)
    }
    if (features.length === 0) {
      const f = admin0.find((x) => resolveEntityIdForAdmin0(x) === entityId)
      if (f) features.push(f)
    }
    if (features.length === 0) return null
    const home = projection([entity.latlng[1], entity.latlng[0]])
    const maxDx = size.width * 0.33
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const f of features) {
      const [[fx0, fy0], [fx1, fy1]] = path.bounds(f as never)
      if (!Number.isFinite(fx0)) continue
      if (home && Math.abs((fx0 + fx1) / 2 - home[0]) > maxDx && features.length > 1) continue
      x0 = Math.min(x0, fx0)
      y0 = Math.min(y0, fy0)
      x1 = Math.max(x1, fx1)
      y1 = Math.max(y1, fy1)
    }
    return Number.isFinite(x0) ? [[x0, y0], [x1, y1]] : null
  }

  function fitTransform([[x0, y0], [x1, y1]]: [[number, number], [number, number]], fill = 0.5, maxScale = 24): ZoomTransform {
    const w = Math.max(1, x1 - x0)
    const h = Math.max(1, y1 - y0)
    const scale = Math.min(maxScale, Math.max(1.2, fill * Math.min(size.width / w, size.height / h)))
    return zoomIdentity.translate(size.width / 2 - (scale * (x0 + x1)) / 2, size.height / 2 - (scale * (y0 + y1)) / 2).scale(scale)
  }

  function flyTo(t: ZoomTransform, ms: number) {
    const canvas = canvasRef.current
    const zoomBehavior = zoomBehaviorRef.current
    if (!canvas || !zoomBehavior) return
    select(canvas).interrupt().transition().duration(ms).call(zoomBehavior.transform, t)
  }

  function clearTour() {
    for (const t of tourTimers.current) clearTimeout(t)
    tourTimers.current = []
    tourUntil.current = 0
  }

  // Camera focus: pan/zoom smoothly to an entity or region and briefly
  // highlight it. Keyed on focusNonce (not the target object) so re-focusing
  // the same location twice in a row still re-triggers the animation.
  useEffect(() => {
    if (!focusTarget || (!focusTarget.entityId && !focusTarget.regionId && !focusTarget.points?.length) || !admin1 || !admin0) return
    clearTour()
    if (focusTarget.points?.length) {
      const l = focusTarget.points.map((p) => projection(p)).filter((p): p is [number, number] => !!p)
      if (l.length) {
        // Room around a single place, so its surroundings can be recognized.
        const pad = l.length === 1 ? size.width / 70 : 4
        const xs = l.map((p) => p[0])
        const ys = l.map((p) => p[1])
        const t = fitTransform([[Math.min(...xs) - pad, Math.min(...ys) - pad], [Math.max(...xs) + pad, Math.max(...ys) + pad]], 0.5, 14)
        // The details stand on the right: keep the place clear of them.
        const cover = useOpsStore.getState().selected && size.width > 700 ? 175 : 0
        flyTo(zoomIdentity.translate(t.x - cover, t.y).scale(t.k), 750)
        return
      }
    }
    let bounds: [[number, number], [number, number]] | null = null
    let targetRegionId: string | null = null
    if (focusTarget.regionId) {
      const f = admin1ById.get(focusTarget.regionId)
      if (f) {
        bounds = path.bounds(f as never) as [[number, number], [number, number]]
        targetRegionId = focusTarget.regionId
      }
    }
    if (!bounds && focusTarget.entityId) bounds = entityBounds(focusTarget.entityId)
    if (!bounds) return
    flyTo(fitTransform(bounds), 750)
    if (targetRegionId) {
      const regionId = targetRegionId
      const on = setTimeout(() => setHighlightRegionId(regionId), 0)
      const off = setTimeout(() => setHighlightRegionId(null), HIGHLIGHT_FLASH_MS)
      return () => {
        clearTimeout(on)
        clearTimeout(off)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusNonce])

  // Camera tour after an order: fly to each country involved in turn
  // (initiator first), outline each in its role colour, then pull back to
  // frame them all. Countries that can't be located are skipped; a new tour,
  // a focus request or the player's own drag/zoom cancels it.
  useEffect(() => {
    if (!cameraTour || !admin1 || !admin0) return
    clearTour()
    const stops = cameraTour.ids.map((id) => ({ id, bounds: entityBounds(id) })).filter((x): x is { id: string; bounds: [[number, number], [number, number]] } => !!x.bounds)
    if (stops.length === 0) return
    const roles = cameraTour.roles
    tourTimers.current.push(setTimeout(() => setTourHighlights(roles), 0))
    let at = 0
    for (const stop of stops) {
      tourTimers.current.push(setTimeout(() => flyTo(fitTransform(stop.bounds, 0.55, 12), TOUR_FLIGHT_MS), at))
      at += TOUR_FLIGHT_MS + TOUR_PAUSE_MS
    }
    if (stops.length > 1) {
      const all: [[number, number], [number, number]] = [
        [Math.min(...stops.map((s) => s.bounds[0][0])), Math.min(...stops.map((s) => s.bounds[0][1]))],
        [Math.max(...stops.map((s) => s.bounds[1][0])), Math.max(...stops.map((s) => s.bounds[1][1]))],
      ]
      tourTimers.current.push(setTimeout(() => flyTo(fitTransform(all, 0.75, 8), TOUR_FLIGHT_MS), at))
      at += TOUR_FLIGHT_MS
    }
    tourTimers.current.push(setTimeout(() => setTourHighlights(null), at + TOUR_HIGHLIGHT_LINGER_MS))
    tourUntil.current = performance.now() + at
    return () => clearTour()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraTourNonce, admin0 === null])

  useCinemaCamera({ canvasRef, zoomRef: zoomBehaviorRef, tourUntil, transform, size, projection, cover: useOpsStore.getState().selected && size.width > 700 ? 175 : 0 })

  function regionControllerId(regionId: string, fallbackHomeId: string): string {
    const region = worldState.regions[regionId]
    if (region && worldState.entities[region.controllerId]) return region.controllerId
    return fallbackHomeId
  }

  /** What a hit on an admin-1 shape selects: the game region and the country
   *  shown for it. A shape the game has no region for resolves to its
   *  country's first region; null if it belongs to no game country at all
   *  (small overseas territories), so the click can fall through. */
  function resolveRegionHit(feature: Admin1Feature): { regionId: string; entityId: string } | null {
    const regionId = feature.properties.id
    const homeId = ADMIN1_COUNTRY_ALIASES[feature.properties.countryIso3] ?? feature.properties.countryIso3
    if (worldState.regions[regionId]) return { regionId, entityId: regionControllerId(regionId, homeId) }
    const home = worldState.entities[homeId]
    const fallbackRegionId = home?.territoryRegionIds[0]
    if (!fallbackRegionId) return null
    return { regionId: fallbackRegionId, entityId: regionControllerId(fallbackRegionId, homeId) }
  }

  /** The symbol under a point of the screen, the nearest first. */
  function markerAt(x: number, y: number): Hit | null {
    let best: { h: Hit; d: number } | null = null
    for (const h of opsHits.current) {
      const d = Math.hypot(h.x - x, h.y - y)
      if (d <= h.r && (!best || d < best.d)) best = { h, d }
    }
    return best?.h ?? null
  }

  /** The city under a point of the screen, the nearest first. */
  function cityAt(x: number, y: number): CityHit | null {
    if (!showCities) return null
    let best: { h: CityHit; d: number } | null = null
    for (const h of cityHits.current) {
      const d = Math.hypot(h.x - x, h.y - y)
      if (d <= h.r && (!best || d < best.d)) best = { h, d }
    }
    return best?.h ?? null
  }

  function handleClick(e: React.MouseEvent<HTMLCanvasElement>) {
    const rect = canvasRef.current!.getBoundingClientRect()
    const x = (e.clientX - rect.left - transform.x) / transform.k
    const y = (e.clientY - rect.top - transform.y) / transform.k
    const hit = markerAt(e.clientX - rect.left, e.clientY - rect.top)
    // A symbol often stands exactly on a small place (Gaza, Kosovo): one click
    // opens the operation and still selects the land under it.
    // A group: zoom in until it parts, or open it where it stands.
    if (hit?.group) {
      const ops = useOpsStore.getState()
      if (hit.group.split) {
        const [[x0, y0], [x1, y1]] = hit.group.box
        const pad = 6 / transform.k
        flyTo(fitTransform([[x0 - pad, y0 - pad], [x1 + pad, y1 + pad]], 0.45, 40), 650)
      } else ops.set({ expanded: ops.expanded === hit.group.lead ? null : hit.group.lead })
      return
    }
    if (!hit && useOpsStore.getState().expanded) useOpsStore.getState().set({ expanded: null })
    // A city: its page opens, and its land is selected as usual.
    const city = hit ? null : cityAt(e.clientX - rect.left, e.clientY - rect.top)
    useGameStore.getState().openCity(city?.id ?? null)
    if (hit) selectMarker(hit.ids[0], hit.ids)
    else selectMarker(null)

    if (regionSpatialIndex) {
      const hits = regionSpatialIndex.search({ minX: x, minY: y, maxX: x, maxY: y })
      for (const hit of hits) {
        if (pointInFeature(x, y, hit.feature, projection)) {
          const resolved = resolveRegionHit(hit.feature)
          if (!resolved) continue
          onSelectRegion(resolved.regionId, resolved.entityId)
          return
        }
      }
    }
    if (entitySpatialIndex) {
      const hits = entitySpatialIndex.search({ minX: x, minY: y, maxX: x, maxY: y })
      for (const hit of hits) {
        if (pointInFeature(x, y, hit.feature, projection)) {
          if (admin0FallbackIds.has(hit.entityId)) {
            const home = worldState.entities[hit.entityId]
            const regionId = home?.territoryRegionIds[0]
            if (regionId) {
              const entityId = regionControllerId(regionId, hit.entityId)
              onSelectRegion(regionId, entityId)
              return
            }
          }
          onSelectEntity(hit.entityId)
          return
        }
      }
    }
  }

  function handleMouseMove(e: React.MouseEvent<HTMLCanvasElement>) {
    const rect = canvasRef.current!.getBoundingClientRect()
    const x = (e.clientX - rect.left - transform.x) / transform.k
    const y = (e.clientY - rect.top - transform.y) / transform.k
    const marker = markerAt(e.clientX - rect.left, e.clientY - rect.top)
    canvasRef.current!.style.cursor = marker ? 'pointer' : ''
    if (marker) { setHover({ region: null, entityId: null, marker: marker.ids[0], more: marker.ids.length - 1 }); return }
    const city = cityAt(e.clientX - rect.left, e.clientY - rect.top)
    const info = city && CITY_BY_ID.get(city.id)
    if (info) {
      canvasRef.current!.style.cursor = 'pointer'
      const pop = cityPop(worldState, info)
      setHover({ region: `${info.name}${info.capital ? ' (capital)' : ''}: ${pop >= 1e6 ? `${(pop / 1e6).toFixed(1)} million` : `${Math.round(pop / 1000)} thousand`} people${city.count > 1 ? `, and ${city.count - 1} more nearby` : ''}`, entityId: controllerOf(worldState, info) })
      return
    }
    if (regionSpatialIndex) {
      const hits = regionSpatialIndex.search({ minX: x, minY: y, maxX: x, maxY: y })
      for (const hit of hits) {
        if (pointInFeature(x, y, hit.feature, projection)) {
          const resolved = resolveRegionHit(hit.feature)
          if (!resolved) continue
          const regionName = worldState.regions[hit.regionId]?.name ?? hit.feature.properties.name
          setHover({ region: regionName, entityId: resolved.entityId })
          return
        }
      }
    }
    if (entitySpatialIndex) {
      const hits = entitySpatialIndex.search({ minX: x, minY: y, maxX: x, maxY: y })
      for (const hit of hits) {
        if (pointInFeature(x, y, hit.feature, projection)) {
          setHover({ region: null, entityId: hit.entityId })
          return
        }
      }
    }
    setHover(null)
  }

  return (
    <div ref={containerRef} className="map-view">
      <canvas
        ref={canvasRef}
        onClick={handleClick}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHover(null)}
      />
      {showCities && <CityOverlay worldState={worldState} transform={transform} size={size} projection={projection} layer={layer} playerId={worldState.playerEntityId} selectedCityId={cityId} onHits={onCityHits} />}
      <OpsOverlay worldState={worldState} transform={transform} size={size} projection={projection} topology={topology} shapeOf={shapeOf} hits={opsHits} />
      <CinemaNotice worldState={worldState} />
      <MapInfoBox worldState={worldState} selectedEntityId={selectedEntityId} selectedRegionId={selectedRegionId} hover={hover} layerValue={layerData && hover?.entityId ? (layerData.values.get(hover.entityId) ?? null) : null} />
      {!admin0 && <div className="map-loading">Loading world map...</div>}
      <div className="map-layer-picker">
        <label htmlFor="map-layer">Map</label>
        <select id="map-layer" value={layer} onChange={(e) => setLayer(e.target.value as typeof layer)}>
          {MAP_LAYERS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
        {layer === 'orgs' && <select id="map-org" aria-label="Organization" value={mapOrgId} onChange={(e) => setMapOrgId(e.target.value)}>{orgChoices.map((o) => <option key={o.id} value={o.id}>{o.abbrev === o.name ? o.name : `${o.abbrev} – ${o.name}`} ({o.memberIds.length})</option>)}</select>}
        <label className="map-fleets-toggle" title="Show the world's fleets at sea"><input type="checkbox" checked={showFleets} onChange={(e) => setShowFleets(e.target.checked)} /> Fleets</label>
        <label className="map-fleets-toggle" title="Show the world's cities"><input type="checkbox" checked={showCities} onChange={(e) => setShowCities(e.target.checked)} /> Cities</label>
        <OpsFilters state={worldState} />
      </div>
      <OpsDetail state={worldState} />
      {cityId && <CityPanel state={worldState} cityId={cityId} />}
      {layerData && !legendOpen ? (
        <div className="map-legend map-legend-layer">
          <div className="map-legend-title">{MAP_LAYERS.find((l) => l.id === layer)?.label}</div>
          {FOCUS_LAYERS.includes(layer) && <div className="map-legend-focus">Seen from {worldState.entities[selectedEntityId ?? '']?.name ?? worldState.entities[worldState.playerEntityId]?.name}. Select another country to change it.</div>}
          {layerData.groups ? layerData.groups.map((g) => <div key={g.label} className="map-legend-row"><span className="map-legend-swatch" style={{ background: g.color }} />{g.label}</div>) : <><div className="map-legend-ramp" style={{ background: `linear-gradient(90deg, ${RAMPS[layerData.kind].join(', ')})` }} />
          <div className="map-legend-ends"><span>{MAP_LAYERS.find((l) => l.id === layer)?.low}</span><span>{MAP_LAYERS.find((l) => l.id === layer)?.high}</span></div></>}
          <div className="map-legend-row"><span className="map-legend-swatch" style={{ background: '#e8b95a', transform: 'rotate(45deg) scale(0.7)' }} />Conference</div>
          <div className="map-legend-row"><span className="map-legend-swatch" style={{ background: 'transparent', border: '2px solid #f0905a', borderRadius: '50%' }} />Crisis</div>
          <div className="map-legend-row"><span className="map-legend-swatch" style={{ background: '#9fd3a8' }} />Your construction</div>
          <button className="map-legend-more" onClick={() => setOps({ panel: 'legend' })}>All symbols</button>
        </div>
      ) : (
        <MapLegend />
      )}
    </div>
  )
}

function pointInFeature(x: number, y: number, f: GeoJSON.Feature, projection: GeoProjection): boolean {
  const lonlat = projection.invert?.([x, y])
  if (!lonlat) return false
  return geoContains(f, lonlat)
}

// Minimal point-in-polygon test against a GeoJSON Polygon/MultiPolygon in lon/lat space.
function geoContains(f: GeoJSON.Feature, point: [number, number]): boolean {
  const geom = f.geometry
  if (geom.type === 'Polygon') return polygonContains(geom.coordinates, point)
  if (geom.type === 'MultiPolygon') return geom.coordinates.some((poly) => polygonContains(poly, point))
  return false
}

function polygonContains(rings: number[][][], point: [number, number]): boolean {
  if (!ringContains(rings[0], point)) return false
  for (let i = 1; i < rings.length; i++) {
    if (ringContains(rings[i], point)) return false
  }
  return true
}

function ringContains(ring: number[][], [px, py]: [number, number]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi
    if (intersect) inside = !inside
  }
  return inside
}

/** Top-left map box: what is selected (drives the side panel) and, separately,
 *  what the cursor is over, so a hovered province is never mistaken for the
 *  selection. */
function MapInfoBox({
  worldState,
  selectedEntityId,
  selectedRegionId,
  hover,
  layerValue = null,
}: {
  worldState: WorldState
  selectedEntityId: string | null
  selectedRegionId: string | null
  hover: { region: string | null; entityId: string | null; marker?: string; more?: number } | null
  layerValue?: string | null
}) {
  const facts = useLocalFacts()
  const marker = hover?.marker ? markersFor(worldState, facts?.regions ?? null).find((m) => m.id === hover.marker) : null
  const selected = selectedEntityId ? worldState.entities[selectedEntityId] : null
  const selectedRegion = selectedRegionId ? worldState.regions[selectedRegionId] : null
  const hovered = hover?.entityId ? worldState.entities[hover.entityId] : null
  if (!selected && !hover) return null
  const hoverText = marker ? `${marker.title}${hover?.more ? ` (and ${hover.more} more here)` : ''}` : hover ? [hover.region, hovered?.name].filter(Boolean).join(', ') : null
  return (
    <div className="map-info">
      {selected && (
        <div className="map-info-row">
          <span className="map-info-label">Selected</span>
          <span className="map-info-value">
            <span className={`fi fi-${selected.flagCode}`} /> {selectedRegion ? `${selectedRegion.name}, ${selected.name}` : selected.name}
          </span>
        </div>
      )}
      {hoverText && (
        <div className="map-info-row hover">
          <span className="map-info-label">Hovering</span>
          <span className="map-info-value">
            {marker ? <span className={`fi fi-${worldState.entities[marker.ownerId]?.flagCode ?? 'xx'}`} /> : hovered && <span className={`fi fi-${hovered.flagCode}`} />} {hoverText}
          </span>
        </div>
      )}
      {layerValue && (
        <div className="map-info-row hover">
          <span className="map-info-label">Layer</span>
          <span className="map-info-value">{layerValue}</span>
        </div>
      )}
    </div>
  )
}
