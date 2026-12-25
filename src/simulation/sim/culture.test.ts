import { describe, expect, it } from 'vitest'
import { advanceTurns } from '../engine/turnEngine'
import { direct, edit, game, me, nat, say, seeded } from './testkit'
import { startEpidemic } from './epidemics'

const start = game('ESP')

describe('tourism, language, religion and culture', () => {
  it('starts from real visitor numbers', () => {
    expect(nat(start).culture!.visitorsM).toBe(94)
    expect(nat(start).culture!.tourismUsd / me(start).economy.gdpUsd).toBeGreaterThan(0.03)
  })
  it('brings visitors with promotion and loses them in an epidemic', async () => {
    const base = advanceTurns(start, 60, seeded())
    const more = advanceTurns((await say('promote tourism with 0.5% of gdp', start)).r.state, 60, seeded())
    expect(nat(more).culture!.visitorsM).toBeGreaterThan(nat(base).culture!.visitorsM)
    const ill = edit(start, (d) => { startEpidemic(d, 'ESP', 0, { name: 'coronavirus', r0: 3, ifr: 0.01 }); nat(d).epidemic!.measures = 3; nat(d).epidemic!.chosen = true })
    const sick = advanceTurns(ill, 60, seeded())
    expect(nat(sick).culture!.visitorsM).toBeLessThan(nat(base).culture!.visitorsM * 0.7)
    expect(nat(sick).bonuses.tourismGrowth).toBeLessThan(0)
  })
  it('includes people by recognizing their language, and excludes them again', async () => {
    const s = direct(start)
    const r = (await say('make Catalan an official language', s)).r
    expect(nat(r.state).culture!.official).toContain('Catalan')
    expect(nat(r.state).culture!.excluded).toBeLessThan(nat(s).culture!.excluded)
    const back = (await say('remove Catalan as an official language', r.state)).r.state
    expect(me(back).population.unrest).toBeGreaterThan(me(r.state).population.unrest)
  })
  it('turns a state religion on and off, with a price', async () => {
    const s = direct(start)
    const on = (await say('make Catholicism the state religion', s)).r.state
    expect(nat(on).culture!.stateReligion).toBe('Roman Catholic')
    expect(nat(on).culture!.excluded).toBeGreaterThan(nat(s).culture!.excluded)
    expect(nat((await say('separate church and state', on)).r.state).culture!.secular).toBeGreaterThan(nat(on).culture!.secular)
  })
})
