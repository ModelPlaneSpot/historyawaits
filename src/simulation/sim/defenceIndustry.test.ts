import { describe, expect, it } from 'vitest'
import { applyStartProject, advanceProjects } from '../modules/projects'
import { munitionsOutput } from '../modules/military'
import { fallbackParser } from '@/command/fallbackParser'
import { edit, game } from './testkit'
import { advanceDefenceIndustry, armsBuyer } from './defenceIndustry'

const built = (id: string, type: Parameters<typeof applyStartProject>[1], q: number) => (s: ReturnType<typeof game>) => edit(s, (d) => {
  const e = d.entities[id]
  e.economy.treasuryUsd += 1e12
  const p = applyStartProject(e, type, q, d.turn)
  advanceProjects(d, e, p.completeTurn)
})

describe('the defence industry', () => {
  it('plants are built like any project and then produce every month, at a cost', () => {
    const s = built('POL', 'armour_factory', 2)(game('POL'))
    expect(s.entities.POL.built?.armour_factory).toBe(2)
    const before = s.entities.POL.military.equipment.tanks
    const cash = s.entities.POL.economy.treasuryUsd
    const after = edit(s, (d) => { for (let m = 0; m < 6; m++) advanceDefenceIndustry(d, d.entities.POL, d.turn + m * 10) })
    const e = after.entities.POL
    expect(e.military.equipment.tanks).toBe(before + 60)
    expect(cash - e.economy.treasuryUsd).toBeCloseTo(60 * 5e6, -6)
    expect(after.sim!.nations.POL.industryMonth?.[0].made).toBe(10)
  })
  it('ammunition plants refill stocks faster', () => {
    const s = game('POL')
    const plain = munitionsOutput(s.entities.POL)
    const t = built('POL', 'ammunition_plant', 3)(s)
    expect(munitionsOutput(t.entities.POL)).toBeCloseTo(plain + 1.8, 2)
  })
  it('what a country at peace does not need goes to a threatened friend', () => {
    let s = built('USA', 'armour_factory', 4)(game('FRA'))
    // Forces already well above what they had when the plants were built.
    s = edit(s, (d) => { d.sim!.nations.USA.bonuses.plantBase_tanks = 100 })
    const buyer = armsBuyer(s, 'USA', 7e6 * 20)
    expect(buyer).toBeTruthy()
    expect(['RUS', 'CHN', 'IRN', 'PRK', 'CUB', 'VEN']).not.toContain(buyer)
    const after = edit(s, (d) => { advanceDefenceIndustry(d, d.entities.USA, d.turn) })
    const sale = after.sim!.armsSales?.[0]
    expect(sale?.sellerId).toBe('USA')
    expect(sale?.quantity).toBe(20)
    expect(after.entities[sale!.buyerId].military.equipment.tanks).toBe(s.entities[sale!.buyerId].military.equipment.tanks + 20)
  })
  it('the orders are understood', async () => {
    const s = game('POL')
    const ctx = { worldState: s, playerEntityId: 'POL', selectedRegionId: null, lastEntityId: null, lastRegionId: null }
    for (const [t, type] of [['build 2 tank factories', 'armour_factory'], ['build an ammunition plant', 'ammunition_plant'], ['build a fighter jet factory', 'aircraft_factory'], ['build a naval shipyard', 'shipyard'], ['build 3 hydroelectric dams', 'dam'], ['build a factory', 'factory']] as const) {
      const r = await fallbackParser.parse(t, ctx)
      expect(JSON.stringify(r).slice(0, 400), t).toContain(type)
    }
  })
})
