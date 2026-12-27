import { describe, expect, it } from 'vitest'
import type { WorldState } from '@/domain/schemas'
import { WorldState as Schema } from '@/domain/schemas'
import { advanceTurn, advanceTurns } from '../../engine/turnEngine'
import { applySanction } from '../../modules/diplomacy'
import { ideologyDistance } from '../parties'
import { direct, edit, game, me, nat, parse, say, seeded } from '../testkit'
import { advanceOrder, blockedNow, blocsOf, blockStrait, calendar, canBid, countUp, exposure, GOAL, heatBetween, intelligenceDesk, issueUltimatum, lobby, offerCoalitions, openTender, openUltimatums, orderOf, positionOn, powerOf, propose, rankBids, relationship, signSecret, STRAIT, supplyRisks, talksOpen, usable, votersOf } from '.'

const deu = game('DEU')
const usa = game('USA')
/** Runs the monthly round of this package alone. */
const months = (s: WorldState, n: number, seed = 5) => edit(s, (d) => { const rng = seeded(seed); for (let i = 1; i <= n; i++) { d.turn += 10; advanceOrder(d, d.turn, rng) } })

describe('starting world', () => {
  it('fits the schema and gives every country its place', () => {
    expect(Schema.safeParse(deu).success).toBe(true)
    for (const id of Object.keys(deu.entities)) { const p = powerOf(deu, id)!; expect(p.living).toBeGreaterThan(0); expect(deu.entities[id].military.ready!.overall).toBeGreaterThan(20) }
  })
  it('has the blocs one would expect', () => {
    const of = (p: string) => blocsOf(deu).find((b) => b.pole === p)?.members ?? []
    expect(of('USA')).toEqual(expect.arrayContaining(['DEU', 'FRA', 'GBR', 'JPN']))
    expect(of('RUS')).toContain('BLR')
    expect(of('CHN')).toContain('PRK')
    expect(powerOf(deu, 'CHE')!.bloc).toBeNull()
    expect(heatBetween(deu, 'IND', 'PAK')).toBeGreaterThan(50)
  })
  it('gives friends more trust than enemies', () => {
    expect(relationship(deu, 'DEU', 'FRA').trust).toBeGreaterThan(relationship(deu, 'DEU', 'RUS').trust)
    expect(relationship(deu, 'UKR', 'RUS').hostility).toBeGreaterThan(60)
  })
  it('adds itself to an older save', () => {
    const old = edit(deu, (d) => { d.sim!.version = 20; delete d.sim!.order; for (const n of Object.values(d.sim!.nations)) delete n.power; for (const e of Object.values(d.entities)) { delete e.military.ready; delete e.military.doctrine } })
    const s = advanceTurns(old, 1)
    expect(s.sim!.version).toBeGreaterThanOrEqual(21)
    expect(powerOf(s, 'DEU')!.bloc).toBe('USA')
    expect(s.entities.DEU.military.ready).toBeDefined()
  })
})

describe('time', () => {
  it('stays valid and deterministic over two years', () => {
    const a = months(deu, 24)
    expect(Schema.safeParse(a).success).toBe(true)
    // News ids come from a counter shared by all games.
    const same = (s: WorldState) => JSON.stringify([s.entities, s.sim!.order, s.sim!.nations])
    expect(same(a)).toBe(same(months(deu, 24)))
  })
  it('gives the same result turn by turn', () => {
    let a = usa
    const rng = seeded(3)
    for (let i = 0; i < 21; i++) a = advanceTurn(a, rng)
    expect(JSON.stringify(a.sim!.order)).toBe(JSON.stringify(advanceTurns(usa, 21, seeded(3)).sim!.order))
  })
})

