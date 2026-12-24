/**
 * Builds the real-world "Local detail" data shown in the region and country
 * panels (major cities, terrain, resources, roads/railways, airports/ports,
 * military bases, military forces present). One-time network fetch; the
 * output is committed as static JSON under public/data/ and lazy-loaded by
 * the UI, so the game itself makes no network calls for it.
 *
 *   npm run gen:facts
 *
 * Sources (all free to reuse; attribution shown in the UI):
 * - CIA World Factbook via github.com/factbook/factbook.json (public domain):
 *   terrain, natural resources, railways, airports/ports totals, armed
 *   forces, personnel, deployments (inverted into "foreign forces present").
 *   Roadways come from the 2023 edition (the current edition dropped them).
 * - GeoNames cities15000 (CC BY 4.0): every city over 15,000 people.
 * - OurAirports (public domain): large and medium airports with scheduled service.
 * - Wikidata (CC0): notable seaports and active military bases, with operator.
 *
 * Points are assigned to game regions by point-in-polygon against the same
 * map geometry the game draws.
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { geoArea, geoContains, geoDistance, geoCentroid, geoBounds } from 'd3-geo'
import { feature } from 'topojson-client'
import type { Topology, GeometryCollection } from 'topojson-specification'
import type { Feature, Geometry } from 'geojson'
import RBush from 'rbush'

const ROOT = path.resolve(import.meta.dirname, '..')
const CACHE = path.join(ROOT, 'scripts/geo-src/facts-cache')
const OUT_DIR = path.join(ROOT, 'public/data')
const FACTBOOK_REPO = 'https://raw.githubusercontent.com/factbook/factbook.json'
/** Last commit of 2023, the newest edition that still lists roadways. */
const FACTBOOK_2023 = '7de9cad6398d130453d1b9513f01a89e5748d1e2'
const UA = 'HistoryAwaitsDataBuild/1.0 (offline game data pipeline; https://github.com/ModelPlaneSpot/historyawaits)'

const MAX_CITIES_PER_REGION = 6
const MAX_AIRPORTS_PER_REGION = 5
const MAX_PORTS_PER_REGION = 5
const MAX_BASES_PER_REGION = 6
/** A point this far (km) from any region of its own country is dropped. */
const MAX_SNAP_KM = 150

type Entities = Record<string, { id: string; name: string; officialName: string; kind: string; cca2?: string; territoryRegionIds: string[] }>
type Regions = Record<string, { id: string; name: string; countryId: string }>
const entities = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/generated/entities.json'), 'utf8')) as Entities
const regions = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/generated/regions.json'), 'utf8')) as Regions

// ---------------------------------------------------------------------------
// Fetching with a local cache
// ---------------------------------------------------------------------------
async function fetchCached(url: string, file: string, init?: RequestInit): Promise<string> {
  const p = path.join(CACHE, file)
  if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8')
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { ...init, headers: { 'User-Agent': UA, ...(init?.headers ?? {}) } })
    if (res.ok) {
      const text = await res.text()
      fs.mkdirSync(path.dirname(p), { recursive: true })
      fs.writeFileSync(p, text)
      return text
    }
    if (attempt >= 4 || (res.status !== 429 && res.status < 500)) throw new Error(`${res.status} fetching ${url}`)
    await new Promise((r) => setTimeout(r, 5000 * attempt))
  }
}

async function sparql(query: string, file: string): Promise<Record<string, string>[]> {
  const url = `https://query.wikidata.org/sparql?query=${encodeURIComponent(query)}`
  const text = await fetchCached(url, file, { headers: { Accept: 'application/sparql-results+json' } })
  const json = JSON.parse(text) as { results: { bindings: Record<string, { value: string }>[] } }
  return json.results.bindings.map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.value])))
}

function parseWktPoint(wkt: string): [number, number] | null {
  const m = /Point\(([-\d.eE]+) ([-\d.eE]+)\)/.exec(wkt)
  return m ? [Number(m[1]), Number(m[2])] : null
}

/** Minimal RFC 4180 CSV parser (quoted fields, embedded commas/newlines). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (ch === '"') quoted = false
      else field += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  if (field || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

// ---------------------------------------------------------------------------
// Point -> game region
// ---------------------------------------------------------------------------
type RegionShape = { regionId: string; countryId: string; feature: Feature<Geometry>; centroid: [number, number]; vertices: [number, number][]; area: number }

function verticesOf(g: Geometry | null): [number, number][] {
  if (!g) return []
  if (g.type === 'Polygon') return g.coordinates.flat() as [number, number][]
  if (g.type === 'MultiPolygon') return g.coordinates.flat(2) as [number, number][]
  return []
}

/** Fast approximate distance in km (fine at the few-hundred-km scale). */
function approxKm([lon1, lat1]: [number, number], [lon2, lat2]: [number, number]): number {
  const x = (lon2 - lon1) * Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180))
  return Math.hypot(x, lat2 - lat1) * 111.2
}
type BoxItem = { minX: number; minY: number; maxX: number; maxY: number; shape: RegionShape }

/** d3's spherical geometry reads a ring wound the "wrong" way as the whole
 *  globe minus that region, so it would claim points all over the world and
 *  never the ones inside it. Rewind any polygon whose area exceeds a
 *  hemisphere (no admin-1 region is that big). */
