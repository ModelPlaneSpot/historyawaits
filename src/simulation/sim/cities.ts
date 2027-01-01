import data from '@/data/generated/cities.json'
import type { CityLink, CitySim, NationSim, Project, ProjectType, UrbanState, WorldEntity, WorldState } from '@/domain/schemas'
import { isAlive } from '@/igpt/context'
import { pushNews } from '../modules/news'
import { PROJECTS, applyStartProject, onProjectComplete, projectLabel, projectProblem } from '../modules/projects'
import { TICKS_PER_YEAR, turnToDate } from '../gameDate'
import { clamp, nextSimId, round } from './ids'
import { transportIndex } from './infra'
import { industrialOutputUsd } from './rankings'
import { medianAge, popBetween } from './society'

/**
 * Cities and towns (the population 2.0 update). The world's real cities
 * (GeoNames, data/generated/cities.json) are the map's places; the larger
 * ones are simulated month by month:
 *
 * - People: each city grows with its country, plus its share of the move
 *   from the countryside (urbanisation follows income), plus a pull
 *   towards cities with jobs, pay, homes and transport. War empties them.
 * - Output: a share of the national economy by its people, more per head
 *   in bigger cities, capitals, and with good schools and infrastructure.
 * - Homes: building follows national housing; growth faster than building
 *   makes a shortage, rents rise and people sleep rough.
 * - Districts, metro lines and links to other cities are real projects,
 *   built in a named city, which change that city when finished.
 *
 * Smaller places are not simulated: they grow with their country's towns.
 */

// -------------------------------------------------------------- the data
export interface CityInfo { id: string; name: string; countryId: string; regionId: string | null; lat: number; lon: number; pop0: number; capital: boolean; port: boolean }
type Row = [string, string, string, string | null, number, number, number, number]
const RAW = data as unknown as { cities: Row[]; urban: Record<string, number> }
export const CITIES: CityInfo[] = RAW.cities.map(([id, name, countryId, regionId, lat, lon, pop0, f]) => ({ id, name, countryId, regionId, lat, lon, pop0, capital: (f & 1) > 0, port: (f & 2) > 0 }))
export const CITY_BY_ID = new Map(CITIES.map((c) => [c.id, c]))
const BY_COUNTRY = new Map<string, CityInfo[]>()
for (const c of CITIES) BY_COUNTRY.set(c.countryId, [...(BY_COUNTRY.get(c.countryId) ?? []), c])
/** Share of people in towns, % (World Factbook), by country. */
export const URBAN_PCT = RAW.urban

/** Simulated in detail: the capital, the five largest, and every city of
 *  750,000 (at most twelve a country). */
export const SIMULATED = new Set<string>()
for (const l of BY_COUNTRY.values()) l.filter((c, i) => c.capital || i < 5 || c.pop0 >= 7.5e5).slice(0, 12).forEach((c) => SIMULATED.add(c.id))

/** The cities in a country's land now (conquest moves them). */
export function citiesIn(state: WorldState, countryId: string): CityInfo[] {
  const own = (c: CityInfo) => (c.regionId ? state.regions[c.regionId]?.controllerId : c.countryId) === countryId
  const home = (BY_COUNTRY.get(countryId) ?? []).filter(own)
  const taken = state.entities[countryId]?.territoryRegionIds.some((r) => state.regions[r]?.countryId !== countryId)
  return taken ? [...home, ...CITIES.filter((c) => c.countryId !== countryId && own(c))] : home
}
export const controllerOf = (state: WorldState, c: CityInfo): string => (c.regionId ? state.regions[c.regionId]?.controllerId : null) ?? c.countryId

/** People in a city now: its own figure if simulated, else the base grown
 *  with its country's towns. */
export function cityPop(state: WorldState, c: CityInfo): number {
  const s = state.sim?.cities?.[c.id]
  if (s) return s.pop
  const u = state.sim?.urban?.[c.countryId]
  const e = state.entities[c.countryId]
  if (!u || !e) return c.pop0
  return Math.round(c.pop0 * ((e.population.total * u.u) / Math.max(1, u.pop0 * u.u0)))
}

