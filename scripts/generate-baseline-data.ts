import fs from 'node:fs'
import path from 'node:path'
import worldCountries from 'world-countries'
import seedOverrides from './data/seed-overrides.json'
import organizationSeeds from './data/organizations.json'
import countryColors from './data/country-colors.json'
import leaders from './data/leaders.json'
import partiesData from './data/parties.json'

/** Real-world starting values from the CIA World Factbook, via the local
 *  facts build (npm run gen:facts writes public/data/country-facts.json).
 *  Read if present, so the generator still runs without it. */
type FactNumbers = { gdpGrowthPct: number | null; personnelActive: number | null; militaryPctGdp: number | null; urbanPct: number | null; populationGrowthPct: number | null; inflationPct: number | null; unemploymentPct: number | null; exportsUsd: number | null; importsUsd: number | null }
const FACTS_PATH = path.resolve(import.meta.dirname, '../public/data/country-facts.json')
const FACTS: Record<string, FactNumbers> = fs.existsSync(FACTS_PATH) ? JSON.parse(fs.readFileSync(FACTS_PATH, 'utf8')) : {}
/** Region id -> its cities, from the local facts build (gen:facts); the
 *  national capital is flagged, which locates the capital region even when
 *  the region's name differs from the city's (Wien for Vienna, Ontario for
 *  Ottawa, Lambeth for London). */
const REGION_FACTS_PATH = path.resolve(import.meta.dirname, '../public/data/region-facts.json')
const REGION_FACTS: Record<string, { cities?: { name: string; capital?: boolean }[] }> = fs.existsSync(REGION_FACTS_PATH) ? JSON.parse(fs.readFileSync(REGION_FACTS_PATH, 'utf8')) : {}
/** The real figure when the Factbook has one, else the generated fallback
 *  (which is always computed, so the rng sequence never shifts). */
function real(value: number | null | undefined, fallback: number, digits = 1): number {
  if (value === null || value === undefined || !Number.isFinite(value)) return fallback
  const f = 10 ** digits
  return Math.round(value * f) / f
}
import {
  WorldEntity,
  Region,
  Organization,
  Treaty,
  GovernmentType,
  type Country as CountryT,
  type DisputedEntity as DisputedEntityT,
} from '../src/domain/schemas'
import { HISTORICAL_RIVALRIES } from '../src/domain/geopolitics'

const OUT_DIR = path.resolve(import.meta.dirname, '..', 'src', 'data', 'generated')
const GEO_DIR = path.resolve(import.meta.dirname, '..', 'public', 'geo')

