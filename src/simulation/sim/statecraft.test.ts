import { produce } from 'immer'
import { beforeAll, describe, expect, it } from 'vitest'
import { WorldState } from '@/domain/schemas'
import type { WorldState as World } from '@/domain/schemas'
import { advanceTurns } from '../engine/turnEngine'
import { migrateSave } from '../migrateSave'
import { applyDeclareWar } from '../modules/war'
import { foreignAid } from '../modules/warSupport'
import { offerPeaceToPlayer } from './talks'
import { applyAnnex, incorporate, landOf, occupiedBy, ownershipHistory, regionStatus } from '../modules/sovereignty'
import { applyPeace, openWar } from '../modules/peace'
import { militaryStrength } from '../modules/military'
import { transferRegion } from '../modules/territory'
import { sayTo } from '../playerOrders'
import { answerDeal, newDeal, signDeal } from './agreements'
import { opinionOf } from './negotiation'
import { areAllied, deterred, memoriesOf, relationLevel, threatOf, treatiesBetween } from './relations'
import { reactWorld } from './worldReaction'
import { game, say as order, seeded } from './testkit'

const say = async (text: string, s: World) => { const { r } = await order(text, s); return { state: r.state, result: r } }
const said = (s: World, id: string) => s.sim!.talks![id].messages
const last = (s: World, id: string) => said(s, id).filter((m) => m.from === 'them').slice(-1)[0].text
const pacts = (s: World, a: string, b: string, type: string) => treatiesBetween(s, a, b).filter((t) => t.type === type && t.memberIds.length === 2)
const edit = (s: World, fn: (d: World) => void) => produce(s, fn)
let start: World
beforeAll(() => { start = game('DEU') })

/** Germany's army stands in these Austrian regions, at war. */
const occupying = (names: string[]) => edit(start, (d) => {
  applyDeclareWar(d, 'DEU', 'AUT', 0)
  for (const r of Object.values(d.regions)) if (r.countryId === 'AUT' && names.includes(r.name)) transferRegion(d, r.id, 'DEU', 0)
})

describe('1. annexing territory', () => {
  it('keeps occupied land legally Austrian until it is annexed, then moves everything', async () => {
    const s = occupying(['Salzburg', 'Tirol'])
    const land = occupiedBy(s, 'DEU', 'AUT')
    expect(land).toHaveLength(2)
    for (const r of land) expect(regionStatus(s, r)).toBe('occupied')
    const people = s.entities.AUT.population.total + s.entities.DEU.population.total
    const gdp = s.entities.AUT.economy.gdpUsd + s.entities.DEU.economy.gdpUsd

    const { state, result } = await say('annex the occupied land of Austria', s)
    expect(result.ok).toBe(true)
    for (const { id } of land) {
      const r = state.regions[id]
      expect([r.countryId, r.controllerId]).toEqual(['DEU', 'DEU'])
      expect(r.disputed).toBe(false) // no yellow marker, and Germany's own colour
      expect(r.contestedByIds).toEqual([])
      expect(regionStatus(state, r)).toBe('annexed')
      expect(landOf(r)).toBe('AUT')
      expect(ownershipHistory(state, id).map((o) => o.kind)).toEqual(['occupation', 'annexation'])
    }
    expect(state.entities.DEU.population.total).toBeGreaterThan(s.entities.DEU.population.total + 1e6)
    expect(state.entities.AUT.population.total + state.entities.DEU.population.total).toBeCloseTo(people, -2)
    expect((state.entities.AUT.economy.gdpUsd + state.entities.DEU.economy.gdpUsd) / gdp).toBeCloseTo(1, 4)
    for (const id of ['DEU', 'AUT']) expect(Object.values(state.regions).filter((r) => r.countryId === id).reduce((a, r) => a + r.populationShare, 0)).toBeCloseTo(1, 2)
    // Others answer it.
    expect(result.executed[0].reactions!.length).toBeGreaterThan(2)
    const rec = state.sim!.ownership!.slice(-1)[0]
    expect(rec.rejectedBy.length).toBeGreaterThan(0)
    expect(opinionOf(state, 'AUT', 'DEU')).toBeLessThan(opinionOf(s, 'AUT', 'DEU'))
    expect(memoriesOf(state, 'AUT', 'DEU').some((m) => m.kind === 'annexation')).toBe(true)
  })

  it('gives the land back when a peace treaty says so', () => {
    const s = edit(occupying(['Salzburg']), (d) => { applyAnnex(d, 'DEU', occupiedBy(d, 'DEU', 'AUT').map((r) => r.id), 0) })
    const id = Object.values(s.regions).find((r) => r.name === 'Salzburg')!.id
    const back = edit(s, (d) => { applyPeace(d, openWar(d, 'AUT', 'DEU')!, 'AUT', [{ kind: 'territory', regionIds: [id], toId: 'AUT' }], 5) })
    expect([back.regions[id].countryId, back.regions[id].controllerId, back.regions[id].disputed]).toEqual(['AUT', 'AUT', false])
    expect(regionStatus(back, back.regions[id])).toBe('national')
    expect(back.sim!.ownership!.find((o) => o.kind === 'annexation')!.reversedTurn).toBe(5)
    expect(back.entities.AUT.population.total / start.entities.AUT.population.total).toBeCloseTo(1, 3)
  })
})

