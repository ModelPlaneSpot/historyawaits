import { describe, expect, it } from 'vitest'
import { WorldState } from '@/domain/schemas'
import { advanceTurn, advanceTurns } from '../../engine/turnEngine'
import { edit, game, parse, say, seeded } from '../testkit'
import { yearOf } from '../people'
import { ambassadorOf, amend, chairOf, closeSession, councilOf, countUp, draftsIn, electSeats, isAbsent, isBinding, nextSpeaker, openSession, openSessions, orderOf, permanent, positionOn, propose, seating, sessionsOf, statusOf, takesPart, unGroup, unOf, votersOf, wantsFloor } from './index'

const fra = game('FRA')
const note = (a: unknown) => String((a as { note?: string })?.note)

describe('the hall', () => {
  it('has a place for every country, once', () => {
    const l = seating(fra)
    expect(l).toHaveLength(Object.keys(fra.entities).length)
    expect(new Set(l.map((x) => x.id)).size).toBe(l.length)
    expect(l.filter((x) => x.status === 'member')).toHaveLength(193)
    expect(statusOf(fra, 'VAT')).toBe('observer')
    expect(statusOf(fra, 'TWN')).toBe('guest')
  })
  it('starts with the real Council, presidency and terms of January 2027', () => {
    const u = orderOf(fra).un
    expect([...u.seats].sort()).toEqual(['AUT', 'BHR', 'COD', 'COL', 'KGZ', 'LBR', 'LVA', 'PRT', 'TTO', 'ZWE'])
    expect(u.president?.countryId).toBe('BGD')
    expect(u.assembly).toBe(81)
    expect(councilOf(fra)).toHaveLength(15)
  })
  it('replaces five members a year, from the same regional groups', () => {
    const d = structuredClone(fra)
    const old = [...orderOf(d).un.seats]
    const turn = Array.from({ length: 140 }, (_, i) => i).find((t) => yearOf(t) === 2028)!
    const now = electSeats(d, turn)
    expect(now).toHaveLength(10)
    expect(now.filter((id) => old.includes(id)).sort()).toEqual(['AUT', 'KGZ', 'PRT', 'TTO', 'ZWE'])
    const n = (g: string) => now.filter((id) => unGroup(d, id) === g).length
    expect([n('African'), n('Asia-Pacific'), n('Eastern European'), n('Latin American and Caribbean'), n('Western European and other')]).toEqual([3, 2, 1, 2, 2])
    expect(now.some((id) => permanent(d).includes(id))).toBe(false)
  })
  it('gives every delegation an ambassador who stays the same', () => {
    for (const { id } of seating(fra)) expect(ambassadorOf(fra, id).name.length).toBeGreaterThan(3)
    expect(ambassadorOf(fra, 'DEU')).toEqual(ambassadorOf(structuredClone(fra), 'DEU'))
  })
})

describe('votes', () => {
  it('counts four ways to vote, and adds up', () => {
    const d = structuredClone(fra)
    const x = propose(d, 'climate', [], 'FRA', 'test', d.turn)
    const c = countUp(d, x)
    expect(c.yes.length + c.no.length + c.abstain.length + c.absent.length).toBe(votersOf(d, x).length)
    for (const id of ['SAU', 'KWT', 'RUS']) expect(c.yes).not.toContain(id)
    expect(c.no).toContain('KWT')
    expect(c.absent.length).toBeGreaterThan(0)
    expect(isAbsent(d, x, 'FRA')).toBe(false)
  })
  it('allies do not vote as one', () => {
    const d = structuredClone(fra)
    const x = propose(d, 'sanctions', ['CHN'], 'USA', 'test', d.turn, false)
    const nato = d.sim!.orgs.NATO.memberIds.filter((id) => d.entities[id])
    expect(new Set(nato.map((id) => positionOn(d, x, id).vote)).size).toBeGreaterThan(1)
  })
  it('the score is the sum of what a country weighed', () => {
    const d = structuredClone(fra)
    const x = propose(d, 'condemn', ['RUS'], 'FRA', 'test', d.turn)
    amend(d, x, 'FRA', 'soften', d.turn)
    for (const id of ['DEU', 'IND', 'BRA']) { const p = positionOn(d, x, id); expect(p.parts.reduce((a, [v]) => a + v, 0)).toBeCloseTo(p.score, 1) }
  })
  it('only the Council binds: the Assembly recommends', () => {
    const d = structuredClone(fra)
    expect(isBinding(propose(d, 'sanctions', ['RUS'], 'USA', 'test', d.turn))).toBe(true)
    expect(isBinding(propose(d, 'sanctions', ['RUS'], 'USA', 'test', d.turn, false))).toBe(false)
    expect(isBinding(propose(d, 'talks', ['IND', 'PAK'], 'USA', 'test', d.turn, true))).toBe(false)
  })
})

