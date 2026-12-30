import { describe, expect, it } from 'vitest'
import { edit, game } from './testkit'
import { holdElection } from './politics'
import { electorateShares } from './electorate'

describe('elections broken down', () => {
  for (const id of ['DEU', 'GBR', 'ISR', 'USA', 'AUS']) {
    it(`${id}: who voted for whom adds up to the result`, () => {
      const s = edit(game('FRA'), (d) => { holdElection(d, d.entities[id], d.turn + 1) })
      const r = s.sim!.nations[id].politics.lastElection!
      expect(r).toBeTruthy()
      expect(r.turnoutPct).toBeGreaterThan(30)
      expect(r.turnoutPct).toBeLessThan(96)
      if (id === 'AUS') expect(r.turnoutPct).toBeGreaterThan(80)
      const w = electorateShares(s, s.entities[id])
      for (const set of [['young', 'middle', 'old'], ['cities', 'country'], ['poorer', 'richer']]) {
        const groups = r.groups.filter((g) => set.includes(g.id))
        expect(groups.length).toBe(set.length)
        for (const g of groups) expect(Object.values(g.votes).reduce((a, b) => a + b, 0)).toBeCloseTo(100, 0)
        for (const [pid, v] of Object.entries(r.shares)) {
          const back = groups.reduce((a, g) => a + w[g.id] * g.votes[pid], 0) / groups.reduce((a, g) => a + w[g.id], 0)
          expect(Math.abs(back - v), `${id} ${pid}`).toBeLessThan(1.2)
        }
      }
      expect(r.reasons[0]).toMatch(/approval/)
      expect(Object.keys(r.poll).length).toBeGreaterThan(1)
    })
  }
  it('young and city voters lean to socially liberal parties', () => {
    const s = edit(game('FRA'), (d) => { holdElection(d, d.entities.DEU, d.turn + 1) })
    const r = s.sim!.nations.DEU.politics.lastElection!
    const parties = s.entities.DEU.parties.filter((p) => r.shares[p.id] > 3)
    const lib = [...parties].sort((a, b) => b.ideology.socialLiberal - a.ideology.socialLiberal)[0]
    const nat = [...parties].sort((a, b) => b.ideology.nationalism - a.ideology.nationalism)[0]
    const g = (gid: string) => r.groups.find((x) => x.id === gid)!.votes
    expect(g('young')[lib.id]).toBeGreaterThan(g('old')[lib.id])
    expect(g('country')[nat.id]).toBeGreaterThan(g('cities')[nat.id])
  })
})
