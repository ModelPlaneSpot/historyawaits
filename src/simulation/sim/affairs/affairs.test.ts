import { describe, expect, it } from 'vitest'
import { DIARY_KIND_IDS, WorldState, type Portfolio, type RenewItem } from '@/domain/schemas'
import { advanceTurns } from '../../engine/turnEngine'
import { diaryOf } from '../diary'
import { KINDS } from '../diary/data'
import type { Day } from '../diary/base'
import { ensureSim } from '../index'
import { opinionOf } from '../negotiation'
import { newRound } from '../order/base'
import { orderOf } from '../order'
import { advanceUn } from '../order/un'
import { conductOf } from '../relations'
import { peopleOf } from '../people'
import { holdElection } from '../politics'
import { regionalGovernment } from '../regions'
import { direct, edit, game, me, nat, parse, say, seeded } from '../testkit'
import { buildDispatch } from '../../modules/dispatch'
import { applyRecognize } from '../../modules/diplomacy'
import {
  accuse, advanceAffairs, affairsOf, armsExports, awayNow, ballots, bankruptcyRisk, breaches, capitalRanking, changeFlag, charges, currencies, debtOf, designIn, fleetsOf, forecast, forecasts, GOALS, holdRegional, identityOf, investigate, inquiries, investors,
  joinParties, lastVotes, mediate, meet, ministers, moveCompany, noteBallot, openRows, pledgesOf, poll, promise, promises, ratings, recognizedBy, renewals, RENEW, SEAS, seaIn, sendFleet, shipsFree, startRenewal, succession, sympathy, trustIn, unReport, UNIVERSITIES, universities, voteRecord,
  WORKS, yearPage, leadersOf,
} from './index'
import { grieve } from '../life'

const start = game('DEU')
const later = advanceTurns(start, 200, seeded(3))
const day = (d: WorldState, turn: number, from = turn - 10): Day => ({ ...newRound(d, turn, seeded(7)), from, picks: [] })
const pass = async (text: string, s: WorldState) => { const { a, r } = await say(text, s); return { a, s: r.state } }

