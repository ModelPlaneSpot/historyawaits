/**
 * Builds src/data/generated/society-seed.json: the real starting society and
 * finance figures of each country -- age structure, fertility, mortality,
 * migration, inequality, health, education, currency and the composition of
 * GDP -- from the CIA World Factbook files that gen:facts has cached.
 * Missing figures are null; the simulation estimates those from income and
 * region, and marks them as estimates.
 *
 *   npx tsx scripts/build-society-seed.ts
 */
import fs from 'node:fs'
import path from 'node:path'
import { FACTBOOK_NAME_FIXES } from './factbook-names'

const ROOT = path.resolve(import.meta.dirname, '..')
const CACHE = path.join(ROOT, 'scripts/geo-src/facts-cache')
const entities = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/generated/entities.json'), 'utf8')) as Record<string, { id: string; name: string; officialName: string }>
type Node = Record<string, unknown>

const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '')
const nameToId = new Map<string, string>()
for (const e of Object.values(entities)) {
  nameToId.set(normalize(e.name), e.id)
  nameToId.set(normalize(e.officialName), e.id)
}

const text = (v: unknown): string | null => (typeof v === 'string' ? v : v && typeof v === 'object' && typeof (v as Node).text === 'string' ? ((v as Node).text as string) : null)
const at = (root: unknown, ...keys: string[]): unknown => keys.reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Node)[k] : undefined), root)
/** The first (latest) dated entry of a field listing several years. */
const latest = (v: unknown): string | null => text(v) ?? (v && typeof v === 'object' ? (Object.values(v).map(text).find((t) => t && /\d/.test(t)) ?? null) : null)
function num(t: string | null): number | null {
  const m = t?.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/)
  return m ? Number(m[0]) : null
}
function usd(t: string | null): number | null {
  const m = t?.replace(/,/g, '').match(/(-?)\$?(-?\d+(?:\.\d+)?)\s*(trillion|billion|million)?/)
  if (!m) return null
  return (m[1] ? -1 : 1) * Number(m[2]) * ({ trillion: 1e12, billion: 1e9, million: 1e6 }[m[3] ?? ''] ?? 1)
}

/** "Spanish (official) 74%, Catalan 17%, other 9%" -> [["Spanish", 74], ...]. */
function shares(t: string | null, max: number): [string, number | null][] {
  if (!t) return []
  const plain = t.replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, ' ').replace(/^\s*note\b.*/i, '')
  const parts: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of plain) {
    if (ch === '(' || ch === '[') depth++
    if (ch === ')' || ch === ']') depth--
    if ((ch === ',' || ch === ';') && depth === 0) { parts.push(cur); cur = '' } else cur += ch
  }
  parts.push(cur)
  const out: [string, number | null][] = []
  for (const p of parts) {
    const s = p.replace(/\([^)]*\)?/g, ' ').replace(/\s+/g, ' ').trim()
    const pct = s.match(/([\d.]+)\s*%/)
    const name = s.replace(/[<>~]?\s*[\d.]+\s*(?:-\s*[\d.]+\s*)?%.*$/, '').replace(/^(?:and|only|mostly|predominantly|less than|more than)\s+/i, '').replace(/\s+(?:only|official)$/i, '').trim()
    if (!name || name.length > 32 || /^(?:other|unspecified|none|unknown|includes?|no answer|various)\b/i.test(name) || /\d/.test(name)) continue
    out.push([name[0].toUpperCase() + name.slice(1), pct ? Number(pct[1]) : null])
  }
  return out.slice(0, max)
}

