import { describe, expect, it } from 'vitest'
import { advanceTurns } from '../engine/turnEngine'
import { direct, edit, game, me, nat, say, seeded } from './testkit'
import { becomeCountry, movementsIn, regionalGovernment } from './regions'

const start = game('ESP')
const cat = (s: typeof start) => s.sim!.movements!.find((m) => m.name === 'Catalonia')!

describe('regions and separatism', () => {
  it('starts with the real movements, tied to real regions', () => {
    const all = start.sim!.movements!
    expect(all.length).toBeGreaterThan(38)
    expect(movementsIn(start, 'ESP').map((m) => m.name).sort()).toEqual(['Basque Country', 'Catalonia'])
    for (const m of all) for (const r of m.regionIds) expect(start.regions[r].controllerId).toBe(m.countryId)
  })
  it('gives every region of a democracy a government of its own', () => {
    const g = me(start).territoryRegionIds.map((r) => regionalGovernment(start, start.regions[r])!)
    expect(g.every(Boolean)).toBe(true)
    expect(new Set(g.map((x) => x.party)).size).toBeGreaterThan(1)
  })
  it('makes a new country after a yes vote, without inventing people or money', async () => {
    const r = await say('hold a referendum in Catalonia', start)
    expect(cat(r.r.state).referendumTurn).toBe(start.turn + 60)
    const s = structuredClone(start)
    const id = becomeCountry(s, s.entities.ESP, cat(s), s.turn, 55)!
    expect(s.entities[id].name).toBe('Catalonia')
    expect(s.entities[id].territoryRegionIds).toHaveLength(4)
    for (const k of ['population', 'economy'] as const) {
      const v = (x: typeof start, e: string) => (k === 'population' ? x.entities[e].population.total : x.entities[e].economy.gdpUsd)
      expect(v(s, id) + v(s, 'ESP')).toBeCloseTo(v(start, 'ESP'), -3)
    }
    const later = advanceTurns(s, 60, seeded())
    expect(later.entities[id].economy.gdpUsd).toBeGreaterThan(s.entities[id].economy.gdpUsd * 0.9)
    expect(later.entities.ESP.economy.gdpUsd).toBeGreaterThan(s.entities.ESP.economy.gdpUsd * 0.93)
  })
  it('counts the referendum on its day', () => {
    const s = edit(start, (d) => { const m = cat(d); m.support = 90; nat(d).bonuses[`mv${m.id}`] = 95; m.referendumTurn = d.turn + 10 })
    const a = advanceTurns(s, 12, seeded())
    expect(cat(a).status).toBe('independent')
    expect(Object.values(a.entities).some((e) => e.name === 'Catalonia')).toBe(true)
  })
  it('answers self-rule, money and force differently', async () => {
    const s = direct(start)
    const auto = (await say('grant autonomy to Catalonia', s)).r.state
    const crack = (await say('crack down on separatists in Catalonia', s)).r.state
    const bcn = Object.values(s.regions).find((r) => r.name === 'Barcelona')!.id
    const angry = edit(s, (d) => { d.regions[bcn].unrest = 50 })
    const inv = (await say('invest $1 billion in Barcelona', angry)).r.state
    const [a, c, b] = [auto, crack, s].map((x) => advanceTurns(x, 122, seeded()))
    expect(cat(a).support).toBeLessThan(cat(b).support)
    expect(cat(c).support).toBeGreaterThan(cat(a).support)
    expect(inv.regions[bcn].unrest).toBeLessThan(50)
    expect((await say('hold a referendum in Atlantis', s)).r.ok).toBe(false)
  })
})