describe('letting a region go', () => {
  it('divides people and output, never duplicates them', async () => {
    const id = Object.values(start.regions).find((r) => r.countryId === 'DEU' && r.name === 'Bayern')!.id
    const { state, result } = await say('grant independence to Bayern', start)
    expect(result.ok).toBe(true)
    const made = state.entities[state.regions[id].countryId]
    expect(made.id).not.toBe('DEU')
    expect(made.population.total + state.entities.DEU.population.total).toBeCloseTo(start.entities.DEU.population.total, -1)
    expect((made.economy.gdpUsd + state.entities.DEU.economy.gdpUsd) / start.entities.DEU.economy.gdpUsd).toBeCloseTo(1, 6)
    for (const c of ['DEU', made.id]) expect(Object.values(state.regions).filter((r) => r.countryId === c).reduce((a, r) => a + r.populationShare, 0)).toBeCloseTo(1, 2)
    const later = advanceTurns(state, 12, seeded(3))
    expect(later.entities[made.id].economy.gdpUsd / made.economy.gdpUsd).toBeGreaterThan(0.9)
  })
  it('keeps a capital that moved in play after loading', () => {
    const s = edit(start, (d) => { incorporate(d, 'DEU', Object.values(d.regions).filter((r) => r.countryId === 'AUT' && r.isCapitalRegion).map((r) => r.id), 'annexation', 1) })
    const caps = (w: World) => Object.values(w.regions).filter((r) => r.isCapitalRegion).map((r) => r.id).sort()
    expect(caps(migrateSave(JSON.parse(JSON.stringify(s))))).toEqual(caps(s))
    expect(Object.values(s.regions).filter((r) => r.countryId === 'AUT' && r.isCapitalRegion)).toHaveLength(1)
  })
})

describe('2. a sudden build-up', () => {
  it('is weighed differently by each country', async () => {
    const { state, result } = await say('set military spending to 6 percent of GDP', start)
    const heard = result.executed[0].reactions!
    expect(heard.length).toBeGreaterThan(3)
    const of = (id: string) => heard.find((r) => r.entityId === id)?.text ?? ''
    // The great neighbours ask questions; which two speak first is a close call.
    expect(of('FRA') + of('GBR') + of('ITA')).toMatch(/consultations|balance of power/)
    expect(of('RUS')).toMatch(/readiness/)
    // Friends see the danger without turning hostile.
    expect(threatOf(state, 'FRA', 'DEU').value).toBeGreaterThanOrEqual(threatOf(start, 'FRA', 'DEU').value)
    expect(opinionOf(state, 'FRA', 'DEU')).toBeGreaterThan(20)
    expect(state.entities.RUS.military.mobilizationLevel).toBeGreaterThan(start.entities.RUS.military.mobilizationLevel)
  })
  it('makes no news when the change is small', async () => {
    const pct = start.entities.DEU.economy.militarySpendingPctOfGdp
    const { result } = await say(`set military spending to ${(pct + 0.1).toFixed(1)} percent of GDP`, start)
    expect(result.executed[0].reactions ?? []).toHaveLength(0)
  })
})

