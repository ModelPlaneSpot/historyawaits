import { describe, expect, it } from 'vitest'
import { advanceConferences } from './conferences'
import { edit, game, seeded } from './testkit'
import { G7, prioritiesOf, SUMMITS } from './summits'

describe('the summit calendar', () => {
  const start = game('ISR')
  const year = edit(start, (d) => { const rng = seeded(7); for (let i = 0; i < 120; i++) { d.turn += 1; advanceConferences(d, d.turn, rng) } })
  const held = Object.values(year.sim!.conferences).filter((c) => c.series)

  it('holds each club\'s summit once a year, among its members', () => {
    for (const s of SUMMITS) {
      const c = held.filter((x) => x.series === s.id)
      expect(c.length, s.id).toBe(1)
      const members = new Set(s.members(start))
      for (const id of [c[0].hostId, ...c[0].invitedIds]) expect(members.has(id), `${s.id}: ${id}`).toBe(true)
    }
    const g7 = held.find((c) => c.series === 'G7')!
    expect(g7.title).toMatch(/G7 Summit/)
    expect([g7.hostId, ...g7.invitedIds].sort()).toEqual([...G7].sort())
  })
  it('builds the agenda from what the members came to discuss', () => {
    const nato = held.find((c) => c.series === 'NATO')!
    expect(nato.agenda[0]).toMatch(/^(Security cooperation|Sanctions|Ceasefire)/)
    const said = Object.values(nato.positions).filter((p) => p.startsWith('Came to discuss'))
    expect(said.length).toBeGreaterThan(5)
    const poland = prioritiesOf(start, 'POL', nato.participantIds)
    expect(prioritiesOf(start, 'NOR', nato.participantIds).some((p) => p.about === 'RUS')).toBe(true)
    void poland
    for (const c of held) {
      expect(c.agenda.length).toBeGreaterThan(0)
      for (const t of [...c.agenda, ...Object.values(c.positions), c.declaration ?? '']) expect(t).not.toMatch(/undefined|NaN/)
    }
  })
  it('votes on it and records the outcome', () => {
    for (const c of held) expect(['concluded', 'failed']).toContain(c.status)
    expect(held.some((c) => c.resolutions.some((r) => r.passed))).toBe(true)
  })
})
