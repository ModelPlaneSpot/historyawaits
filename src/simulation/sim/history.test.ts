import { describe, it, expect } from 'vitest'
import { produce } from 'immer'
import { createNewGame } from '../newGame'
import { advanceTurns, STAGES } from '../engine/turnEngine'
import { migrateSave } from '../migrateSave'
import { pushNews } from '../modules/news'
import { recordHistory, HISTORY_CAP } from './history'
import { rankMetric, snapshotForYear, METRICS, takeSnapshot } from './rankings'
import { MONTH_TICKS } from '.'
import type { WorldState } from '@/domain/schemas'

function seeded(seed = 7) {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

describe('living world: state, history, rankings (phase 1)', () => {
  it('a new game carries a sim record for every country', () => {
    const state = createNewGame('DEU')
    expect(state.sim).toBeDefined()
    for (const id of Object.keys(state.entities)) expect(state.sim!.nations[id]).toBeDefined()
    const de = state.sim!.nations.DEU
    // Real Factbook figures: Germany's rail network and ports.
    expect(de.infra.railKm).toBe(39379)
    expect(de.infra.commercialPorts).toBe(35)
    expect(de.infra.hsrKm).toBeGreaterThan(1000)
    expect(de.demo.lifeExpectancy).toBeGreaterThan(70)
  })

  it('a save from before the living world gets one when loaded', () => {
    const fresh = createNewGame('FRA')
    const old = { ...fresh } as WorldState
    delete old.sim
    const loaded = migrateSave(old)
    expect(loaded.sim?.nations.FRA).toBeDefined()
    expect(loaded.sim!.history).toEqual([])
  })

  it('every news item is filed in the history, with the story behind it', () => {
    let state = createNewGame('USA')
    state = advanceTurns(state, 30, seeded())
    const sim = state.sim!
    const recorded = new Set(sim.history.map((h) => h.newsId))
    const missing = state.news.filter((n) => n.turn > 0 && !recorded.has(n.id))
    expect(missing).toEqual([])
    for (const h of sim.history) {
      expect(h.title.length).toBeGreaterThan(0)
      expect(h.entityIds.length).toBeGreaterThan(0)
    }
  })

  it('records causes and consequences passed with the news, and links threads', () => {
    const state = produce(createNewGame('USA'), (d) => {
      pushNews(d, 1, 'Border Clash', 'Troops exchanged fire.', ['IND', 'PAK'], { category: 'military', importance: 'major', causes: ['A disputed patrol route'], consequences: ['Both sides mobilize'], threadId: 'X1' })
      pushNews(d, 2, 'Talks Begin', 'Envoys met.', ['IND', 'PAK'], { category: 'diplomacy', importance: 'medium', threadId: 'X1' })
    })
    const h = state.sim!.history.filter((x) => x.turn > 0)
    expect(h[0]).toMatchObject({ category: 'military', causes: ['A disputed patrol route'], consequences: ['Both sides mobilize'] })
    expect(h[1].relatedIds).toContain(h[0].id)
    expect(h[1].category).toBe('conference')
  })

  it('keeps the history bounded, dropping minor events before major ones', () => {
    const state = produce(createNewGame('USA'), (d) => {
      recordHistory(d, { turn: 0, category: 'war', importance: 'critical', entityIds: ['USA'], title: 'The big one', description: '' })
      for (let i = 0; i < HISTORY_CAP + 200; i++) recordHistory(d, { turn: i + 1, category: 'government', importance: 'minor', entityIds: ['USA'], title: `minor ${i}`, description: '' })
    })
    // Critical and major events do not count towards the limit.
    expect(state.sim!.history.filter((h) => h.importance === 'minor').length).toBeLessThanOrEqual(HISTORY_CAP)
    expect(state.sim!.history.some((h) => h.title === 'The big one')).toBe(true)
  })

  it('never drops a major event, even over a century, and keeps recording new ones', () => {
    const long = 'A long account of what happened, '.repeat(30)
    const state = produce(createNewGame('USA'), (d) => {
      for (let i = 0; i < HISTORY_CAP + 3000; i++) recordHistory(d, { turn: i, category: 'war', importance: i % 2 ? 'major' : 'minor', entityIds: ['USA'], title: `event ${i}`, description: long })
    })
    const h = state.sim!.history
    expect(h.filter((x) => x.importance === 'major').length).toBe(Math.floor((HISTORY_CAP + 3000) / 2))
    // The newest minor events are still there.
    expect(h.some((x) => x.title === `event ${HISTORY_CAP + 2998}`)).toBe(true)
    expect(h.length - h.filter((x) => x.importance === 'major').length).toBeLessThanOrEqual(HISTORY_CAP)
    // Old major events are shortened, recent ones keep their whole account.
    expect(h.find((x) => x.title === 'event 1')!.description.length).toBeLessThan(300)
    expect(h.find((x) => x.title === `event ${HISTORY_CAP + 2999}`)!.description).toBe(long)
  })

  it('processes the turn in the specified order of stages', () => {
    const ids = STAGES.map((s) => s.id)
    const order = ['budgets', 'programs', 'technology', 'markets', 'population', 'construction', 'domestic', 'politics', 'diplomacy', 'organizations', 'intelligence', 'crises', 'strategy', 'ai', 'military', 'events', 'rankings']
    const positions = order.map((id) => ids.indexOf(id))
    expect(positions.every((p) => p >= 0)).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
  })

  it('populations change every tick from births, deaths and migration', () => {
    const start = createNewGame('NGA')
    const end = advanceTurns(start, 61, seeded(3))
    const growth = end.entities.NGA.population.total / start.entities.NGA.population.total - 1
    // Nigeria grows ~2-2.5% a year (61 ticks is half a year); Japan shrinks.
    expect(growth).toBeGreaterThan(0.01)
    expect(growth).toBeLessThan(0.035)
    expect(end.entities.JPN.population.total).toBeLessThan(start.entities.JPN.population.total)
  }, 30000)

  it('ranks countries from live data and snapshots them monthly', () => {
    let state = createNewGame('USA')
    const gdp = rankMetric(state, 'gdp')
    expect(gdp[0].id).toBe('USA')
    expect(gdp[1].id).toBe('CHN')
    expect(rankMetric(state, 'population').slice(0, 2).map((r) => r.id).sort()).toEqual(['CHN', 'IND'])
    for (const m of METRICS) for (const r of rankMetric(state, m.id).slice(0, 3)) expect(Number.isFinite(r.value)).toBe(true)
    state = advanceTurns(state, MONTH_TICKS * 2, seeded())
    expect(state.sim!.snapshots.length).toBe(2)
    expect(snapshotForYear(state, 1)).not.toBeNull()
    const s = state.sim!.snapshots[0]
    expect(s.rows.USA.length).toBeGreaterThan(10)
  })

  it('keeps 24 months of snapshots, then one a year', () => {
    const state = produce(createNewGame('USA'), (d) => {
      for (let t = 10; t <= 1218 * 3; t += 10) {
        d.turn = t
        takeSnapshot(d)
      }
    })
    const n = state.sim!.snapshots.length
    expect(n).toBeGreaterThan(24)
    // 30 years of monthly snapshots: the last 24 months, then one per earlier year.
    expect(n).toBeLessThan(24 + 30)
  }, 30000)
})
