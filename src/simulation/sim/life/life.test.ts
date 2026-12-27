import { describe, expect, it } from 'vitest'
import { advanceTurns } from '../../engine/turnEngine'
import { edit, game, me, nat, say, seeded } from '../testkit'
import { advanceLife, advanceNotes, celebrating, condemn, creditOf, embassiesIn, grieve, hasEmbassy, isMourning, isRecalled, leaderApproval, lifeOf, NATIONAL_DAY, nextNationalDay, openAid, openProtests, planVisit, protest, requestAid, reshuffles, unmourned, visaRule } from './index'
import { newRound } from '../order/base'
import { die } from '../people'
import { leaderOf } from '../order/leaders'
import { remember } from '../relations'
import { opinionOf } from '../negotiation'
import { ensureSim } from '../index'

const start = game('DEU')
const year = advanceTurns(start, 60, seeded(3))
const done = async (t: string, s = start) => { const { r } = await say(t, s); expect(r.ok, t).toBe(true); return r.state }

describe('embassies', () => {
  it('starts with networks that fit the size of each country', () => {
    expect(hasEmbassy(start, 'DEU', 'FRA')).toBe(true)
    expect(hasEmbassy(start, 'USA', 'IRN')).toBe(false)
    const n = (id: string) => start.sim!.life!.posts[id].length
    expect(n('USA')).toBeGreaterThan(n('KEN'))
    expect(n('KEN')).toBeGreaterThan(n('TUV'))
    expect(embassiesIn(start, 'DEU')).toContain('FRA')
  })
  it('opens, closes and recalls by order', async () => {
    const shut = await done('close our embassy in Russia')
    expect(hasEmbassy(shut, 'DEU', 'RUS')).toBe(false)
    expect(opinionOf(shut, 'RUS', 'DEU')).toBeLessThan(opinionOf(start, 'RUS', 'DEU'))
    expect(hasEmbassy(await done('open an embassy in Russia', shut), 'DEU', 'RUS')).toBe(true)
    expect(isRecalled(await done('recall our ambassador from Russia'), 'DEU', 'RUS')).toBe(true)
  })
})

describe('visits', () => {
  it('receives a leader who asked, or turns them away', async () => {
    const s = edit(start, (d) => { planVisit(d, 'FRA', 'DEU', d.turn + 20, 'asked') })
    const yes = advanceTurns(await done('accept the visit of France', s), 6, seeded())
    expect(yes.sim!.life!.visits.find((v) => v.guestId === 'FRA' && v.hostId === 'DEU')!.status).toBe('done')
    const no = await done('decline the visit', s)
    expect(opinionOf(no, 'FRA', 'DEU')).toBeLessThan(opinionOf(s, 'FRA', 'DEU'))
  })
  it('records our own visits', async () => {
    expect((await done('visit France')).sim!.life!.visits.at(-1)).toMatchObject({ guestId: 'DEU', hostId: 'FRA', status: 'done' })
  })
})

describe('national days, parades and mourning', () => {
  it('knows the national day of every country', () => {
    const none = Object.values(start.entities).filter((e) => e.territoryRegionIds.length && !NATIONAL_DAY[e.id]).map((e) => e.id)
    expect(none).toEqual(['GAZ'])
    for (const d of Object.values(NATIONAL_DAY)) expect(new Date(`2028-${d.md}T00:00:00Z`).toISOString().slice(5, 10)).toBe(d.md)
  })
  it('celebrates each once a year', () => {
    const n = nextNationalDay('DEU', 0)!
    expect(celebrating(n.turn)).toContain('DEU')
    let k = 0
    for (let t = 1; t <= 121; t++) if (celebrating(t).includes('DEU')) k++
    expect(k).toBe(1)
  })
  it('holds a parade, but not twice in a row', async () => {
    const s = await done('hold a military parade')
    expect(me(s).military.morale).toBeGreaterThan(me(start).military.morale)
    expect(s.sim!.life!.parades.at(-1)!.countryId).toBe('DEU')
    expect((await say('hold a military parade', s)).r.ok).toBe(false)
  })
  it('mourns real losses and is doubted without one', async () => {
    const s = edit(start, (d) => grieve(d, 'DEU', 400, 'the death of 400 people', d.turn))
    expect(unmourned(s, 'DEU')).toHaveLength(1)
    const m = await done('declare 7 days of national mourning', s)
    expect(isMourning(m, 'DEU')).toBe(true)
    expect(unmourned(m, 'DEU')).toHaveLength(0)
    expect(nat(m).politics.decisionMood).toBeGreaterThan(nat(await done('declare national mourning')).politics.decisionMood)
    expect((await say('hold a military parade', m)).r.ok).toBe(false)
  })
  it('lets other countries mourn their leader', () => {
    const s = edit(start, (d) => die(d, leaderOf(d, 'FRA')!, d.turn))
    expect(isMourning(advanceTurns(s, 1, seeded()), 'FRA')).toBe(true)
  })
})