describe('3. talking to a government', () => {
  it('negotiates a defence agreement with Austria that then really exists', () => {
    let s = sayTo(start, 'AUT', 'Germany proposes a mutual defense agreement with Austria.')
    expect(last(s, 'AUT')).toMatch(/sovereignty/)
    expect(last(s, 'AUT')).toMatch(/oversight/)
    expect(pacts(s, 'DEU', 'AUT', 'defense_pact')).toHaveLength(0)
    s = sayTo(s, 'AUT', 'Germany accepts parliamentary oversight but requests permanent joint military planning.')
    expect(last(s, 'AUT')).toMatch(/joint military planning/)
    expect(last(s, 'AUT')).not.toMatch(/is signed/)
    expect(pacts(s, 'DEU', 'AUT', 'defense_pact')).toHaveLength(0)
    s = sayTo(s, 'AUT', 'We accept these conditions.')
    const t = pacts(s, 'DEU', 'AUT', 'defense_pact')
    expect(t).toHaveLength(1)
    expect(t[0].conditions).toEqual(expect.arrayContaining(['sovereignty', 'oversight', 'joint_planning']))
    expect(areAllied(s, 'DEU', 'AUT')).toBe(true)
    expect(opinionOf(s, 'AUT', 'DEU')).toBeGreaterThan(opinionOf(start, 'AUT', 'DEU'))
    expect(s.sim!.proposals!.map((p) => p.outcome)).toEqual(['countered', 'countered', 'accepted'])
  })
  it('is refused by a country with no interest in it, and says so on the record', () => {
    const s = sayTo(start, 'RUS', 'We propose a mutual defense agreement.')
    expect(pacts(s, 'DEU', 'RUS', 'defense_pact')).toHaveLength(0)
    expect(last(s, 'RUS')).not.toMatch(/signed/)
    expect(s.sim!.proposals!.slice(-1)[0]).toMatchObject({ toId: 'RUS', kind: 'defense_pact', outcome: 'rejected' })
  })
  it('understands the other kinds of proposal', () => {
    const kinds: [string, string, string][] = [
      ['AUT', 'Would your government consider joining our economic union?', 'economic_union'],
      ['USA', 'We are interested in purchasing 100 fighter aircraft from your country.', 'arms_purchase'],
      ['POL', 'Germany wants to establish a military base in your territory.', 'military_base'],
      ['FRA', 'Would you support our bid for a permanent UN Security Council seat?', 'un_support'],
    ]
    for (const [id, text, kind] of kinds) expect(sayTo(start, id, text).sim!.proposals!.slice(-1)[0]?.kind, text).toBe(kind)
    expect(last(sayTo(start, 'AUT', 'We propose a peaceful resolution to our territorial dispute.'), 'AUT')).toMatch(/no territorial dispute/)
  })
  it('never says signed unless there is a treaty', () => {
    for (const id of ['AUT', 'FRA', 'RUS', 'CHN', 'IRN', 'PRK', 'BRA', 'IND', 'TUR', 'POL']) for (const text of ['We propose a mutual defense agreement.', 'We propose a trade agreement.', 'We want a military base in your country.', 'We propose an economic union.']) {
      const s = sayTo(start, id, text)
      const made = Object.keys(s.treaties).length - Object.keys(start.treaties).length
      expect(/\bis (?:signed|settled)\b/.test(last(s, id)), `${id}: ${last(s, id)}`).toBe(made > 0)
    }
  })
  it('delivers and bills an arms purchase over the year', () => {
    const s = sayTo(start, 'USA', 'We want to buy 60 fighter aircraft from you.')
    const done = s.sim!.talks!.USA.open ? sayTo(s, 'USA', 'yes') : s
    const t = pacts(done, 'DEU', 'USA', 'arms_sale')[0]
    expect(t.delivery).toMatchObject({ total: 60, left: 60 })
    const later = advanceTurns(done, 31, seeded(2))
    expect(later.treaties[t.id].delivery!.left).toBeLessThan(60)
    expect(later.treaties[t.id].owed!.usd).toBeLessThan(t.owed!.usd)
  })
  it('answers in the voice of its government, which can change', () => {
    const calm = last(sayTo(start, 'CHE', 'Give us Zurich or face war'), 'CHE')
    const junta = edit(start, (d) => { d.entities.CHE.government.type = 'authoritarian' })
    expect(last(sayTo(junta, 'CHE', 'Give us Zurich or face war'), 'CHE')).not.toBe(calm)
  })
})