/** English names of cities GeoNames spells in their own language. */
const ALIASES: Record<string, string> = { Seville: 'Sevilla', Cologne: 'Köln', Nuremberg: 'Nürnberg', Gothenburg: 'Göteborg', Antwerp: 'Antwerpen', Bruges: 'Brugge', Ghent: 'Gent', Saragossa: 'Zaragoza', Corunna: 'A Coruña', Hanover: 'Hannover', Kiev: 'Kyiv', Bombay: 'Mumbai', Calcutta: 'Kolkata', Madras: 'Chennai', Bangalore: 'Bengaluru', Peking: 'Beijing', Canton: 'Guangzhou', Saigon: 'Ho Chi Minh City', 'St Petersburg': 'Saint Petersburg', Lyons: 'Lyon', Marseilles: 'Marseille', Basle: 'Basel', Geneve: 'Geneva', Wien: 'Vienna' }
const words = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
/** The city named in a text, in a country's land first ("in Bengaluru",
 *  "from Madrid to Barcelona"). Longest names first. */
export function findCities(state: WorldState, text: string, countryId: string | null): CityInfo[] {
  let t = ` ${words(text)} `
  for (const [en, own] of Object.entries(ALIASES)) t = t.replace(new RegExp(`([^a-z])${words(en)}([^a-z])`, 'g'), `$1${words(own)}$2`)
  const hits: { c: CityInfo; at: number }[] = []
  const l = [...CITIES].sort((a, b) => b.name.length - a.name.length)
  for (const c of l) {
    const n = words(c.name)
    if (n.length < 3) continue
    const at = t.search(new RegExp(`[^a-z]${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^a-z]`))
    // Inside a longer name already found (York in New York): not another city. Same name elsewhere: a candidate.
    if (at < 0 || hits.some((h) => h.c.name !== c.name && h.at <= at && at < h.at + words(h.c.name).length + 1)) continue
    hits.push({ c, at })
  }
  // Within a country, the player's own cities win a tie of the same name.
  const mine = (c: CityInfo) => (countryId && controllerOf(state, c) === countryId ? 0 : 1)
  return hits.sort((a, b) => a.at - b.at || mine(a.c) - mine(b.c) || b.c.pop0 - a.c.pop0).map((h) => h.c).filter((c, i, all) => all.findIndex((x) => x.name === c.name) === i)
}

// -------------------------------------------------------------- setup
const MONTH = 1 / 12
const monthOf = (turn: number) => turnToDate(turn).getUTCMonth() + 1
const drift = (v: number, target: number, rate: number) => v + (target - v) * rate

function urbanOf(state: WorldState, e: WorldEntity): UrbanState {
  const all = (state.sim!.urban ??= {})
  let u = all[e.id]
  if (!u) {
    const pc = e.economy.gdpPerCapitaUsd
    const share = clamp((URBAN_PCT[e.id] ?? 15 + 17 * Math.log10(Math.max(500, pc) / 500)) / 100, 0.1, 1)
    // What is already true at the start is not news later.
    const s = state.sim!.nations[e.id]?.society
    const seen = (s && medianAge(s) >= 45 ? 1 : 0) | (e.population.growthRatePct > 2.6 ? 16 : 0) | (s && s.immigrants / Math.max(1, e.population.total) * 1000 > 12 ? 8 : 0)
    u = all[e.id] = { u: round(share, 4), u0: round(share, 4), pop0: e.population.total, lastPop: e.population.total, rural0: Math.round(e.population.total * (1 - share)), seen }
  }
  return u
}

function initCity(state: WorldState, c: CityInfo, e: WorldEntity, n: NationSim): CitySim {
  const s = n.society
  const pc = e.economy.gdpPerCapitaUsd
  const density = pc > 20000 ? 2800 : pc > 5000 ? 5000 : 7500
  const region = c.regionId ? state.regions[c.regionId] : null
  const big = c.pop0 >= 1e6
  const city: CitySim = {
    pop: c.pop0, pop0: c.pop0, area: Math.round(c.pop0 / density), gdp: 0, income: pc, unemp: e.economy.unemploymentRatePct,
    shortage: round((s?.housingShortagePct ?? 5) * (big ? 1.3 : 1), 2), rent: round((s?.housePriceIndex ?? 1) * (big ? 1.15 : 1), 3), homeless: 0,
    infra: round(clamp((region?.infrastructureLevel ?? 50) + (c.capital ? 8 : 0) + (big ? 5 : 0), 5, 98), 1),
    edu: round(clamp((s?.educationQuality ?? 50) + (big ? 5 : 0) + (c.capital ? 4 : 0), 5, 98), 1),
    health: round(clamp((s?.healthAccess ?? 50) + (big ? 6 : 0), 5, 98), 1),
    transport: 0, industry: 0, districts: {}, growth: e.population.growthRatePct, hist: [], seen: 0, newsTurn: -9999,
  }
  city.seen = [1e6, 5e6, 10e6, 20e6].reduce((b, v, i) => (c.pop0 >= v ? b | (1 << i) : b), 0)
  return city
}

