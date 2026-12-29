import { describe, expect, it } from 'vitest'
import { advanceTurns } from '../engine/turnEngine'
import { direct, edit, game, me, nat, say, seeded } from './testkit'

const start = game()

describe('labour market', () => {
  it('raises the minimum wage, which eases inequality and costs jobs when high', async () => {
    const s = direct(start)
    const hi = (await say('set the minimum wage to 95% of the median wage', s)).r.state
    expect(nat(hi).labor!.minWagePct).toBe(95)
    const a = advanceTurns(hi, 122, seeded())
    const b = advanceTurns(s, 122, seeded())
    expect(nat(a).society!.gini).toBeLessThan(nat(b).society!.gini)
    expect(nat(a).bonuses.minWageJobs).toBeGreaterThan(1)
  })
  it('turns pay that lags behind prices into strikes, which settle or break', async () => {
    const angry = edit(start, (d) => { const l = nat(d).labor!; l.anger = 95; l.realWage = 0.75; l.unionPct = 70 })
    // A strike is a matter of chance each month: try a few runs of the dice.
    let s = angry
    for (let seed = 3; seed < 9 && !nat(s).labor!.strike; seed++) {
      s = angry
      const rng = seeded(seed)
      for (let i = 0; i < 40 && !nat(s).labor!.strike; i++) s = advanceTurns(s, 10, rng)
    }
    expect(nat(s).labor!.strike).toBeTruthy()
    expect(nat(s).bonuses.strikeGrowth).toBeLessThan(0)
    expect(s.news.some((n) => /Strike/.test(n.headline))).toBe(true)
    const deal = (await say("meet the strikers' demands", s)).r.state
    expect(nat(deal).labor!.strike).toBeNull()
    expect(nat(deal).bonuses.payDeal).toBeGreaterThan(0)
    const broken = (await say('break the strike', s)).r.state
    expect(nat(broken).labor!.anger).toBeGreaterThan(nat(deal).labor!.anger)
    expect(me(broken).population.unrest).toBeGreaterThan(me(deal).population.unrest)
  })
  it('sends labour laws and the working week to parliament', async () => {
    expect((await say('loosen labour laws', start)).r.message).toMatch(/parliament/)
    expect(nat((await say('set the work week to 35 hours', direct(start))).r.state).labor!.workWeek).toBe(35)
  })
})