describe('united nations', () => {
  const s = usa
  it('counts votes, and one veto stops a binding resolution', () => {
    const d = structuredClone(s)
    const x = propose(d, 'sanctions', ['RUS'], 'USA', 'test', d.turn)
    expect(x.council).toBe(true)
    expect(votersOf(d, x)).toHaveLength(15)
    expect(positionOn(d, x, 'RUS').vote).toBe('no')
    expect(countUp(d, x).veto).toContain('RUS')
    expect(countUp(d, x).passes).toBe(false)
  })
  it('holds the vote and carries it out', () => {
    let d = structuredClone(s)
    propose(d, 'humanitarian', ['YEM'], 'USA', 'test', d.turn)
    d = months(d, 3)
    const x = orderOf(d).un.resolutions[0]
    expect(x.passed).toBe(true)
    expect(Object.keys(x.votes).length).toBeGreaterThan(150)
    expect(x.effect).toContain('Yemen')
  })
  it('friends can be won over, the accused cannot', () => {
    const d = structuredClone(s)
    const x = propose(d, 'condemn', ['RUS'], 'USA', 'test', d.turn)
    expect(lobby(d, x, 'USA', 'GBR', 'yes', d.turn).won).toBe(true)
    expect(lobby(d, x, 'USA', 'RUS', 'yes', d.turn).won).toBe(false)
  })
})

describe('straits', () => {
  it('a closed strait hurts those who depend on it, and opens again', () => {
    let d = edit(deu, (x) => blockStrait(x, 'hormuz', 80, 'test', 'IRN', x.turn + 30))
    expect(blockedNow(d, 'hormuz')).toBe(80)
    expect(exposure(STRAIT.hormuz, d.entities.JPN)).toBeGreaterThan(exposure(STRAIT.hormuz, d.entities.BRA))
    d = months(d, 1)
    expect(d.sim!.nations.JPN.bonuses.routeGrowth).toBeLessThan(0)
    d = months(d, 5)
    expect(blockedNow(d, 'hormuz')).toBe(0)
    expect(d.sim!.nations.JPN.bonuses.routeGrowth ?? 0).toBeCloseTo(0)
  })
})

