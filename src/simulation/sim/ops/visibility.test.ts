import { describe, expect, it } from 'vitest'
import { WorldState as Schema } from '@/domain/schemas'
import { advanceTurns } from '../../engine/turnEngine'
import { edit, game, say, seeded } from '../testkit'
import { cinemaQueue, isFixed, markersOf, newMarkers, PRIORITY, visibleMarkers } from './index'

const dynamic = (s: ReturnType<typeof game>, standing = false) => visibleMarkers(s, markersOf(s), standing).filter((m) => !isFixed(m))

describe('what the map shows of the operations', () => {
  const start = game('POL')
  const month = advanceTurns(start, 10, seeded(2))

  it('starts a new game with a clean map, keeping what the world has', () => {
    expect(start.sim!.ops!.start!.ids.length).toBeGreaterThan(20)
    expect(dynamic(start)).toEqual([])
    // Borders, territory and bases are there from the start.
    expect(visibleMarkers(start, markersOf(start)).some(isFixed)).toBe(true)
    // The deployments the world already had are known, and can be shown.
    expect(dynamic(start, true).length).toBeGreaterThan(20)
  })
  it('shows what stirs in the first turn, and invents nothing', () => {
    const shown = dynamic(month)
    expect(shown.some((m) => m.warId)).toBe(true) // the war in Ukraine went on
    // A quiet mission far from any war stays off the map.
    expect(shown.filter((m) => m.type === 'peacekeepers').length).toBeLessThan(dynamic(month, true).filter((m) => m.type === 'peacekeepers').length)
    // Every marker shown stands for something the campaign started or moved.
    const ids = new Set(month.sim!.ops!.start!.ids)
    for (const m of shown) if (m.opId && !m.warId && !m.incidentId) expect(!ids.has(`op:${m.opId}`) || month.sim!.ops!.list.find((o) => o.id === m.opId)!.log.some((x) => x.turn > 0)).toBe(true)
  })
  it('shows an order of the first turn at once', async () => {
    const r = (await say('deploy peacekeepers to Bosnia and Herzegovina', start)).r.state
    const fresh = r.sim!.ops!.list.filter((o) => !start.sim!.ops!.list.some((x) => x.id === o.id))
    if (fresh.length) expect(dynamic(r).some((m) => fresh.some((o) => o.id === m.opId))).toBe(true)
  })
  it('keeps saves as they were: old saves show everything, a reload adds nothing', () => {
    const old = edit(month, (d) => { delete d.sim!.ops!.start })
    expect(dynamic(old).length).toBe(markersOf(old).filter((m) => !isFixed(m)).length)
    const reloaded = Schema.parse(JSON.parse(JSON.stringify(month)))
    expect(dynamic(reloaded).map((m) => m.id)).toEqual(dynamic(month).map((m) => m.id))
    // Nothing is new between a state and its reload, so nothing is replayed.
    expect(newMarkers(month, reloaded, markersOf(month), markersOf(reloaded))).toEqual([])
    // Unique ids, never the same marker twice.
    const ids = markersOf(month).map((m) => m.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
  it('queues the turn’s new markers once each, combat first', () => {
    const q = newMarkers(start, month, markersOf(start), markersOf(month))
    expect(q.length).toBeGreaterThan(0)
    expect(new Set(q.map((x) => x.key)).size).toBe(q.length)
    for (let i = 1; i < q.length; i++) expect(q[i].priority).toBeGreaterThanOrEqual(q[i - 1].priority)
    expect(q[0].priority).toBe(1)
    for (const x of q) { expect(x.country).toBeTruthy(); expect(x.detail.length).toBeGreaterThan(5) }
    // The next turn does not queue them again.
    const later = advanceTurns(month, 10, seeded(3))
    const again = newMarkers(month, later, markersOf(month), markersOf(later)).map((x) => x.key)
    for (const x of q) expect(again).not.toContain(x.key)
    expect(cinemaQueue(start, month).length).toBeLessThanOrEqual(20)
  })
  it('ranks markers in the order asked for', () => {
    expect(PRIORITY.invasion).toBeLessThan(PRIORITY.airstrike)
    expect(PRIORITY.airstrike).toBeLessThan(PRIORITY.occupation)
    expect(PRIORITY.occupation).toBeLessThan(PRIORITY.peacekeepers)
    expect(PRIORITY.peacekeepers).toBeLessThan(PRIORITY.advisory)
    expect(PRIORITY.advisory).toBeLessThan(PRIORITY.withdrawal)
  })
})
