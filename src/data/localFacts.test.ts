import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import type { CountryFacts, RegionFacts } from './localFacts'
import entitiesData from '@/data/generated/entities.json'
import regionsData from '@/data/generated/regions.json'

const dir = path.resolve(__dirname, '../../public/data')
const regionFacts = JSON.parse(fs.readFileSync(path.join(dir, 'region-facts.json'), 'utf8')) as Record<string, RegionFacts>
const countryFacts = JSON.parse(fs.readFileSync(path.join(dir, 'country-facts.json'), 'utf8')) as Record<string, CountryFacts>
const regions = regionsData as Record<string, { name: string; countryId: string }>
const entities = entitiesData as Record<string, { name: string }>

function regionNamed(countryId: string, name: string): RegionFacts {
  const id = Object.keys(regions).find((k) => regions[k].countryId === countryId && regions[k].name === name)
  if (!id) throw new Error(`no region ${name} in ${countryId}`)
  return regionFacts[id]
}

describe('generated local facts (scripts/build-local-facts.ts)', () => {
  it('has national facts for every country in the game', () => {
    for (const id of Object.keys(entities)) {
      expect(countryFacts[id], id).toBeDefined()
      expect(countryFacts[id].terrain, `${id} terrain`).toBeTruthy()
    }
  })

  it('only references real game regions and countries', () => {
    for (const [id, f] of Object.entries(regionFacts)) {
      expect(regions[id], id).toBeDefined()
      for (const b of f.bases) if (b.operatorId) expect(entities[b.operatorId], `${id} operator ${b.operatorId}`).toBeDefined()
    }
  })

  it('places big cities in their own region, not a neighbor', () => {
    expect(regionNamed('DEU', 'Hamburg').cities[0].name).toBe('Hamburg')
    expect(regionNamed('JPN', 'Tokyo').cities[0].name).toBe('Tokyo')
    expect(regionNamed('UKR', 'Kiev City').cities[0].name).toBe('Kyiv')
    expect(regionNamed('IND', 'Maharashtra').cities[0].name).toBe('Mumbai')
    expect(regionNamed('CHN', 'Sichuan').cities.map((c) => c.name)).toContain('Chengdu')
  })

  it('uses the game borders for contested places', () => {
    expect(regionNamed('RUS', 'Sevastopol').cities.map((c) => c.name)).toContain('Sevastopol')
    expect(regionNamed('GAZ', 'Gaza City').cities.map((c) => c.name)).toContain('Gaza')
    expect(regionNamed('GAZ', 'Khan Yunis').cities.map((c) => c.name)).toContain('Khān Yūnis')
  })

  it('flags foreign-operated bases', () => {
    const okinawa = regionNamed('JPN', 'Okinawa')
    expect(okinawa.bases.find((b) => b.name === 'Kadena Air Base')?.operatorId).toBe('USA')
    expect(countryFacts.JPN.foreignBases.find((b) => b.operatorId === 'USA')?.count).toBeGreaterThan(5)
    expect(countryFacts.DJI.foreignForces.map((f) => f.fromId)).toEqual(expect.arrayContaining(['FRA', 'CHN', 'JPN']))
  })
})