const seed: Record<string, unknown> = {}
const culture: Record<string, { languages: [string, number | null][]; religions: [string, number | null][] }> = {}
for (const dir of fs.readdirSync(path.join(CACHE, 'factbook'))) {
  for (const file of fs.readdirSync(path.join(CACHE, 'factbook', dir))) {
    const j = JSON.parse(fs.readFileSync(path.join(CACHE, 'factbook', dir, file), 'utf8')) as Node
    const oldPath = path.join(CACHE, 'factbook-2023', dir, file)
    const old = fs.existsSync(oldPath) ? (JSON.parse(fs.readFileSync(oldPath, 'utf8')) as Node) : null
    const names = ['conventional short form', 'conventional long form'].map((k) => text(at(j, 'Government', 'Country name', k)))
    const code = file.slice(0, 2)
    const id = { gz: 'GAZ', we: 'PSE', iv: 'CIV' }[code] ?? names.map((n) => n && (FACTBOOK_NAME_FIXES[n] ?? nameToId.get(normalize(n)))).find(Boolean)
    if (!id || !entities[id]) continue
    /** A figure from the current edition, or from 2023 where it was dropped. */
    const get = (section: string, ...keys: string[]) => latest(at(j, section, ...keys)) ?? latest(at(old, section, ...keys))
    const P = 'People and Society'
    const E = 'Economy'
    const n = (...k: string[]) => num(get(P, ...k))
    const cur = text(at(j, E, 'Exchange rates', 'Currency')) ?? text(at(old, E, 'Exchange rates', 'Currency')) ?? ''
    const usesDollar = cur.includes('<') || !cur
    culture[id] = { languages: shares(get(P, 'Languages', 'Languages') ?? get(P, 'Languages'), 5), religions: shares(get(P, 'Religions'), 5) }
    const end = (k: string) => num(get(E, 'GDP - composition, by end use', k))
    seed[id] = {
      age0: n('Age structure', '0-14 years'),
      age65: n('Age structure', '65 years and over'),
      medianAge: n('Median age', 'total'),
      birth: n('Birth rate'),
      death: n('Death rate'),
      migration: n('Net migration rate'),
      tfr: n('Total fertility rate'),
      firstBirthAge: n("Mother's mean age at first birth"),
      infantMortality: n('Infant mortality rate', 'total'),
      lifeExp: n('Life expectancy at birth', 'total population'),
      healthPctGdp: n('Health expenditure', 'Health expenditure (as % of GDP)'),
      physicians: n('Physician density'),
      beds: n('Hospital bed density'),
      literacy: n('Literacy', 'total population'),
      eduPctGdp: n('Education expenditure', 'Education expenditure (% GDP)'),
      schoolYears: n('School life expectancy (primary to tertiary education)', 'total'),
      gini: num(get(E, 'Gini Index coefficient - distribution of family income')),
      poverty: num(get(E, 'Population below poverty line')),
      top10: num(get(E, 'Household income or consumption by percentage share', 'highest 10%')),
      remittancesPct: num(get(E, 'Remittances')),
      revenueUsd: usd(get(E, 'Budget', 'revenues')),
      externalDebtUsd: usd(get(E, 'Debt - external')),
      consumption: end('household consumption'),
      government: end('government consumption'),
      investment: end('investment in fixed capital'),
      agri: num(get(E, 'GDP - composition, by sector of origin', 'agriculture')),
      industry: num(get(E, 'GDP - composition, by sector of origin', 'industry')),
      services: num(get(E, 'GDP - composition, by sector of origin', 'services')),
      currency: usesDollar ? null : (cur.match(/\(([A-Z]{3})\)/)?.[1] ?? null),
      currencyName: usesDollar ? null : cur.replace(/\s*\([A-Z]{3}\).*/, '').trim() || null,
      fx: usesDollar ? null : num(get(E, 'Exchange rates', 'Exchange rates 2024') ?? get(E, 'Exchange rates')),
    }
  }
}
const out = path.join(ROOT, 'src/data/generated/society-seed.json')
fs.writeFileSync(out, JSON.stringify(seed))
const cultureOut = path.join(ROOT, 'src/data/generated/culture-seed.json')
fs.writeFileSync(cultureOut, JSON.stringify(culture))
console.log(`culture: ${Object.values(culture).filter((c) => c.languages.length).length} languages, ${Object.values(culture).filter((c) => c.religions.length).length} religions, ${(fs.statSync(cultureOut).size / 1024).toFixed(0)} KB`)
const rows = Object.values(seed) as Record<string, unknown>[]
console.log(`${rows.length} of ${Object.keys(entities).length} countries, ${(fs.statSync(out).size / 1024).toFixed(0)} KB; missing: ${Object.keys(entities).filter((i) => !seed[i])}`)
console.log('coverage:', Object.keys(rows[0]).map((k) => `${k} ${rows.filter((r) => r[k] != null).length}`).join(', '))
for (const id of ['USA', 'DEU', 'CHN', 'NGA', 'ARG']) console.log(id, JSON.stringify(seed[id]))
