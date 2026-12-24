/**
 * Builds src/data/generated/sim-seed.json: the real-world starting figures the
 * living-world simulation (src/simulation/sim) needs that the country database
 * doesn't carry -- road and rail networks, ports and airports, trade volumes
 * and partners, which raw materials a country has, and what it exports --
 * all parsed from the CIA World Factbook extract in public/data/country-facts.json
 * (run `npm run gen:facts` first).
 *
 *   npx tsx scripts/build-sim-seed.ts
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const facts = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/country-facts.json'), 'utf8')) as Record<string, Record<string, unknown>>
const entities = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/generated/entities.json'), 'utf8')) as Record<string, { id: string; name: string; officialName: string }>

/** Factbook partner names -> entity ids, for the names that differ. */
const PARTNER_ALIASES: Record<string, string> = {
  usa: 'USA', us: 'USA', 'united states': 'USA', uk: 'GBR', 'united kingdom': 'GBR', uae: 'ARE', 'south korea': 'KOR', korea: 'KOR',
  'north korea': 'PRK', 'hong kong': 'CHN', macau: 'CHN', china: 'CHN', taiwan: 'TWN', russia: 'RUS', czechia: 'CZE', 'czech republic': 'CZE',
  turkey: 'TUR', turkiye: 'TUR', vietnam: 'VNM', burma: 'MMR', 'cote divoire': 'CIV', "cote d'ivoire": 'CIV', 'ivory coast': 'CIV',
  'democratic republic of the congo': 'COD', 'congo, democratic republic of the': 'COD', 'drc': 'COD', 'republic of the congo': 'COG',
  'congo, republic of the': 'COG', 'the bahamas': 'BHS', bahamas: 'BHS', 'the gambia': 'GMB', gambia: 'GMB', laos: 'LAO', iran: 'IRN',
  syria: 'SYR', 'west bank': 'PSE', 'gaza strip': 'GAZ', 'saudi arabia': 'SAU', 'south africa': 'ZAF', 'new zealand': 'NZL',
  'bosnia and herzegovina': 'BIH', 'north macedonia': 'MKD', moldova: 'MDA', 'eswatini': 'SWZ', 'cabo verde': 'CPV', 'timor-leste': 'TLS',
  'micronesia': 'FSM', 'netherlands': 'NLD', philippines: 'PHL', 'dominican republic': 'DOM', 'central african republic': 'CAF',
  'sao tome and principe': 'STP', 'saint lucia': 'LCA', 'brunei': 'BRN', 'bolivia': 'BOL', 'venezuela': 'VEN', 'tanzania': 'TZA',
  kosovo: 'XKX', 'south sudan': 'SSD',
}

const byName = new Map<string, string>()
for (const e of Object.values(entities)) {
  byName.set(norm(e.name), e.id)
  byName.set(norm(e.officialName), e.id)
}
for (const [k, v] of Object.entries(PARTNER_ALIASES)) if (entities[v]) byName.set(norm(k), v)

function norm(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z' -]/g, '').trim()
}

/** "830,000 km (2022)" -> 830000; "39,379 km (2020) 20,942 km electrified" -> 39379. */
function firstNumber(v: unknown): number | null {
  if (typeof v !== 'string') return null
  const m = v.replace(/,/g, '').match(/(\d+(?:\.\d+)?)/)
  return m ? Number(m[1]) : null
}

function partners(v: unknown): string[] {
  if (typeof v !== 'string') return []
  const out: string[] = []
  for (const part of v.replace(/\(\d{4}\)/g, '').split(',')) {
    const name = norm(part.replace(/\d+(\.\d+)?%/, ''))
    const id = byName.get(name)
    if (id && !out.includes(id)) out.push(id)
  }
  return out
}

/** Raw-material keywords in the Factbook "natural resources" field. */
const RESOURCE_KEYWORDS: [string, RegExp][] = [
  ['oil', /petroleum|\boil\b|crude/],
  ['gas', /natural gas/],
  ['coal', /coal|lignite/],
  ['uranium', /uranium/],
  ['iron_ore', /iron ore|\biron\b/],
  ['aluminum', /bauxite|alumin/],
  ['copper', /copper/],
  ['lithium', /lithium/],
  ['rare_earths', /rare earth|tantalum|niobium|cobalt|tungsten|coltan/],
  ['timber', /timber|forest|wood/],
  ['grain', /arable land|farmland|agricultural/],
  ['electricity', /hydropower|hydroelectric|geothermal/],
]

/** What it sells abroad, from the "export commodities" field. */
const EXPORT_KEYWORDS: [string, RegExp][] = [
  ['oil', /crude petroleum|refined petroleum|\boil\b/],
  ['gas', /natural gas|lng|petroleum gas/],
  ['coal', /coal/],
  ['uranium', /uranium|radioactive/],
  ['iron_ore', /iron ore|iron/],
  ['steel', /steel|iron products|ferroalloys/],
  ['aluminum', /aluminum|aluminium/],
  ['copper', /copper/],
  ['lithium', /lithium/],
  ['rare_earths', /rare earth|cobalt|niobium|tantalum|tungsten/],
  ['semiconductors', /integrated circuits|semiconductor|chips/],
  ['grain', /wheat|corn|maize|rice|soybean|grain|barley/],
  ['food', /meat|beef|poultry|fish|dairy|cocoa|coffee|tea|sugar|fruit|bananas|palm oil|wine|cheese|seafood|shrimp|nuts|vegetable/],
  ['timber', /wood|lumber|timber|sawn/],
  ['pharmaceuticals', /medicine|vaccines|pharmaceutical|blood|antibodies|medical/],
  ['vehicles', /cars|vehicle|trucks|motorcycles/],
  ['machinery', /machinery|engines|turbines|aircraft|ships|equipment|machines/],
  ['consumer_goods', /garments|clothing|apparel|footwear|textiles|furniture|toys|plastics|cosmetics|jewelry|gold/],
  ['high_tech', /broadcasting equipment|computers|telephones|electronics|optical|scientific/],
]

const seed: Record<string, unknown> = {}
for (const [id, f] of Object.entries(facts)) {
  if (!entities[id]) continue
  const res = String(f.resources ?? '').toLowerCase()
  const exp = String(f.exportCommodities ?? '').toLowerCase()
  seed[id] = {
    roadKm: firstNumber(f.roads),
    railKm: firstNumber(f.railways),
    airports: firstNumber(f.airports),
    ports: firstNumber(f.ports),
    exportsUsd: typeof f.exportsUsd === 'number' ? f.exportsUsd : null,
    importsUsd: typeof f.importsUsd === 'number' ? f.importsUsd : null,
    exportPartners: partners(f.exportPartners),
    importPartners: partners(f.importPartners),
    resources: RESOURCE_KEYWORDS.filter(([, re]) => re.test(res)).map(([g]) => g),
    exportGoods: EXPORT_KEYWORDS.filter(([, re]) => re.test(exp)).map(([g]) => g),
    educationPctGdp: firstNumber(f.educationSpending),
    schoolYears: firstNumber(f.schoolYears),
  }
}

const out = path.join(ROOT, 'src/data/generated/sim-seed.json')
fs.writeFileSync(out, JSON.stringify(seed))
const n = Object.keys(seed).length
const withPartners = Object.values(seed).filter((s) => (s as { exportPartners: string[] }).exportPartners.length > 0).length
console.log(`Wrote ${out}: ${n} countries (${withPartners} with resolved trade partners)`)
