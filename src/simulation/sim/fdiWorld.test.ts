import { describe, expect, it } from 'vitest'
import { WorldState as Schema } from '@/domain/schemas'
import { advanceTurns } from '../engine/turnEngine'
import { dominantInvestors, holdingsOf, investorTable, key, ownersOf } from './fdiWorld'
import { edit, game, seeded } from './testkit'

describe('the world investment ledger', () => {
  const start = game('USA')
  const later = advanceTurns(start, 240, seeded(4))
  const w = later.sim!.fdi!

  it('keeps who owns what where, and stays small', () => {
    expect(Schema.safeParse(later).success).toBe(true)
    expect(w.months).toBeGreaterThanOrEqual(23)
    expect(Object.keys(w.links).length).toBeGreaterThan(500)
    expect(JSON.stringify(w).length).toBeLessThan(250_000)
  })
  it('matches the real order of investors roughly', () => {
    const t = investorTable(later).map((x) => x.id)
    expect(t[0]).toBe('USA')
    for (const id of ['JPN', 'CHN', 'DEU']) expect(t.indexOf(id)).toBeLessThan(8)
    // No single country owns half of the large economies.
    for (const h of ['CHN', 'DEU', 'JPN', 'GBR']) expect(ownersOf(later, h)[0].share).toBeLessThan(0.4)
    // China leads in much of Africa.
    const africa = Object.values(later.entities).filter((e) => (e as { region?: string }).region === 'Africa' && later.sim!.fdi!.leaders[e.id])
    expect(africa.filter((e) => w.leaders[e.id] === 'CHN').length / africa.length).toBeGreaterThan(0.3)
  })
  it('shares add up and holdings match owners', () => {
    for (const h of ['MEX', 'IDN', 'NGA']) expect(ownersOf(later, h).reduce((a, x) => a + x.share, 0)).toBeLessThanOrEqual(1.0001)
    const jp = holdingsOf(later, 'JPN')
    expect(jp.length).toBeGreaterThan(20)
    expect(w.links[key('JPN', jp[0].id)]).toBe(jp[0].usd)
    expect(dominantInvestors(later).every((x) => x.share >= 0.3)).toBe(true)
  })
  it('moves with politics: sanctions stop new money, so holdings wear down', () => {
    const s = edit(later, (d) => { d.sanctions.TEST = { id: 'TEST', actorId: 'CHN', targetId: 'NGA', startTurn: d.turn } })
    const after = advanceTurns(s, 120, seeded(5))
    const was = w.links[key('CHN', 'NGA')] ?? 0
    expect(was).toBeGreaterThan(0)
    expect(after.sim!.fdi!.links[key('CHN', 'NGA')] ?? 0).toBeLessThan(was)
    expect(after.sim!.fdi!.flows.some(([a, b]) => a === 'CHN' && b === 'NGA')).toBe(false)
  })
})