describe('4. war between unequal powers', () => {
  it('lets Germany beat Austria, with an army strengthened as in the brief', async () => {
    const s0 = edit(start, (d) => {
      const g = d.entities.DEU
      const a = d.entities.AUT
      g.economy.militarySpendingPctOfGdp = 4
      Object.assign(g.military, { personnelActive: 450_000 })
      Object.assign(g.military.equipment, { tanks: 3000, aircraft: 1500 })
      a.economy.militarySpendingPctOfGdp = 1
      Object.assign(a.military, { personnelActive: 50_000 })
      Object.assign(a.military.equipment, { tanks: 100, aircraft: 50 })
    })
    expect(militaryStrength(s0.entities.DEU) / militaryStrength(s0.entities.AUT)).toBeGreaterThan(10)
    for (const seed of [1, 2, 3]) {
      let s = (await say('declare war on Austria', s0)).state
      const id = openWar(s, 'DEU', 'AUT')!.id
      for (let m = 0; m < 10 && s.wars[id].active; m++) s = advanceTurns((await say('attack Austria', s)).state, 10, seeded(seed * 10 + m))
      expect(s.wars[id].warScore).toBeGreaterThan(30)
      expect(occupiedBy(s, 'AUT', 'DEU')).toHaveLength(0)
      expect(occupiedBy(s, 'DEU', 'AUT').length).toBeGreaterThan(0)
      // Beaten and occupied, but still Austrian by law.
      expect(Object.values(s.regions).filter((r) => r.countryId === 'AUT').length).toBe(9)
      expect(s.wars[id].phaseLog!.length).toBeGreaterThan(1)
    }
  }, 60000)
  it('ends with terms that are carried out', () => {
    const s = edit(occupying(['Salzburg', 'Tirol', 'Wien', 'Niederösterreich', 'Oberösterreich', 'Steiermark']), (d) => { openWar(d, 'DEU', 'AUT')!.warScore = 80 })
    const p = sayTo(s, 'AUT', 'We propose peace: we keep Salzburg; you pay $5 billion in reparations; we withdraw from all other occupied land.')
    expect(openWar(p, 'DEU', 'AUT')).toBeNull()
    expect(Object.values(p.regions).find((r) => r.name === 'Salzburg')!.countryId).toBe('DEU')
    expect(occupiedBy(p, 'DEU', 'AUT')).toHaveLength(0)
    expect(Object.values(p.treaties).find((t) => t.type === 'peace_treaty' && t.memberIds.includes('AUT'))!.owed!.usd).toBe(5e9)
    // An unbeaten country gives nothing away.
    const fresh = edit(start, (d) => { applyDeclareWar(d, 'DEU', 'AUT', 0) })
    expect(openWar(sayTo(fresh, 'AUT', 'We propose peace: we keep Wien and Tirol and Salzburg.'), 'DEU', 'AUT')).not.toBeNull()
  })
})

