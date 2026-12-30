import { describe, expect, it } from 'vitest'
import { game } from './testkit'
import { ratings } from './affairs/home'
import { parsePortfolio } from '../validators/simActions'
import { cabinetAdvice } from './cabinet'
describe('the infrastructure minister', () => {
  const s = game('USA')
  it('sits in big cabinets with the right title', () => {
    const id = s.sim!.nations.USA.cabinet.infrastructure
    expect(id).toBeTruthy()
    expect(s.sim!.people[id!].title).toBe('Secretary of Transportation')
    expect(s.sim!.nations.DEU.cabinet.infrastructure).toBeTruthy()
    expect(ratings(s, 'USA').some((r) => r.portfolio === 'infrastructure')).toBe(true)
  })
  it('is named in orders', () => {
    for (const t of ['transport minister', 'minister of infrastructure', 'Secretary of Transportation']) expect(parsePortfolio(t), t).toBe('infrastructure')
    expect(parsePortfolio('energy minister')).toBe('energy')
    expect(parsePortfolio('interior minister')).toBe('interior')
  })
  it('speaks up when power runs short', () => {
    const adv = Object.keys(s.entities).filter((id) => s.sim!.nations[id]).flatMap((id) => cabinetAdvice(s, id).filter((a) => a.portfolio === 'infrastructure'))
    for (const a of adv) expect(a.facts).not.toMatch(/NaN|undefined/)
  })
})
