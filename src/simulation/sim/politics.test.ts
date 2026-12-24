import { describe, it, expect } from 'vitest'
import { produce } from 'immer'
import { createNewGame } from '../newGame'
import { validateAndApply } from '../validators/actionValidator'
import { fallbackParser } from '@/command/fallbackParser'
import { ageOf, die, peopleOf, politicalSystem } from './people'
import { advancePolitics, holdElection } from './politics'
import type { StructuredAction, WorldState } from '@/domain/schemas'

const act = (actor: string, o: Partial<StructuredAction>): StructuredAction => ({ actor, action: 'unknown', target: null, organization: null, treatyType: null, quantity: null, unit: null, percent: null, note: null, ...o })
const parse = async (s: WorldState, player: string, text: string) => (await fallbackParser.parse(text, { worldState: s, playerEntityId: player, selectedRegionId: null, lastEntityId: null, lastRegionId: null })).plan?.steps[0]
const kill = (s: WorldState, name: string, countryId?: string) =>
  produce(s, (d) => {
    for (const p of Object.values(d.sim!.people)) if (p.alive && p.name === name && (!countryId || p.countryId === countryId)) die(d, p, d.turn)
  })
const seeded = (seed = 3) => {
  let x = seed
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

describe('living world: politics and people (phase 3)', () => {
  const base = createNewGame('USA')

  it('every country has its real leaders, with real ages, and a cabinet', () => {
    const us = peopleOf(base, 'USA')
    const trump = us.find((p) => p.name === 'Donald Trump')!
    expect(trump.real).toBe(true)
    expect(ageOf(trump, base.turn)).toBe(80)
    expect(us.filter((p) => p.role === 'minister')).toHaveLength(10)
    expect(us.find((p) => p.portfolio === 'foreign')!.title).toBe('Secretary of State')
    const uk = base.sim!.nations.GBR.politics
    expect(base.sim!.people[uk.heirId!].name).toBe('William, Prince of Wales')
    expect(politicalSystem(base.entities.GBR)).toBe('constitutional_monarchy')
    expect(politicalSystem(base.entities.USA)).toBe('presidential')
    expect(politicalSystem(base.entities.CHN)).toBe('one_party')
  })

  it('a monarch who dies is succeeded by the heir in every realm', () => {
    const s = kill(base, 'Charles III')
    for (const id of ['GBR', 'CAN', 'AUS']) expect(s.entities[id].government.headOfState).toBe('William V')
    const gbr = s.sim!.nations.GBR.politics
    expect(s.sim!.people[gbr.heirId!].name).toBe('Prince George of Wales')
    expect(s.news.some((n) => /Charles III Dies/.test(n.headline))).toBe(true)
  })

  it('a president who dies is succeeded by the vice president', () => {
    const s = kill(base, 'Donald Trump', 'USA')
    expect(s.entities.USA.government.headOfState).toBe('JD Vance')
    expect(s.sim!.history.some((h) => h.category === 'leadership' && /Donald Trump Dies/.test(h.title))).toBe(true)
  })

  it('a prime minister who dies is replaced from the ruling party, and a regime leader by the inner circle', () => {
    const s = kill(base, 'Andy Burnham')
    const pm = s.entities.GBR.government.headOfGovernment
    expect(pm).not.toBe('Andy Burnham')
    expect(peopleOf(s, 'GBR').find((p) => p.name === pm)?.role).toBe('head_of_government')
    const c = kill(base, 'Xi Jinping')
    expect(c.entities.CHN.government.headOfState).toBe('Li Qiang')
    expect(c.entities.CHN.government.stability).toBeLessThan(base.entities.CHN.government.stability)
  })

  it('elections give seats and coalitions, and a change of government brings a new leader and cabinet', () => {
    const s = produce(base, (d) => {
      const de = d.entities.DEU
      // Make the opposition clearly more popular.
      const ruling = de.parties.find((p) => p.id === de.government.rulingPartyId)!
      const opp = de.parties.filter((p) => p.id !== ruling.id).sort((a, b) => b.approval - a.approval)[0]
      ruling.approval = 12
      opp.approval = 45
      const before = d.sim!.nations.DEU.cabinet.finance
      const r = holdElection(d, de, d.turn)!
      expect(r.changed).toBe(true)
      expect(Object.values(r.seats).reduce((a, b) => a + b, 0)).toBeCloseTo(100, 0)
      expect(r.coalition[0]).toBe(opp.id)
      expect(d.sim!.nations.DEU.cabinet.finance).not.toBe(before)
    })
    expect(s.entities.DEU.government.headOfGovernment).not.toBe('Friedrich Merz')
    expect(s.sim!.people[s.sim!.nations.DEU.politics.hogId!].partyId).toBe(s.entities.DEU.government.rulingPartyId)
  })

  it('a term-limited president cannot run again even if the party wins', () => {
    const s = produce(base, (d) => {
      const pol = d.sim!.nations.USA.politics
      pol.termLimit = 2
      pol.termsServed = 2
      const ruling = d.entities.USA.parties.find((p) => p.id === d.entities.USA.government.rulingPartyId)!
      ruling.approval = 70
      holdElection(d, d.entities.USA, d.turn)
    })
    expect(s.entities.USA.government.rulingPartyId).toBe(base.entities.USA.government.rulingPartyId)
    expect(s.entities.USA.government.headOfState).not.toBe('Donald Trump')
  })

  it('approval follows the economy and scandals only touch fictional officials', () => {
    let s = produce(base, (d) => {
      d.entities.ARG.economy.inflationPct = 60
      d.entities.ARG.economy.unemploymentRatePct = 14
      for (const n of Object.values(d.sim!.nations)) n.politics.corruption = 95
    })
    const rng = seeded()
    for (let m = 1; m <= 60; m++) s = produce(s, (d) => advancePolitics(d, m * 10, rng))
    const arg = s.sim!.nations.ARG.politics
    expect(arg.factors.inflation).toBeLessThan(-10)
    expect(arg.approval).toBeLessThan(base.sim!.nations.ARG.politics.approval)
    const hit = Object.values(s.sim!.people).filter((p) => p.reputation.includes('Scandal-hit'))
    expect(hit.length).toBeGreaterThan(0)
    expect(hit.every((p) => !p.real)).toBe(true)
  })

  it('players appoint and dismiss ministers, and raising taxes costs approval', async () => {
    expect(await parse(base, 'USA', 'fire the defense secretary')).toMatchObject({ action: 'dismiss_minister', note: 'defense' })
    expect(await parse(base, 'USA', 'appoint Jane Porter as finance minister')).toMatchObject({ action: 'appoint_minister', note: 'finance|Jane Porter' })
    expect(await parse(base, 'USA', 'abolish term limits')).toMatchObject({ action: 'constitutional_reform' })
    const r = validateAndApply(base, act('USA', { action: 'appoint_minister', note: 'finance|Jane Porter' }), 0)
    expect(r.ok).toBe(true)
    const fin = r.state!.sim!.people[r.state!.sim!.nations.USA.cabinet.finance!]
    expect(fin.name).toBe('Jane Porter')
    expect(fin.title).toBe('Secretary of the Treasury')
    const t = validateAndApply(base, act('USA', { action: 'set_tax_rate', percent: base.entities.USA.economy.taxRatePct + 8 }), 0)
    expect(t.state!.sim!.nations.USA.politics.decisionMood).toBeLessThan(0)
    const c = validateAndApply(base, act('USA', { action: 'constitutional_reform', note: 'abolish_term_limits' }), 0)
    expect(c.ok).toBe(true)
    expect(c.state!.sim!.nations.USA.politics.termLimitsAbolishedTurn).toBe(0)
  })
})