// -------------------------------------------------------------- monthly
/** The month's change in every simulated city, urbanisation and the
 *  population events that come of it. */
export function advanceCities(state: WorldState, turn: number): void {
  const sim = state.sim!
  const cities = (sim.cities ??= {})
  const contested = new Set(Object.values(state.wars).filter((w) => w.active).flatMap((w) => w.contestedRegionIds))
  const yearly = monthOf(turn) === 1
  for (const e of Object.values(state.entities)) {
    const n = sim.nations[e.id]
    if (!isAlive(e) || !n || e.population.total <= 0) continue
    const u = urbanOf(state, e)
    const P = e.population.total
    const natRatio = P / Math.max(1, u.lastPop)
    u.lastPop = P
    // Towns grow with income, and by themselves while a country is rural.
    const pcRatio = n.finance ? n.finance.realGdpUsd / Math.max(1, P) / Math.max(1, n.bonuses.pcReal0 ?? n.finance.realGdpUsd / Math.max(1, P)) : 1
    const years = (turn - 0) / TICKS_PER_YEAR
    const trend = u.u0 < 0.5 ? 0.0045 : u.u0 < 0.8 ? 0.0025 : 0.0008
    const target = clamp(u.u0 + Math.log(Math.max(0.3, pcRatio)) * 0.09 + years * trend, 0.05, 0.99)
    const before = u.u
    u.u = round(clamp(drift(u.u, target, 0.6 * MONTH), 0.05, 0.99), 5)
    const uRatio = u.u / Math.max(0.01, before)
    // Cities are more productive than the countryside: it shows in growth.
    n.bonuses.urbanGrowth = round(clamp((u.u - u.u0) * 4, -0.5, 0.6), 3)

    // The larger cities, and any other where something is being built.
    const building = new Set((e.projects ?? []).filter((p) => p.status === 'in_progress').flatMap((p) => [p.cityId, p.toCityId]))
    const mine = citiesIn(state, e.id).filter((c) => SIMULATED.has(c.id) || cities[c.id] || building.has(c.id))
    if (!mine.length) continue
    for (const c of mine) cities[c.id] ??= initCity(state, c, e, n)
    const s = n.society
    const natIncome = e.economy.gdpPerCapitaUsd
    const lure = mine.map((c) => {
      const x = cities[c.id]
      return Math.pow(Math.max(0.2, x.income / Math.max(1, natIncome)), 0.3) * (1 - x.unemp / 100) * Math.pow(1 - x.shortage / 100, 2) * (1 + x.transport / 300) * (c.capital ? 1.12 : 1) * (c.regionId && contested.has(c.regionId) ? 0.3 : 1)
    })
    const meanLure = lure.reduce((a, b) => a + b, 0) / lure.length
    const urbanPremium = 1 / (u.u + 0.45 * (1 - u.u))
    const prod = mine.map((c) => {
      const x = cities[c.id]
      const d = x.districts
      const econ = (d.financial_district ?? 0) * 2 + (d.tech_park ?? 0) * 1.5 + (d.commercial_district ?? 0) + (d.industrial_district ?? 0) + (d.logistics_district ?? 0) + (d.tourism_district ?? 0)
      return (1 + 0.12 * Math.log10(Math.max(1e4, x.pop) / 1e5)) * (c.capital ? 1.2 : 1) * (1 + 0.02 * econ) * (0.7 + x.infra / 200 + x.edu / 400)
    })
    const popSum = mine.reduce((a, c) => a + cities[c.id].pop, 0)
    const meanProd = mine.reduce((a, c, i) => a + prod[i] * cities[c.id].pop, 0) / Math.max(1, popSum)
    const transportNat = clamp(Math.log10(Math.max(10, n.infra ? transportIndex(n.infra) : 10) / Math.max(0.1, P / 1e6)) * 22 + 20, 5, 95)
    const industryNat = clamp((industrialOutputUsd(n, state) / Math.max(1, e.economy.gdpUsd)) * 130, 5, 85)
    // What money buys a city: roads, pipes, power, transport.
    const wealth = clamp(22 + 20 * Math.log10(Math.max(300, natIncome) / 1000), 5, 92)
    mine.forEach((c, i) => {
      const x = cities[c.id]
      const was = x.pop
      const war = c.regionId && contested.has(c.regionId)
      const pull = 1 + 0.012 * (lure[i] / Math.max(0.01, meanLure) - 1) * MONTH
      x.pop = Math.max(1000, Math.round(x.pop * natRatio * Math.pow(uRatio, 1.1) * pull * (war ? 0.985 : 1)))
      const g = x.pop / Math.max(1, was)
      // A year's pace, smoothed: one month's jump (refugees arriving) is not a boom.
      x.growth = round(drift(x.growth, clamp((g ** 12 - 1) * 100, -30, 30), 0.12), 2)
      x.area = round(x.area * g ** 0.8, 1)
      x.gdp = Math.round(e.economy.gdpUsd * (x.pop / P) * urbanPremium * (prod[i] / Math.max(0.01, meanProd)) * (war ? 0.7 : 1))
      x.income = Math.round(x.gdp / Math.max(1, x.pop))
      const d = x.districts
      const jobs = Object.entries(d).reduce((a, [t, q]) => a + (PROJECTS[t as ProjectType]?.jobs ?? 0) * q, 0)
      x.unemp = round(clamp(e.economy.unemploymentRatePct * (1.08 - 0.25 * (lure[i] / Math.max(0.01, meanLure) - 1)) - (jobs / Math.max(1, x.pop * 0.5)) * 100 * 0.6, 0.5, 60), 2)
      // Homes: building keeps pace with the nation's, districts add more.
      const natShort = s?.housingShortagePct ?? 5
      const building = Math.max(0, natRatio - 1) + (Math.max(0, (x.rent - 1)) * 0.01 + 0.001) * MONTH
      x.shortage = round(clamp(drift(x.shortage + (g - 1 - building) * 100, natShort * (c.pop0 >= 1e6 ? 1.3 : 1), 0.03), 0, 60), 2)
      x.rent = round(clamp(drift(x.rent, (s?.housePriceIndex ?? 1) * (1 + (x.shortage - natShort) * 0.025) * (x.pop >= 1e6 ? 1.15 : 1), 0.1), 0.3, 4), 3)
      x.homeless = Math.round(x.pop * (x.shortage / 100) * clamp((s?.povertyPct ?? 15) / 100, 0.02, 0.6) * 0.12)
      const metro = d.metro ?? 0
      const links = (sim.cityLinks ?? []).filter((l) => l.a === c.id || l.b === c.id).length
      const region = c.regionId ? state.regions[c.regionId] : null
      x.infra = round(clamp(drift(x.infra, (region?.infrastructureLevel ?? wealth) * 0.35 + wealth * 0.65 + (c.capital ? 6 : 0) + Math.min(15, metro * 0.08) + links * 2 + (d.regional_programme ?? 0) * 5, 0.03), 2, 99), 2)
      x.edu = round(clamp(drift(x.edu, (s?.educationQuality ?? 50) + (x.pop >= 1e6 ? 5 : 0) + (c.capital ? 4 : 0) + (d.university_district ?? 0) * 4, 0.04), 2, 99), 2)
      x.health = round(clamp(drift(x.health, (s?.healthAccess ?? 50) + (x.pop >= 1e6 ? 6 : 0) - (war ? 25 : 0), 0.05), 2, 99), 2)
      x.transport = round(clamp(drift(x.transport || (transportNat + wealth) / 2, (transportNat + wealth) / 2 + Math.min(25, metro * 0.15) + links * 4 + (d.logistics_district ?? 0) * 2 - Math.max(0, x.growth - 3) * 2, 0.05), 2, 99), 2)
      x.industry = round(clamp(drift(x.industry || industryNat, industryNat + (c.port ? 5 : 0) + (d.industrial_district ?? 0) * 5 + (d.tech_park ?? 0) * 3, 0.05), 2, 99), 2)
      if (yearly || !x.hist.length) {
        x.hist.push([turn, Math.round(x.pop / 1000), Math.round(x.gdp / 1e6)])
        if (x.hist.length > 110) x.hist.splice(1, 1)
      }
      cityEvents(state, e, c, x, turn)
    })
    if (yearly) nationEvents(state, e, n, u, turn)
  }
}