describe('war and diplomacy together', () => {
  it('keeps AI countries from attacking whom a nuclear power defends', () => {
    expect(deterred(start, 'RUS', 'EST')).toBe(true)
    expect(deterred(start, 'RUS', 'GEO')).toBe(false)
    const guarded = edit(start, (d) => { signDeal(d, newDeal('guarantee', 'FRA', 'GEO'), 0) })
    expect(deterred(guarded, 'RUS', 'GEO')).toBe(true)
  })
  it('lets a beaten enemy ask the player for peace, and an answer ends the war', () => {
    const s = edit(occupying(['Salzburg', 'Tirol', 'Wien', 'Niederösterreich', 'Oberösterreich', 'Steiermark']), (d) => {
      const w = openWar(d, 'DEU', 'AUT')!
      w.warScore = 80
      offerPeaceToPlayer(d, w, 'AUT', 3)
    })
    expect(s.sim!.talks!.AUT).toMatchObject({ unread: true, open: { kind: 'peace', fromId: 'AUT' } })
    expect(openWar(s, 'DEU', 'AUT')!.active).toBe(true)
    const done = sayTo(s, 'AUT', 'We accept.')
    expect(openWar(done, 'DEU', 'AUT')).toBeNull()
    expect(said(done, 'AUT').some((m) => m.from === 'record')).toBe(true)
  })
  it('holds the player to a promise to defend an ally', () => {
    const s = edit(start, (d) => { applyDeclareWar(d, 'BLR', 'POL', 0) })
    const asked = advanceTurns(s, 2, seeded(4))
    expect(asked.sim!.obligations).toHaveLength(1)
    const later = advanceTurns(edit(asked, (d) => { d.sim!.obligations![0].dueTurn = 5; Object.values(d.wars).forEach((w) => { w.offensive = null }) }), 10, seeded(4))
    if (Object.values(later.wars).some((w) => w.active && w.attackerIds[0] === 'BLR')) expect(later.sim!.nations.DEU.conduct!.credibility).toBeLessThan(60)
    // Going to war with the attacker joins the ally's war.
    const joined = edit(asked, (d) => { applyDeclareWar(d, 'DEU', 'BLR', d.turn) })
    expect(openWar(joined, 'DEU', 'BLR')!.defenderIds).toEqual(expect.arrayContaining(['POL', 'DEU']))
  })
  it('sends help to a country with friends, and none to one without', () => {
    const helped = (friend: number) => {
      const s = edit(start, (d) => {
        applyDeclareWar(d, 'DZA', 'TUN', 0)
        for (const e of Object.values(d.entities)) { const r = e.relations.find((x) => x.otherEntityId === 'TUN'); if (r) r.opinion = friend; else if (['FRA', 'ITA', 'USA'].includes(e.id)) e.relations.push({ otherEntityId: 'TUN', opinion: friend, status: 'neutral', treatyIds: [] } as never) }
        foreignAid(d, openWar(d, 'DZA', 'TUN')!, openWar(d, 'DZA', 'TUN')!.startTurn + 10)
      })
      return { n: openWar(s, 'DZA', 'TUN')!.aid!.filter((a) => a.toId === 'TUN').length, donors: openWar(s, 'DZA', 'TUN')!.aid!.filter((a) => a.toId === 'TUN').map((a) => a.fromId), s }
    }
    expect(helped(90).n).toBeGreaterThan(0)
    // Without friends, only Algeria's own rivals (Morocco) have a reason to help.
    const alone = helped(-10)
    expect(alone.n).toBeLessThan(helped(90).n)
    for (const id of alone.donors) expect(alone.s.entities[id].relations.find((r) => r.otherEntityId === 'DZA')!.opinion).toBeLessThan(-30)
  })
})

