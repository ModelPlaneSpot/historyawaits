import { describe, expect, it } from 'vitest'
import { adjustOpinion } from '../modules/diplomacy'
import { edit, game, seeded } from './testkit'
import { advanceNewBlocs } from './newBlocs'
import { changeConduct } from './relations'

describe('new blocs', () => {
  // Iran frightens the Gulf monarchies, which trust each other but share
  // no alliance against it (the GCC is regional, not a security pact).
  const s = edit(game('FRA'), (d) => {
    changeConduct(d, 'IRN', { aggression: 40 })
    for (const g of ['SAU', 'ARE', 'BHR', 'KWT', 'QAT']) {
      adjustOpinion(d, g, 'IRN', -60)
      d.entities.IRN.military.mobilizationLevel = 80
      for (const h of ['SAU', 'ARE', 'BHR', 'KWT', 'QAT']) if (g !== h) adjustOpinion(d, g, h, 40)
    }
    d.turn = 400
    advanceNewBlocs(d, d.turn, seeded(3))
  })
  const made = Object.values(s.sim!.orgs).filter((o) => o.against)
  it('countries that fear the same power and trust each other form a bloc against it', () => {
    const pact = made.find((o) => o.against === 'IRN')
    expect(pact, JSON.stringify(made.map((o) => [o.name, o.against]))).toBeTruthy()
    expect(pact!.memberIds.length).toBeGreaterThanOrEqual(3)
    expect(pact!.memberIds).not.toContain('FRA')
    for (const m of pact!.memberIds) expect(['SAU', 'ARE', 'BHR', 'KWT', 'QAT', 'OMN', 'JOR', 'ISR', 'EGY', 'IRQ', 'AZE', 'TUR', 'PAK', 'AFG', 'ARM', 'TKM']).toContain(m)
    expect(s.news.some((n) => n.headline.includes(pact!.name))).toBe(true)
  })
  it('the power answers with its own friends, if it has any', () => {
    const counter = made.find((o) => o.against && o.against !== 'IRN')
    if (counter) {
      expect(counter.founderId).toBe('IRN')
      expect(counter.memberIds.length).toBeGreaterThanOrEqual(2)
    }
  })
  it('nothing new forms within two years', () => {
    const again = edit(s, (d) => { d.turn += 100; advanceNewBlocs(d, d.turn, seeded(4)) })
    expect(Object.keys(again.sim!.orgs).length).toBe(Object.keys(s.sim!.orgs).length)
  })
})
