/** Land neighbours and centre of every region, for the war front line: two
 *  regions are neighbours when their borders touch (also across national
 *  borders). Built from the same simplified geometry the map draws; run
 *  after gen:geo. Writes src/data/generated/regionGraph.json as
 *  { id: [lon, lat, ...neighbourIds] }. Countries drawn as one admin-0
 *  shape get their single region's entry from that shape. */
import fs from 'node:fs'
import path from 'node:path'
import { geoCentroid } from 'd3-geo'
import { feature } from 'topojson-client'
import type { Topology, GeometryCollection } from 'topojson-specification'
import type { Feature, Geometry, Position } from 'geojson'
import { resolveEntityIdForAdmin0, type Admin0Feature } from '../src/ui/map/geoLookup'

const root = path.resolve(import.meta.dirname, '..')
type F = Feature<Geometry, Record<string, string>>
const CELL = 0.04 // degrees: vertices this close count as a shared border

function rings(g: Geometry | null): Position[][] {
  if (!g) return []
  if (g.type === 'Polygon') return g.coordinates
  if (g.type === 'MultiPolygon') return g.coordinates.flat()
  return []
}

function main() {
  const regions = JSON.parse(fs.readFileSync(path.join(root, 'src/data/generated/regions.json'), 'utf8')) as Record<string, { countryId: string }>
  const topo1 = JSON.parse(fs.readFileSync(path.join(root, 'public/geo/world-admin1.topojson'), 'utf8')) as Topology
  const topo0 = JSON.parse(fs.readFileSync(path.join(root, 'public/geo/world-admin0.topojson'), 'utf8')) as Topology
  const admin1 = feature(topo1, topo1.objects.admin1 as GeometryCollection).features as F[]
  const admin0 = feature(topo0, topo0.objects.countries as GeometryCollection).features as F[]
  const palestine = JSON.parse(fs.readFileSync(path.join(root, 'public/geo/palestine-regions.geojson'), 'utf8')).features as F[]

  const shapes = new Map<string, Geometry[]>()
  for (const f of [...admin1, ...palestine]) {
    const id = f.properties?.id
    if (id && regions[id] && f.geometry) shapes.set(id, [...(shapes.get(id) ?? []), f.geometry])
  }
  // Countries with a single region and no admin-1 shapes: use the country shape.
  const byCountry = new Map<string, string[]>()
  for (const [id, r] of Object.entries(regions)) byCountry.set(r.countryId, [...(byCountry.get(r.countryId) ?? []), id])
  for (const f of admin0) {
    if (!f.geometry) continue
    const iso = resolveEntityIdForAdmin0(f as unknown as Admin0Feature) ?? ''
    const ids = (byCountry.get(iso) ?? []).filter((id) => !shapes.has(id))
    if (ids.length === 1) shapes.set(ids[0], [f.geometry])
  }

  // Vertex grid: which regions have a vertex in each cell.
  const grid = new Map<string, Set<string>>()
  for (const [id, gs] of shapes) {
    for (const g of gs) for (const ring of rings(g)) for (const [x, y] of ring) {
      const k = `${Math.round(x / CELL)},${Math.round(y / CELL)}`
      let s = grid.get(k)
      if (!s) grid.set(k, (s = new Set()))
      s.add(id)
    }
  }
  const nb = new Map<string, Set<string>>()
  const link = (a: string, b: string) => {
    if (a === b) return
    ;(nb.get(a) ?? nb.set(a, new Set()).get(a)!).add(b)
  }
  for (const [k, s] of grid) {
    const [cx, cy] = k.split(',').map(Number)
    const here = [...s]
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const other = grid.get(`${cx + dx},${cy + dy}`)
      if (!other) continue
      for (const a of here) for (const b of other) link(a, b)
    }
  }
  const out: Record<string, (number | string)[]> = {}
  for (const [id, gs] of shapes) {
    const c = geoCentroid({ type: 'GeometryCollection', geometries: gs } as never)
    out[id] = [Math.round(c[0] * 100) / 100, Math.round(c[1] * 100) / 100, ...[...(nb.get(id) ?? [])].sort()]
  }
  const missing = Object.keys(regions).filter((id) => !out[id])
  const file = path.join(root, 'src/data/generated/regionGraph.json')
  fs.writeFileSync(file, JSON.stringify(out))
  const isolated = Object.entries(out).filter(([, v]) => v.length === 2).length

  // Terrain: how hard each country's ground is to advance over, read from
  // the CIA World Factbook terrain description (public/data/country-facts.json).
  const facts = JSON.parse(fs.readFileSync(path.join(root, 'public/data/country-facts.json'), 'utf8')) as Record<string, { terrain?: string | null }>
  const terrain: Record<string, number> = {}
  for (const [iso, f] of Object.entries(facts)) {
    const t = (f.terrain ?? '').toLowerCase()
    if (!t) continue
    // The leading clause names the dominant ground.
    const lead = t.split(/[;,]/)[0]
    const flat = /mostly (flat|fertile|plain|low)|vast (central )?(plain|steppe|desert)|broad plain|desert plateau|^(low|flat)/.test(lead)
    let k = 1
    if (/^(mostly )?(rugged )?mountain|^rugged|mostly (rugged )?mountain/.test(lead)) k = 1.4
    else if (!flat && /mountainous|rugged|highland/.test(t)) k = 1.25
    else if (/mountain|hills|uplands|highland/.test(t)) k = flat ? 1.0 : 1.1
    else if (flat) k = 0.95
    if (/jungle|rainforest|swamp|marsh/.test(t)) k += 0.15
    terrain[iso] = Math.round(k * 100) / 100
  }
  fs.writeFileSync(path.join(root, 'src/data/generated/terrain.json'), JSON.stringify(terrain))
  console.log(`Terrain for ${Object.keys(terrain).length} countries (AUT ${terrain.AUT}, AFG ${terrain.AFG}, UKR ${terrain.UKR}, DEU ${terrain.DEU})`)
  console.log(`Wrote ${Object.keys(out).length} regions to ${file}; ${missing.length} without geometry (${missing.slice(0, 8).join(', ')}), ${isolated} with no land neighbour (islands)`)
}

main()