describe('5. a great power takes land from a small one', () => {
  it('meets sanctions, fear and closer ties among the neighbours', () => {
    const s = edit(start, (d) => {
      const all = Object.values(d.regions).filter((r) => r.countryId === 'GEO')
      incorporate(d, 'RUS', all.slice(0, Math.ceil(all.length / 2)).map((r) => r.id), 'annexation', 1)
      reactWorld(d, { kind: 'annexation', actorId: 'RUS', targetId: 'GEO', regionIds: d.sim!.ownership!.slice(-1)[0].regionIds, record: d.sim!.ownership!.slice(-1)[0] }, 1)
    })
    const rec = s.sim!.ownership!.slice(-1)[0]
    expect(rec.rejectedBy.length).toBeGreaterThan(rec.recognizedBy.length)
    expect(Object.values(s.sanctions).filter((x) => x.targetId === 'RUS').length).toBeGreaterThan(Object.values(start.sanctions).filter((x) => x.targetId === 'RUS').length)
    expect(threatOf(s, 'GEO', 'RUS').value).toBeGreaterThan(threatOf(start, 'GEO', 'RUS').value)
    expect(s.sim!.nations.RUS.conduct!.aggression).toBeGreaterThan(10)
  })
})

describe('6. saving and loading', () => {
  it('keeps treaties, land, relations, wars and conversations, and the world goes on', () => {
    let s = edit(occupying(['Salzburg']), (d) => { applyAnnex(d, 'DEU', occupiedBy(d, 'DEU', 'AUT').map((r) => r.id), 0) })
    s = sayTo(sayTo(s, 'FRA', 'We propose a trade agreement.'), 'USA', 'How do you see relations between our countries?')
    s = edit(s, (d) => { signDeal(d, newDeal('non_aggression', 'DEU', 'TUR'), 0) })
    const raw = JSON.parse(JSON.stringify(s))
    expect(WorldState.safeParse(raw).success).toBe(true)
    const back = migrateSave(raw)
    for (const k of ['treaties', 'regions', 'wars', 'sanctions'] as const) expect(back[k], k).toEqual(s[k])
    for (const k of ['talks', 'ownership', 'proposals', 'memories'] as const) expect(back.sim![k], k).toEqual(s.sim![k])
    expect(opinionOf(back, 'AUT', 'DEU')).toBe(opinionOf(s, 'AUT', 'DEU'))
    const later = advanceTurns(back, 12, seeded(5))
    expect(Object.values(later.regions).find((r) => r.name === 'Salzburg')!.countryId).toBe('DEU')
    expect(later.sim!.talks!.USA.messages.length).toBeGreaterThanOrEqual(2)
  })
})

describe('relations', () => {
  it('names the seven levels', () => {
    expect([90, 60, 30, 0, -30, -60, -90].map(relationLevel)).toEqual(['Strategic partners', 'Strong relations', 'Friendly', 'Neutral', 'Tense', 'Hostile', 'Extreme hostility'])
    expect([75, 74, 40, 39, 10, 9, -9, -10, -39, -40, -74, -75].map(relationLevel)).toEqual(['Strategic partners', 'Strong relations', 'Strong relations', 'Friendly', 'Friendly', 'Neutral', 'Neutral', 'Tense', 'Tense', 'Hostile', 'Hostile', 'Extreme hostility'])
  })
  it('lowers trust in a country that breaks its treaties', async () => {
    const s = edit(start, (d) => { signDeal(d, newDeal('trade_agreement', 'DEU', 'BRA'), 0) })
    const before = answerDeal(s, newDeal('technology', 'DEU', 'IND')).score
    const { state, result } = await say('end the trade agreement with Brazil', s)
    expect(result.ok).toBe(true)
    expect(pacts(state, 'DEU', 'BRA', 'trade_agreement')).toHaveLength(0)
    expect(answerDeal(state, newDeal('technology', 'DEU', 'IND')).score).toBeLessThan(before)
  })
})
