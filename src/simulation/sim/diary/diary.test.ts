import { describe, expect, it } from 'vitest'
import { DIARY_KIND_IDS, WorldState } from '@/domain/schemas'
import { advanceTurns } from '../../engine/turnEngine'
import { edit, game, me, nat, parse, say, seeded } from '../testkit'
import { newRound } from '../order/base'
import { opinionOf } from '../negotiation'
import { grieve } from '../life'
import { ensureSim } from '../index'
import type { Day } from './base'
import { CITIES, CUPS, FESTIVALS, PACTS, BASES, KINDS } from './data'
import { deliveries, defenceBudgets } from './forces'
import { delays, railKm, startSite, sites } from './economy'
import { cups, playCup } from './society'
import { advanceDiary, anniversariesIn, diaryOf, shipOut } from './index'

const start = game('DEU')
const twoYears = advanceTurns(start, 244, seeded(3))
const day = (d: WorldState, turn: number, from = turn - 10): Day => ({ ...newRound(d, turn, seeded(7)), from, picks: [] })
const kindsOf = (s: WorldState) => new Set(diaryOf(s).entries.map((e) => e.kind))

describe('the world diary', () => {
  it('knows 30 kinds of its own and brings nearly all of them within two years', () => {
    expect(DIARY_KIND_IDS.indexOf('embassy_feast')).toBe(29)
    expect(Object.keys(KINDS).sort()).toEqual([...DIARY_KIND_IDS].sort())
    expect(DIARY_KIND_IDS.slice(0, 30).filter((k) => kindsOf(twoYears).has(k)).length).toBeGreaterThanOrEqual(24)
    const text = JSON.stringify(diaryOf(twoYears))
    expect(text).not.toMatch(/undefined|NaN|\[object/)
    expect(WorldState.safeParse(twoYears).success).toBe(true)
  })
  it('names only countries, cities and events that exist', () => {
    const ids = [...Object.keys(CITIES), ...PACTS.flatMap((p) => p.ids), ...BASES.flatMap((b) => [b[0], b[1]]), ...CUPS.flatMap((c) => Object.keys(c.teams)), ...FESTIVALS.map((f) => f[0])]
    expect([...new Set(ids)].filter((x) => !start.entities[x])).toEqual([])
  })
  it('is added to older saves', () => {
    const old = edit(start, (d) => { delete d.sim!.diary; d.sim!.version = 22; ensureSim(d) })
    expect(old.sim!.diary!.defencePct.FRA).toBeGreaterThan(0)
  })
  it('copes with a country that has no records yet', () => {
    edit(start, (d) => { delete d.sim!.nations.LUX; expect(() => advanceDiary(d, d.turn + 10, seeded(4))).not.toThrow() })
  })
})

describe('military entries', () => {
  it('delivers bought weapons in batches, never more than ordered', () => {
    edit(start, (d) => {
      const had = d.entities.POL.military.equipment.aircraft
      shipOut(d, 'POL', 'USA', 'fighters', 10, 1e9, d.turn)
      deliveries(day(d, d.turn + 10))
      expect(d.entities.POL.military.equipment.aircraft).toBe(had)
      for (let t = 20; t < 120; t += 10) deliveries(day(d, d.turn + t))
      expect(d.entities.POL.military.equipment.aircraft).toBe(had + 10)
      expect(diaryOf(d).deliveries).toEqual([])
    })
  })
  it('announces only real changes of defence spending', () => {
    edit(start, (d) => {
      defenceBudgets(day(d, 10))
      expect(diaryOf(d).entries.length).toBe(0)
      d.entities.FRA.economy.militarySpendingPctOfGdp += 1
      defenceBudgets(day(d, 20))
      expect(diaryOf(d).entries.map((e) => e.ids[0])).toEqual(['FRA'])
    })
  })
  it('recruits by campaign, fewer than hoped when work is easy to find', async () => {
    const { r } = await say('launch a military recruitment campaign for 5000 soldiers', start)
    expect(r.ok).toBe(true)
    const goal = r.state.sim!.diary!.recruiting[0]
    expect(goal.goal).toBe(5000)
    const later = advanceTurns(r.state, 50, seeded(2))
    expect(later.sim!.diary!.recruiting.some((x) => x.countryId === 'DEU')).toBe(false)
    expect(later.sim!.diary!.entries.some((e) => e.kind === 'recruitment' && e.ids[0] === 'DEU' && /signed up/.test(e.text))).toBe(true)
  })
  it('retires what is asked for and no more than there is', async () => {
    const { r } = await say('retire 50 old tanks', start)
    expect(me(r.state).military.equipment.tanks).toBe(me(start).military.equipment.tanks - 50)
    expect((await say('retire 90000 tanks', start)).r.ok).toBe(false)
  })
})

describe('economy entries', () => {
  it('measures railways between real cities', () => {
    expect(railKm(CITIES.DEU[0], CITIES.DEU[1])).toBeGreaterThan(250)
    expect(railKm(CITIES.DEU[0], CITIES.DEU[1])).toBeLessThan(400)
  })
  it('builds a railway and adds its length when it opens', async () => {
    const { r } = await say('build a railway between Berlin and Hamburg', start)
    expect(me(r.state).economy.treasuryUsd).toBeLessThan(me(start).economy.treasuryUsd)
    edit(r.state, (d) => { const s = diaryOf(d).sites[0]; const km = nat(d).infra.railKm; sites(day(d, s.dueTurn)); expect(nat(d).infra.railKm).toBe(km + s.size) })
  })
  it('delays a project at most once', () => {
    edit(start, (d) => {
      const s = startSite(d, 'DEU', 'university', 'Berlin', 'New University of Berlin', 0)
      const due = s.dueTurn
      delays({ ...day(d, due - 5), rng: () => 0.01 })
      expect(s.dueTurn).toBeGreaterThan(due)
      const again = s.dueTurn
      delays({ ...day(d, again - 5), rng: () => 0.01 })
      expect(s.dueTurn).toBe(again)
    })
  })
})

describe('society entries', () => {
  it('plays each competition once, in its year', () => {
    edit(start, (d) => { cups(day(d, 5, 0)); cups(day(d, 15, 5)); const l = diaryOf(d).entries.filter((e) => /handball/.test(e.title)); expect(l.length).toBe(1) })
    const x = playCup(day(structuredClone(start), 5), CUPS[0])!
    expect(x[0]).not.toBe(x[1])
  })
  it('publishes the census after the count', async () => {
    const { r } = await say('hold a census', start)
    const s = advanceTurns(r.state, 50, seeded(6))
    expect(s.sim!.diary!.entries.find((e) => e.kind === 'census' && e.ids[0] === 'DEU')?.text).toMatch(/million people/)
    expect((await say('hold a census', s)).r.ok).toBe(false)
  })
  it('remembers the Élysée Treaty on 22 January', () => {
    expect(anniversariesIn(start, 0, 9).map((p) => p.name)).toContain('the Élysée Treaty')
    expect(anniversariesIn(start, 9, 15).map((p) => p.name)).not.toContain('the Élysée Treaty')
  })
})

describe('orders', () => {
  const read = async (t: string, s = start) => { const a = await parse(t, s); return `${a?.action === 'civic_order' ? a.note : a?.action}${a?.target ? ` ${a.target}` : ''}` }
  it('understands the new orders and leaves the old ones alone', async () => {
    const l: [string, string][] = [
      ['send our foreign minister to France', 'ministers_meet FRA'], ['appoint a new ambassador to France', 'ambassador FRA'], ['hold a press conference', 'press'], ['send a delegation to Japan', 'delegation JPN'],
      ['publish an official position in support of Ukraine', 'position|support UKR'], ['joint naval patrol with France', 'patrol FRA'], ['test a new drone', 'tech_test|a new drone'], ['expand the airport of Munich', 'airport|Munich'],
      ['open a new university', 'university'], ['build a car factory', 'factory|automotive'], ['launch a tourism campaign', 'tourism'], ['present the national budget', 'budget_speech'], ['organize a cultural festival with Japan', 'festival JPN'],
      ['commemorate the treaty with France', 'anniversary FRA'], ['inspect our military bases', 'inspection'], ['celebrate our national day abroad', 'embassy_feast'], ['invite foreign companies to open headquarters', 'headquarters'],
      ['build an airport', 'start_project'], ['build 3 universities', 'start_project'], ['build 500 km of railway', 'start_project'], ['recall our ambassador from France', 'downgrade_relations FRA'], ['increase defence spending to 3%', 'set_military_spending'], ['build 5 nuclear power plants', 'start_project'],
    ]
    for (const [t, want] of l) expect(await read(t), t).toBe(want)
  })
  it('sends condolences only after a loss, once', async () => {
    expect((await say('send condolences to France', start)).r.ok).toBe(false)
    const s = edit(start, (d) => { grieve(d, 'FRA', 900, 'the death of 900 people', d.turn) })
    const { r } = await say('send condolences to France', s)
    expect(opinionOf(r.state, 'FRA', 'DEU')).toBeGreaterThan(opinionOf(s, 'FRA', 'DEU'))
    expect((await say('send condolences to France', r.state)).r.ok).toBe(false)
  })
  it('makes repeated meetings count for less', async () => {
    const a = (await say('send a delegation to France', start)).r.state
    const b = (await say('send a delegation to France', a)).r.state
    const gain = (x: WorldState, y: WorldState) => opinionOf(y, 'FRA', 'DEU') - opinionOf(x, 'FRA', 'DEU')
    expect(gain(a, b)).toBeLessThan(gain(start, a))
  })
})
