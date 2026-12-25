import { describe, expect, it } from 'vitest'
import { advanceTurns } from '../engine/turnEngine'
import { direct, edit, game, me, nat, say, seeded } from './testkit'
import { budgetBalancePct } from '../modules/economy'

const start = game()

describe('foreign investment', () => {
  it('moves every dollar from one country to another', () => {
    const s = advanceTurns(start, 20, seeded())
    const v = Object.values(s.sim!.nations).map((n) => n.investment!).filter(Boolean)
    const out = v.reduce((a, x) => a + x.outFlow, 0)
    const into = v.reduce((a, x) => a + x.inFlow, 0)
    expect(out).toBeGreaterThan(5e11)
    expect(out).toBeLessThan(4e12)
    expect(Math.abs(into / out - 1)).toBeLessThan(0.01)
  })
  it('follows the rules: openness attracts, controls and restrictions repel', async () => {
    const s = direct(start)
    const open = advanceTurns((await say('attract foreign investment', s)).r.state, 60, seeded())
    const shut = advanceTurns((await say('restrict foreign investment', s)).r.state, 60, seeded())
    expect(nat(open).investment!.inFlow).toBeGreaterThan(nat(shut).investment!.inFlow * 1.3)
    expect(nat(open).bonuses.fdiGrowth).toBeGreaterThan(nat(shut).bonuses.fdiGrowth)
    expect(nat((await say('impose capital controls', s)).r.state).investment!.controls).toBe(true)
  })
  it('does not cross sanctions', () => {
    const s = advanceTurns(edit(start, (d) => { d.sanctions.x = { id: 'x', actorId: 'USA', targetId: 'ISR', reason: '', startTurn: 0 } as never }), 10, seeded())
    expect(nat(s).investment!.from.some(([id]) => id === 'USA')).toBe(false)
  })
})

describe('IMF and World Bank', () => {
  const broke = edit(start, (d) => { nat(d).finance!.rating = 20; nat(d).bonuses.ratingOffset = -30; me(d).economy.debtToGdpPct = 130 })
  it('refuses the healthy and lends to the troubled, on conditions', async () => {
    expect((await say('ask the IMF for a loan', start)).r.ok).toBe(false)
    const s = (await say('ask the IMF for a loan', broke)).r.state
    expect(nat(s).rescue!.status).toBe('active')
    expect(me(s).economy.treasuryUsd).toBeGreaterThan(me(broke).economy.treasuryUsd)
    expect(me(s).economy.debtToGdpPct).toBeGreaterThan(130)
    // Promises kept: money keeps coming. Promises broken: it stops.
    const good = advanceTurns(edit(s, (d) => { nat(d).rescue!.targetPct = -50 }), 130, seeded())
    const bad = advanceTurns(edit(s, (d) => { nat(d).rescue!.targetPct = 20 }), 130, seeded())
    expect(nat(good).rescue!.paidUsd).toBeGreaterThan(nat(s).rescue!.paidUsd)
    expect(nat(bad).rescue!.status).not.toBe('active')
    expect(nat(good).finance!.rating).toBeGreaterThan(nat(bad).finance!.rating)
    expect(nat((await say('leave the IMF programme', s)).r.state).rescue!.status).toBe('cancelled')
    expect(Number.isFinite(budgetBalancePct(me(good)))).toBe(true)
  })
  it('finances development in poorer countries only', async () => {
    expect((await say('ask the world bank for a loan for schools', start)).r.ok).toBe(false)
    const ken = game('KEN')
    const s = (await say('ask the world bank for $500 million for schools', ken)).r.state
    expect(nat(s).devLoans).toHaveLength(1)
    const a = advanceTurns(s, 122, seeded())
    expect(nat(a).society!.educationQuality).toBeGreaterThan(nat(advanceTurns(ken, 122, seeded())).society!.educationQuality)
  })
})
