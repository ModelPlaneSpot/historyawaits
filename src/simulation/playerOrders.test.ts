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
    expect(newsSince(r.state, s0.news.length)).toContain('United States Begins Construction of 10 Factories')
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

describe('news-style dispatches', () => {
  it('every executed order reads like a news report built from real figures', async () => {
    const s0 = createNewGame('ISR', 2027)
    const r = await order(s0, 'Mobilize 50,000 troops')
    const d = r.dispatch
    expect(d.headline).toBe('Israel Mobilizes 50,000 Troops')
    expect(d.dateline).toBe('JERUSALEM, January 1, 2027')
    const text = d.paragraphs.join(' ')
    expect(text).toMatch(/Prime Minister Gadi Eisenkot has ordered the mobilization of 50,000 reservists/)
    const before = s0.entities.ISR.military.personnelActive
    expect(text).toContain(`from ${before.toLocaleString()} to ${(before + 50000).toLocaleString()} personnel`)
  })

  it('reactions are datelined from the reacting capital, and names read naturally', async () => {
    const s0 = createNewGame('DEU', 2027)
    const r = await order(s0, 'declare war on Poland')
    const text = r.dispatch.paragraphs.join(' ')
    expect(r.dispatch.headline).toBe('Germany Declares War on Poland')
    expect(text).toMatch(/In Warsaw, the government of Poland denounced/)
    expect(text).toMatch(/the United States, bound to Poland by alliance/)
    const warNews = r.state.news.find((n) => /DESCEND INTO WAR/.test(n.headline))!
    expect(warNews.body).toContain('BERLIN, January 1, 2027 —')
  })

  it('the world news article is the dispatch', async () => {
    const s0 = createNewGame('USA', 2027)
    const r = await order(s0, 'Impose sanctions on Germany')
    const article = r.state.news.find((n) => n.headline === r.dispatch.headline)!
    expect(article.body).toContain('WASHINGTON D.C., January 1, 2027 —')
    expect(article.body).toContain(r.dispatch.paragraphs[0])
    // The article comes before the reactions it provoked.
    const idx = r.state.news.indexOf(article)
    expect(r.state.news.findIndex((n) => /Germany Retaliates/.test(n.headline))).toBeGreaterThan(idx)
  })

  it('refusals and impossible orders also get a news-style paragraph', async () => {
    const s0 = createNewGame('USA', 2027)
    const bad = await order(s0, 'Impose sanctions on the United States')
    expect(bad.dispatch.headline).toBe("United States' Order Cannot Go Ahead")
    expect(bad.dispatch.paragraphs[0]).toMatch(/could not be carried out/)
  })

  it('an annexation is reported once', async () => {
    let s = createNewGame('ISR', 2027)
    s = (await order(s, 'declare war on Lebanon')).state
    for (const id of s.entities.LBN.territoryRegionIds.slice(0, 4)) s = { ...s, regions: { ...s.regions, [id]: { ...s.regions[id], controllerId: 'ISR' } } }
    const r = await order(s, 'annex Lebanon')
    expect(r.executed[0].status).toBe('executed')
    expect(r.state.news.filter((n) => /annexes Lebanon/i.test(n.headline))).toHaveLength(1)
  })
})
