import { describe, expect, it } from 'vitest'
import type { WorldState } from '@/domain/schemas'
import { createNewGame } from './newGame'
import { executePlayerOrder } from './playerOrders'
import { fallbackParser } from '@/command/fallbackParser'
import { buildReport } from '@/command/actionReport'
import { migrateSave } from './migrateSave'

async function order(state: WorldState, text: string) {
  const parsed = await fallbackParser.parse(text, { worldState: state, playerEntityId: state.playerEntityId, selectedRegionId: null, lastEntityId: null, lastRegionId: null })
  expect(parsed.plan, `${text}: ${parsed.error}`).toBeTruthy()
  return executePlayerOrder(state, parsed.plan!, text)
}
const newsSince = (s: WorldState, n: number) => s.news.slice(n).map((x) => x.headline)

describe('player orders: world events and reactions', () => {
  it('sanctions on Germany: an event, and Germany retaliates (it has the economic weight)', async () => {
    const s0 = createNewGame('USA', 2027)
    const r = await order(s0, 'Impose sanctions on Germany')
    expect(newsSince(r.state, s0.news.length)).toContain('United States Announces Economic Sanctions Against Germany')
    expect(r.state.sanctions['SANC-DEU-USA']).toBeTruthy()
    expect(r.executed[0].reactions?.[0]).toMatchObject({ entityId: 'DEU' })
    expect(r.executed[0].reactions![0].text).toMatch(/retaliatory sanctions/)
  })

  it('a tiny economy condemns but cannot retaliate', async () => {
    const s0 = createNewGame('USA', 2027)
    const r = await order(s0, 'Impose sanctions on Nauru')
    expect(r.state.sanctions['SANC-NRU-USA']).toBeFalsy()
    expect(r.executed[0].reactions![0].text).toMatch(/lacks the economic weight/)
  })

  it('expelling diplomats is answered in kind', async () => {
    const s0 = createNewGame('USA', 2027)
    const r = await order(s0, "expel Brazil's diplomats")
    expect(r.executed[0].reactions![0].text).toMatch(/diplomats to leave/)
    expect(newsSince(r.state, s0.news.length)).toContain("Brazil Expels United States's Diplomats in Response")
  })

  it('declaring war on a NATO member draws condemnation from its allies', async () => {
    const s0 = createNewGame('RUS', 2027)
    const r = await order(s0, 'declare war on Estonia')
    const who = r.executed[0].reactions!.map((x) => x.entityId)
    expect(who[0]).toBe('EST')
    expect(who.length).toBeGreaterThan(1) // Estonia's allies speak up
  })

  it('every executed order becomes a world event; refused/invalid ones do not', async () => {
    const s0 = createNewGame('USA', 2027)
    const r = await order(s0, 'Construct 10 new factories')
    expect(newsSince(r.state, s0.news.length)).toContain('United States Begins Construction of 10 factories')
    const bad = await order(r.state, 'Impose sanctions on the United States')
    expect(bad.executed[0].status).toBe('invalid')
    expect(bad.state.news.length).toBe(r.state.news.length)
  })

  it('the report contains only recorded sections', async () => {
    const s0 = createNewGame('USA', 2027)
    const r = await order(s0, 'Impose sanctions on Germany')
    const rep = buildReport(r.executed[0], r.state)
    const ids = rep.sections.map((s) => s.id)
    expect(ids).toContain('implementation')
    expect(ids).toContain('international')
    expect(rep.sections.find((s) => s.id === 'international')!.bullets.join(' ')).toMatch(/Germany: .*retaliatory/)
    // No economic or military figures were recorded for this step, so no such sections.
    expect(ids).not.toContain('military')

    const fac = await order(createNewGame('USA', 2027), 'Construct 10 new factories')
    const facRep = buildReport(fac.executed[0], fac.state)
    expect(facRep.sections.find((s) => s.id === 'implementation')!.bullets[0]).toBe('Cost: $4.0B from the national treasury')
    expect(facRep.sections.find((s) => s.id === 'economy')!.changes.map((c) => c.stat)).toContain('treasury')
  })

  it('history, reactions and events survive save/load', async () => {
    const s0 = createNewGame('USA', 2027)
    const r = await order(s0, 'Impose sanctions on Germany')
    const reloaded = migrateSave(structuredClone(r.state))
    expect(reloaded.actionHistory!.at(-1)!.steps![0].reactions![0].entityId).toBe('DEU')
    expect(reloaded.news.some((n) => n.headline === 'Germany Retaliates With Sanctions on United States')).toBe(true)
  })
})

describe('reactions never come from the actor itself', () => {
  it('sanctioning an ally of your own allies: you are not listed as reacting', async () => {
    const s0 = createNewGame('USA', 2027)
    const r = await order(s0, 'Impose sanctions on Germany')
    expect(r.executed[0].reactions!.every((x) => x.entityId !== 'USA')).toBe(true)
  })
})
