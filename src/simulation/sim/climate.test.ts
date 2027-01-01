import { describe, expect, it } from 'vitest'
import { advanceTurns } from '../engine/turnEngine'
import { direct, game, nat, say, seeded } from './testkit'
import { fossilShare } from './climate'
const start = game()

describe('climate, pollution and water', () => {
  it('warms the world by a realistic amount', () => {
    const s = advanceTurns(start, 244, seeded())
    const c = s.sim!.climate!
    expect(c.emissionsMt).toBeGreaterThan(30000)
    expect(c.emissionsMt).toBeLessThan(48000)
    expect(c.tempC - c.temp0).toBeGreaterThan(0.02)
    expect(c.tempC - c.temp0).toBeLessThan(0.06)
  })
  it('prices carbon: revenue at once, less fossil power and cleaner air later', async () => {
    const s = direct(start)
    const taxed = (await say('set a carbon tax of $150 per tonne', s)).r.state
    const a = advanceTurns(taxed, 366, seeded())
    const b = advanceTurns(s, 366, seeded())
    expect(nat(a).bonuses.carbonRevenue).toBeLessThan(-0.3)
    expect(fossilShare(nat(a))).toBeLessThan(fossilShare(nat(b)))
    expect(nat(a).climate!.co2Mt).toBeLessThan(nat(b).climate!.co2Mt)
    expect(nat(a).climate!.pm25).toBeLessThan(nat(b).climate!.pm25)
  }, 150000)
  it('spends on water and defences', async () => {
    const s = (await say('spend 1% of gdp on desalination', start)).r.state
    expect(s.entities.ISR.programSpendingPctGdp).toBeCloseTo((start.entities.ISR.programSpendingPctGdp ?? 0) + 1, 1)
    expect(nat(advanceTurns(s, 244, seeded())).climate!.waterStress).toBeLessThan(nat(advanceTurns(start, 244, seeded())).climate!.waterStress)
    expect(nat((await say('commit to net zero by 2050', start)).r.state).climate!.netZeroYear).toBe(2050)
  })
})
