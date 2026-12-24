import { describe, expect, it } from 'vitest'
import type { WorldState } from '@/domain/schemas'
import { createNewGame } from '../newGame'
import { buildWorldIndex } from '@/igpt/context'
import { think } from '@/igpt/brain'
import { GOOD_INDEX } from './goods'
import { MONTHLY_EVENT_BUDGET, advanceStrategy, objectiveBias } from './strategy'

const fresh = (player = 'DEU'): WorldState => structuredClone(createNewGame(player))
const seeded = (seed = 7) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)

describe('strategic AI', () => {
  it('every country starts with objectives drawn from its situation', () => {
    const s = fresh()
    const kinds = (id: string) => s.sim!.nations[id].ai.objectives.map((o) => o.kind)
    for (const id of ['USA', 'CHN', 'JPN', 'IND', 'BRA', 'NGA']) {
      const objs = s.sim!.nations[id].ai.objectives
      expect(objs.length, id).toBeGreaterThan(0)
      for (const o of objs) {
        expect(o.reason.length, id).toBeGreaterThan(10)
        expect(o.priority).toBeGreaterThan(0)
        expect(o.priority).toBeLessThanOrEqual(1)
      }
    }
    // Japan: very high public debt; India: China as a rival power.
    expect(kinds('JPN')).toContain('reduce_debt')
    expect(s.sim!.nations.IND.ai.objectives.some((o) => o.targetId === 'CHN')).toBe(true)
  })

  it('the real tariffs of 2025-26 are in force at the start', () => {
    const s = fresh()
    expect(s.sim!.nations.USA.trade.tariffPct).toBe(10)
    expect(s.sim!.nations.USA.trade.tariffsOn.CHN).toBeGreaterThan(0)
    expect(s.sim!.nations.CHN.trade.tariffsOn.USA).toBeGreaterThan(0)
  })

  it('objectives steer the brain: no war on the country that sells us our energy', () => {
    const s = fresh()
    const id = Object.keys(s.sim!.nations).find((x) => s.sim!.nations[x].ai.objectives.some((o) => o.kind === 'energy_security') && s.sim!.nations[x].trade.importPartners.length)!
    const supplier = s.sim!.nations[id].trade.importPartners[0]
    expect(objectiveBias(s, id, 'declare_war', supplier).delta).toBeLessThan(0)
    expect(objectiveBias(s, id, 'sign_trade', supplier).delta).toBeGreaterThan(0)
    // And the reasons the brain gives mention the objectives.
    const reasons = think(buildWorldIndex(s, s.turn), 'JPN').flatMap((d) => d.reasons)
    expect(reasons.some((r) => r.startsWith('Objective:') || r.startsWith('Against objective:'))).toBe(true)
  })

  it('countries answer tariffs on their goods with tariffs of their own', () => {
    const s = fresh()
    s.sim!.nations.USA.trade.tariffsOn.BRA = 40
    const rng = seeded()
    for (let m = 1; m <= 6 && !s.sim!.nations.BRA.trade.tariffsOn.USA; m++) advanceStrategy(s, s.turn + m * 10, rng)
    expect(s.sim!.nations.BRA.trade.tariffsOn.USA).toBeGreaterThanOrEqual(30)
    expect(s.news.some((n) => n.headline.includes('Brazil Retaliates'))).toBe(true)
  })

  it('the player country is never moved by the AI', () => {
    const s = fresh('BRA')
    s.sim!.nations.USA.trade.tariffsOn.BRA = 40
    const rng = seeded()
    for (let m = 1; m <= 6; m++) advanceStrategy(s, s.turn + m * 10, rng)
    expect(s.sim!.nations.BRA.trade.tariffsOn.USA).toBeUndefined()
  })

  it('a price spike makes importers release their strategic reserves', () => {
    const s = fresh()
    const gi = GOOD_INDEX.oil
    for (const n of Object.values(s.sim!.nations)) n.trade.reserves[gi] = 0
    const jpn = s.sim!.nations.JPN.trade
    jpn.reserves[gi] = jpn.cons[gi] * 0.3
    const before = jpn.reserves[gi]
    s.sim!.markets.oil.price = 1.7
    advanceStrategy(s, s.turn + 10, seeded())
    expect(jpn.reserves[gi]).toBeLessThan(before * 0.6)
    expect(s.sim!.markets.oil.price).toBeLessThan(1.7)
  })

  it('stays within the monthly event budget', () => {
    const s = fresh()
    // Provoke many countries at once.
    for (const id of Object.keys(s.sim!.nations).slice(0, 80)) if (id !== 'USA') s.sim!.nations.USA.trade.tariffsOn[id] = 50
    const turn = s.turn + 10
    advanceStrategy(s, turn, seeded())
    const moved = Object.values(s.sim!.nations).filter((n) => Object.values(n.ai.cooldowns).includes(turn)).length
    expect(moved).toBeGreaterThan(0)
    expect(moved).toBeLessThanOrEqual(MONTHLY_EVENT_BUDGET)
  })
})
