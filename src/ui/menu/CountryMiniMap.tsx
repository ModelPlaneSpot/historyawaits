import { useEffect, useMemo, useState } from 'react'
import { geoNaturalEarth1, geoPath } from 'd3-geo'
import { feature } from 'topojson-client'
import type { GeometryCollection, Topology } from 'topojson-specification'
import { resolveEntityIdForAdmin0, type Admin0Feature } from '../map/geoLookup'

const W = 320
const H = 125
/** Above this zoom a country is too small to read as a shape (Vatican,
 *  Nauru...), so the view stops zooming and a marker shows where it is. */
const MAX_SCALE = 2400
const ORIGIN: [number, number] = [0, 0]

/** The world map's own country outlines, fetched once and shared. The same
 *  file the in-game map loads, so it is usually cached by the time you play. */
let admin0Promise: Promise<Admin0Feature[]> | null = null
function loadAdmin0(): Promise<Admin0Feature[]> {
  admin0Promise ??= fetch(`${import.meta.env.BASE_URL}geo/world-admin0.topojson`)
    .then((r) => r.json())
    .then((topo: Topology) => (feature(topo, topo.objects.countries as GeometryCollection) as unknown as GeoJSON.FeatureCollection).features as Admin0Feature[])
    .catch((err) => {
      admin0Promise = null
      throw err
    })
  return admin0Promise
}

/** A small locator map: the country highlighted among its neighbors. With
 *  no country, a dim silhouette of the whole world (the empty state). */
export function CountryMiniMap({ entityId, latlng = ORIGIN }: { entityId: string | null; latlng?: [number, number] }) {
  const [features, setFeatures] = useState<Admin0Feature[] | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    loadAdmin0().then(
      (f) => !cancelled && setFeatures(f),
      () => !cancelled && setFailed(true),
    )
    return () => {
      cancelled = true
    }
  }, [])

  const drawing = useMemo(() => {
    if (!features) return null
    const [lat, lng] = latlng
    if (!entityId) {
      const world = geoNaturalEarth1().fitExtent(
        [
          [6, 6],
          [W - 6, H - 6],
        ],
        { type: 'Sphere' },
      )
      const p = geoPath(world)
      return { others: features.map((f) => p(f)).filter((d): d is string => !!d), highlighted: [], point: null, world: true }
    }
    const own = features.filter((f) => resolveEntityIdForAdmin0(f) === entityId)
    // Centered on the country's longitude so shapes crossing the date line
    // (Russia, Fiji...) stay in one piece.
    const projection = geoNaturalEarth1().rotate([-lng, 0])
    let marker = own.length === 0
    if (own.length) {
      projection.fitExtent(
        [
          [W * 0.18, H * 0.16],
          [W * 0.82, H * 0.84],
        ],
        { type: 'FeatureCollection', features: own },
      )
    }
    if (!own.length || projection.scale() > MAX_SCALE) {
      marker = true
      projection.scale(own.length ? MAX_SCALE : 900).translate([W / 2, H / 2])
      const p = projection([lng, lat])
      if (p) projection.translate([W / 2 - (p[0] - W / 2), H / 2 - (p[1] - H / 2)])
    }
    projection.clipExtent([
      [0, 0],
      [W, H],
    ])
    const path = geoPath(projection)
    const ownSet = new Set(own)
    const others = features
      .filter((f) => !ownSet.has(f))
      .map((f) => path(f))
      .filter((d): d is string => !!d)
    const highlighted = own.map((f) => path(f)).filter((d): d is string => !!d)
    const point = marker ? projection([lng, lat]) : null
    return { others, highlighted, point, world: false }
  }, [features, entityId, latlng])

  if (failed) return null
  return (
    <svg className={`mini-map${drawing?.world ? ' world' : ''}`} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={entityId ? 'Location map' : 'World map'}>
      <rect width={W} height={H} className="mini-map-sea" />
      {drawing?.others.map((d, i) => <path key={i} d={d} className="mini-map-land" />)}
      {drawing?.highlighted.map((d, i) => <path key={`h${i}`} d={d} className="mini-map-country" />)}
      {drawing?.point && (
        <>
          <circle cx={drawing.point[0]} cy={drawing.point[1]} r={9} className="mini-map-ring" />
          <circle cx={drawing.point[0]} cy={drawing.point[1]} r={3} className="mini-map-dot" />
        </>
      )}
      {!drawing && (
        <text x={W / 2} y={H / 2} textAnchor="middle" className="mini-map-loading">
          Loading map...
        </text>
      )}
    </svg>
  )
}