describe('protests, condemnations and statements', () => {
  it('answers a protest to us', async () => {
    const s = edit(start, (d) => { protest(d, 'POL', 'DEU', 'it closed the border', d.turn) })
    expect(openProtests(s)).toHaveLength(1)
    const sorry = await done('express regret over the protest of Poland', s)
    const no = await done('reject the protest of Poland', s)
    expect(openProtests(sorry)).toHaveLength(0)
    expect(opinionOf(sorry, 'POL', 'DEU')).toBeGreaterThan(opinionOf(no, 'POL', 'DEU'))
  })
  it('protests over what the other side did, not over our own deeds', () => {
    const s = edit(start, (d) => { for (const id of ['POL', 'CZE', 'AUT', 'NLD', 'BEL', 'DNK', 'FRA', 'ITA']) remember(d, id, 'DEU', 'dispute', -8, `${d.entities[id].name} seizes a ship from Germany`, d.turn); advanceNotes(newRound(d, d.turn, () => 0)) })
    expect(openProtests(s)).toHaveLength(0)
    const t = edit(start, (d) => { remember(d, 'POL', 'DEU', 'dispute', -8, 'Germany seizes a ship from Poland', d.turn); advanceNotes(newRound(d, d.turn, () => 0)) })
    expect(openProtests(t)[0].why).toBe('Germany seizes a ship from Poland')
  })
  it('has many countries condemn an attack', () => {
    const s = edit(start, (d) => { remember(d, 'UKR', 'RUS', 'invasion', -45, 'Attacked us', d.turn); advanceNotes(newRound(d, d.turn, () => 0)) })
    const n = s.sim!.life!.notes.find((x) => x.kind === 'condemnation' && x.toId === 'RUS')!
    expect(n.fromIds.length).toBeGreaterThan(3)
    expect(n.fromIds).not.toContain('DEU')
  })
  it('costs the condemned their standing', () => {
    const s = edit(start, (d) => condemn(d, ['FRA', 'GBR'], 'RUS', 'a test', d.turn))
    expect(opinionOf(s, 'FRA', 'RUS')).toBeLessThan(opinionOf(start, 'FRA', 'RUS'))
  })
  it('lets our leader speak', async () => {
    const s = await done('make a statement supporting Ukraine')
    expect(s.sim!.life!.statements.at(-1)).toMatchObject({ countryId: 'DEU', tone: 'support', aboutId: 'UKR' })
    expect(opinionOf(s, 'UKR', 'DEU')).toBeGreaterThan(opinionOf(start, 'UKR', 'DEU'))
  })
})

describe('aid', () => {
  it('moves the money when we agree', async () => {
    const s = edit(start, (d) => { requestAid(d, 'KEN', 'DEU', 'humanitarian', 5e7, 'food', d.turn) })
    expect(openAid(s)).toHaveLength(1)
    const y = await done('grant the aid request of Kenya', s)
    expect(y.entities.KEN.economy.treasuryUsd - s.entities.KEN.economy.treasuryUsd).toBeCloseTo(5e7, -2)
    expect(me(s).economy.treasuryUsd - me(y).economy.treasuryUsd).toBeCloseTo(5e7, -2)
    const n = await done('decline the aid request of Kenya', s)
    expect(opinionOf(n, 'KEN', 'DEU')).toBeLessThan(opinionOf(y, 'KEN', 'DEU'))
  })
})

describe('visas and scholarships', () => {
  it('changes entry rules within the law of the union', async () => {
    expect(visaRule(start, 'DEU', 'FRA')).toBe('free')
    expect((await say('introduce visas for citizens of France', start)).r.ok).toBe(false)
    const s = await done('ban entry for citizens of Russia')
    expect(visaRule(s, 'DEU', 'RUS')).toBe('banned')
    expect(nat(s).culture!.visitorsM).toBeLessThan(nat(start).culture!.visitorsM)
    expect(visaRule(await done('abolish visas for India'), 'DEU', 'IND')).toBe('free')
  })
  it('offers and ends scholarships', async () => {
    const s = await done('offer 5000 scholarships to students from Kenya')
    expect(s.sim!.life!.scholarships.at(-1)).toMatchObject({ fromId: 'DEU', toId: 'KEN', seats: 5000 })
    expect((await done('end the scholarships for Kenya', s)).sim!.life!.scholarships.some((x) => x.toId === 'KEN')).toBe(false)
  })
})

describe('leaders, ratings, works and cabinets', () => {
  it('gives every leader an approval and every country a rating', () => {
    for (const id of ['DEU', 'USA', 'KEN']) { expect(leaderApproval(year, id)).toBeGreaterThan(0); expect(creditOf(year, id)!.label).toMatch(/^[A-D]/) }
  })
  it('derives the outlook from the movement of the score', () => {
    const at = (d: number) => creditOf(edit(year, (s) => { const f = s.sim!.nations.DEU.finance!; lifeOf(s).marks.DEU.credit = Array(7).fill(f.rating - d) }), 'DEU')!.outlook
    expect([at(2), at(0), at(-2)]).toEqual(['positive', 'stable', 'negative'])
  })
  it('records a reshuffle as one change', async () => {
    const r = reshuffles(await done('reshuffle the cabinet'))[0]
    expect(r.countryId).toBe('DEU')
    expect(r.changes.length).toBeGreaterThan(1)
  })
  it('fills the world with life within half a year', () => {
    const l = year.sim!.life!
    for (const k of ['visits', 'statements', 'works', 'parades', 'cabinet', 'aid'] as const) expect(l[k].length, k).toBeGreaterThan(0)
    const w = l.works[0]
    expect(year.entities[w.countryId].projects!.some((p) => p.startTurn === w.turn)).toBe(true)
  })
  it('copes with a country that has no records yet', () => {
    const s = edit(start, (d) => { delete d.sim!.nations.KEN; d.sim!.life!.aid = [] })
    expect(() => edit(s, (d) => advanceLife(d, 10, true, seeded()))).not.toThrow()
    for (let i = 0; i < 5; i++) expect(() => edit(s, (d) => advanceLife(d, 10, true, seeded(i + 20)))).not.toThrow()
  })
  it('is added to older saves', () => {
    const old = edit(start, (d) => { delete d.sim!.life; d.sim!.version = 21 })
    ensureSim(old)
    expect(Object.keys(old.sim!.life!.posts).length).toBeGreaterThan(150)
  })
})