describe('player orders', () => {
  it.each<[string, string, string | null]>([
    ['adopt a naval doctrine', 'doctrine', 'naval'], ['adopt a mass mobilization doctrine', 'doctrine', 'mass'], ['start a readiness programme for the armed forces', 'upkeep', 'more'], ['set military maintenance back to normal', 'upkeep', 'normal'],
    ['build up our own arms industry', 'arms_plan', 'start'], ['stop building up our own arms industry', 'arms_plan', 'stop'], ['invite bids for 24 fighters', 'tender', 'fighters'], ['invite bids for 6 air defence', 'tender', 'air_defence'],
    ['propose nuclear arms limits to Russia', 'arms_control', null], ['raise the nuclear alert', 'nuclear_alert', 'raise'], ['lower the nuclear alert', 'nuclear_alert', 'lower'],
    ['expand our influence in Kenya through investment', 'influence', 'investment'], ['expand our influence in Kenya through media', 'influence', 'media'], ['expand our influence in Kenya through pressure', 'influence', 'pressure'], ['expand our influence in Kenya through politics', 'influence', 'politics'], ['expand our influence in Kenya through military', 'influence', 'military'],
    ['declare neutrality', 'neutrality', 'declare'], ['abandon neutrality', 'neutrality', 'end'], ['align with China', 'align', null],
    ['negotiate a secret defence pact with Poland', 'secret_pact', 'defence'], ['negotiate a secret intelligence agreement with Poland', 'secret_pact', 'intelligence'], ['expose the secret pact between Lithuania and Ukraine', 'expose', null],
    ['give Russia an ultimatum to lift its sanctions', 'ultimatum', 'lift_sanctions'], ['give Iran an ultimatum to end its nuclear programme', 'ultimatum', 'end_nuclear'], ['send an ultimatum to Serbia to disarm', 'ultimatum', 'disarm'],
    ['close the Suez Canal', 'strait', 'close suez'], ['escort ships through the Strait of Hormuz', 'strait', 'escort hormuz'], ['reopen the Turkish Straits', 'strait', 'open bosporus'],
    ...['chips', 'food', 'energy', 'medicines', 'materials', 'machines'].map((x): [string, string, string] => [`secure our supply of ${x}`, 'secure_supply', x]),
    ['start a talent programme', 'talent', 'start'], ['end the talent programme', 'talent', 'stop'], ['stop the brain drain', 'talent', 'start'],
    ['propose a UN resolution condemning Russia', 'un_propose', 'condemn RUS'], ['propose a UN resolution for sanctions against Russia', 'un_propose', 'sanctions RUS'], ['propose a UN resolution for humanitarian aid to Yemen', 'un_propose', 'humanitarian YEM'], ['propose a UN resolution for a ceasefire between Russia and Ukraine', 'un_propose', 'ceasefire RUS UKR'], ['propose a UN resolution for peacekeepers between Russia and Ukraine', 'un_propose', 'peacekeepers RUS UKR'], ['propose a UN resolution against the nuclear programme of Iran', 'un_propose', 'nonproliferation IRN'],
    ['campaign for a seat on the UN Security Council', 'un_council', null],
    ['set our national ambition to become the leading power of the region', 'ambition', 'regional_power'], ['set our national ambition to a larger economy', 'ambition', 'economy_rank'], ['set our national ambition to energy independence', 'ambition', 'energy'], ['set our national ambition to higher living standards', 'ambition', 'prosperity'], ['set our national ambition to bring down the debt', 'ambition', 'debt'], ['set our national ambition to cultural influence', 'ambition', 'culture'], ['set our national ambition to lead in technology', 'ambition', 'technology'], ['set our national ambition to stronger armed forces', 'ambition', 'military'], ['set our national ambition to stability', 'ambition', 'stability'], ['drop our national ambition', 'ambition', 'drop'],
  ])('understands "%s"', async (text, kind, detail) => {
    const a = await parse(text, deu)
    expect(a?.action).toBe('civic_order')
    const p = a as unknown as { note?: string; params?: { note?: string } }
    const note = String(p.note ?? p.params?.note)
    expect(note.split('|')[0]).toBe(kind)
    if (detail) expect(note).toContain(detail)
  })
  it('understands orders about an open draft, tender, ultimatum and coalition', async () => {
    const d = structuredClone(usa)
    const x = propose(d, 'condemn', ['RUS'], 'GBR', 'test', d.turn)
    const t = openTender(d, 'USA', 'frigates', 4, d.turn)
    const p = openTender(d, 'POL', 'tanks', 80, d.turn)
    applySanction(d, 'USA', 'RUS')
    issueUltimatum(d, 'RUS', 'USA', 'lift_sanctions', null, null, d.turn)
    const kind = async (s: string) => { const a = (await parse(s, d)) as unknown as { note?: string; params?: { note?: string } }; return String(a?.note ?? a?.params?.note) }
    expect(await kind(`vote yes on UN draft ${x.id}`)).toContain(`un_vote|yes ${x.id}`)
    expect(await kind(`abstain on UN draft ${x.id}`)).toContain(`un_vote|abstain ${x.id}`)
    expect(await kind(`ask France to vote no on UN draft ${x.id}`)).toContain(`un_lobby|no ${x.id}`)
    expect(await kind(`ask France to abstain on UN draft ${x.id}`)).toContain(`un_lobby|abstain ${x.id}`)
    expect(await kind('accept the ultimatum of Russia')).toContain('ultimatum_answer|accept')
    expect(await kind('reject the ultimatum of Russia')).toContain('ultimatum_answer|reject')
    expect(await kind(`accept the tender offer of ${d.entities[rankBids(d, t)[0].id].name}`)).toContain('tender_pick')
    if (canBid(d, p)) expect(await kind('bid in the tender of Poland with a technology offer')).toContain('tender_bid|technology')
  })
  it.each(['is a naval doctrine a good idea?', 'do not close the Suez Canal', 'we should never declare neutrality'])('does nothing for "%s"', async (text) => {
    expect((await parse(text, deu))?.action).not.toBe('civic_order')
  })
  it('carries them out', async () => {
    const s = direct(deu)
    const a = await say('adopt a naval doctrine', s)
    expect(a.r.state.entities.DEU.military.doctrine).toBe('naval')
    const b = await say('secure our supply of chips', s)
    expect(supplyRisks(b.r.state, 'DEU').find((c) => c.id === 'chips')!.dependence).toBeLessThanOrEqual(supplyRisks(s, 'DEU').find((c) => c.id === 'chips')!.dependence)
    expect(me(b.r.state).economy.treasuryUsd).toBeLessThan(me(s).economy.treasuryUsd)
    const c = await say('set our national ambition to energy independence', s)
    expect(powerOf(c.r.state, 'DEU')!.ambition!.kind).toBe('energy')
  })
})

