import { describe, expect, it } from 'vitest'
import type { WorldState } from '@/domain/schemas'
import { edit, game, seeded } from '../testkit'
import { advanceOrder, agreement, allVotes, orderOf, partnersOf, propose, recordOf, tallyOf, votingBlocs } from '.'

const months = (s: WorldState, n: number, seed = 5) => edit(s, (d) => { const rng = seeded(seed); for (let i = 1; i <= n; i++) { d.turn += 10; advanceOrder(d, d.turn, rng) } })

describe('voting records', () => {
  // Three General Assembly votes, held by the simulation.
  const d = (() => {
    let s = structuredClone(game('USA'))
    for (const [k, ids] of [['condemn', ['RUS']], ['humanitarian', ['YEM']], ['condemn', ['PRK']], ['sanctions', ['IRN']]] as const) {
      const x = propose(s, k, [...ids], 'USA', 'test', s.turn)
      x.council = false
      s = months(s, 3)
    }
    return s
  })()
  const votes = allVotes(d)

  it('lists every vote held, newest first', () => {
    expect(votes.length).toBeGreaterThanOrEqual(4)
    expect(votes[0].turn).toBeGreaterThanOrEqual(votes[votes.length - 1].turn)
    expect(orderOf(d).un.resolutions.filter((x) => x.passed !== null).length).toBe(votes.filter((v) => v.kind !== 'conference').length)
  })
  it('keeps each government’s record and tally', () => {
    const r = recordOf(d, 'FRA', votes)
    expect(r.length).toBeGreaterThanOrEqual(4)
    const t = tallyOf(d, 'FRA', votes)
    expect(t.yes + t.no + t.abstain).toBe(t.total)
    expect(recordOf(d, 'RUS', votes).find((v) => v.subjectIds.includes('RUS') && v.title.startsWith('Condemning'))?.votes.RUS).toBe('no')
  })
  it('finds who votes alike', () => {
    expect(agreement('USA', 'USA', votes)!.pct).toBe(100)
    const p = partnersOf(d, 'USA', votes)
    expect(p.length).toBeGreaterThan(100)
    const at = (id: string) => p.findIndex((x) => x.id === id)
    expect(at('GBR')).toBeLessThan(at('PRK'))
    expect(p[0].pct).toBeGreaterThanOrEqual(p[p.length - 1].pct)
  })
  it('groups governments into voting blocs', () => {
    // The United States is the player here: votes the player never cast count
    // as abstentions, which says nothing about where it stands.
    const b = votingBlocs(d, votes.filter((v) => v.votes.USA && v.votes.USA !== 'abstain'))
    const west = b.find((x) => x.leaderId === 'USA')!
    expect(west.memberIds[0]).toBe('USA')
    expect(west.memberIds).toContain('CAN')
    for (const p of ['CHN', 'RUS']) expect(b.find((x) => x.leaderId === p)?.memberIds ?? []).not.toContain('GBR')
    expect(b.flatMap((x) => x.memberIds).filter((x) => x === 'FRA')).toHaveLength(1)
  })
  it('is empty before any vote', () => {
    expect(allVotes(game('DEU'))).toEqual([])
  })
})