// -------------------------------------------------------------- events
const big = (e: WorldEntity) => e.isPlayerControlled || e.population.total > 25e6
const MILESTONES = [1e6, 5e6, 10e6, 20e6]
function cityEvents(state: WorldState, e: WorldEntity, c: CityInfo, x: CitySim, turn: number): void {
  const name = c.name
  const quiet = turn - x.newsTurn < 3 * TICKS_PER_YEAR
  MILESTONES.forEach((v, i) => {
    if (x.pop < v || x.seen & (1 << i)) return
    x.seen |= 1 << i
    x.newsTurn = turn
    if (big(e) || v >= 5e6) pushNews(state, turn, i === 0 ? `${name} Becomes a City of a Million` : `${name} Passes ${v / 1e6} Million People`, `${name}, in ${e.name}, has grown to ${(x.pop / 1e6).toFixed(1)} million people${x.growth > 0 ? `, and is growing ${x.growth.toFixed(1)}% a year` : ''}. ${i === 0 ? 'A new metropolis takes its place on the map.' : 'It is now one of the great cities of the world.'}`, [e.id], { category: 'economy', importance: v >= 10e6 ? 'major' : 'minor' })
  })
  if (quiet) return
  if (x.growth >= 4 && x.pop > 5e5) {
    x.newsTurn = turn
    if (big(e)) pushNews(state, turn, `${name} Is Growing Fast`, `${name} adds ${x.growth.toFixed(1)}% to its people a year. ${x.shortage > 10 ? `Building cannot keep up: ${x.shortage.toFixed(0)}% of households lack a home of their own.` : 'New districts spread over the countryside around it.'}`, [e.id], { category: 'economy', importance: 'minor' })
  } else if (x.shortage >= 18 && x.pop > 3e5) {
    x.newsTurn = turn
    if (big(e)) pushNews(state, turn, `Housing Shortage in ${name}`, `${x.shortage.toFixed(0)}% of households in ${name} have no home of their own, rents are ${Math.round((x.rent - 1) * 100)}% above the start, and about ${x.homeless.toLocaleString()} people sleep rough.`, [e.id], { category: 'economy', importance: 'minor' })
  } else if (x.hist.length >= 3) {
    const [t0, p0, g0] = x.hist[x.hist.length - 3]
    const fall = 1 - x.income / Math.max(1, (g0 * 1e6) / Math.max(1, p0 * 1000))
    if (fall > 0.12 && turn - t0 > TICKS_PER_YEAR && big(e)) {
      x.newsTurn = turn
      pushNews(state, turn, `Hard Times in ${name}`, `Income per person in ${name} has fallen ${Math.round(fall * 100)}% in two years, and ${x.unemp.toFixed(0)}% are out of work.`, [e.id], { category: 'economy', importance: 'minor' })
    }
  }
}