describe('meetings', () => {
  it('only those with a reason speak, each once, and nothing in the text is broken', () => {
    const d = structuredClone(fra)
    for (const [k, ids] of [['emergency', ['RUS', 'UKR']], ['security', ['IRN']], ['economy', []], ['climate', []], ['humanitarian', ['SDN']], ['territory', ['IND', 'PAK']], ['sanctions', ['PRK']], ['nuclear', []], ['general', []]] as const) {
      const x = openSession(d, k, [...ids], 'FRA', d.turn)
      expect(wantsFloor(d, x).length).toBeLessThan(k === 'general' ? 201 : 130)
      for (let i = 0; i < 20; i++) if (!nextSpeaker(d, x, d.turn)) break
      expect(x.speeches.length).toBeGreaterThan(2)
      expect(x.speeches.length).toBeLessThanOrEqual(14)
      expect(new Set(x.speeches.map((s) => s.countryId)).size).toBe(x.speeches.length)
      expect(new Set(x.speeches.map((s) => s.text)).size).toBe(x.speeches.length)
      expect(JSON.stringify(x)).not.toMatch(/undefined|NaN|\[object|the the /)
      expect(closeSession(d, x, d.turn)).toBeTruthy()
    }
    expect(openSessions(d)).toHaveLength(0)
    expect(WorldState.safeParse(d).success).toBe(true)
  })
  it('every draft is debated, and the result is read out', () => {
    let d = structuredClone(fra)
    const x = propose(d, 'humanitarian', ['YEM'], 'FRA', 'test', d.turn)
    expect(sessionsOf(d).find((s) => s.id === x.sessionId)?.aboutIds).toEqual(['YEM'])
    const rng = seeded(3)
    for (let i = 0; i < 30; i++) d = advanceTurn(d, rng)
    const s = sessionsOf(d).find((z) => z.id === x.sessionId)!
    expect(s.closedTurn).not.toBeNull()
    expect(s.chair.some((c) => c.text.includes('result of the vote'))).toBe(true)
    expect(draftsIn(d, s)[0].absent).toBeDefined()
  })
  it('over a year: a new presidency, a general debate, valid and small records', () => {
    const d = advanceTurns(fra, 125, seeded(5))
    const u = orderOf(d).un
    expect(u.assembly).toBe(82)
    expect(unGroup(d, u.president!.countryId)).toBe('Eastern European')
    expect(u.chief?.acting).toBeUndefined()
    expect(sessionsOf(d).some((s) => s.kind === 'general' && s.speeches.length > 6)).toBe(true)
    expect(WorldState.safeParse(d).success).toBe(true)
    expect(JSON.stringify(u.sessions).length).toBeLessThan(150000)
  }, 60000)
  it('an old save gets the hall without losing its Council or drafts', () => {
    const d = edit(fra, (s) => { const u = orderOf(s).un; propose(s, 'condemn', ['RUS'], 'USA', 'old', 0); delete u.sessions; delete u.terms; delete u.president; delete u.assembly; delete u.chief; delete u.seatYear; delete u.resolutions[0].sessionId; u.seats = ['DZA', 'GHA', 'JPN', 'QAT', 'KWT', 'CRI', 'COL', 'DNK', 'IRL', 'LBY']; s.sim!.version = 25 })
    const n = advanceTurn(d, seeded(1))
    expect(orderOf(n).un.seats).toContain('GHA')
    expect(orderOf(n).un.resolutions).toHaveLength(1)
    expect(chairOf(n, false).name).toBeTruthy()
    expect(WorldState.safeParse(n).success).toBe(true)
  })
})

describe('orders in the hall', () => {
  it.each<[string, string]>([
    ['call an emergency meeting of the UN Security Council on Ukraine', 'un_session|emergency UKR'], ['open a UN session on climate change', 'un_session|climate'], ['call a UN meeting on the territorial dispute between India and Pakistan', 'un_session|territory IND PAK'],
    ['propose a UN resolution for negotiations between India and Pakistan', 'un_propose|talks IND PAK'], ['propose a UN resolution on climate change', 'un_propose|climate'], ['propose a UN resolution for a development fund', 'un_propose|development'],
  ])('understands "%s"', async (t, want) => expect(note(await parse(t, fra))).toBe(want))
  it('understands orders about an open meeting and draft', async () => {
    const d = structuredClone(fra)
    const x = propose(d, 'condemn', ['RUS'], 'FRA', 'test', d.turn)
    const s = x.sessionId!
    for (const [t, want] of [['next speaker at the UN', `un_next|${s}`], ['ask Germany to speak at the UN', `un_hear|${s}`], ['ask for the floor at the UN', `un_floor|${s}`], ['speak at the UN for the resolution: "Peace needs courage, and patience."', `un_speak|${s} for Peace needs courage, and patience.`], ['invite Brazil to the UN meeting', `un_invite|${s}`], ['soften the UN draft', `un_amend|${x.id} soften`], ['put the UN draft to the vote', `un_ballot|${x.id}`], [`close the UN meeting`, `un_close|${s}`]]) expect(note(await parse(t, d))).toBe(want)
  })
  it('a whole sitting: call, speak, hear, invite, amend, vote', async () => {
    let s = (await say('propose a UN resolution for a development fund', fra)).r.state
    const x = () => orderOf(s).un.resolutions[0]
    const go = async (t: string) => { const { r } = await say(t, s); expect(r.ok, `${t}: ${r.message}`).toBe(true); s = r.state; return r.message }
    expect(await go('speak at the UN for the resolution: "Hunger is a decision."')).toMatch(/spoke in favour/)
    expect(sessionsOf(s)[0].speeches[0].text).toBe('Hunger is a decision.')
    expect(await go('ask Germany to speak at the UN')).toMatch(/Germany/)
    await go('invite Taiwan to the UN meeting')
    expect(takesPart(s, sessionsOf(s)[0])).toContain('TWN')
    expect(await go('next speaker at the UN')).toMatch(/Taiwan/)
    await go('soften the UN draft')
    expect(x().amendments).toHaveLength(1)
    expect(await go('put the UN draft to the vote')).toMatch(/Adopted as resolution/)
    expect(x().passed).toBe(true)
    expect(s.turn).toBe(fra.turn)
  })
  it('a country without a seat cannot vote in the Council, a guest cannot call meetings', async () => {
    const twn = game('TWN')
    expect((await say('open a UN session on climate change', twn)).r.ok).toBe(false)
    const deu = structuredClone(game('DEU'))
    const x = propose(deu, 'sanctions', ['RUS'], 'USA', 'test', deu.turn)
    expect((await say(`vote yes on UN draft ${x.id}`, deu)).r.ok).toBe(false)
    expect(unOf(deu)!.vetoIds).not.toContain('DEU')
  })
})
