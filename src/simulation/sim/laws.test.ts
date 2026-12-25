import { describe, expect, it } from 'vitest'
import { WorldState } from '@/domain/schemas'
import { advanceTurn, advanceTurns } from '../engine/turnEngine'
import { edit, game, me, nat, say, seeded } from './testkit'
import { countVotes } from './laws'
const start = game()

describe('laws and parliament', () => {
  const popular = (s: WorldState) => edit(s, (d) => { d.sim!.nations.ISR.politics.approval = 80 })
  it('turns a big tax change into a bill and leaves a small one instant', async () => {
    const small = await say(`set the tax rate to ${Math.round(me(start).economy.taxRatePct) + 1}%`, start)
    expect(me(small.r.state).economy.taxRatePct).toBeGreaterThan(me(start).economy.taxRatePct)
    const big = await say('raise taxes by 6%', start)
    expect(me(big.r.state).economy.taxRatePct).toBe(me(start).economy.taxRatePct)
    expect(nat(big.r.state).bills!.at(-1)!.status).toBe('pending')
    expect(big.r.message).toMatch(/parliament/)
    // One bill at a time.
    expect((await say('raise taxes by 7%', big.r.state)).r.ok).toBe(false)
  })
  it('votes a month later and carries out what passes, in both engines', async () => {
    const s = popular((await say('raise taxes by 6%', start)).r.state)
    const many = advanceTurns(s, 11, seeded())
    let one = s
    const rng = seeded()
    for (let i = 0; i < 11; i++) one = advanceTurn(one, rng)
    for (const x of [many, one]) {
      expect(nat(x).bills!.at(-1)!.status).toBe('passed')
      expect(me(x).economy.taxRatePct).toBeCloseTo(me(start).economy.taxRatePct + 6, 1)
      expect(x.turn).toBe(s.turn + 11)
      expect(x.sim!.lastMonthTurn).toBeGreaterThan(s.sim!.lastMonthTurn)
      expect(x.news.some((n) => /Parliament Passes/.test(n.headline))).toBe(true)
    }
  })
  it('rejects a bill without a majority; deals win votes; decrees cost stability', async () => {
    const s = edit((await say('raise taxes by 6%', start)).r.state, (d) => {
      const pol = d.sim!.nations.ISR.politics
      pol.approval = 5
      pol.coalition = [Object.keys(pol.seats)[0]]
      d.entities.ISR.government.rulingPartyId = pol.coalition[0]
    })
    const b = nat(s).bills!.at(-1)!
    const deal = (await say('negotiate with the opposition', s)).r
    expect(deal.ok).toBe(true)
    expect(countVotes(me(s), nat(s), b.lean, 1, b.id).forPct).toBeGreaterThan(countVotes(me(s), nat(s), b.lean, 0, b.id).forPct)
    const after = advanceTurns(s, 11, seeded())
    expect(nat(after).bills!.at(-1)!.status).toBe('rejected')
    expect(me(after).economy.taxRatePct).toBeLessThan(me(start).economy.taxRatePct + 3)
    const dec = (await say('pass it by decree', s)).r.state
    expect(me(dec).economy.taxRatePct).toBeCloseTo(me(start).economy.taxRatePct + 6, 1)
    expect(me(dec).government.stability).toBeLessThan(me(s).government.stability)
    expect(nat((await say('withdraw the bill', s)).r.state).bills!.at(-1)!.status).toBe('withdrawn')
  })
  it('does not bother a country without an elected parliament', async () => {
    const cn = game('CHN')
    const r = await say('raise taxes by 6%', cn)
    expect(me(r.r.state).economy.taxRatePct).toBeCloseTo(me(cn).economy.taxRatePct + 6, 1)
  })
  it('can ask the voters instead of parliament', async () => {
    const s = (await say('put the bill to a referendum', popular((await say('nationalize the banking industry', start)).r.state))).r.state
    expect(nat(s).bills!.at(-1)).toMatchObject({ popular: true, status: 'pending' })
    expect(nat(advanceTurns(s, 21, seeded())).bills!.at(-1)!.status).toBe('passed')
  })
  it('stays valid as a save', async () => {
    expect(WorldState.safeParse((await say('raise taxes by 6%', start)).r.state).success).toBe(true)
  })
})