function nationEvents(state: WorldState, e: WorldEntity, n: NationSim, u: UrbanState, turn: number): void {
  const s = n.society
  if (!s || !big(e)) return
  const once = (bit: number, headline: string, body: string, category: 'economy' | 'politics' = 'economy') => {
    if (u.seen & (1 << bit)) return
    u.seen |= 1 << bit
    pushNews(state, turn, headline, body, [e.id], { category, importance: 'medium' })
  }
  const age = medianAge(s)
  const total = e.population.total
  const rural = total * (1 - u.u)
  if (age >= 45) once(0, `${e.name} Is One of the World's Oldest Nations`, `Half of its people are now over ${age.toFixed(0)}. There are ${(popBetween(s, 15, 65) / Math.max(1, popBetween(s, 65, 200))).toFixed(1)} people of working age for each one over 65.`)
  if (e.economy.unemploymentRatePct < 3.5 && (n.bonuses.forceGrowth ?? 0) < 0) once(1, `Labour Shortage in ${e.name}`, `Only ${e.economy.unemploymentRatePct.toFixed(1)}% are out of work and the workforce is shrinking. Employers cannot fill jobs.`, 'economy')
  if (rural < u.rural0 * 0.9 && u.u < 0.9) once(2, `The Countryside of ${e.name} Empties`, `${Math.round((1 - rural / u.rural0) * 100)}% fewer people live in the countryside than at the start, as the young leave for the cities.`)
  if (s.immigrants / Math.max(1, total) * 1000 > 12) once(3, `Record Immigration to ${e.name}`, `About ${Math.round(s.immigrants).toLocaleString()} people arrive a year, ${(s.immigrants / total * 1000).toFixed(0)} for every thousand living there.`)
  if (e.population.growthRatePct > 2.6) once(4, `Population Boom in ${e.name}`, `The population grows ${e.population.growthRatePct.toFixed(1)}% a year: it doubles in about ${Math.round(70 / e.population.growthRatePct)} years. Schools and cities must keep up.`)
  if (u.u - u.u0 > 0.05) once(5, `${e.name} Urbanises`, `${Math.round(u.u * 100)}% of its people now live in towns and cities, up from ${Math.round(u.u0 * 100)}% at the start.`)
}