function rewound(f: Feature<Geometry>): Feature<Geometry> {
  const g = f.geometry
  if (!g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon') || geoArea(f) <= 2 * Math.PI) return f
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates
  const fixed = polys.map((rings) => rings.map((ring) => [...ring].reverse()))
  return { ...f, geometry: g.type === 'Polygon' ? { type: 'Polygon', coordinates: fixed[0] } : { type: 'MultiPolygon', coordinates: fixed } }
}

const BORDER_NOISE_KM = 10

function nearestVertexKm(s: RegionShape, lon: number, lat: number): number {
  let best = Infinity
  for (const v of s.vertices) best = Math.min(best, approxKm([lon, lat], v))
  return best
}

function makeShape(regionId: string, countryId: string, raw: Feature<Geometry>): RegionShape {
  const f = rewound(raw)
  return { regionId, countryId, feature: f, centroid: geoCentroid(f), vertices: verticesOf(f.geometry), area: geoArea(f) }
}

export function buildLocator() {
  const topo1 = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/geo/world-admin1.topojson'), 'utf8')) as Topology
  const topo0 = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/geo/world-admin0.topojson'), 'utf8')) as Topology
  const palestine = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/geo/palestine-regions.geojson'), 'utf8')).features as Feature<Geometry, { id: string }>[]
  const geoIndex = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/generated/geoIndex.json'), 'utf8')) as { byCcn3: Record<string, string>; byName: Record<string, string> }

  const shapes: RegionShape[] = []
  // Whole-country regions (no admin-1 geometry) use the admin-0 outline, and
  // are checked first -- the map draws them on top (Somaliland over Somalia).
  const wholeShapes: RegionShape[] = []
  const admin0 = feature(topo0, topo0.objects.countries as GeometryCollection).features as Feature<Geometry, { name: string }>[]
  for (const f of admin0) {
    const id = (f.id !== undefined && geoIndex.byCcn3[String(f.id)]) || geoIndex.byName[f.properties.name]
    const regionId = id ? `${id}-WHOLE` : null
    if (regionId && regions[regionId] && f.geometry) wholeShapes.push(makeShape(regionId, id!, f))
  }
  const admin1 = feature(topo1, topo1.objects.admin1 as GeometryCollection).features as Feature<Geometry, { id: string }>[]
  for (const f of [...admin1, ...palestine]) {
    const region = regions[f.properties.id]
    // ~34 tiny islands lost their geometry in map simplification; a shape with
    // no geometry has infinite bounds, which breaks the R-tree for everyone.
    if (region && f.geometry) shapes.push(makeShape(region.id, region.countryId, f))
  }

  const tree = new RBush<BoxItem>()
  const boxOf = (s: RegionShape): BoxItem => {
    const [[x0, y0], [x1, y1]] = geoBounds(s.feature)
    // Shapes crossing the antimeridian get a full-width box.
    return x0 > x1 ? { minX: -180, minY: y0, maxX: 180, maxY: y1, shape: s } : { minX: x0, minY: y0, maxX: x1, maxY: y1, shape: s }
  }
  tree.load(shapes.map(boxOf))
  const wholeTree = new RBush<BoxItem>()
  wholeTree.load(wholeShapes.map(boxOf))
  const byCountry = new Map<string, RegionShape[]>()
  for (const s of [...wholeShapes, ...shapes]) byCountry.set(s.countryId, [...(byCountry.get(s.countryId) ?? []), s])

  /** The game region a point falls in. `countryId` (from the source) wins
   *  over border-precision noise: if the containing region belongs to
   *  another country, snap to the nearest region of the source's country. */
  return function locate(lon: number, lat: number, countryId: string | null): string | null {
    // Smallest containing region wins: a city region inside its province
    // (Kyiv City inside Kyiv Oblast) gets its own points.
    const search = (t: RBush<BoxItem>) =>
      t
        .search({ minX: lon, minY: lat, maxX: lon, maxY: lat })
        .map((i) => i.shape)
        .filter((s) => geoContains(s.feature, [lon, lat]))
        .sort((a, b) => a.area - b.area)[0]
    const hit = search(wholeTree) ?? search(tree)
    // Sources file the West Bank and Gaza under one code (PS): either game
    // territory is the source's country.
    const sameSource = (id: string) => id === countryId || (countryId === 'PSE' && id === 'GAZ')
    if (hit && (!countryId || sameSource(hit.countryId))) return hit.regionId
    // A point well inside a region belongs to it even when the source files
    // it under another country -- the game's own borders win (Hargeisa is in
    // Somaliland, Sevastopol in Russian-held Crimea). Only points near a
    // border defer to the source's country.
    if (hit && nearestVertexKm(hit, lon, lat) > BORDER_NOISE_KM) return hit.regionId
    const own = countryId ? [...(byCountry.get(countryId) ?? []), ...(countryId === 'PSE' ? (byCountry.get('GAZ') ?? []) : [])] : null
    if (!own?.length) return hit?.regionId ?? null
    // Coastal points often fall just outside simplified coastlines: snap to
    // the region whose border is nearest.
    let best: RegionShape | null = null
    let bestKm = Infinity
    for (const s of own) {
      if (geoDistance([lon, lat], s.centroid) * 6371 > bestKm + 3000) continue
      for (const v of s.vertices) {
        const km = approxKm([lon, lat], v)
        if (km < bestKm) {
          bestKm = km
          best = s
        }
      }
    }
    return best && bestKm <= MAX_SNAP_KM ? best.regionId : null
  }
}

// ---------------------------------------------------------------------------
// Country code helpers
// ---------------------------------------------------------------------------
const byIso2 = new Map<string, string>()
for (const e of Object.values(entities)) if (e.cca2) byIso2.set(e.cca2.toUpperCase(), e.id)
// Codes the sources use for places the game models differently.
byIso2.set('XK', 'XKX')
byIso2.set('PS', 'PSE')
byIso2.set('EH', 'ESH')
byIso2.set('TW', 'TWN')
byIso2.set('HK', 'CHN')
byIso2.set('MO', 'CHN')
function entityForIso2(code: string): string | null {
  return byIso2.get(code.toUpperCase()) ?? null
}

// ---------------------------------------------------------------------------
// CIA World Factbook
// ---------------------------------------------------------------------------
type Fb = Record<string, Record<string, unknown>>

function txt(v: unknown): string | null {
  if (!v || typeof v !== 'object') return null
  const t = (v as { text?: string }).text
  if (!t) return null
  return clean(t)
}
const COMBINING = { acute: '́', grave: '̀', circ: '̂', uml: '̈', tilde: '̃', cedil: '̧', ring: '̊' }

function clean(s: string): string {
  return s
    .replace(/<br\s*\/?>/gi, '; ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    // Accented letters ("C&ocirc;te d'Ivoire"): base letter + combining mark.
    .replace(/&([a-zA-Z])(acute|grave|circ|uml|tilde|cedil|ring);/g, (_, ch, mark) => (ch + COMBINING[mark as keyof typeof COMBINING]).normalize('NFC'))
    .replace(/\s*;\s*;\s*/g, '; ')
    .replace(/^\s*;\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Factbook short names that don't match the game's names. */
const FACTBOOK_NAME_FIXES: Record<string, string> = {
  'Bahamas, The': 'BHS',
  'Gambia, The': 'GMB',
  'Korea, South': 'KOR',
  'Korea, North': 'PRK',
  'Congo, Democratic Republic of the': 'COD',
  'Congo, Republic of the': 'COG',
  'Micronesia, Federated States of': 'FSM',
  Burma: 'MMR',
  'Holy See (Vatican City)': 'VAT',
  'Turkey (Turkiye)': 'TUR',
  Turkiye: 'TUR',
  Turkey: 'TUR',
  "Cote d'Ivoire": 'CIV',
  'Cabo Verde': 'CPV',
  Czechia: 'CZE',
  Eswatini: 'SWZ',
  'Timor-Leste': 'TLS',
  'West Bank': 'PSE',
  'Gaza Strip': 'GAZ',
  Kosovo: 'XKX',
  Taiwan: 'TWN',
  'Western Sahara': 'ESH',
  'Sao Tome and Principe': 'STP',
  'Saint Kitts and Nevis': 'KNA',
  'Saint Vincent and the Grenadines': 'VCT',
  'Saint Lucia': 'LCA',
  'North Macedonia': 'MKD',
  'United States': 'USA',
  'United Kingdom': 'GBR',
  Russia: 'RUS',
}

function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
}

async function loadFactbook(): Promise<Map<string, { current: Fb; old: Fb | null; name: string }[]>> {
  const treeText = await fetchCached('https://api.github.com/repos/factbook/factbook.json/git/trees/master?recursive=1', 'factbook-tree.json')
  const files = (JSON.parse(treeText).tree as { path: string }[]).map((t) => t.path).filter((p) => /^[a-z-]+\/[a-z]{2}\.json$/.test(p))
  const nameToId = new Map<string, string>()
  for (const e of Object.values(entities)) {
    nameToId.set(normalize(e.name), e.id)
    nameToId.set(normalize(e.officialName), e.id)
  }
  const out = new Map<string, { current: Fb; old: Fb | null; name: string }[]>()
  const unmatched: string[] = []
  for (const file of files) {
    const current = JSON.parse(await fetchCached(`${FACTBOOK_REPO}/master/${file}`, `factbook/${file}`)) as Fb
    const short = txt((current['Government']?.['Country name'] as Record<string, unknown> | undefined)?.['conventional short form'])
    const long = txt((current['Government']?.['Country name'] as Record<string, unknown> | undefined)?.['conventional long form'])
    const candidates = [short, long].filter((x): x is string => !!x && x !== 'none')
    // Entries whose names don't identify them: the two Palestinian territories.
    const byFile: Record<string, string> = { gz: 'GAZ', we: 'PSE' }
    const code = file.match(/([a-z]{2})\.json$/)?.[1] ?? ''
    const id = byFile[code] ?? candidates.map((c) => FACTBOOK_NAME_FIXES[c] ?? nameToId.get(normalize(c))).find(Boolean)
    if (!id || !entities[id]) {
      unmatched.push(`${file}:${short}`)
      continue
    }
    // The 2023 edition (for roadways) lacks a few newer entries.
    let old: Fb | null
    try {
      old = JSON.parse(await fetchCached(`${FACTBOOK_REPO}/${FACTBOOK_2023}/${file}`, `factbook-2023/${file}`)) as Fb
    } catch {
      old = null
    }
    out.set(id, [...(out.get(id) ?? []), { current, old, name: short ?? id }])
  }
  console.log(`Factbook: ${files.length} files, matched ${out.size} game countries; unmatched (non-country entries): ${unmatched.length}`)
  return out
}

export interface CountryFacts {
  majorCities: string | null
  terrain: string | null
  resources: string | null
  roads: string | null
  railways: string | null
  airports: string | null
  ports: string | null
  forces: string | null
  personnel: string | null
  deployments: string | null
  /** Factbook "Background": a short history and current situation. */
  background: string | null
  /** Latest Factbook military expenditure, e.g. "2.4% of GDP (2025 est.)". */
  militaryExpenditure: string | null
  /** Factbook summary of where the military's equipment comes from. */
  equipment: string | null
  // Economy (latest Factbook year).
  exports: string | null
  imports: string | null
  exportsUsd: number | null
  importsUsd: number | null
  exportPartners: string | null
  importPartners: string | null
  exportCommodities: string | null
  inflation: string | null
  inflationPct: number | null
  /** Real GDP growth, latest year (%). */
  gdpGrowthPct: number | null
  /** Active military personnel, when the Factbook gives a single figure. */
  personnelActive: number | null
  /** Military expenditure, latest year (% of GDP). */
  militaryPctGdp: number | null
  unemployment: string | null
  unemploymentPct: number | null
  // Population and society.
  urbanization: string | null
  urbanPct: number | null
  populationGrowth: string | null
  populationGrowthPct: number | null
  languages: string | null
  literacy: string | null
  schoolYears: string | null
  educationSpending: string | null
  /** Foreign militaries stationed here, from other countries' Factbook deployments. */
  foreignForces: { fromId: string; text: string }[]
  /** Bases here operated by another country (from Wikidata), by operator. */
  foreignBases: { operatorId: string; count: number }[]
  /** Set when the Factbook has no entry of its own and these national
   *  figures are the covering country's (Somaliland -> Somalia). */
  coveredBy?: string
}

/** The Factbook's own national fields (without what's derived across countries). */
type NationalFacts = Omit<CountryFacts, 'foreignForces' | 'foreignBases' | 'coveredBy'>

/** Game entities the Factbook folds into another country's entry. */
const FACTBOOK_COVERED_BY: Record<string, string> = { SOL: 'SOM', CYN: 'CYP' }

/** Year-keyed Factbook fields ("Exports 2024", "Exports 2023", ...): the newest. */
function latestYear(v: unknown): string | null {
  if (!v || typeof v !== 'object') return null
  const years = Object.keys(v as Record<string, unknown>).filter((k) => /\d{4}$/.test(k)).sort().reverse()
  return years.length ? txt((v as Record<string, unknown>)[years[0]]) : txt(v)
}
/** "$153.248 billion (2024 est.)" -> 153248000000 */
function parseUsd(t: string | null): number | null {
  const m = t ? /\$([\d.,]+)\s*(trillion|billion|million)?/i.exec(t) : null
  if (!m) return null
  const mult = { trillion: 1e12, billion: 1e9, million: 1e6 }[(m[2] ?? '').toLowerCase() as 'trillion'] ?? 1
  return Number(m[1].replace(/,/g, '')) * mult
}
/** First percentage in the text: "92.9% of total population (2023)" -> 92.9 */
function parsePct(t: string | null): number | null {
  const m = t ? /(-?[\d.]+)%/.exec(t) : null
  return m ? Number(m[1]) : null
}
/** "approximately 170,000 active-duty Defense Forces (...)" -> 170000;
 *  "as many as 1.3 million active-duty ..." -> 1300000. Ranges ("10-15,000"),
 *  claims and "not available" give null rather than a guess. */
function parsePersonnel(t: string | null): number | null {
  if (!t) return null
  const m = /^(?:(?:information|estimates) vary;\s*)?(?:approximately|about|estimated|as many as|an estimated)\s+([\d][\d,.]*)\s*(million)?\s+(?!-)/i.exec(t)
  if (!m || /^\d[\d,.]*-/.test(m[1])) return null
  const n = Number(m[1].replace(/,/g, '')) * (m[2] ? 1e6 : 1)
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null
}
function sub2(v: unknown, key: string): unknown {
  return v && typeof v === 'object' ? (v as Record<string, unknown>)[key] : undefined
}

function sectionField(fb: Fb, section: string, field: string): unknown {
  return fb[section]?.[field]
}

function buildCountryFacts(entries: { current: Fb; old: Fb | null; name: string }[]): NationalFacts {
  // Palestine has two Factbook entries (West Bank, Gaza Strip): label each.
  const multi = entries.length > 1
  const pick = (get: (e: { current: Fb; old: Fb | null }) => string | null) => {
    const parts = entries.map((e) => [e.name, get(e)] as const).filter(([, v]) => v)
    if (!parts.length) return null
    return multi ? parts.map(([n, v]) => `${n}: ${v}`).join(' | ') : parts[0][1]
  }
  const num = (get: (e: { current: Fb; old: Fb | null }) => number | null) => entries.map(get).find((v) => v !== null && Number.isFinite(v)) ?? null
  return {
    majorCities: pick((e) => txt(sectionField(e.current, 'People and Society', 'Major urban areas - population'))),
    terrain: pick((e) => txt(sectionField(e.current, 'Geography', 'Terrain'))),
    resources: pick((e) => txt(sectionField(e.current, 'Geography', 'Natural resources'))),
    roads: pick((e) => (e.old ? txt((sectionField(e.old, 'Transportation', 'Roadways') as Record<string, unknown> | undefined)?.['total']) : null)),
    railways: pick((e) => txt((sectionField(e.current, 'Transportation', 'Railways') as Record<string, unknown> | undefined)?.['total'])),
    airports: pick((e) => txt(sectionField(e.current, 'Transportation', 'Airports'))),
    ports: pick((e) => {
      const p = sectionField(e.current, 'Transportation', 'Ports') as Record<string, unknown> | undefined
      if (!p) return null
      const total = txt(p['total ports'])
      const key = txt(p['key ports'])
      return [total ? `${total} ports` : null, key ? `key: ${key}` : null].filter(Boolean).join('; ') || null
    }),
    forces: pick((e) => txt(sectionField(e.current, 'Military and Security', 'Military and security forces'))),
    personnel: pick((e) => txt(sectionField(e.current, 'Military and Security', 'Military and security service personnel strengths'))),
    deployments: pick((e) => txt(sectionField(e.current, 'Military and Security', 'Military deployments'))),
    background: pick((e) => txt(sectionField(e.current, 'Introduction', 'Background'))),
    militaryExpenditure: pick((e) => {
      const m = sectionField(e.current, 'Military and Security', 'Military expenditures') as Record<string, unknown> | undefined
      if (!m) return null
      // Keys are "Military Expenditures 2025", "... 2024", ...: take the newest.
      const latest = Object.keys(m).sort().reverse()[0]
      return latest ? txt(m[latest]) : null
    }),
    equipment: pick((e) => txt(sectionField(e.current, 'Military and Security', 'Military equipment inventories and acquisitions'))),
    exports: pick((e) => latestYear(sectionField(e.current, 'Economy', 'Exports'))),
    imports: pick((e) => latestYear(sectionField(e.current, 'Economy', 'Imports'))),
    exportsUsd: num((e) => parseUsd(latestYear(sectionField(e.current, 'Economy', 'Exports')))),
    importsUsd: num((e) => parseUsd(latestYear(sectionField(e.current, 'Economy', 'Imports')))),
    exportPartners: pick((e) => txt(sectionField(e.current, 'Economy', 'Exports - partners'))),
    importPartners: pick((e) => txt(sectionField(e.current, 'Economy', 'Imports - partners'))),
    exportCommodities: pick((e) => txt(sectionField(e.current, 'Economy', 'Exports - commodities'))),
    personnelActive: num((e) => parsePersonnel(txt(sectionField(e.current, 'Military and Security', 'Military and security service personnel strengths')))),
    gdpGrowthPct: num((e) => parsePct(latestYear(sectionField(e.current, 'Economy', 'Real GDP growth rate')))),
    militaryPctGdp: num((e) => {
      const m = sectionField(e.current, 'Military and Security', 'Military expenditures') as Record<string, unknown> | undefined
      const latest = m ? Object.keys(m).sort().reverse()[0] : undefined
      return latest ? parsePct(txt(m![latest])) : null
    }),
    inflation: pick((e) => latestYear(sectionField(e.current, 'Economy', 'Inflation rate (consumer prices)'))),
    inflationPct: num((e) => parsePct(latestYear(sectionField(e.current, 'Economy', 'Inflation rate (consumer prices)')))),
    unemployment: pick((e) => latestYear(sectionField(e.current, 'Economy', 'Unemployment rate'))),
    unemploymentPct: num((e) => parsePct(latestYear(sectionField(e.current, 'Economy', 'Unemployment rate')))),
    urbanization: pick((e) => txt(sub2(sectionField(e.current, 'People and Society', 'Urbanization'), 'urban population'))),
    urbanPct: num((e) => parsePct(txt(sub2(sectionField(e.current, 'People and Society', 'Urbanization'), 'urban population')))),
    populationGrowth: pick((e) => txt(sectionField(e.current, 'People and Society', 'Population growth rate'))),
    populationGrowthPct: num((e) => parsePct(txt(sectionField(e.current, 'People and Society', 'Population growth rate')))),
    languages: pick((e) => txt(sub2(sectionField(e.current, 'People and Society', 'Languages'), 'Languages')) ?? txt(sectionField(e.current, 'People and Society', 'Languages'))),
    literacy: pick((e) => txt(sub2(sectionField(e.current, 'People and Society', 'Literacy'), 'total population'))),
    schoolYears: pick((e) => txt(sub2(sectionField(e.current, 'People and Society', 'School life expectancy (primary to tertiary education)'), 'total'))),
    educationSpending: pick((e) => txt(sub2(sectionField(e.current, 'People and Society', 'Education expenditure'), 'Education expenditure (% GDP)')) ?? txt(sectionField(e.current, 'People and Society', 'Education expenditure'))),
  }
}

/** Turns "up to 500 Iraq (NATO); 300 Kosovo (NATO/KFOR), Lebanon 170 (UNIFIL)"
 *  in country A's deployments into entries on Iraq, Kosovo and Lebanon. */
function invertDeployments(facts: Map<string, NationalFacts>): Map<string, { fromId: string; text: string }[]> {
  const names: [string, string][] = []
  for (const e of Object.values(entities)) {
    names.push([e.name, e.id])
    if (e.officialName !== e.name) names.push([e.officialName, e.id])
  }
  for (const [n, id] of Object.entries(FACTBOOK_NAME_FIXES)) if (!n.includes(',')) names.push([n, id])
  names.push(['DRC', 'COD'], ['Democratic Republic of the Congo', 'COD'], ['Central African Republic', 'CAF'], ['UAE', 'ARE'], ['Turkey', 'TUR'], ['South Korea', 'KOR'], ['Republic of Korea', 'KOR'])
  names.sort((a, b) => b[0].length - a[0].length)

  const out = new Map<string, { fromId: string; text: string }[]>()
  for (const [fromId, f] of facts) {
    if (!f.deployments) continue
    // Split on separators that aren't thousands separators ("1,700").
    // Drop the trailing "(2025)" edition year before splitting.
    for (const raw of f.deployments.replace(/\(\d{4}\)\s*$/, '').split(/;|,(?!\d{3})/)) {
      const seg = raw.trim()
      const hit = names.find(([n]) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(seg))
      if (!hit || hit[1] === fromId) continue
      // "Djibouti (1,500)": a bare number in parentheses is the troop count.
      const paren = /\(([^)]+)\)/.exec(seg)?.[1]
      const parenIsCount = !!paren && /^[\d,\s-]+$/.test(paren)
      const count = parenIsCount ? paren : /(?:up to |approximately |about |more than |over |estimated |~)?\d[\d,]*(?:-\d[\d,]*)?/i.exec(seg)?.[0]
      const mission = parenIsCount ? null : paren
      const text = [count ? `${count} personnel` : 'size not stated', mission ? `(${mission})` : null].filter(Boolean).join(' ')
      const list = out.get(hit[1]) ?? []
      if (!list.some((x) => x.fromId === fromId)) list.push({ fromId, text })
      out.set(hit[1], list)
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Region-level sources
// ---------------------------------------------------------------------------
export interface RegionFacts {
  cities: { name: string; pop: number; capital?: boolean }[]
  airports: { name: string; iata?: string; large: boolean }[]
  airportCount: number
  ports: string[]
  bases: { name: string; operatorId?: string }[]
}

async function loadCities(locate: ReturnType<typeof buildLocator>, add: (regionId: string, f: (r: RegionFacts) => void) => void) {
  const zip = path.join(CACHE, 'cities15000.zip')
  const txtFile = path.join(CACHE, 'cities15000.txt')
  if (!fs.existsSync(txtFile)) {
    if (!fs.existsSync(zip)) {
      const res = await fetch('https://download.geonames.org/export/dump/cities15000.zip', { headers: { 'User-Agent': UA } })
      if (!res.ok) throw new Error(`GeoNames ${res.status}`)
      fs.mkdirSync(CACHE, { recursive: true })
      fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()))
    }
    // Windows ships bsdtar (reads zip); a Git-Bash `tar` on PATH would not.
    if (process.platform === 'win32') execFileSync('C:\\Windows\\System32\\tar.exe', ['-xf', 'cities15000.zip'], { cwd: CACHE })
    else execFileSync('unzip', ['-o', 'cities15000.zip'], { cwd: CACHE })
  }
  let placed = 0
  let total = 0
  for (const line of fs.readFileSync(txtFile, 'utf8').split('\n')) {
    const c = line.split('\t')
    if (c.length < 15) continue
    const featureCode = c[7]
    // PPLX = a section of a city (borough, district) -- would double count.
    if (featureCode === 'PPLX' || featureCode === 'PPLH' || featureCode === 'PPLQ' || featureCode === 'PPLW') continue
    total++
    const pop = Number(c[14])
    const countryId = entityForIso2(c[8])
    const regionId = locate(Number(c[5]), Number(c[4]), countryId)
    if (!regionId) continue
    placed++
    add(regionId, (r) => r.cities.push({ name: c[1], pop, ...(featureCode === 'PPLC' ? { capital: true } : {}) }))
  }
  console.log(`GeoNames: placed ${placed}/${total} cities`)
}

async function loadAirports(locate: ReturnType<typeof buildLocator>, add: (regionId: string, f: (r: RegionFacts) => void) => void) {
  const csv = await fetchCached('https://davidmegginson.github.io/ourairports-data/airports.csv', 'airports.csv')
  const rows = parseCsv(csv)
  const h = rows[0]
  const col = (n: string) => h.indexOf(n)
  const [cType, cName, cLat, cLon, cCountry, cSched, cIata] = ['type', 'name', 'latitude_deg', 'longitude_deg', 'iso_country', 'scheduled_service', 'iata_code'].map(col)
  let placed = 0
  for (const r of rows.slice(1)) {
    const type = r[cType]
    if ((type !== 'large_airport' && type !== 'medium_airport') || r[cSched] !== 'yes') continue
    const regionId = locate(Number(r[cLon]), Number(r[cLat]), entityForIso2(r[cCountry] ?? ''))
    if (!regionId) continue
    placed++
    add(regionId, (f) => {
      f.airportCount++
      f.airports.push({ name: r[cName], ...(r[cIata] ? { iata: r[cIata] } : {}), large: type === 'large_airport' })
    })
  }
  console.log(`OurAirports: placed ${placed} large/medium airports with scheduled service`)
}

const ISO3_OF_WD_COUNTRY = `OPTIONAL { ?item wdt:P17 ?c. ?c wdt:P298 ?iso. }`

async function loadPorts(locate: ReturnType<typeof buildLocator>, add: (regionId: string, f: (r: RegionFacts) => void) => void) {
  const rows = await sparql(
    `SELECT ?item ?itemLabel ?coord ?iso ?links WHERE {
      # port, harbor, seaport, inland/commercial/major/regional/specified/hub port, oil port, LNG terminal
      VALUES ?cls { wd:Q44782 wd:Q283202 wd:Q15310171 wd:Q863915 wd:Q3398594 wd:Q11644859 wd:Q11424389 wd:Q11570893 wd:Q11422440 wd:Q10609171 wd:Q15709854 }
      ?item wdt:P31 ?cls; wdt:P625 ?coord; wikibase:sitelinks ?links.
      FILTER(?links >= 3)
      FILTER NOT EXISTS { ?item wdt:P576 ?closed }
      ${ISO3_OF_WD_COUNTRY}
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    }`,
    'wikidata-ports.json',
  )
  const seen = new Set<string>()
  let placed = 0
  for (const r of rows.sort((a, b) => Number(b.links) - Number(a.links))) {
    if (seen.has(r.item) || /^Q\d+$/.test(r.itemLabel)) continue
    seen.add(r.item)
    const pt = parseWktPoint(r.coord)
    if (!pt) continue
    const regionId = locate(pt[0], pt[1], r.iso && entities[r.iso] ? r.iso : null)
    if (!regionId) continue
    placed++
    add(regionId, (f) => f.ports.push(r.itemLabel))
  }
  console.log(`Wikidata: placed ${placed} ports`)
}

// Only descriptions that say the place itself is no longer in service -- not
// ones mentioning its history (Kadena: 'US Air Force base in Japan, former
// Japanese WW2 airfield' is very much active).
const HISTORIC_DESCRIPTION = /^(a |an |the )?(former|formerly|closed|decommissioned|disused|abandoned|historic|historical|defunct|ruined|ruins of)\b|\b(closed|decommissioned|abandoned|demolished) in \d{4}\b|\bmuseum\b/i
const HISTORIC_NAME = /\b(fort|fortress|castle|citadel|durg|qila|killa|kastell|festung|museum|presidio)\b/i

async function loadBases(locate: ReturnType<typeof buildLocator>, add: (regionId: string, f: (r: RegionFacts) => void) => void) {
  // military base and its active-installation subclasses (not barracks,
  // garrisons or outposts, which are overwhelmingly minor or historic).
  const rows = await sparql(
    `SELECT ?item ?itemLabel ?itemDescription ?coord ?iso ?opIso ?links WHERE {
      VALUES ?cls { wd:Q245016 wd:Q695850 wd:Q1324633 wd:Q7373622 wd:Q7619063 wd:Q2886620 wd:Q85881832 wd:Q21193688 wd:Q136558797 wd:Q1536137 wd:Q2604714 }
      ?item wdt:P31 ?cls; wdt:P625 ?coord; wikibase:sitelinks ?links.
      FILTER(?links >= 2)
      FILTER NOT EXISTS { ?item wdt:P576 ?dissolved }
      FILTER NOT EXISTS { ?item wdt:P3999 ?closed }
      FILTER NOT EXISTS { ?item wdt:P5817 ?state. VALUES ?state { wd:Q55570340 wd:Q56556915 wd:Q75505084 } }
      # fort, fortress, castle, museum, park, archaeological/historic site, historic district, tourist attraction
      FILTER NOT EXISTS { ?item wdt:P31 ?heritage. VALUES ?heritage { wd:Q57821 wd:Q1785071 wd:Q23413 wd:Q33506 wd:Q22698 wd:Q839954 wd:Q1081138 wd:Q15243209 wd:Q570116 } }
      ${ISO3_OF_WD_COUNTRY}
      OPTIONAL { ?item wdt:P137 ?op. { ?op wdt:P298 ?opIso } UNION { ?op wdt:P17 ?opC. ?opC wdt:P298 ?opIso } }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    }`,
    'wikidata-bases.json',
  )
  const byItem = new Map<string, Record<string, string>>()
  for (const r of rows) {
    const prev = byItem.get(r.item)
    // Prefer a row whose operator differs from the host (a foreign base).
    if (!prev || (r.opIso && r.opIso !== r.iso && (!prev.opIso || prev.opIso === prev.iso))) byItem.set(r.item, r)
  }
  let placed = 0
  let historic = 0
  for (const r of [...byItem.values()].sort((a, b) => Number(b.links) - Number(a.links))) {
    if (/^Q\d+$/.test(r.itemLabel)) continue
    // Many closed bases and old forts lack a closure date in Wikidata but
    // say so in their description or name.
    if (HISTORIC_DESCRIPTION.test(r.itemDescription ?? '') || HISTORIC_NAME.test(r.itemLabel)) {
      historic++
      continue
    }
    const pt = parseWktPoint(r.coord)
    if (!pt) continue
    const hostId = r.iso && entities[r.iso] ? r.iso : null
    const regionId = locate(pt[0], pt[1], hostId)
    if (!regionId) continue
    placed++
    const regionCountry = regions[regionId].countryId
    const operatorId = r.opIso && entities[r.opIso] && r.opIso !== regionCountry ? r.opIso : undefined
    add(regionId, (f) => f.bases.push({ name: r.itemLabel, ...(operatorId ? { operatorId } : {}) }))
  }
  console.log(`Wikidata: placed ${placed} active military bases (skipped ${historic} described as former/historic)`)
}

// ---------------------------------------------------------------------------

async function main() {
  fs.mkdirSync(CACHE, { recursive: true })
  const locate = buildLocator()

  const regionFacts = new Map<string, RegionFacts>()
  const add = (regionId: string, f: (r: RegionFacts) => void) => {
    let r = regionFacts.get(regionId)
    if (!r) regionFacts.set(regionId, (r = { cities: [], airports: [], airportCount: 0, ports: [], bases: [] }))
    f(r)
  }
  await loadCities(locate, add)
  await loadAirports(locate, add)
  await loadPorts(locate, add)
  await loadBases(locate, add)

  const regionOut: Record<string, RegionFacts> = {}
  for (const [id, r] of regionFacts) {
    regionOut[id] = {
      cities: r.cities.sort((a, b) => b.pop - a.pop).slice(0, MAX_CITIES_PER_REGION),
      airports: r.airports.sort((a, b) => Number(b.large) - Number(a.large)).slice(0, MAX_AIRPORTS_PER_REGION),
      airportCount: r.airportCount,
      ports: [...new Set(r.ports)].slice(0, MAX_PORTS_PER_REGION),
      bases: r.bases.slice(0, MAX_BASES_PER_REGION),
    }
  }

  const factbook = await loadFactbook()
  const countryFacts = new Map<string, NationalFacts>()
  for (const [id, entries] of factbook) countryFacts.set(id, buildCountryFacts(entries))
  const foreign = invertDeployments(countryFacts)
  const foreignBases = new Map<string, Map<string, number>>()
  for (const [regionId, r] of regionFacts) {
    const host = regions[regionId].countryId
    for (const b of r.bases) {
      if (!b.operatorId) continue
      const m = foreignBases.get(host) ?? new Map<string, number>()
      m.set(b.operatorId, (m.get(b.operatorId) ?? 0) + 1)
      foreignBases.set(host, m)
    }
  }
  const countryOut: Record<string, CountryFacts> = {}
  for (const e of Object.values(entities)) {
    const coveredBy = countryFacts.has(e.id) ? undefined : FACTBOOK_COVERED_BY[e.id]
    const f = countryFacts.get(e.id) ?? (coveredBy ? countryFacts.get(coveredBy) : undefined)
    const bases = [...(foreignBases.get(e.id) ?? new Map<string, number>())].map(([operatorId, count]) => ({ operatorId, count })).sort((a, b) => b.count - a.count)
    const forces = foreign.get(e.id) ?? []
    if (!f && !bases.length && !forces.length) continue
    countryOut[e.id] = {
      ...(f ?? { majorCities: null, terrain: null, resources: null, roads: null, railways: null, airports: null, ports: null, forces: null, personnel: null, deployments: null, background: null, militaryExpenditure: null, equipment: null, exports: null, imports: null, exportsUsd: null, importsUsd: null, exportPartners: null, importPartners: null, exportCommodities: null, inflation: null, inflationPct: null, gdpGrowthPct: null, personnelActive: null, militaryPctGdp: null, unemployment: null, unemploymentPct: null, urbanization: null, urbanPct: null, populationGrowth: null, populationGrowthPct: null, languages: null, literacy: null, schoolYears: null, educationSpending: null }),
      foreignForces: forces,
      foreignBases: bases,
      ...(coveredBy ? { coveredBy } : {}),
    }
  }

  fs.mkdirSync(OUT_DIR, { recursive: true })
  fs.writeFileSync(path.join(OUT_DIR, 'region-facts.json'), JSON.stringify(regionOut))
  fs.writeFileSync(path.join(OUT_DIR, 'country-facts.json'), JSON.stringify(countryOut))
  const missing = Object.values(entities).filter((e) => !countryOut[e.id]).map((e) => e.id)
  console.log(`Wrote facts for ${Object.keys(regionOut).length}/${Object.keys(regions).length} regions and ${Object.keys(countryOut).length}/${Object.keys(entities).length} countries (no Factbook entry: ${missing.join(', ') || 'none'})`)
}

if (process.argv[1]?.includes("build-local-facts")) main().catch((e) => {
  console.error(e)
  process.exit(1)
})
