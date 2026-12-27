import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { advanceTurns } from '@/simulation/engine/turnEngine'
import { buildScene, Ctx, EVENT_BY_ID, spawnEvent } from '@/simulation/sim/events'
import { edit, game, seeded } from '@/simulation/sim/testkit'
import { EventsTab } from './EventsTab'

describe('the World Events page', () => {
  const state = edit(advanceTurns(game('DEU'), 20, seeded(4)), (d) => {
    d.sim!.events = []
    for (const [id, ...ids] of [['railway', 'FRA', 'DEU'], ['gas_cut', 'RUS', 'DEU'], ['border_clash', 'IND', 'PAK']]) {
      const sc = buildScene(d, d.turn)
      const c = new Ctx(sc, ids, seeded(2))
      EVENT_BY_ID[id].when(c)
      spawnEvent(sc, EVENT_BY_ID[id], c, 0.05)
    }
  })
  const html = (focusId?: string) => renderToStaticMarkup(<EventsTab state={state} entityId={null} setEntityId={() => {}} focusId={focusId} />)
  it('puts the decisions first, with their consequences', () => {
    const h = html()
    expect(h).toContain('Your decisions (2)')
    expect(h).toContain('Proposed: ')
    expect(h).toContain('Russia suspends gas deliveries to Germany')
    for (const t of ['Why it happened', 'Immediate effects', 'Long-term effects', 'Find other suppliers', 'Ask for international mediation', 'Ask for better terms', 'a month.']) expect(h).toContain(t)
    expect(h.indexOf('Your decisions')).toBeLessThan(h.indexOf('Deadly clashes'))
    expect(h).not.toMatch(/undefined|NaN|\[object/)
  })
  it('opens the event a headline is about', () => {
    const clash = state.sim!.events!.find((e) => e.def === 'border_clash')!
    const h = html(clash.id)
    expect(h.indexOf('Deadly clashes')).toBeLessThan(h.indexOf('Your decisions'))
    expect(h).toContain('Offer to mediate')
  })
})