// -------------------------------------------------------------- building in a city
/** Where a project stands, for its news and lists: "in Lyon", "from X to Y". */
export function placeOf(p: Project): string | null {
  const a = p.cityId ? CITY_BY_ID.get(p.cityId)?.name : null
  const b = p.toCityId ? CITY_BY_ID.get(p.toCityId)?.name : null
  return a && b ? `from ${a} to ${b}` : a ? `in ${a}` : null
}
export const kmBetween = (a: CityInfo, b: CityInfo): number => Math.round(Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180))) * 111 * 1.2)
const LINES: ProjectType[] = ['railway', 'high_speed_rail', 'highway']
export const isLine = (t: ProjectType) => LINES.includes(t)
/** Types that stand in one city. */
export const IN_CITY: ProjectType[] = ['residential_district', 'commercial_district', 'industrial_district', 'financial_district', 'tech_park', 'university_district', 'logistics_district', 'tourism_district', 'government_district', 'metro', 'airport', 'port', 'hospital', 'university', 'research_center', 'data_center', 'new_city']

onProjectComplete.push((state, e, p) => {
  const sim = state.sim
  if (!sim) return
  if (p.cityId && p.toCityId && isLine(p.type)) {
    const l: CityLink = { id: nextSimId(state, 'LNK-'), a: p.cityId, b: p.toCityId, kind: p.type as CityLink['kind'], km: p.quantity, turn: state.turn }
    ;(sim.cityLinks ??= []).push(l)
    return
  }
  const x = p.cityId ? sim.cities?.[p.cityId] : null
  if (x) {
    x.districts[p.type] = (x.districts[p.type] ?? 0) + p.quantity
    if (p.type === 'residential_district') x.shortage = round(Math.max(0, x.shortage - ((60000 * p.quantity) / Math.max(1, x.pop)) * 100), 2)
  }
  const n = sim.nations[e.id]
  if (p.type === 'tourism_district' && n?.culture) n.culture.visitorsM = round(n.culture.visitorsM + 1.5 * p.quantity, 2)
  if (p.type === 'government_district') e.government.stability = clamp(e.government.stability + 0.5, 0, 100)
  if (p.type === 'residential_district' && n?.society) n.society.housingShortagePct = round(Math.max(0, n.society.housingShortagePct - ((60000 * p.quantity) / Math.max(1, e.population.total)) * 100 * 0.5), 3)
  if (p.type === 'regional_programme' && p.regionId) {
    const r = state.regions[p.regionId]
    if (r) {
      r.infrastructureLevel = clamp(r.infrastructureLevel + 10, 0, 100)
      // A fairer share of the country's output, taken evenly from the rest.
      const mates = e.territoryRegionIds.map((id) => state.regions[id]).filter((x) => x && x.countryId === r.countryId)
      const add = r.gdpShare * 0.15
      const others = mates.filter((x) => x.id !== r.id).reduce((a, x) => a + x.gdpShare, 0)
      for (const m of mates) if (m.id !== r.id && others > 0) m.gdpShare = round(m.gdpShare * (1 - add / others), 5)
      r.gdpShare = round(r.gdpShare + add, 5)
    }
  }
})

/** Orders a project in a city (or between two): checks, pays, records the place. */
export function startCityProject(state: WorldState, e: WorldEntity, type: ProjectType, qty: number, turn: number, at: { cityId?: string; toCityId?: string; regionId?: string }): Project | string {
  const def = PROJECTS[type]
  const problem = projectProblem(e, def, qty)
  if (problem) return problem
  const p = applyStartProject(e, type, qty, turn, null)
  if (at.cityId) p.cityId = at.cityId
  if (at.toCityId) p.toCityId = at.toCityId
  if (at.regionId) p.regionId = at.regionId
  p.note = placeOf(p) ?? (at.regionId ? `in ${state.regions[at.regionId]?.name ?? 'a region'}` : null)
  return p
}

// -------------------------------------------------------------- AI
/** Once a year, AI governments look after their cities and regions: homes
 *  where a city outgrows them, a metro where it chokes on traffic, money
 *  for the poorest region, and keeping graduates at home. */