describe('public affairs over time', () => {
  it('brings most kinds of news in under two years, all valid', () => {
    const kinds = new Set(diaryOf(later).entries.map((e) => e.kind))
    const mine = DIARY_KIND_IDS.slice(30)
    expect(mine.length).toBe(37)
    expect(mine.filter((k) => kinds.has(k)).length).toBeGreaterThanOrEqual(26)
    expect(Object.keys(KINDS).sort()).toEqual([...DIARY_KIND_IDS].sort())
    expect(JSON.stringify(affairsOf(later)) + JSON.stringify(diaryOf(later))).not.toMatch(/undefined|NaN|\[object/)
    expect(WorldState.safeParse(later).success).toBe(true)
  })
  it('gives an older save its records', () => {
    const old = edit(start, (d) => { delete d.sim!.affairs; d.sim!.version = 24 })
    const s = edit(old, (d) => { ensureSim(d) })
    const a = affairsOf(s)
    expect(a.fleets.length).toBeGreaterThan(10)
    expect(a.universities.length).toBe(UNIVERSITIES.length)
    expect(recognizedBy(s, 'TWN').length).toBe(12)
  })
  it('names only countries that exist', () => {
    const ids = new Set(Object.keys(start.entities))
    for (const s of SEAS) for (const x of s.near) expect(ids, `${s.id} ${x}`).toContain(x)
    for (const u of UNIVERSITIES) expect(ids, u[0]).toContain(u[1])
    for (const w of WORKS) expect(ids, w.name).toContain(w.owner)
  })
})

describe('between countries', () => {
  it('reports after every UN vote how many were for, against and abstained', () => {
    const s = edit(start, (d) => {
      const o = orderOf(d)
      for (const [k, council] of [['ceasefire', true], ['condemn', false]] as const) o.un.resolutions.push({ id: `UNT-${k}`, kind: k, title: `Test ${k}`, why: 'A test', proposerId: 'FRA', subjectIds: ['RUS'], council, turn: 0, voteTurn: 5, votes: {}, pledges: { FRA: 'yes' }, vetoedBy: [], passed: null, no: null, effect: null } as never)
      advanceUn({ ...newRound(d, 10, seeded(2)), news: 0 })
    })
    const l = lastVotes(s).filter((x) => x.id.startsWith('UNT'))
    expect(l.length).toBe(2)
    for (const x of l) {
      const r = unReport(s, x)
      expect(r.yes.length + r.no.length + r.abstain.length).toBe(Object.keys(x.votes).length)
      expect(r.total).toBeGreaterThanOrEqual(x.council ? 10 : 150)
      const n = s.news.find((y) => y.headline.includes(x.title))
      expect(n?.body).toContain(`${r.yes.length} for`)
      expect(n?.body).toContain(`${r.no.length} against`)
      expect(n?.body).toContain(`${r.abstain.length} abstained`)
    }
    expect(voteRecord(s, 'FRA').yes).toBeGreaterThanOrEqual(1)
  })
  it('keeps votes on new members in the voting record', () => {
    const s = edit(start, (d) => { noteBallot(d, 'NATO', 'UKR', { DEU: 'yes', HUN: 'no', USA: 'abstain' }, false, 0) })
    expect(ballots(s).some((x) => x.title === 'Admission of Ukraine')).toBe(true)
    expect(voteRecord(s, 'HUN').no).toBe(1)
  })
  it('believes a justified accusation and not a baseless one', () => {
    const base = edit(start, (d) => { accuse(d, 'DEU', 'POL', null, 0) })
    expect(conductOf(base, 'DEU').credibility).toBeLessThan(conductOf(start, 'DEU').credibility)
    const t = Object.values(start.treaties).find((x) => x.active && x.type === 'defense_pact')!
    const [a, b] = t.memberIds
    const broken = edit(start, (d) => { Object.assign(d.treaties[t.id], { active: false, brokenById: a, endTurn: 0 }) })
    expect(breaches(broken).some((x) => x.against === a && x.by === b)).toBe(true)
    const s = edit(broken, (d) => { const r = day(d, 10); r.rng = () => 0.1; charges(r) })
    expect(affairsOf(s).charges[0].proven).toBe(true)
    expect(trustIn(s, a).broken.length).toBeGreaterThan(0)
  })
  it('lets the player answer a request to mediate, an invitation, and an ally', async () => {
    const s = edit(start, (d) => {
      const a = affairsOf(d)
      a.mediations.push({ id: 'M1', turn: 0, aId: 'IND', bId: 'PAK', byId: 'DEU', why: 'Kashmir', dueTurn: 25, status: 'open', result: null })
      a.invites.push({ id: 'I1', turn: 0, kind: 'summit', fromId: 'FRA', guestIds: ['DEU', 'ITA'], topic: 'migration', dueTurn: 12, heldTurn: 22, status: 'open', result: null })
      a.rows.push({ id: 'R1', turn: 0, treatyId: 't', aId: 'DEU', bId: 'POL', why: 'spending', untilTurn: 60, settled: false })
    })
    const m = await pass('accept the mediation request from India', s)
    expect(affairsOf(m.s).mediations[0].status).toMatch(/success|failed/)
    const i = await pass('decline the invitation from France', s)
    expect(affairsOf(i.s).invites[0].status).toBe('declined')
    const r = await pass('settle the dispute with Poland', s)
    expect(openRows(r.s, 'DEU').length).toBe(0)
    const won = edit(s, (d) => { mediate(d, affairsOf(d).mediations[0], 0, 0) })
    expect(opinionOf(won, 'IND', 'PAK')).toBeGreaterThan(opinionOf(s, 'IND', 'PAK'))
    const held = edit(s, (d) => { meet(d, affairsOf(d).invites[0]) })
    expect(affairsOf(held).invites[0].status).toBe('held')
  })
  it('counts every recognition once', () => {
    const count = (w: WorldState) => { const e = w.entities.TWN; return e.kind === 'disputed_entity' ? e.recognitionCount : -9 }
    const n = count(start)
    const s = edit(start, (d) => { applyRecognize(d, 'DEU', 'TWN'); applyRecognize(d, 'DEU', 'TWN') })
    expect(count(s)).toBe(n + 1)
    expect(recognizedBy(s, 'TWN')).toContain('DEU')
  })
})

describe('armed forces', () => {
  it('sends ships and brings them home, keeping half the navy', async () => {
    const a = await pass('send 900 ships to the Red Sea', start)
    const f = fleetsOf(a.s, 'DEU').find((x) => x.seaId === 'red')!
    expect(f.ships).toBeLessThanOrEqual(me(start).military.equipment.ships * 0.5)
    expect(shipsFree(a.s, 'DEU')).toBe(0)
    const b = await pass('bring the fleet home', a.s)
    expect(fleetsOf(b.s, 'DEU').length).toBe(0)
    expect(seaIn('the South Atlantic')?.id).toBe('southatl')
    expect((await parse('escort ships through Hormuz', start))?.note).toMatch(/^strait/)
  })
  it('renews equipment over years and pays as it goes', () => {
    const s = edit(start, (d) => { const x = startRenewal(d, 'EGY', 'tanks', 0.3, 0); x.checked = true; for (let t = 10; t <= x.dueTurn + 10; t += 10) renewals(day(d, t)) })
    const x = affairsOf(s).renewals[0]
    expect(x.done).toBe(true)
    expect(Math.abs(x.paidUsd / x.costUsd - 1)).toBeLessThan(0.01)
    expect(s.entities.EGY.military.techLevel).toBeGreaterThan(start.entities.EGY.military.techLevel)
  })
  it('reports late programmes', () => {
    const s = edit(start, (d) => { const x = startRenewal(d, 'DEU', 'tanks', 0.3, 0); const r = day(d, Math.ceil(x.dueTurn * 0.7)); r.rng = () => 0.05; renewals(r) })
    expect(affairsOf(s).renewals[0].delays).toBe(1)
    expect(diaryOf(s).entries.some((e) => e.kind === 'procurement')).toBe(true)
  })
  it('knows who sells weapons', () => {
    const l = armsExports(start)
    expect(l[0].id).toBe('USA')
    expect(l.reduce((a, x) => a + x.share, 0)).toBeCloseTo(1, 5)
    const s = edit(start, (d) => { sendFleet(d, 'USA', SEAS[0], 1, 'presence', 0, null) })
    expect(affairsOf(s).fleets.filter((f) => f.ownerId === 'USA' && f.seaId === SEAS[0].id).length).toBe(1)
  })
})

describe('at home', () => {
  it('rates every minister, and replaces failing ones abroad', () => {
    expect(ratings(start, 'DEU').length).toBe(Object.values(nat(start).cabinet).filter(Boolean).length)
    const s = edit(start, (d) => { ministers(day(d, 10)); const a = affairsOf(d); for (const id of Object.values(d.sim!.nations.FRA.cabinet)) if (id) a.ministers[id] = [5, 50, 0]; const r = day(d, 100); r.rng = () => 0.1; ministers(r) })
    const [was, now] = [start, s].map((x) => JSON.stringify(x.sim!.nations.FRA.cabinet))
    expect(now).not.toBe(was)
  })
  it('gives regions a new government at regional elections', () => {
    const s = edit(start, (d) => { for (let t = 0; t < 488; t += 122) holdRegional(d, 'DEU', t) })
    const x = affairsOf(s).regional.at(-1)!
    const last = x.results[0]
    expect(regionalGovernment(s, s.regions[last.regionId])?.party).toBe(me(s).parties.find((p) => p.id === last.partyId)?.name)
  })
  it('rewards parties that run together, and lets them merge', () => {
    const [a, b] = [...me(start).parties].sort((x, y) => y.approval - x.approval)
    const alone = edit(start, (d) => { holdElection(d, d.entities.DEU, 100) })
    const joint = edit(start, (d) => { const e = d.entities.DEU; joinParties(d, e, e.parties.find((p) => p.id === a.id)!, e.parties.find((p) => p.id === b.id)!, 'list', 0); holdElection(d, e, 100) })
    const seats = (s: WorldState) => nat(s).politics.seats[a.id] + nat(s).politics.seats[b.id]
    expect(seats(joint)).toBeGreaterThan(seats(alone))
    const merged = edit(start, (d) => { const e = d.entities.DEU; joinParties(d, e, e.parties.find((p) => p.id === a.id)!, e.parties.find((p) => p.id === b.id)!, 'merger', 0) })
    expect(me(merged).parties.length).toBe(me(start).parties.length - 1)
    expect(WorldState.safeParse(merged).success).toBe(true)
  })
  it('checks promises when they fall due', () => {
    const s = edit(start, (d) => { promise(d, 'DEU', 'jobs', 0.5, 0, 10); promise(d, 'DEU', 'defence', 0.1, 0, 10); d.entities.DEU.economy.unemploymentRatePct = 9; const p = affairsOf(d).pledges; p[1].start = 0.05; promises(day(d, 10)) })
    expect(pledgesOf(s, 'DEU').map((p) => p.status)).toEqual(['broken', 'kept'])
    expect(GOALS.jobs.up).toBe(false)
  })
  it('polls add up to 100%', () => {
    expect(Object.values(poll(start, 'DEU', 0)).reduce((a, x) => a + x, 0)).toBeCloseTo(100, 0)
  })
  it('never suspects a real person', async () => {
    const s = edit(start, (d) => { for (const p of Object.values(d.sim!.people)) if (p.role === 'minister') p.real = true; for (let t = 10; t < 400; t += 10) inquiries(day(d, t)) })
    expect(affairsOf(s).inquiries.length).toBe(0)
    const pf = (Object.keys(nat(s).cabinet) as Portfolio[]).find((k) => k === 'finance')!
    const r = await pass(`investigate the ${pf} minister`, s)
    expect(affairsOf(r.s).inquiries.length).toBe(0)
  })
  it('removes a minister found guilty', () => {
    const s = edit(start, (d) => { const p = peopleOf(d, 'DEU').find((x) => x.role === 'minister')!; p.real = false; const q = investigate(d, p, 0); const r = day(d, q.dueTurn); r.rng = () => 0; inquiries(r) })
    const q = affairsOf(s).inquiries[0]
    expect(q.status).toBe('guilty')
    expect(nat(s).cabinet[q.portfolio]).not.toBe(q.personId)
  })
  it('knows who comes next', async () => {
    const x = await pass('name the defence minister as successor', start)
    expect(succession(x.s, 'DEU')?.named).toBe(true)
  })
})

describe('the economy', () => {
  it('counts debt, risk, investors, forecasts and currencies', () => {
    const d = debtOf(start, 'DEU')
    expect(d.usd / me(start).economy.gdpUsd).toBeCloseTo(me(start).economy.debtToGdpPct / 100, 5)
    expect(bankruptcyRisk(start, 'VEN').score).toBeGreaterThan(bankruptcyRisk(start, 'DEU').score)
    expect(investors(later).some((x) => x.from.length > 0)).toBe(true)
    const f = forecast(start, 'DEU')
    expect(Math.abs(f.growth)).toBeLessThan(15)
    expect(currencies(start).filter((c) => c.code === 'EUR').length).toBe(1)
    const s = edit(start, (x) => { forecasts(day(x, 10)); forecasts(day(x, 140)) })
    expect(affairsOf(s).scored.DEU).toBeDefined()
  })
  it('moves a company with its share and jobs', () => {
    const c = Object.values(start.sim!.companies!).find((x) => x.countryId === 'DEU')!
    const s = edit(start, (d) => { moveCompany(d, d.sim!.companies![c.id], 'POL', 'a test', 0) })
    const x = s.sim!.companies![c.id]
    expect(x.countryId).toBe('POL')
    expect(x.share).toBeGreaterThan(0)
    expect(x.share).toBeLessThanOrEqual(0.6)
  })
})

describe('the world', () => {
  it('changes the flag and brings the old one back', async () => {
    const s = await pass('change our flag to green, white and red with a yellow star', start)
    expect(me(s.s).flagCode).toBe('xdeu')
    expect(affairsOf(s.s).flags.DEU.design).toEqual({ dir: 'h', colors: ['#00843d', '#ffffff', '#c8102e'], emblem: 'star', emblemColor: '#fcd116' })
    const b = await pass('restore the old flag', s.s)
    expect(me(b.s).flagCode).toBe(me(start).flagCode)
    expect(designIn('light blue and white')?.colors[0]).toBe('#6ab2e7')
    const twice = edit(start, (d) => { const x = designIn('red')!; changeFlag(d, 'DEU', x, 'a', 0); changeFlag(d, 'DEU', x, 'b', 1) })
    expect(affairsOf(twice).flags.DEU.old).toBe(me(start).flagCode)
  })
  it('ranks capitals and universities and lends treasures', async () => {
    expect(capitalRanking(start)[0].city).toBe('Tokyo')
    const s = edit(start, (d) => { const a = affairsOf(d); a.uniYear = 2020; universities(day(d, 270 / 3)) })
    expect(affairsOf(s).universities.map((x) => x.rank)).toEqual(affairsOf(s).universities.map((_, i) => i + 1))
    const l = await pass('lend the bust of Nefertiti to France', start)
    expect(affairsOf(l.s).loans.length).toBe(1)
    expect(awayNow(l.s, affairsOf(l.s).loans[0].work)?.toId).toBe('FRA')
    expect(identityOf(start, 'DEU').languages).toContain('German')
  })
  it('mourns with a country after a disaster', () => {
    const s = edit(start, (d) => { grieve(d, 'TUR', 5000, 'an earthquake', 5); sympathy(day(d, 10, 0)) })
    expect(affairsOf(s).sympathy[0].fromIds.length).toBeGreaterThan(20)
  })
  it('looks back at a year', () => {
    const p = yearPage(later, 'DEU', 1)
    expect(p.top.length).toBe(5)
    expect(p.figures[0].then).toBeGreaterThan(0)
    expect(p.events.length).toBeGreaterThan(0)
    expect(yearPage(later, null, 1).events.length).toBeLessThanOrEqual(8)
    expect(Array.isArray(leadersOf(later, 'DEU'))).toBe(true)
  })
})

describe('orders', () => {
  it('understands the words on the buttons', async () => {
    const s = direct(start)
    const kinds: [string, string][] = [
      ['announce our foreign policy priorities: more trade and peace and mediation', 'policy_goals|trade,peace'], ['accuse Russia of breaking our treaty', 'accuse_breach'], ['recognize the new government of Niger', 'new_rulers|yes'], ['refuse to recognize the new government of Niger', 'new_rulers|no'],
      ['send 5 ships to the Red Sea', 'send_fleet|red'], ['send 5 ships to protect merchant ships to the Gulf of Aden', 'send_fleet|aden|escort'], ['bring the fleet home', 'fleet_home'], ['promise to lower unemployment', 'promise|jobs'], ['promise to lower inflation', 'promise|prices'], ['promise more growth', 'promise|growth'],
      ['promise better hospitals', 'promise|health'], ['promise better schools', 'promise|education'], ['promise to fight corruption', 'promise|corruption'], ['promise to reduce the debt', 'promise|debt'], ['sign a labour agreement with India', 'labour_pact|building'], ['investigate the defence minister', 'investigate|defense'],
      ...(Object.keys(RENEW) as RenewItem[]).map((i): [string, string] => [`modernize 25% of our ${RENEW[i].name}`, `renew_equipment|${i}`]), ...SEAS.map((x): [string, string] => [`send 2 ships to ${x.name}`, `send_fleet|${x.id}`]),
    ]
    for (const [t, note] of kinds) expect((await parse(t, s))?.note, t).toBe(note)
    for (const w of WORKS.filter((x) => x.owner !== 'DEU')) expect((await parse(`ask ${s.entities[w.owner].name} to lend us ${w.name}`, s))?.note, w.name).toBe(`museum_loan|${w.name}`)
    // Without exact names.
    expect((await parse('lend museum treasures to Egypt', game('FRA')))?.note).toMatch(/^museum_loan\|the /)
    expect((await parse('form a party alliance', s))?.note).toMatch(/^party_pact\|list\|/)
    expect((await parse('hold wage talks with the unions', s))?.note).toBe('strike_settle')
    // Older orders keep their meaning.
    expect((await parse('lend Egypt $1 billion', s))?.action).toBe('provide_loan')
    expect((await parse('hold talks with Egypt', s))?.note).toBe('gesture|call')
    expect((await parse('modernize the navy', s))?.action).toBe('research_tech')
    expect((await parse('recognize Kosovo', s))?.action).toBe('recognize')
    expect((await parse('hold a census', s))?.note).toBe('census')
  })
  it('is reported in whole sentences', async () => {
    const { r } = await say('change our flag to green, white and red', start)
    const text = buildDispatch(r.state, r.executed, null, start.turn).paragraphs[0]
    expect(text).toMatch(/the government of Germany said: “Our new flag is green, white and red/)
  })
  it('does nothing twice in one round', () => {
    const s = edit(start, (d) => { advanceAffairs(d, 10, seeded(4)) })
    expect(affairsOf(s).seen).toBe(10)
  })
})
