import { feature } from 'topojson-client'
import type { GeometryCollection, Topology } from 'topojson-specification'
import type { Admin0Feature } from './geoLookup'

/** The world map's own country outlines, fetched once and shared. The same
 *  file the in-game map loads, so it is usually cached by the time you play. */
let admin0Promise: Promise<Admin0Feature[]> | null = null
export function loadAdmin0(): Promise<Admin0Feature[]> {
  admin0Promise ??= fetch(`${import.meta.env.BASE_URL}geo/world-admin0.topojson`)
    .then((r) => r.json())
    .then((topo: Topology) => (feature(topo, topo.objects.countries as GeometryCollection) as unknown as GeoJSON.FeatureCollection).features as Admin0Feature[])
    .catch((err) => {
      admin0Promise = null
      throw err
    })
  return admin0Promise
}
