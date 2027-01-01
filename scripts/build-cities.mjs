// The world city database for the cities simulation (sim/cities.ts), from
// GeoNames cities15000 (CC BY 4.0: every city over 15,000 people, with its
// coordinates). For each country: every city of 100,000 people or more (at
// most 40), always the capital, and at least its three largest places.
// Each city is placed in the nearest region of its own country.
//   node scripts/build-cities.mjs [path/to/cities15000.txt]
// The file is cached by scripts/build-local-facts.ts in scripts/geo-src/facts-cache.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const src = process.argv[2] ?? 'scripts/geo-src/facts-cache/cities15000.txt'
if (!existsSync(src)) throw new Error(`No ${src}: run scripts/build-local-facts.ts first, or pass the path`)
const entities = JSON.parse(readFileSync('src/data/generated/entities.json', 'utf8'))
const list = Array.isArray(entities) ? entities : Object.values(entities)
const byIso2 = new Map(list.map((e) => [e.cca2, e.id]))
const graph = JSON.parse(readFileSync('src/data/generated/regionGraph.json', 'utf8'))
const coastal = new Set(JSON.parse(readFileSync('src/data/generated/coastalRegions.json', 'utf8')))
const regionsOf = new Map()
for (const e of list) regionsOf.set(e.id, e.territoryRegionIds.filter((r) => graph[r]).map((r) => ({ id: r, lon: graph[r][0], lat: graph[r][1] })))

// The coastline: stretches of the country outlines that no neighbour shares.
const topo = JSON.parse(readFileSync('public/geo/world-admin0.topojson', 'utf8'))
const uses = new Map()
const arcsOf = (g) => (g.type === 'Polygon' ? g.arcs.flat() : g.type === 'MultiPolygon' ? g.arcs.flat(2) : []).map((a) => (a < 0 ? ~a : a))
for (const g of topo.objects.countries.geometries) for (const a of new Set(arcsOf(g))) uses.set(a, (uses.get(a) ?? 0) + 1)
const grid = new Map()
const cell = (lat, lon) => `${Math.floor(lat)}|${Math.floor(lon)}`
const [sx, sy] = topo.transform.scale
const [tx, ty] = topo.transform.translate
topo.arcs.forEach((arc, i) => {
  if (uses.get(i) !== 1) return
  let x = 0
  let y = 0
  for (const [dx, dy] of arc) {
    x += dx
    y += dy
    const lon = x * sx + tx
    const lat = y * sy + ty
    const k = cell(lat, lon)
    if (!grid.has(k)) grid.set(k, [])
    grid.get(k).push([lat, lon])
  }
})
/** Kilometres to the nearest coast (searches a degree around). */
function coastKm(lat, lon) {
  let best = Infinity
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const [y, x] of grid.get(cell(lat + a, lon + b)) ?? []) best = Math.min(best, Math.hypot(y - lat, (x - lon) * Math.cos((lat * Math.PI) / 180)) * 111)
  return best
}
const km = (a, b) => Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180)) * 111

/** Great ports on rivers and estuaries, which the coastline alone misses. */
const RIVER_PORTS = new Set(['Rotterdam', 'Antwerpen', 'Hamburg', 'Bremen', 'Kolkata', 'Houston', 'Guangzhou', 'Wuhan', 'Nanjing', 'Montréal', 'Bordeaux', 'Rouen', 'Nantes', 'Sevilla', 'Lisbon', 'Buenos Aires', 'Rosario', 'Duisburg', 'Basel', 'Manaus', 'Belém', 'Ho Chi Minh City', 'Bangkok', 'Yangon', 'Chittagong', 'Karachi', 'Calcutta', 'London', 'New Orleans', 'Portland', 'Philadelphia', 'Baltimore', 'Tianjin', 'Riga', 'St Petersburg', 'Saint Petersburg'])
const SKIP = new Set(['PPLX', 'PPLH', 'PPLQ', 'PPLW', 'PPLCH'])
const all = new Map()
for (const line of readFileSync(src, 'utf8').split('\n')) {
  const c = line.split('\t')
  if (c.length < 15 || SKIP.has(c[7])) continue
  const country = byIso2.get(c[8])
  if (!country) continue
  const city = { name: c[1], lat: Number(c[4]), lon: Number(c[5]), pop: Number(c[14]), capital: c[7] === 'PPLC' }
  if (!all.has(country)) all.set(country, [])
  all.get(country).push(city)
}

const near = (rs, lat, lon) => {
  let best = null
  for (const r of rs) {
    const d = (r.lat - lat) ** 2 + ((r.lon - lon) * Math.cos((lat * Math.PI) / 180)) ** 2
    if (!best || d < best.d) best = { id: r.id, d }
  }
  return best?.id ?? null
}
const out = []
const slug = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase()
for (const e of list) {
  const cities = (all.get(e.id) ?? []).sort((a, b) => b.pop - a.pop)
  const seen = new Set()
  const keep = []
  // The capital by name when GeoNames does not mark it.
  if (!cities.some((c) => c.capital)) { const cap = cities.find((c) => e.capital && e.capital.toLowerCase().includes(c.name.toLowerCase())); if (cap) cap.capital = true }
  for (const c of cities) {
    const key = c.name.toLowerCase()
    if (seen.has(key)) continue
    // Boroughs and districts of a bigger city belong to it (its figure already counts them).
    if (!c.capital && keep.some((k) => km(k, c) < 8 || (km(k, c) < 15 && k.pop >= c.pop * 2))) continue
    if (c.capital || keep.length < 3 || (c.pop >= 100000 && keep.length < 40)) { keep.push(c); seen.add(key) }
  }
  if (!keep.length && e.latlng) keep.push({ name: e.capital || e.name, lat: e.latlng[0], lon: e.latlng[1], pop: Math.round(e.population.total * 0.3), capital: true })
  const rs = regionsOf.get(e.id) ?? []
  const ids = new Set()
  for (const c of keep) {
    let id = `${e.id}-${slug(c.name)}`
    while (ids.has(id)) id += '-2'
    ids.add(id)
    const region = near(rs, c.lat, c.lon)
    const flags = (c.capital ? 1 : 0) | (RIVER_PORTS.has(c.name) || coastKm(c.lat, c.lon) < 20 || (region && coastal.has(region) && coastKm(c.lat, c.lon) < 45) ? 2 : 0)
    out.push([id, c.name, e.id, region, Math.round(c.lat * 100) / 100, Math.round(c.lon * 100) / 100, c.pop, flags])
  }
}
// Share of people in towns and cities (CIA World Factbook), for urbanisation.
const facts = JSON.parse(readFileSync('public/data/country-facts.json', 'utf8'))
const urban = Object.fromEntries(Object.entries(facts).filter(([, f]) => f.urbanPct != null).map(([id, f]) => [id, f.urbanPct]))
writeFileSync('src/data/generated/cities.json', JSON.stringify({ cities: out, urban }))
console.log(`${out.length} cities in ${new Set(out.map((c) => c[2])).size} countries; capitals ${out.filter((c) => c[7] & 1).length}`)
