import { describe, expect, it } from 'vitest'
import { advanceTurns } from '../engine/turnEngine'
import { advanceProjects } from '../modules/projects'
import { CITIES, CITY_BY_ID, SIMULATED, advanceCities, cityPop, citiesIn, demographicsOf, findCities, kmBetween, migrationFlows, migrationMix, startCityProject } from './cities'
import { edit, game, seeded } from './testkit'

describe('the world city database', () => {
  it('has real cities with places, capitals and ports for every country', () => {
    expect(CITIES.length).toBeGreaterThan(2000)
    expect(new Set(CITIES.map((c) => c.countryId)).size).toBeGreaterThan(190)
    const tokyo = CITIES.find((c) => c.name === 'Tokyo')!
    expect(tokyo.capital).toBe(true)
    expect(tokyo.lat).toBeCloseTo(35.7, 0)
    expect(CITIES.find((c) => c.name === 'Alexandria')!.port).toBe(true)
    expect(CITIES.find((c) => c.name === 'Madrid' && c.countryId === 'ESP')!.port).toBe(false)
    expect(SIMULATED.size).toBeGreaterThan(500)
  })
  it('finds the right city in an order, the player\'s own first', () => {
    const s = game('ESP')
    expect(findCities(s, 'build a metro in Madrid', 'ESP')[0].id).toBe('ESP-madrid')
    expect(findCities(s, 'a port in Seville', 'ESP')[0].name).toBe('Sevilla')
    const [a, b] = findCities(s, 'a railway from Madrid to Barcelona', 'ESP')
    expect(kmBetween(a, b)).toBeGreaterThan(550)
    expect(kmBetween(a, b)).toBeLessThan(700)
  })
})

describe('cities over time', () => {
  const s = game('NGA')
  const later = advanceTurns(s, 365, seeded(4))
  it('simulated cities grow with their country and the move to towns', () => {
    const lagos = later.sim!.cities!['NGA-lagos']
    expect(lagos).toBeTruthy()
    expect(lagos.pop).toBeGreaterThan(lagos.pop0 * 1.05)
    expect(later.sim!.urban!.NGA.u).toBeGreaterThan(later.sim!.urban!.NGA.u0)
    expect(lagos.hist.length).toBeGreaterThanOrEqual(3)
    expect(lagos.gdp).toBeGreaterThan(0)
    // The big city is richer per head than the country.
    expect(lagos.income).toBeGreaterThan(later.entities.NGA.economy.gdpPerCapitaUsd)
  }, 240000)
  it('an old rich country grows its towns far less', () => {
    const j = later.sim!.cities!['JPN-tokyo']
    expect(Math.abs(j.pop / j.pop0 - 1)).toBeLessThan(0.05)
  })
  it('the other cities follow their country', () => {
    const c = CITIES.find((x) => x.countryId === 'NGA' && !SIMULATED.has(x.id))!
    expect(cityPop(later, c)).toBeGreaterThan(c.pop0)
  })
  it('demographics and migration in figures', () => {
    const d = demographicsOf(later, 'DEU', 357000)!
    expect(d.elderly / d.total).toBeGreaterThan(0.18)
    expect(d.urbanPct).toBeGreaterThan(70)
    expect(d.density).toBeGreaterThan(200)
    expect(d.callUp).toBeGreaterThan(5e6)
    expect(migrationMix(later, 'DEU').find((x) => x.label === 'Skilled workers')!.people).toBeGreaterThan(0)
    expect(migrationFlows(later).length).toBeGreaterThan(5)
  })
})

describe('building in a city', () => {
  it('districts change the city, lines join two cities', () => {
    const d = edit(game('ESP'), (x) => {
      advanceCities(x, x.turn)
      const e = x.entities.ESP
      e.economy.treasuryUsd = 1e12
      const was = x.sim!.cities!['ESP-madrid'].shortage
      const p = startCityProject(x, e, 'residential_district', 3, x.turn, { cityId: 'ESP-madrid' })
      expect(typeof p).not.toBe('string')
      startCityProject(x, e, 'high_speed_rail', 604, x.turn, { cityId: 'ESP-madrid', toCityId: 'ESP-barcelona' })
      for (const p of e.projects ?? []) p.completeTurn = x.turn
      advanceProjects(x, e, x.turn)
      expect(x.sim!.cities!['ESP-madrid'].districts.residential_district).toBe(3)
      expect(x.sim!.cities!['ESP-madrid'].shortage).toBeLessThan(was)
    })
    expect(d.sim!.cityLinks).toHaveLength(1)
    expect(d.sim!.cityLinks![0]).toMatchObject({ a: 'ESP-madrid', b: 'ESP-barcelona', kind: 'high_speed_rail' })
  })
  it('conquered cities change hands with their land', () => {
    const s = game('RUS')
    const kharkiv = CITY_BY_ID.get('UKR-kharkiv')!
    const d = edit(s, (x) => { x.regions[kharkiv.regionId!].controllerId = 'RUS' })
    expect(citiesIn(d, 'RUS').some((c) => c.id === 'UKR-kharkiv')).toBe(true)
    expect(citiesIn(d, 'UKR').some((c) => c.id === 'UKR-kharkiv')).toBe(false)
  })
})
