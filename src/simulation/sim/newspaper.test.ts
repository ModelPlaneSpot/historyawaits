import { describe, expect, it } from 'vitest'
import { produce } from 'immer'
import { createNewGame } from '../newGame'
import { advanceTurns } from '../engine/turnEngine'
import { printEdition } from './newspaper'
import { computeLayer } from '@/ui/map/mapLayers'

let seed = 9
const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
const start = createNewGame('FRA')
const later = advanceTurns(start, 30, rng)

describe('newspaper', () => {
  it('prints an edition only from the turn\'s own history records', () => {
    const s = produce(later, (d) => { printEdition(d, start.turn) })
    const ed = s.sim!.editions.at(-1)!
    expect(ed.articles.length).toBeGreaterThan(0)
    expect(ed.articles.length).toBeLessThanOrEqual(12)
    for (const a of ed.articles) {
      const h = s.sim!.history.find((x) => x.id === a.historyId)!
      expect(h).toBeTruthy()
      expect(h.turn).toBeGreaterThan(start.turn)
      expect(a.headline).toBe(h.title)
      expect(['world', 'markets', 'defense', 'regional', 'science']).toContain(a.masthead)
      for (const f of [a.lede, a.background, a.why, a.reactions, a.outlook]) expect(f.length).toBeGreaterThan(5)
    }
    // No two articles of the same story thread.
    const threads = ed.articles.map((a) => s.sim!.history.find((x) => x.id === a.historyId)!.threadId).filter(Boolean)
    expect(new Set(threads).size).toBe(threads.length)
    // The most important record leads.
    const rank = { critical: 4, major: 3, medium: 2, minor: 1 }
    expect(rank[ed.articles[0].importance]).toBe(Math.max(...ed.articles.map((a) => rank[a.importance])))
  })

  it('keeps the last eight editions, and prints nothing for an empty turn', () => {
    const s = produce(later, (d) => { for (let i = 0; i < 11; i++) printEdition(d, start.turn) })
    expect(s.sim!.editions).toHaveLength(8)
    const none = produce(later, (d) => { expect(printEdition(d, d.turn)).toBeNull() })
    expect(none.sim!.editions).toHaveLength(later.sim!.editions.length)
  })
})

describe('map layers', () => {
  const lum = (c: string) => parseInt(c.slice(1, 3), 16) + parseInt(c.slice(3, 5), 16) + parseInt(c.slice(5, 7), 16)
  it('colours every country by the measure', () => {
    expect(computeLayer(start, 'political')).toBeNull()
    const eco = computeLayer(start, 'economy')!
    expect(eco.colors.size).toBe(Object.keys(start.entities).length)
    expect(lum(eco.colors.get('CHE')!)).toBeGreaterThan(lum(eco.colors.get('BDI')!))
    const pop = computeLayer(start, 'population')!
    expect(lum(pop.colors.get('IND')!)).toBeGreaterThan(lum(pop.colors.get('ISL')!))
    expect(pop.values.get('IND')).toMatch(/million people/)
  })

  it('relations diverge around neutral from the player\'s view; crises show only parties', () => {
    const rel = computeLayer(start, 'relations')!
    expect(rel.colors.get('FRA')).toBe('#efefef')
    expect(rel.values.get('DEU')).toMatch(/Opinion/)
    const cr = computeLayer(start, 'crises')!
    for (const [id, v] of cr.values) if (v === 'No crisis') expect(cr.colors.get(id)).toBe('#262c33')
  })
})