export function aiCityPolicy(state: WorldState, turn: number, rng: () => number): void {
  if (monthOf(turn) !== 3) return
  const sim = state.sim!
  for (const e of Object.values(state.entities)) {
    const n = sim.nations[e.id]
    if (!isAlive(e) || e.isPlayerControlled || !n?.society || rng() > 0.5) continue
    const budget = Math.min(e.economy.treasuryUsd * 0.1, e.economy.gdpUsd * 0.004)
    if (budget < 1.5e9 || e.economy.debtToGdpPct > 120) continue
    const mine = citiesIn(state, e.id).filter((c) => sim.cities?.[c.id])
    const busy = (c: CityInfo, t: ProjectType) => (e.projects ?? []).some((p) => p.status === 'in_progress' && p.cityId === c.id && p.type === t)
    // Homes for the city short of them most.
    const short = mine.map((c) => ({ c, x: sim.cities![c.id] })).filter(({ c, x }) => x.shortage > 12 && x.pop > 3e5 && !busy(c, 'residential_district')).sort((a, b) => b.x.shortage * b.x.pop - a.x.shortage * a.x.pop)[0]
    if (short) {
      const qty = clamp(Math.floor(budget / PROJECTS.residential_district.costUsd), 1, 4)
      const p = startCityProject(state, e, 'residential_district', qty, turn, { cityId: short.c.id })
      if (typeof p !== 'string' && e.population.total > 2e7) pushNews(state, turn, `${e.name} Builds Homes in ${short.c.name}`, `${projectLabel(PROJECTS.residential_district, qty)[0].toUpperCase()}${projectLabel(PROJECTS.residential_district, qty).slice(1)}, for a city where ${short.x.shortage.toFixed(0)}% of households lack a home.`, [e.id], { category: 'economy', importance: 'minor' })
      continue
    }
    // A metro for a big city with poor transport.
    const jam = mine.map((c) => ({ c, x: sim.cities![c.id] })).filter(({ c, x }) => x.pop > 1.5e6 && x.transport < 55 && e.economy.gdpPerCapitaUsd > 5000 && !busy(c, 'metro')).sort((a, b) => b.x.pop - a.x.pop)[0]
    if (jam) {
      const km = clamp(Math.floor(Math.min(budget, 1.2e10) / PROJECTS.metro.costUsd / 5) * 5, 5, 60)
      const p = startCityProject(state, e, 'metro', km, turn, { cityId: jam.c.id })
      if (typeof p !== 'string' && e.population.total > 2e7) pushNews(state, turn, `${jam.c.name} Gets ${km} km of New Metro Line`, `The government of ${e.name} will spend $${(p.costUsd / 1e9).toFixed(1)}B to ease traffic in a city of ${(jam.x.pop / 1e6).toFixed(1)} million.`, [e.id], { category: 'economy', importance: 'minor' })
      continue
    }
    // The region falling behind, in a country with money to share.
    const regions = e.territoryRegionIds.map((id) => state.regions[id]).filter((r) => r && r.countryId === e.id && r.populationShare > 0.01)
    const poorest = regions.sort((a, b) => a.gdpShare / a.populationShare - b.gdpShare / b.populationShare)[0]
    if (poorest && poorest.gdpShare / poorest.populationShare < 0.75 && !(e.projects ?? []).some((p) => p.status === 'in_progress' && p.type === 'regional_programme')) {
      const p = startCityProject(state, e, 'regional_programme', 1, turn, { regionId: poorest.id })
      if (typeof p !== 'string' && e.population.total > 2e7) pushNews(state, turn, `${e.name} Launches a Plan for ${poorest.name}`, `Five years of roads, schools, clinics and business grants for a region whose people earn ${Math.round((poorest.gdpShare / poorest.populationShare) * 100)}% of the national average.`, [e.id], { category: 'economy', importance: 'minor' })
      continue
    }
    // Brain drain: educated people leaving faster than they arrive.
    const s = n.society
    if (s.emigrants > s.immigrants * 1.5 && s.educationQuality > 55 && (n.bonuses.retainTurn ?? -9999) < turn - 5 * TICKS_PER_YEAR) {
      n.bonuses.retainTurn = turn
      e.economy.treasuryUsd -= e.economy.gdpUsd * 0.001
      s.outBase = round(s.outBase * 0.9, 4)
      if (e.population.total > 1e7) pushNews(state, turn, `${e.name} Offers Incentives to Keep Its Graduates`, `Tax breaks, housing help and research grants for young professionals, as ${Math.round(s.emigrants).toLocaleString()} people a year leave the country.`, [e.id], { category: 'economy', importance: 'minor' })
    }
  }
}

