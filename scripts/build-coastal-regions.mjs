// Finds the regions on the sea from the map's admin-1 outlines: a stretch of
// outline that no other region shares is coastline. Writes the ids to
// src/data/generated/coastalRegions.json (used by sim/development.ts to put
// ports and artificial islands on the coast).
//   node scripts/build-coastal-regions.mjs
import { readFileSync, writeFileSync } from 'node:fs'

const topo = JSON.parse(readFileSync('public/geo/world-admin1.topojson', 'utf8'))
const geoms = topo.objects.admin1.geometries
const uses = new Map()
const arcsOf = (g) => (g.type === 'Polygon' ? g.arcs.flat() : g.type === 'MultiPolygon' ? g.arcs.flat(2) : []).map((a) => (a < 0 ? ~a : a))
for (const g of geoms) for (const a of new Set(arcsOf(g))) uses.set(a, (uses.get(a) ?? 0) + 1)
const len = (a) => topo.arcs[a].length
const coastal = []
for (const g of geoms) {
  const arcs = [...new Set(arcsOf(g))]
  const total = arcs.reduce((s, a) => s + len(a), 0)
  const alone = arcs.filter((a) => uses.get(a) === 1).reduce((s, a) => s + len(a), 0)
  // At least a tenth of the outline, and a few points of it, on open water.
  if (total && alone >= 4 && alone / total >= 0.1) coastal.push(g.properties.id)
}
writeFileSync('src/data/generated/coastalRegions.json', JSON.stringify(coastal.sort()))
console.log(`${coastal.length} of ${geoms.length} regions are on the sea`)
