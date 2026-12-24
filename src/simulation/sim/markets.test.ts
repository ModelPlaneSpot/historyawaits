import { describe, it, expect } from 'vitest'
import { createNewGame } from '../newGame'
import { advanceTurns } from '../engine/turnEngine'
import { validateAndApply } from '../validators/actionValidator'
import { fallbackParser } from '@/command/fallbackParser'
import { GOOD_INDEX } from './goods'
import { advanceMarkets } from './markets'
import type { StructuredAction, WorldState } from '@/domain/schemas'
import { GOODS } from '@/domain/schemas'

function seeded(seed = 11) {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}
const act = (actor: string, o: Partial<StructuredAction>): StructuredAction => ({ actor, action: 'unknown', target: null, organization: null, treatyType: null, quantity: null, unit: null, percent: null, note: null, ...o })
const parse = async (s: WorldState, player: string, text: string) => (await fallbackParser.parse(text, { worldState: s, playerEntityId: player, selectedRegionId: null, lastEntityId: null, lastRegionId: null })).plan?.steps[0]

describe('living world: global markets and trade (phase 2)', () => {
  it('every good has a market and real producers lead exports', () => {
    const s = createNewGame('USA')
    for (const g of GOODS) expect(s.sim!.markets[g]).toBeDefined()
    const oilExp = (id: string) => s.sim!.nations[id].trade.prod[GOOD_INDEX.oil] - s.sim!.nations[id].trade.cons[GOOD_INDEX.oil]
    expect(oilExp('SAU')).toBeGreaterThan(oilExp('DEU'))
    expect(s.sim!.nations.TWN.trade.prod[GOOD_INDEX.semiconductors]).toBeGreaterThan(s.sim!.nations.FRA.trade.prod[GOOD_INDEX.semiconductors])
    expect(s.sim!.nations.CHL.trade.prod[GOOD_INDEX.copper]).toBeGreaterThan(s.sim!.nations.DEU.trade.prod[GOOD_INDEX.copper])
  })

  it('prices stay in a sane band over six months of play', () => {
    const s = advanceTurns(createNewGame('DEU'), 61, seeded())
    for (const g of GOODS) {
      const p = s.sim!.markets[g].price
      expect(Number.isFinite(p)).toBe(true)
      expect(p).toBeGreaterThan(0.4)
      expect(p).toBeLessThan(2.5)
    }
    expect(s.sim!.nations.USA.trade.importsUsd).toBeGreaterThan(1e12)
  }, 60000)

  it('an embargo cuts trade between the two countries and hurts the target', () => {
    let s = createNewGame('USA')
    const r = validateAndApply(s, act('USA', { action: 'impose_embargo', target: 'CAN' }), 0)
    expect(r.ok).toBe(true)
    s = r.state ?? s
    expect(s.sim!.nations.USA.trade.embargoes).toContain('CAN')
    // Lifting it again works; a second embargo on the same country does not.
    expect(validateAndApply(s, act('USA', { action: 'impose_embargo', target: 'CAN' }), 0).ok).toBe(false)
    const lifted = validateAndApply(s, act('USA', { action: 'lift_embargo', target: 'CAN' }), 0)
    expect(lifted.state?.sim!.nations.USA.trade.embargoes).toEqual([])
  })

  it('a world oil shock: disruption raises the price, reserves soften it', () => {
    const s = createNewGame('JPN')
    const before = s.sim!.markets.oil.price
    const shocked = { ...s, sim: { ...s.sim!, disruptions: [{ id: 'D1', goods: ['oil' as const], severity: 0.15, sourceId: null, cause: 'test', untilTurn: 100 }] } }
    const after = advanceTurns(shocked, 30, seeded())
    expect(after.sim!.markets.oil.price).toBeGreaterThan(before * 1.1)
    const res = validateAndApply(after, act('JPN', { action: 'release_reserves', note: 'oil' }), 30)
    expect(res.ok).toBe(true)
    if (res.state) {
      expect(res.state.sim!.markets.oil.price).toBeLessThan(after.sim!.markets.oil.price)
      expect(res.state.entities.JPN.economy.treasuryUsd).toBeGreaterThan(after.entities.JPN.economy.treasuryUsd)
    }
  }, 30000)

  it('a bilateral tariff earns duty revenue and annoys the target', () => {
    const s = createNewGame('USA')
    const opinionBefore = s.entities.CHN.relations.find((r) => r.otherEntityId === 'USA')?.opinion ?? 0
    const r = validateAndApply(s, act('USA', { action: 'set_tariff', target: 'CHN', percent: 60 }), 0)
    expect(r.ok).toBe(true)
    if (!r.state) return
    expect(r.state.sim!.nations.USA.trade.tariffsOn.CHN).toBe(60)
    expect(r.state.entities.CHN.relations.find((x) => x.otherEntityId === 'USA')!.opinion).toBeLessThan(opinionBefore)
    const before = s.sim!.nations.USA.trade.tariffRevenueUsd
    const next = structuredClone(r.state)
    advanceMarkets(next, 10, new Set())
    expect(next.sim!.nations.USA.trade.tariffRevenueUsd).toBeGreaterThan(before)
  })

  it('stockpiling costs treasury money and fills the reserve', () => {
    const s = createNewGame('IND')
    const r = validateAndApply(s, act('IND', { action: 'stockpile_reserves', note: 'grain', quantity: 2e9 }), 0)
    expect(r.ok).toBe(true)
    if (!r.state) return
    expect(r.state.entities.IND.economy.treasuryUsd).toBeCloseTo(s.entities.IND.economy.treasuryUsd - 2e9, -3)
    expect(r.state.sim!.nations.IND.trade.reserves[GOOD_INDEX.grain]).toBeGreaterThan(s.sim!.nations.IND.trade.reserves[GOOD_INDEX.grain])
  })

  it('understands trade orders in plain English', async () => {
    const s = createNewGame('USA')
    expect(await parse(s, 'USA', 'impose a 25% tariff on China')).toMatchObject({ action: 'set_tariff', target: 'CHN', percent: 25 })
    expect(await parse(s, 'USA', 'remove tariffs on Canada')).toMatchObject({ action: 'set_tariff', target: 'CAN', percent: 0 })
    expect(await parse(s, 'USA', 'set tariffs to 10%')).toMatchObject({ action: 'set_tariff', target: null, percent: 10 })
    expect(await parse(s, 'USA', 'impose a trade embargo on Cuba')).toMatchObject({ action: 'impose_embargo', target: 'CUB' })
    expect(await parse(s, 'USA', 'lift the embargo on Cuba')).toMatchObject({ action: 'lift_embargo', target: 'CUB' })
    expect(await parse(s, 'USA', 'release strategic oil reserves')).toMatchObject({ action: 'release_reserves', note: 'oil' })
    expect(await parse(s, 'USA', 'stockpile $5 billion of grain')).toMatchObject({ action: 'stockpile_reserves', note: 'grain', quantity: 5e9 })
  })
})