describe('ultimatums, secrets, ambitions, desk', () => {
  it('an unanswered ultimatum to the player counts as refused', () => {
    let d = edit(deu, (x) => { applySanction(x, 'DEU', 'RUS'); issueUltimatum(x, 'RUS', 'DEU', 'lift_sanctions', null, null, x.turn) })
    expect(calendar(d).some((c) => c.kind === 'deadline' && c.mine)).toBe(true)
    d = months(d, 4)
    expect(openUltimatums(d)).toHaveLength(0)
    expect(orderOf(d).ultimatums[0].status).toBe('rejected')
  })
  it('an empty threat costs credibility', () => {
    const d = edit(deu, (x) => { delete x.sanctions['SANC-DEU-RUS']; issueUltimatum(x, 'DEU', 'RUS', 'disarm', null, null, x.turn) })
    const before = nat(d).conduct!.credibility
    expect(nat(months(d, 9)).conduct!.credibility).toBeLessThan(before)
  })
  it('keeps secret pacts off the desk until they are known', () => {
    const d = structuredClone(deu)
    const p = signSecret(d, 'LTU', 'UKR', 'defence', d.turn)
    const seen = () => intelligenceDesk(d).diplomacy.some((f) => f.ids.includes('LTU') && f.ids.includes('UKR'))
    expect(seen()).toBe(false)
    p.knownTo.push('DEU')
    expect(seen()).toBe(true)
  })
  it('every ambition can be measured', () => {
    for (const [k, g] of Object.entries(GOAL)) { const v = g.read(deu, deu.entities.DEU, k === 'join_org' ? 'BRICS' : k === 'trade_route' ? 'suez' : 'FRA'); if (v != null) expect(Number.isFinite(v)).toBe(true) }
    expect(usable(deu.entities.DEU).tanks).toBeLessThanOrEqual(deu.entities.DEU.military.equipment.tanks)
  })
})

describe('coalition talks', () => {
  it('offers majorities without passengers and applies the price', async () => {
    const d = structuredClone(deu)
    const e = me(d)
    const [a, b, c, x] = e.parties
    nat(d).politics.seats = { [a.id]: 34, [b.id]: 26, [c.id]: 22, [x.id]: 18 }
    offerCoalitions(d, e, a, d.turn)
    const t = talksOpen(d)!
    expect(t.options.length).toBeGreaterThan(1)
    for (const o of t.options.filter((y) => y.partners.length)) { expect(o.seats).toBeGreaterThan(50); expect(new Set(o.demands.map((q) => q.ministry)).size).toBe(o.demands.length) }
    expect(ideologyDistance(a, e.parties.find((q) => q.id === t.options[0].partners[0])!)).toBeGreaterThanOrEqual(0)
    const o = t.options[1]
    const act = await parse(`form coalition ${o.id}`, d)
    expect(act?.action).toBe('civic_order')
    const late = months(d, 3)
    expect(talksOpen(late)).toBeNull()
    expect(nat(late).politics.coalition).toEqual([a.id, ...t.options[0].partners])
  })
})
