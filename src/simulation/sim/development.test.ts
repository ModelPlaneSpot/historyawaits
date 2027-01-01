import { describe, expect, it } from 'vitest'
import { advanceTurns } from '../engine/turnEngine'
import { PROJECTS, applyStartProject, projectNeeds } from '../modules/projects'
import { advanceConstruction, chooseWork, developmentNeeds, economicProfile, foreignFactories, nationalIndustries, nationalResources, startWork } from './development'
import { edit, game, seeded } from './testkit'

describe('national development', () => {
  const s = game('DEU')
  it('industries differ by country and follow the economy', () => {
    const top = (id: string) => nationalIndustries(s, id).slice(0, 4).map((x) => x.id)
    expect(nationalIndustries(s, 'DEU')).toHaveLength(15)
    expect(top('SAU')).toContain('energy')
    expect(nationalIndustries(s, 'KOR').find((x) => x.id === 'shipbuilding')!.rank).toBeLessThanOrEqual(3)
    expect(nationalIndustries(s, 'TWN').find((x) => x.id === 'semiconductors')!.rank).toBeLessThanOrEqual(3)
    expect(nationalIndustries(s, 'USA').find((x) => x.id === 'aerospace')!.rank).toBe(1)
    expect(economicProfile(s, 'DEU')).toBe('advanced')
    expect(economicProfile(s, 'SAU')).toBe('resources')
  })
  it('resources include gold and fresh water', () => {
    const r = nationalResources(s, 'AUS')
    expect(r.find((x) => x.id === 'gold')!.usd).toBeGreaterThan(1e10)
    expect(r.find((x) => x.id === 'water')!.note).toMatch(/renewable water/)
    expect(nationalResources(s, 'CHL').find((x) => x.id === 'copper')!.worldPct).toBeGreaterThan(10)
  })
  it('every megaproject has workers, materials, upkeep and (some) a cost to nature', () => {
    const n = projectNeeds(PROJECTS.artificial_island, 1)
    expect(n.workers).toBeGreaterThan(5000)
    expect(n.steelT).toBeGreaterThan(1e5)
    expect(n.upkeepUsd).toBeGreaterThan(0)
    expect(n.nature).toMatch(/reefs/)
    expect(projectNeeds(PROJECTS.metro, 30).co2Mt).toBeLessThan(0)
  })
  it('a rich and a poor country want different things', () => {
    const rich = developmentNeeds(s, s.entities.DEU).map((x) => x.type)
    const poor = developmentNeeds(s, s.entities.ETH).map((x) => x.type)
    expect(rich).not.toContain('industrial_zone')
    expect(poor.some((t) => ['highway', 'infrastructure', 'industrial_zone', 'power_plant'].includes(t))).toBe(true)
    expect(poor).not.toContain('high_speed_rail')
  })
  it('the AI only picks what it can afford', () => {
    const c = chooseWork(s, s.entities.FRA, seeded(3))!
    expect(c).toBeTruthy()
    expect(PROJECTS[c.type].costUsd * c.qty).toBeLessThanOrEqual(s.entities.FRA.economy.treasuryUsd)
    const broke = edit(s, (d) => { d.entities.FRA.economy.treasuryUsd = 1e7 })
    expect(chooseWork(broke, broke.entities.FRA, seeded(3))).toBeNull()
  })
  it('a foreign partner pays its part and records the venture', () => {
    const d = edit(s, (x) => {
      const e = x.entities.KEN
      const p = startWork(x, e, { type: 'port', qty: 1, score: 1, why: 'test', partnerId: 'CHN', partnerUsd: 1.3e9 }, x.turn, null)
      expect(p.partnerId).toBe('CHN')
    })
    expect(d.entities.KEN.economy.treasuryUsd).toBeCloseTo(s.entities.KEN.economy.treasuryUsd - 0.7e9, -6)
    expect(d.entities.CHN.economy.treasuryUsd).toBeCloseTo(s.entities.CHN.economy.treasuryUsd - 1.3e9, -6)
    expect(d.sim!.ventures![0]).toMatchObject({ investorId: 'CHN', hostId: 'KEN', kind: 'development_loan' })
  })
  it('builders short and an empty treasury make work late', () => {
    const d = edit(s, (x) => {
      const e = x.entities.DEU
      applyStartProject(e, 'new_city', 1, x.turn)
      e.economy.treasuryUsd = -1e9
      const before = e.projects!.at(-1)!.completeTurn
      for (let i = 0; i < 4; i++) advanceConstruction(x, e, x.turn + i * 10, false)
      expect(e.projects!.at(-1)!.completeTurn).toBeGreaterThan(before + 30)
      expect(e.projects!.at(-1)!.delayReason).toMatch(/treasury/)
    })
    expect(d.entities.DEU.projects!.at(-1)!.delayMonths).toBeGreaterThanOrEqual(4)
  })
  it('foreign companies build factories where it pays, at no cost to the host', () => {
    const d = edit(s, (x) => { for (let i = 0; i < 30; i++) foreignFactories(x, x.turn + i, seeded(i + 1)) })
    const v = d.sim!.ventures ?? []
    expect(v.length).toBeGreaterThan(3)
    for (const x of v) {
      expect(x.kind).toBe('foreign_factory')
      expect(d.entities[x.hostId].economy.gdpPerCapitaUsd).toBeLessThan(d.entities[x.investorId].economy.gdpPerCapitaUsd)
    }
  })
  it('over three years the world really builds, by need', () => {
    const later = advanceTurns(s, 365, seeded(5))
    const all = Object.values(later.entities).flatMap((e) => (e.projects ?? []).map((p) => ({ e, p })))
    const kinds = new Set(all.map((x) => x.p.type))
    expect(kinds.size).toBeGreaterThan(8)
    expect(later.sim!.ventures?.length ?? 0).toBeGreaterThan(5)
  }, 240000)
})
