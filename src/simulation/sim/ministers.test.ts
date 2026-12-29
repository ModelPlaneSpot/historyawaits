import { describe, expect, it } from 'vitest'
import { WorldState as Schema } from '@/domain/schemas'
import { advanceTurns } from '../engine/turnEngine'
import { advanceMinisters, cabinetScore, RATING } from './ministers'
import { edit, game, seeded } from './testkit'

describe('minister performance', () => {
  const start = game('GBR')
  const later = advanceTurns(start, 240, seeded(9))
  const ministers = Object.values(later.sim!.people).filter((p) => p.role === 'minister' && p.status === 'active' && p.alive)

  it('judges every minister each month', () => {
    expect(Schema.safeParse(later).success).toBe(true)
    const judged = ministers.filter((p) => p.perf && p.perf.months > 0)
    expect(judged.length / ministers.length).toBeGreaterThan(0.9)
    for (const p of judged) { expect(p.perf!.score).toBeGreaterThanOrEqual(0); expect(p.perf!.score).toBeLessThanOrEqual(100) }
    expect(cabinetScore(later, 'GBR')).not.toBeNull()
  })
  it('spreads ministers over the ratings, leaning to competence', () => {
    const r = new Set(ministers.filter((p) => p.perf?.months).map((p) => RATING(p.perf!.score)))
    expect(r.size).toBeGreaterThanOrEqual(3)
    const gap = ministers.filter((p) => p.perf?.months).reduce((a, p) => a + Math.abs(p.perf!.score - p.competence), 0) / ministers.length
    expect(gap).toBeLessThan(25)
  })
  it('keeps a record of results', () => {
    expect(ministers.some((p) => (p.perf?.log.length ?? 0) > 0)).toBe(true)
  })
  it('blames the finance minister when inflation soars', () => {
    const d = edit(start, (s) => advanceMinisters(s, s.turn))
    const fin = () => d.sim!.people[d.sim!.nations.GBR.cabinet.finance!]
    const before = fin().perf!.score
    for (let i = 1; i <= 4; i++) { d.entities.GBR.economy.inflationPct += 4; d.entities.GBR.economy.debtToGdpPct += 3; advanceMinisters(d, d.turn + i * 10) }
    expect(fin().perf!.score).toBeLessThan(before - 15)
    expect(fin().perf!.log.some((x) => !x.good && /Inflation/.test(x.text))).toBe(true)
  })
  it('lets AI governments dismiss failing ministers', () => {
    const d = edit(start, (s) => advanceMinisters(s, s.turn))
    const id = d.sim!.nations.FRA.cabinet.interior!
    for (let i = 1; i <= 24 && d.sim!.nations.FRA.cabinet.interior === id; i++) { d.entities.FRA.population.unrest = Math.min(100, d.entities.FRA.population.unrest + 9); advanceMinisters(d, d.turn + i * 10) }
    expect(d.sim!.nations.FRA.cabinet.interior).not.toBe(id)
    expect(d.sim!.people[id].status).toBe('dismissed')
  })
})