// -------------------------------------------------------------- reports
export interface Demographics {
  total: number; birthRate: number; deathRate: number; tfr: number; lifeExp: number; medianAge: number
  youth: number; working: number; elderly: number; urban: number; rural: number; urbanPct: number; density: number | null
  callUp: number; immigrants: number; emigrants: number; refugeesHosted: number
}
/** A country's people in figures (the Population & Cities page). */
export function demographicsOf(state: WorldState, id: string, areaKm2: number | null): Demographics | null {
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  const s = n?.society
  if (!e || !n || !s) return null
  const sum = s.cohorts.reduce((a, b) => a + b, 0) || 1
  const k = e.population.total / sum
  const u = state.sim?.urban?.[id]?.u ?? (URBAN_PCT[id] ?? 50) / 100
  // Men 18-49 who could serve: about three in five are fit.
  const men1849 = ((popBetween(s, 15, 50) - popBetween(s, 15, 20) * 0.6) / 2) * k
  return {
    total: e.population.total, birthRate: n.demo.birthRate, deathRate: n.demo.deathRate, tfr: s.tfr, lifeExp: n.demo.lifeExpectancy, medianAge: medianAge(s),
    youth: popBetween(s, 0, 15) * k, working: popBetween(s, 15, 65) * k, elderly: popBetween(s, 65, 200) * k,
    urban: e.population.total * u, rural: e.population.total * (1 - u), urbanPct: u * 100, density: areaKm2 ? e.population.total / areaKm2 : null,
    callUp: Math.round(men1849 * 0.6), immigrants: s.immigrants, emigrants: s.emigrants, refugeesHosted: Object.values(s.refugees).reduce((a, b) => a + b, 0),
  }
}

/** The kinds of people on the move, estimated from the flows and the
 *  country's pull (the simulation moves them as one net flow). */
export function migrationMix(state: WorldState, id: string): { label: string; people: number }[] {
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  const s = n?.society
  if (!e || !s) return []
  const rich = e.economy.gdpPerCapitaUsd > 25000
  const inn = s.immigrants
  const refugees = Object.values(s.refugees).reduce((a, b) => a + b, 0) * 0.25
  const students = inn * (rich ? 0.18 : 0.06) * (0.5 + s.educationQuality / 100)
  const skilled = inn * (rich ? 0.22 : 0.1)
  const seasonal = inn * (rich && e.economy.unemploymentRatePct < 6 ? 0.12 : 0.05)
  const family = inn * 0.3
  const returning = s.emigrants * (e.economy.growthRatePct > 4 ? 0.15 : 0.06)
  const other = Math.max(0, inn - students - skilled - seasonal - family)
  return [
    { label: 'Skilled workers', people: skilled }, { label: 'Students', people: students }, { label: 'Family reunification', people: family },
    { label: 'Seasonal workers', people: seasonal }, { label: 'Other newcomers', people: other }, { label: 'Refugees (arriving a year)', people: refugees }, { label: 'Returning home', people: returning },
  ].map((x) => ({ ...x, people: Math.round(x.people) }))
}

/** Net flows of people between countries worth drawing: refugees by
 *  origin, and the largest economic corridors (from the biggest emigrant
 *  countries to the biggest magnets nearby or sharing a language region). */
export function migrationFlows(state: WorldState): { from: string; to: string; people: number; refugees: boolean }[] {
  const sim = state.sim
  if (!sim) return []
  const out: { from: string; to: string; people: number; refugees: boolean }[] = []
  for (const [id, n] of Object.entries(sim.nations)) for (const [from, v] of Object.entries(n.society?.refugees ?? {})) if (v > 50000) out.push({ from, to: id, people: v, refugees: true })
  const live = Object.values(state.entities).filter((e) => isAlive(e) && sim.nations[e.id]?.society)
  const senders = live.map((e) => ({ e, v: sim.nations[e.id].society!.emigrants })).sort((a, b) => b.v - a.v).slice(0, 14)
  const magnets = live.map((e) => ({ e, v: sim.nations[e.id].society!.immigrants })).sort((a, b) => b.v - a.v).slice(0, 12)
  for (const s of senders) {
    const near = magnets.filter((m) => m.e.id !== s.e.id).map((m) => {
      const [a, b] = [s.e.latlng, m.e.latlng]
      const km = Math.hypot(a[0] - b[0], a[1] - b[1]) * 111
      const kin = (s.e as { subregion?: string }).subregion === (m.e as { subregion?: string }).subregion ? 2 : (s.e as { region?: string }).region === (m.e as { region?: string }).region ? 1.4 : 1
      return { m, w: (m.v * kin) / (1 + km / 3000) }
    }).sort((x, y) => y.w - x.w)[0]
    if (near) out.push({ from: s.e.id, to: near.m.e.id, people: Math.round(s.v * 0.35), refugees: false })
  }
  return out.sort((a, b) => b.people - a.people).slice(0, 30)
}
