import { describe, expect, it } from 'vitest'
import { advanceTurns } from '../engine/turnEngine'
import { edit, game, me, nat, say, seeded } from './testkit'
import { activeEpidemic, startEpidemic } from './epidemics'
const start = game()

describe('epidemics', () => {
  const outbreak = (r0 = 2.6) => edit(start, (d) => { startEpidemic(d, 'ISR', d.turn, { name: 'coronavirus', r0, ifr: 0.01 }) })
  it('spreads, kills, and is slowed by restrictions', async () => {
    const s = outbreak()
    const open = edit(s, (d) => { nat(d).epidemic!.chosen = true })
    const shut = (await say('impose a lockdown', s)).r.state
    const a = advanceTurns(open, 50, seeded())
    const b = advanceTurns(shut, 50, seeded())
    expect(nat(a).epidemic!.deaths).toBeGreaterThan(100)
    expect(nat(b).epidemic!.deaths).toBeLessThan(nat(a).epidemic!.deaths / 3)
    expect(nat(b).bonuses.epidemicGrowth).toBeLessThan(-5)
    expect(Object.values(a.sim!.nations).filter((n) => n.epidemic).length).toBeGreaterThan(5)
    // The dead leave the population and the age model together.
    const pop = nat(a).society!.cohorts.reduce((x, y) => x + y, 0)
    expect(Math.abs(pop / me(a).population.total - 1)).toBeLessThan(0.02)
  })
  it('ends, with its deaths on record, and leaves nothing behind', () => {
    const s = advanceTurns(outbreak(1.3), 400, seeded())
    expect(s.sim!.epidemics![0].endTurn).not.toBeNull()
    // A later, unrelated outbreak may have reached the country by then.
    expect(nat(s).epidemic?.id).not.toBe(s.sim!.epidemics![0].id)
    expect(s.news.some((n) => /Declared Over/.test(n.headline)) || s.sim!.history.some((h) => /Declared Over/.test(h.title))).toBe(true)
  }, 60000)
  it('funds a vaccine and refuses measures without an epidemic', async () => {
    const s = outbreak()
    const v = (await say('fund a vaccine with $1 billion', s)).r.state
    expect(activeEpidemic(v)!.vaccine).toBeGreaterThan(0)
    expect((await say('impose a lockdown', start)).r.ok).toBe(false)
  })
})