// ---------------------------------------------------------------------------
// Deterministic PRNG so regenerating the dataset doesn't cause spurious diffs.
// ---------------------------------------------------------------------------
function hashSeed(str: string): number {
  let h = 1779033703 ^ str.length
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  return h >>> 0
}
function mulberry32(seed: number) {
  let a = seed
  return function () {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function rngFor(code: string, salt: string) {
  return mulberry32(hashSeed(`${code}:${salt}`))
}
function jitter(rng: () => number, min: number, max: number) {
  return min + rng() * (max - min)
}
function pick<T>(rng: () => number, items: T[]): T {
  return items[Math.floor(rng() * items.length)]
}

// ---------------------------------------------------------------------------
// Map colors: the hand-curated database (scripts/data/country-colors.json) is
// the single source of truth for every country/disputed-entity color, fixed
// for that entity's lifetime. This fallback only exists for an entity that
// (by some future data change) isn't in that table -- it must still never be
// left uncolored, and must be visibly distinguishable from every known color.
const COLOR_TABLE = countryColors as Record<string, string>
const usedColors = new Set(Object.values(COLOR_TABLE).map((c) => c.toLowerCase()))

function hslToHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => {
    const k = (n + h / 30) % 12
    const color = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
    return Math.round(255 * color)
      .toString(16)
      .padStart(2, '0')
  }
  return `#${f(0)}${f(8)}${f(4)}`.toUpperCase()
}

function generateFallbackColor(rng: () => number): string {
  // Muted, earthy tones matching the hand-curated table's style.
  for (let attempt = 0; attempt < 50; attempt++) {
    const hue = Math.floor(jitter(rng, 0, 360))
    const sat = jitter(rng, 0.2, 0.4)
    const light = jitter(rng, 0.32, 0.48)
    const hex = hslToHex(hue, sat, light)
    if (!usedColors.has(hex.toLowerCase())) {
      usedColors.add(hex.toLowerCase())
      return hex
    }
  }
  throw new Error('Could not generate a distinguishable fallback map color')
}

function mapColorFor(name: string, id: string): string {
  const known = COLOR_TABLE[name]
  if (known) return known
  console.warn(`No hand-curated map color for "${name}" (${id}); generating a fallback.`)
  return generateFallbackColor(rngFor(id, 'mapColor'))
}

// Every field is independently optional: a country can have authored
// population/GDP/debt (from real-world data) while its military and
// government type are still procedurally generated, or vice versa.
type SeedOverride = {
  population?: number
  gdpUsdBillions?: number
  debtUsdBillions?: number
  militaryPersonnelActive?: number
  militarySpendingPctOfGdp?: number
  governmentType?: GovernmentType
}
const SEEDS = seedOverrides as Record<string, SeedOverride>

// ---------------------------------------------------------------------------
// Regional bands used to procedurally estimate population/GDP for the small
// number of countries with no real-world data (mostly micro-states with no
// reliable IMF figures), and military size/spending for every country (no
// authored source for that yet). Deliberately coarse -- these are gameplay
// numbers, not a factbook, which is why every generated record is tagged
// dataConfidence.
// ---------------------------------------------------------------------------
const REGION_BANDS: Record<
  string,
  { density: [number, number]; gdpPerCapita: [number, number]; popGrowth: [number, number] }
> = {
  Europe: { density: [30, 180], gdpPerCapita: [12000, 55000], popGrowth: [-0.3, 0.6] },
  Americas: { density: [10, 120], gdpPerCapita: [4000, 20000], popGrowth: [0.5, 2.2] },
  Africa: { density: [15, 120], gdpPerCapita: [800, 6000], popGrowth: [1.5, 3.4] },
  Asia: { density: [20, 300], gdpPerCapita: [1500, 20000], popGrowth: [0.3, 2.4] },
  Oceania: { density: [5, 80], gdpPerCapita: [2000, 25000], popGrowth: [0.8, 2.4] },
  Antarctic: { density: [0.01, 0.1], gdpPerCapita: [10000, 10000], popGrowth: [0, 0] },
}

const GOV_MIL_RATIO: Record<GovernmentType, [number, number]> = {
  democracy: [0.002, 0.005],
  authoritarian: [0.004, 0.009],
  monarchy: [0.003, 0.008],
  theocracy: [0.004, 0.008],
  military_junta: [0.006, 0.012],
  communist_state: [0.005, 0.01],
  failed_state: [0.001, 0.004],
}

/** Each country's actual system of government (as of late 2026). Countries
 *  not listed are democracies -- including constitutional monarchies (UK,
 *  Japan, Spain...) and hybrid regimes that hold competitive elections.
 *  The simulation uses this for elections, coups and AI behavior. */
const REAL_GOVERNMENT_TYPES: Record<string, GovernmentType> = {
  CYN: 'democracy',
  ...Object.fromEntries(['CHN', 'CUB', 'PRK', 'VNM', 'LAO'].map((id) => [id, 'communist_state'])),
  ...Object.fromEntries(['IRN', 'AFG', 'VAT'].map((id) => [id, 'theocracy'])),
  ...Object.fromEntries(['MLI', 'BFA', 'NER', 'GIN', 'MMR', 'SDN', 'GNB', 'MDG'].map((id) => [id, 'military_junta'])),
  ...Object.fromEntries(['SOM', 'YEM', 'HTI', 'LBY'].map((id) => [id, 'failed_state'])),
  // Monarchies where the monarch actually rules.
  ...Object.fromEntries(['SAU', 'ARE', 'QAT', 'OMN', 'KWT', 'BHR', 'BRN', 'SWZ', 'JOR', 'MAR', 'MCO'].map((id) => [id, 'monarchy'])),
  ...Object.fromEntries(
    ['RUS', 'BLR', 'AZE', 'KAZ', 'TJK', 'TKM', 'UZB', 'KGZ', 'EGY', 'ERI', 'DZA', 'TUN', 'NIC', 'VEN', 'RWA', 'UGA', 'CMR', 'TCD', 'COG', 'GNQ', 'DJI', 'BDI', 'ETH', 'SSD', 'SYR', 'KHM', 'ZWE', 'TGO', 'GAB', 'CAF', 'TZA', 'PSE', 'ESH'].map((id) => [id, 'authoritarian']),
  ),
}

const GOV_TYPE_POOL: GovernmentType[] = [
  'democracy',
  'democracy',
  'democracy',
  'authoritarian',
  'authoritarian',
  'monarchy',
  'military_junta',
]

const FIRST_NAMES = ['Amara', 'Bek', 'Chen', 'Dinesh', 'Elif', 'Farid', 'Grace', 'Hassan', 'Ines', 'Jorge', 'Katarina', 'Luis', 'Mei', 'Ngozi', 'Oleh', 'Priya', 'Quentin', 'Rosa', 'Sami', 'Tariq']
const LAST_NAMES = ['Adeyemi', 'Bergman', 'Castillo', 'Demir', 'Eriksson', 'Faruqi', 'Garcia', 'Haddad', 'Ibarra', 'Jovanovic', 'Kowalski', 'Lindqvist', 'Mbeki', 'Nakamura', 'Okafor', 'Petrov', 'Quintana', 'Rahman', 'Suleiman', 'Tan']

type PowerRoleT = 'power' | 'shared' | 'mostly_ceremonial' | 'ceremonial'
const LEADERS = leaders as Record<string, { headOfState: string; headOfStateTitle: string | null; headOfGovernment: string | null; headOfGovernmentTitle: string | null; headOfStateRole?: PowerRoleT; headOfGovernmentRole?: PowerRoleT | null; powerNote?: string | null }>

function leaderFor(id: string, fallbackName: string) {
  const l = LEADERS[id]
  if (!l) return { headOfState: fallbackName }
  return {
    headOfState: l.headOfState,
    headOfStateTitle: l.headOfStateTitle,
    headOfGovernment: l.headOfGovernment,
    headOfGovernmentTitle: l.headOfGovernmentTitle,
    headOfStateRole: l.headOfStateRole,
    headOfGovernmentRole: l.headOfGovernmentRole ?? null,
    powerNote: l.powerNote ?? null,
  }
}

type RealParties = { system: 'parties' | 'summary' | 'none'; parties: { name: string; seatShare: number; ruling: boolean }[]; note?: string; source?: string }
const PARTIES = partiesData as Record<string, RealParties>

/** Real parties (npm run gen:parties) in place of the generated ones.
 *  Support ("approval") starts at each party's seat share; ideology isn't
 *  sourced, so it is neutral. Countries without parties get none. */
function realParties(id: string, generated: ReturnType<typeof generateParties>) {
  const real = PARTIES[id]
  if (!real) return { parties: generated, rulingPartyId: generated[0]?.id ?? null, partyFields: {} }
  const parties = real.parties.map((p, i) => ({
    id: `party-${i}`,
    name: p.name,
    ideology: { economicLeft: 50, socialLiberal: 50, nationalism: 50 },
    approval: real.system === 'parties' ? p.seatShare : 60,
    seatShare: real.system === 'parties' ? p.seatShare : undefined,
    ruling: p.ruling,
  }))
  return {
    parties,
    rulingPartyId: parties.find((p) => p.ruling)?.id ?? null,
    partyFields: { partySystem: real.system, partyNote: real.note ?? null, partySource: real.source ?? null },
  }
}

/** Exports minus imports (goods and services), when both are known. */
function tradeBalance(id: string, fallback: number): number {
  const f = FACTS[id]
  return f?.exportsUsd && f?.importsUsd ? Math.round(f.exportsUsd - f.importsUsd) : fallback
}

type DataSource = 'factbook' | 'researched' | 'estimate'
/** Where each starting figure shown in the New Game preview comes from, so
 *  the menu can mark estimates instead of presenting them as fact. */
function startingDataSources(ids: string[]): Record<string, Record<string, DataSource>> {
  const out: Record<string, Record<string, DataSource>> = {}
  for (const id of ids) {
    const f = FACTS[id]
    const seed = SEEDS[id]
    const has = (v: number | null | undefined) => v !== null && v !== undefined && Number.isFinite(v)
    out[id] = {
      population: seed?.population !== undefined ? 'researched' : 'estimate',
      gdp: seed?.gdpUsdBillions !== undefined ? 'researched' : 'estimate',
      gdpGrowth: has(f?.gdpGrowthPct) ? 'factbook' : 'estimate',
      urbanization: has(f?.urbanPct) ? 'factbook' : 'estimate',
      personnel: seed?.militaryPersonnelActive !== undefined ? 'researched' : has(f?.personnelActive) ? 'factbook' : 'estimate',
      defenceSpending: has(f?.militaryPctGdp) ? 'factbook' : seed?.militarySpendingPctOfGdp !== undefined ? 'researched' : 'estimate',
    }
  }
  return out
}

function generateName(rng: () => number) {
  return `${pick(rng, FIRST_NAMES)} ${pick(rng, LAST_NAMES)}`
}

function generateParties(rng: () => number, govType: GovernmentType) {
  const count = govType === 'failed_state' ? 2 : Math.floor(jitter(rng, 2, 5))
  const names = ['National Unity', 'Progressive Front', 'People\'s Alliance', 'Reform Bloc', 'Homeland Party', 'Democratic Union', 'Liberty Coalition']
  const parties = Array.from({ length: count }, (_, i) => {
    const approval = jitter(rng, 10, 60)
    const round1 = (n: number) => Math.round(n * 10) / 10
    return {
      id: `party-${i}`,
      name: names[i % names.length],
      ideology: {
        economicLeft: round1(jitter(rng, 0, 100)),
        socialLiberal: round1(jitter(rng, 0, 100)),
        nationalism: round1(jitter(rng, 0, 100)),
      },
      approval: round1(approval),
      seatShare: undefined as number | undefined,
      ruling: false,
    }
  })
  parties.sort((a, b) => b.approval - a.approval)
  parties[0].ruling = true
  const shares = parties.map(() => jitter(rng, 5, 40))
  const total = shares.reduce((a, b) => a + b, 0)
  parties.forEach((p, i) => {
    p.seatShare = Math.round((shares[i] / total) * 1000) / 10
  })
  return parties
}

// ---------------------------------------------------------------------------
// Identity backbone: sovereign countries + curated disputed entities.
// ---------------------------------------------------------------------------
type Identity = {
  id: string
  name: string
  officialName: string
  capital: string
  cca2: string
  latlng: [number, number]
  region: string
  subregion: string
  unMember: boolean
  kind: 'country' | 'disputed_entity'
  claimantIds?: string[]
  controllerId?: string | null
  recognitionCount?: number
  status?: DisputedEntityT['status']
  /** For a sovereign country whose territory is still contested (Palestine,
   *  Western Sahara): who contests it. Its regions are marked disputed. */
  contestedBy?: string[]
}

const sovereign: Identity[] = worldCountries
  .filter((c) => c.independent)
  .map((c) => ({
    id: c.cca3,
    name: c.name.common,
    officialName: c.name.official,
    capital: c.capital?.[0] ?? c.name.common,
    cca2: c.cca2,
    latlng: [c.latlng[0], c.latlng[1]],
    region: c.region,
    subregion: c.subregion || c.region,
    unMember: c.unMember,
    kind: 'country' as const,
  }))

function fromWorldCountries(code: string): Omit<Identity, 'kind' | 'claimantIds' | 'controllerId' | 'recognitionCount' | 'status'> {
  const c = worldCountries.find((x) => x.cca3 === code)
  if (!c) throw new Error(`Expected ${code} in world-countries`)
  return {
    id: c.cca3,
    name: c.name.common,
    officialName: c.name.official,
    capital: c.capital?.[0] ?? c.name.common,
    cca2: c.cca2,
    latlng: [c.latlng[0], c.latlng[1]],
    region: c.region,
    subregion: c.subregion || c.region,
    unMember: c.unMember,
  }
}

const disputed: Identity[] = [
  {
    ...fromWorldCountries('TWN'),
    kind: 'disputed_entity',
    claimantIds: ['CHN'],
    controllerId: 'TWN',
    recognitionCount: 12,
    status: 'self_governing',
  },
  {
    id: 'XKX',
    name: 'Kosovo',
    officialName: 'Republic of Kosovo',
    capital: 'Pristina',
    cca2: 'XK',
    latlng: [42.6667, 21.1667],
    region: 'Europe',
    subregion: 'Southeast Europe',
    unMember: false,
    kind: 'disputed_entity',
    claimantIds: ['SRB'],
    controllerId: 'XKX',
    recognitionCount: 100,
    status: 'de_facto_independent',
  },
  {
    id: 'CYN',
    name: 'Northern Cyprus',
    officialName: 'Turkish Republic of Northern Cyprus',
    capital: 'North Nicosia',
    cca2: 'XN',
    latlng: [35.25, 33.55],
    region: 'Europe',
    subregion: 'Southern Europe',
    unMember: false,
    kind: 'disputed_entity',
    claimantIds: ['CYP'],
    controllerId: 'CYN',
    recognitionCount: 1,
    status: 'de_facto_independent',
  },
  {
    id: 'SOL',
    name: 'Somaliland',
    officialName: 'Republic of Somaliland',
    capital: 'Hargeisa',
    cca2: 'XS',
    latlng: [9.55, 44.05],
    region: 'Africa',
    subregion: 'Eastern Africa',
    unMember: false,
    kind: 'disputed_entity',
    claimantIds: ['SOM'],
    controllerId: 'SOL',
    recognitionCount: 0,
    status: 'self_governing',
  },
]

/** Played as independent nations, though their land is still contested:
 *  the Palestinian Authority (State of Palestine) governs the West Bank
 *  (Gaza is its own territory, below) and Israel contests it; Western Sahara (the
 *  Sahrawi Arab Democratic Republic) governs its own territory while Morocco
 *  maintains its claim. */
/** Gaza is played as its own territory, governed by Hamas -- in the game
 *  "Gaza" and "Hamas" are the same polity (war on one is war on the other);
 *  the Palestinian Authority governs only the West Bank. */
const gaza: Identity = {
  id: 'GAZ',
  name: 'Gaza Strip',
  officialName: 'Gaza Strip (governed by Hamas)',
  capital: 'Gaza City',
  cca2: 'PS',
  latlng: [31.42, 34.37],
  region: 'Asia',
  subregion: 'Western Asia',
  unMember: false,
  kind: 'disputed_entity',
  claimantIds: ['PSE'],
  controllerId: 'GAZ',
  recognitionCount: 0,
  status: 'contested',
}

const contestedStates: Identity[] = [
  {
    ...fromWorldCountries('PSE'),
    name: 'Palestinian Authority',
    officialName: 'State of Palestine',
    kind: 'country',
    contestedBy: ['ISR'],
  },
  {
    ...fromWorldCountries('ESH'),
    capital: 'Laâyoune',
    kind: 'country',
    contestedBy: ['MAR'],
  },
]

const allIdentities = [...sovereign, ...contestedStates, ...disputed, gaza]

// Countries with no ISO area figure fall back to a small nominal value.
const AREA_BY_CCA3: Record<string, number> = Object.fromEntries(
  worldCountries.map((c) => [c.cca3, c.area || 1000]),
)
AREA_BY_CCA3.XKX = 10887
AREA_BY_CCA3.CYN = 3355
AREA_BY_CCA3.SOL = 176120

function buildEconomyAndMilitary(identity: Identity) {
  const rng = rngFor(identity.id, 'stats')
  const seed = SEEDS[identity.id]
  const band = REGION_BANDS[identity.region] ?? REGION_BANDS.Asia
  const area = AREA_BY_CCA3[identity.id] ?? 1000

  // Population/GDP/debt are authored for ~190 real countries (see
  // scripts/data/seed-overrides.json); military and government type still
  // have their own, independent authored-vs-procedural fallback, since we
  // don't have real-world data for those. A country can be "authored" on one
  // axis and procedurally estimated on the other.
  const population = seed?.population ?? Math.max(50000, Math.round(area * jitter(rng, band.density[0], band.density[1])))
  const gdpUsd = seed?.gdpUsdBillions !== undefined ? seed.gdpUsdBillions * 1e9 : population * jitter(rng, band.gdpPerCapita[0], band.gdpPerCapita[1])
  const debtToGdpPct = seed?.debtUsdBillions !== undefined ? (seed.debtUsdBillions / (gdpUsd / 1e9)) * 100 : jitter(rng, 20, 110)
  const dataConfidence: 'authored' | 'estimated' = seed?.population !== undefined && seed?.gdpUsdBillions !== undefined ? 'authored' : 'estimated'

  // pick() runs exactly when it always did, so the rng sequence (and every
  // other generated stat) doesn't shift; the real type then wins.
  const pickedType = seed?.governmentType ? undefined : pick(rng, GOV_TYPE_POOL)
  const governmentType: GovernmentType = REAL_GOVERNMENT_TYPES[identity.id] ?? (worldCountries.some((c) => c.cca3 === identity.id) || identity.kind === 'country' ? 'democracy' : (seed?.governmentType ?? pickedType!))
  // Researched seed, else the Factbook figure, else an estimate. The
  // estimate runs exactly when it always did, keeping the rng sequence.
  const estimatedPersonnel =
    seed?.militaryPersonnelActive ??
    (() => {
      const [minRatio, maxRatio] = GOV_MIL_RATIO[governmentType]
      return Math.round(population * jitter(rng, minRatio, maxRatio))
    })()
  const militaryPersonnelActive = seed?.militaryPersonnelActive ?? FACTS[identity.id]?.personnelActive ?? estimatedPersonnel
  const militarySpendingPctOfGdp = seed?.militarySpendingPctOfGdp ?? jitter(rng, 1, 3.5)

  const gdpPerCapitaUsd = gdpUsd / population
  const techLevel = Math.min(100, Math.max(5, (gdpPerCapitaUsd / 60000) * 100))

  return {
    population,
    gdpUsd,
    gdpPerCapitaUsd,
    debtToGdpPct,
    militaryPersonnelActive,
    militarySpendingPctOfGdp,
    governmentType,
    dataConfidence,
    techLevel,
    rng,
    band,
  }
}

function buildEntity(identity: Identity): WorldEntity {
  const stats = buildEconomyAndMilitary(identity)
  const rng = stats.rng
  // generateParties still runs (keeps the rng sequence, and so every other
  // generated stat, unchanged); real parties replace its output.
  const party = realParties(identity.id, generateParties(rng, stats.governmentType))

  const stability =
    stats.governmentType === 'failed_state'
      ? jitter(rng, 5, 25)
      : stats.governmentType === 'democracy' || stats.governmentType === 'monarchy'
        ? jitter(rng, 55, 90)
        : jitter(rng, 30, 70)
  const coupRisk =
    stats.governmentType === 'military_junta'
      ? jitter(rng, 20, 45)
      : stats.governmentType === 'failed_state'
        ? jitter(rng, 15, 40)
        : jitter(rng, 0, 12)

  const base = {
    id: identity.id,
    name: identity.name,
    officialName: identity.officialName,
    capital: identity.capital,
    flagCode: identity.cca2.toLowerCase(),
    mapColor: mapColorFor(identity.name, identity.id),
    latlng: identity.latlng,
    government: {
      type: stats.governmentType,
      // Real officeholders on Jan 1, 2026 (npm run gen:leaders). generateName
      // still runs so the rng sequence -- and every other generated stat --
      // stays identical whether or not a country has a real leader on file.
      ...leaderFor(identity.id, generateName(rng)),
      rulingPartyId: party.rulingPartyId,
      ...party.partyFields,
      stability: Math.round(stability),
      coupRisk: Math.round(coupRisk),
      electionDueTurn: stats.governmentType === 'democracy' ? Math.floor(jitter(rng, 8, 32)) : null,
    },
    parties: party.parties,
    economy: {
      gdpUsd: Math.round(stats.gdpUsd),
      gdpPerCapitaUsd: Math.round(stats.gdpPerCapitaUsd),
      growthRatePct: real(FACTS[identity.id]?.gdpGrowthPct, Math.round(jitter(rng, -1, 5) * 10) / 10),
      treasuryUsd: Math.round(stats.gdpUsd * jitter(rng, 0.01, 0.05)),
      debtToGdpPct: Math.round(stats.debtToGdpPct),
      // Latest Factbook figure wins over older authored seeds (e.g. Israel's
      // wartime 8%); the seed / estimate is the fallback.
      militarySpendingPctOfGdp: real(FACTS[identity.id]?.militaryPctGdp, Math.round(stats.militarySpendingPctOfGdp * 10) / 10),
      taxRatePct: Math.round(jitter(rng, 15, 40) * 10) / 10,
      unemploymentRatePct: real(FACTS[identity.id]?.unemploymentPct, Math.round(jitter(rng, 3, 16) * 10) / 10),
      inflationPct: real(FACTS[identity.id]?.inflationPct, Math.round(jitter(rng, 1, 9) * 10) / 10),
      tradeBalanceUsd: tradeBalance(identity.id, Math.round(stats.gdpUsd * jitter(rng, -0.05, 0.05))),
      resources: buildResources(rng),
    },
    military: {
      personnelActive: stats.militaryPersonnelActive,
      personnelReserve: Math.round(stats.militaryPersonnelActive * jitter(rng, 0.5, 2)),
      equipment: {
        tanks: Math.round((stats.militaryPersonnelActive / 350) * jitter(rng, 0.5, 1.5)),
        aircraft: Math.round((stats.militaryPersonnelActive / 900) * jitter(rng, 0.5, 1.5)),
        ships: Math.round((stats.militaryPersonnelActive / 2500) * jitter(rng, 0.5, 1.5)),
        artillery: Math.round((stats.militaryPersonnelActive / 250) * jitter(rng, 0.5, 1.5)),
      },
      techLevel: Math.round(stats.techLevel),
      morale: Math.round(jitter(rng, 45, 85)),
      mobilizationLevel: 10,
    },
    population: {
      total: stats.population,
      growthRatePct: real(FACTS[identity.id]?.populationGrowthPct, Math.round(jitter(rng, stats.band.popGrowth[0], stats.band.popGrowth[1]) * 10) / 10, 2),
      urbanizationPct: real(FACTS[identity.id]?.urbanPct, Math.round(jitter(rng, 25, 92)), 0),
      unrest: Math.round(
        stats.governmentType === 'failed_state' ? jitter(rng, 40, 75) : jitter(rng, 5, 30),
      ),
    },
    relations: [],
    allianceIds: [],
    territoryRegionIds: [] as string[],
    isPlayerControlled: false,
    dataConfidence: stats.dataConfidence,
  }

  if (identity.kind === 'country') {
    return {
      ...base,
      kind: 'country',
      cca2: identity.cca2,
      cca3: identity.id,
      region: identity.region,
      subregion: identity.subregion,
      unMember: identity.unMember,
    } satisfies CountryT
  }
  return {
    ...base,
    kind: 'disputed_entity',
    claimantIds: identity.claimantIds ?? [],
    controllerId: identity.controllerId ?? null,
    recognitionCount: identity.recognitionCount ?? 0,
    status: identity.status ?? 'contested',
  } satisfies DisputedEntityT
}

const RESOURCE_TYPES = ['oil', 'naturalGas', 'coal', 'freshWater', 'arableLand', 'rareMinerals', 'timber'] as const
function buildResources(rng: () => number) {
  const out: Record<string, number> = {}
  for (const r of RESOURCE_TYPES) out[r] = Math.round(jitter(rng, 0, 100))
  return out
}

// ---------------------------------------------------------------------------
// Regions: derived from the admin-1 topology, with a synthetic whole-country
// fallback for the handful of entities Natural Earth doesn't subdivide.
// ---------------------------------------------------------------------------
// The source map data labels these two provinces' countryIso3 as "MAR", but
// they ARE Western Sahara (confirmed by name -- "Laâyoune - Boujdour - Sakia
// El Hamra" and "Oued el Dahab" are Western Sahara's own former regions --
// and by geometry, entirely within Western Sahara's own admin-0 boundary,
// well south of Morocco proper). Left uncorrected, Western Sahara's real
// territory was double-counted: folded into Morocco's own economy/population
///territoryRegionIds AND separately drawn as a synthetic "whole country"
// Western Sahara blob on top of the same land, making Western Sahara look
// like part of Morocco on the map instead of its own disputed entity.
//
// "SAH+00?" is the rest of Western Sahara -- the Free Zone east of the
// Moroccan berm -- which the source data files under its own code with no
// game country, so it used to be unclickable land.
const REGION_COUNTRY_OVERRIDES = new Map([
  ['MAR-3456', 'ESH'],
  ['MAR-3469', 'ESH'],
  ['SAH+00?', 'ESH'],
])
const REGION_NAME_OVERRIDES = new Map([['SAH+00?', 'Free Zone (east of the Berm)']])
/** Fixed population/GDP weight (vs. the usual random 0.5-1.5) for regions
 *  that are nearly empty in reality, like the desert Free Zone. */
const REGION_WEIGHT_OVERRIDES = new Map([
  ['SAH+00?', 0.05],
  // Gaza governorates, by population share.
  ['GAZ-NORTH', 0.19],
  ['GAZ-CITY', 0.33],
  ['GAZ-DEIR', 0.14],
  ['GAZ-KHAN', 0.2],
  ['GAZ-RAFAH', 0.14],
])

function loadAdmin1Index(): Map<string, { id: string; name: string }[]> {
  const raw = JSON.parse(fs.readFileSync(path.join(GEO_DIR, 'world-admin1.topojson'), 'utf-8'))
  const geoms = raw.objects.admin1.geometries as { properties: { id: string; name: string; countryIso3: string } }[]
  const index = new Map<string, { id: string; name: string }[]>()
  for (const g of geoms) {
    const countryId = REGION_COUNTRY_OVERRIDES.get(g.properties.id) ?? g.properties.countryIso3
    const list = index.get(countryId) ?? []
    list.push({ id: g.properties.id, name: REGION_NAME_OVERRIDES.get(g.properties.id) ?? g.properties.name })
    index.set(countryId, list)
  }
  return index
}

function loadPalestineRegions(): { id: string; name: string }[] {
  const raw = JSON.parse(fs.readFileSync(path.join(GEO_DIR, 'palestine-regions.geojson'), 'utf-8'))
  return raw.features.map((f: { properties: { id: string; name: string } }) => ({ id: f.properties.id, name: f.properties.name }))
}

function buildRegionsForEntity(
  identity: Identity,
  entity: WorldEntity,
  admin1Index: Map<string, { id: string; name: string }[]>,
): Region[] {
  const rng = rngFor(identity.id, 'regions')
  let featureList = admin1Index.get(identity.id) ?? []
  if (identity.id === 'PSE') featureList = loadPalestineRegions().filter((f) => f.id === 'PSE-WBK')
  if (identity.id === 'GAZ') featureList = loadPalestineRegions().filter((f) => f.id.startsWith('GAZ-'))
  if (featureList.length === 0) {
    featureList = [{ id: `${identity.id}-WHOLE`, name: identity.name }]
  }

  const weights = featureList.map((f) => {
    const w = jitter(rng, 0.5, 1.5)
    return REGION_WEIGHT_OVERRIDES.get(f.id) ?? w
  })
  const totalWeight = weights.reduce((a, b) => a + b, 0)

  const baseInfra = Math.min(95, Math.max(10, (entity.economy.gdpPerCapitaUsd / 55000) * 100))
  const baseUnrest = entity.population.unrest

  const capitalLower = identity.capital.toLowerCase()
  // The region holding the flagged capital city (the one named like the
  // capital if several are flagged), else a region named after it.
  const flagged = featureList.map((f, i) => ({ i, c: (REGION_FACTS[f.id]?.cities ?? []).find((c) => c.capital) })).filter((x) => x.c)
  let capitalIdx = (flagged.find((x) => x.c!.name.toLowerCase() === capitalLower) ?? flagged[0])?.i ?? -1
  if (capitalIdx === -1) capitalIdx = featureList.findIndex((f) => f.name.toLowerCase().includes(capitalLower))
  if (capitalIdx === -1) capitalIdx = 0

  // Every region belonging to a disputed entity (Palestine, Taiwan, Kosovo,
  // Northern Cyprus, Somaliland, Western Sahara) is itself contested by that
  // entity's claimant(s) -- not just Gaza/West Bank as a Palestine-only
  // special case, which left every other disputed entity's regions looking
  // like ordinary, uncontested territory.
  const isDisputedTerritory = identity.kind === 'disputed_entity' || !!identity.contestedBy
  const contestedByIds = identity.claimantIds ?? identity.contestedBy ?? []

  return featureList.map((f, i) => {
    // Gaza is governed by its own entity (GAZ, Hamas), not occupied by an
    // organization inside the Palestinian Authority.
    const occupyingOrganizationId = null
    return {
      id: f.id,
      name: f.name,
      countryId: identity.id,
      controllerId: occupyingOrganizationId ?? identity.id,
      populationShare: Math.round((weights[i] / totalWeight) * 10000) / 10000,
      gdpShare: Math.round((weights[i] / totalWeight) * 10000) / 10000,
      unrest: Math.round(Math.min(100, Math.max(0, baseUnrest + jitter(rng, -10, 10) + (isDisputedTerritory ? 25 : 0)))),
      infrastructureLevel: Math.round(Math.min(100, Math.max(0, baseInfra + jitter(rng, -15, 15)))),
      isCapitalRegion: i === capitalIdx,
      disputed: isDisputedTerritory,
      contestedByIds: isDisputedTerritory ? contestedByIds : [],
      occupyingOrganizationId,
    }
  })
}

// ---------------------------------------------------------------------------
// A handful of hand-seeded real-world alliances, represented as active
// defense-pact treaties so the world doesn't start with zero diplomacy.
// ---------------------------------------------------------------------------
const ALLIANCE_SEEDS: { id: string; type: Treaty['type']; memberIds: string[] }[] = [
  {
    id: 'TREATY-NATO',
    type: 'defense_pact',
    // All 32 members (Finland joined in 2023, Sweden in 2024).
    memberIds: ['USA', 'CAN', 'GBR', 'FRA', 'DEU', 'ITA', 'ESP', 'POL', 'NOR', 'NLD', 'TUR', 'BEL', 'DNK', 'ISL', 'LUX', 'PRT', 'GRC', 'CZE', 'HUN', 'SVK', 'SVN', 'EST', 'LVA', 'LTU', 'ROU', 'BGR', 'HRV', 'ALB', 'MNE', 'MKD', 'FIN', 'SWE'],
  },
]

// The seeded rivalries live in src/domain/geopolitics.ts (shared with the
// runtime simulation, which treats them as a natural equilibrium relations
// drift back toward -- see naturalEquilibrium/advanceDiplomacy) so the world
// isn't diplomatically inert on turn 0 and gives the AI-nation heuristics
// (see src/igpt/) something to react to even before the player acts.
const RIVALRY_SEEDS = HISTORICAL_RIVALRIES

function main() {
  const admin1Index = loadAdmin1Index()

  const entities: Record<string, WorldEntity> = {}
  const regions: Record<string, Region> = {}

  for (const identity of allIdentities) {
    const entity = buildEntity(identity)
    const entityRegions = buildRegionsForEntity(identity, entity, admin1Index)
    entity.territoryRegionIds = entityRegions.map((r) => r.id)
    for (const r of entityRegions) {
      Region.parse(r)
      regions[r.id] = r
    }
    WorldEntity.parse(entity)
    entities[entity.id] = entity
  }

  const organizations: Record<string, Organization> = {}
  for (const org of organizationSeeds as Record<string, unknown>[]) {
    const parsed = Organization.parse({ ...org, active: true, dissolvedTurn: null })
    organizations[parsed.id] = parsed
  }

  const treaties: Record<string, Treaty> = {}
  for (const seed of ALLIANCE_SEEDS) {
    const treaty = Treaty.parse({ ...seed, signedTurn: 0, active: true })
    treaties[treaty.id] = treaty
    for (const memberId of treaty.memberIds) {
      entities[memberId]?.allianceIds.push(treaty.id)
    }
  }

  for (const [aId, bId] of RIVALRY_SEEDS) {
    const a = entities[aId]
    const b = entities[bId]
    if (!a || !b) continue
    a.relations.push({ otherEntityId: bId, opinion: -60, status: 'hostile', treatyIds: [] })
    b.relations.push({ otherEntityId: aId, opinion: -60, status: 'hostile', treatyIds: [] })
  }

  // Maps admin-0 map-unit topojson feature ids to our entity ids, for the map
  // renderer. Most countries resolve by ISO numeric (ccn3); Kosovo, Northern
  // Cyprus, and Somaliland have no ISO code so the map falls back to the
  // admin-0 feature's name field instead.
  const byCcn3: Record<string, string> = {}
  for (const c of worldCountries) {
    if (c.independent && c.ccn3) byCcn3[c.ccn3] = c.cca3
  }
  byCcn3['732'] = 'ESH'
  byCcn3['275'] = 'PSE'
  byCcn3['158'] = 'TWN'
  const byName: Record<string, string> = { Kosovo: 'XKX', Somaliland: 'SOL', 'N. Cyprus': 'CYN' }
  const geoIndex = { byCcn3, byName }

  fs.mkdirSync(OUT_DIR, { recursive: true })
  fs.writeFileSync(path.join(OUT_DIR, 'entities.json'), JSON.stringify(entities))
  fs.writeFileSync(path.join(OUT_DIR, 'regions.json'), JSON.stringify(regions))
  fs.writeFileSync(path.join(OUT_DIR, 'organizations.json'), JSON.stringify(organizations))
  fs.writeFileSync(path.join(OUT_DIR, 'treaties.json'), JSON.stringify(treaties))
  fs.writeFileSync(path.join(OUT_DIR, 'geoIndex.json'), JSON.stringify(geoIndex))
  fs.writeFileSync(path.join(OUT_DIR, 'startingDataSources.json'), JSON.stringify(startingDataSources(Object.keys(entities))))

  console.log(`Generated ${Object.keys(entities).length} entities (${sovereign.length} sovereign + ${disputed.length} disputed)`)
  console.log(`Generated ${Object.keys(regions).length} regions`)
  console.log(`Generated ${Object.keys(organizations).length} organizations`)
  console.log(`Generated ${Object.keys(treaties).length} treaties`)
}

main()
