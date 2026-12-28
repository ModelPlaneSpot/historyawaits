import { describe, expect, it } from 'vitest'
import { WorldState as Schema, type WorldState } from '@/domain/schemas'
import { advanceTurns } from '../../engine/turnEngine'
import { migrateSave } from '../../migrateSave'
import { chatOp, sayTo, type ChatOp } from '../../playerOrders'
import { opinionOf } from '../negotiation'
import { treatiesBetween } from '../relations'
import { edit, game, seeded } from '../testkit'
import { adjustOpinion } from '../../modules/diplomacy'
import { ACTIONS, propose } from './actions'
import { advanceChats, activeMembers, chatsOf, openChat, readMatter } from './index'

const BIG = ['DEU', 'FRA', 'CHN', 'RUS', 'USA', 'UKR', 'POL', 'GBR', 'TUR', 'IND', 'BRA', 'JPN', 'IRN', 'SAU', 'CHE', 'EGY', 'KOR', 'AUS', 'CAN', 'ESP', 'SWE', 'ROU', 'NGA', 'ZAF', 'HUN', 'VNM', 'IDN', 'MEX', 'ARG', 'GRC']
const base = game('ITA')
const run = (s: WorldState, o: ChatOp) => chatOp(s, o)
const start = (ids: string[], s = base) => { const r = run(s, { op: 'open', ids }); return { s: r.state, id: r.chatId! } }
const say = (s: WorldState, chatId: string, text: string) => run(s, { op: 'say', chatId, text }).state
const chat = (s: WorldState, id: string) => s.sim!.chats![id]
const spoke = (s: WorldState, id: string, from = 0) => chat(s, id).messages.slice(from).filter((m) => s.entities[m.from] && m.from !== s.playerEntityId)
const like = (s: WorldState, a: string, b: string, v: number) => edit(s, (d) => { for (const [x, y] of [[a, b], [b, a]]) adjustOpinion(d, x, y, v - opinionOf(d, x, y)) })
/** What the world is made of, without the conversations. */
const worldOf = (s: WorldState) => { const d = structuredClone(s); delete d.sim!.chats; delete d.sim!.talks; d.sim!.nextId = 0; d.sim!.proposals = []; return JSON.stringify(d) }

describe('conversations', () => {
  it('opens with one, many or every country, and always with the player', () => {
    const one = start(['DEU'])
    expect(chat(one.s, one.id)).toMatchObject({ group: false, memberIds: ['DEU'], createdBy: 'ITA' })
    const everyone = Object.keys(base.entities)
    const all = start(everyone)
    expect(chat(all.s, all.id).memberIds.length).toBe(everyone.length - 1)
    expect(run(base, { op: 'open', ids: ['ITA', 'nowhere'] }).chatId).toBeNull()
  })

  it('is part of the save, and old talks become conversations', () => {
    const c = start(BIG.slice(0, 6))
    const s = say(c.s, c.id, 'What is your position on the war between Russia and Ukraine?')
    expect(Schema.safeParse(s).success).toBe(true)
    const back = migrateSave(JSON.parse(JSON.stringify(s)))
    expect(back.sim!.chats).toEqual(s.sim!.chats)
    const old = edit(sayTo(base, 'JPN', 'We propose a trade agreement.'), (d) => { delete d.sim!.chats; delete d.sim!.talks!.JPN.chatId; d.sim!.version = 23 })
    const up = migrateSave(old)
    const l = Object.values(up.sim!.chats!)
    expect(l).toHaveLength(1)
    expect(l[0].memberIds).toEqual(['JPN'])
    expect(l[0].messages.length).toBe(old.sim!.talks!.JPN.messages.length)
  })

  it('can be renamed, archived and deleted; treaties outlive the conversation', () => {
    const c = start(['DEU'])
    let s = run(c.s, { op: 'propose', chatId: c.id, input: { action: 'partnership', form: 'trade', toIds: ['DEU'] } }).state
    const p = chat(s, c.id).proposals[0]
    if (p.answers.DEU.answer === 'modify') s = run(s, { op: 'answer', chatId: c.id, proposalId: p.id, countryId: 'DEU', accept: true }).state
    const signed = treatiesBetween(s, 'ITA', 'DEU').filter((t) => t.type === 'trade_agreement').length
    expect(signed).toBe(1)
    s = run(s, { op: 'rename', chatId: c.id, title: 'Berlin' }).state
    s = run(s, { op: 'archive', chatId: c.id, archived: true }).state
    expect(chat(s, c.id)).toMatchObject({ title: 'Berlin', archived: true })
    s = run(s, { op: 'delete', chatId: c.id }).state
    expect(s.sim!.chats![c.id]).toBeUndefined()
    expect(treatiesBetween(s, 'ITA', 'DEU').filter((t) => t.type === 'trade_agreement').length).toBe(signed)
    // A new conversation starts empty, but the treaty is remembered.
    const again = run(s, { op: 'write', countryId: 'DEU', text: 'We propose a trade agreement.' })
    expect(chat(again.state, again.chatId!).messages.at(-1)!.text).toMatch(/already/i)
  })
})

describe('group conversations', () => {
  it('lets a few governments speak, whatever the size of the group', () => {
    const c = start(Object.keys(base.entities))
    const t = performance.now()
    const s = say(c.s, c.id, 'What is your position on the war between Russia and Ukraine?')
    expect(performance.now() - t).toBeLessThan(3000)
    const l = spoke(s, c.id)
    expect(l.length).toBeGreaterThanOrEqual(3)
    expect(l.length).toBeLessThanOrEqual(11)
    // Those who fight it are among them, and everyone has a position.
    expect(l.map((m) => m.from)).toEqual(expect.arrayContaining(['RUS', 'UKR']))
    expect(Object.keys(chat(s, c.id).views).length).toBe(chat(s, c.id).memberIds.length)
  })

  it('answers in the name of whoever is asked, first', () => {
    const c = start(BIG)
    for (const [text, who] of [['Germany, what do you think about climate protection?', 'DEU'], ['What does Japan think about free trade?', 'JPN'], ['Could you explain, Brazil?', 'BRA'], ['Would you agree, Germany?', 'DEU']] as const) {
      expect(readMatter(c.s, chat(c.s, c.id), text).addressed, text).toEqual([who])
      const s = say(c.s, c.id, text)
      expect(spoke(s, c.id)[0].from, text).toBe(who)
    }
  })

  it('tells speaking to a country from speaking about it', () => {
    const c = start(BIG)
    const to = (t: string) => readMatter(c.s, chat(c.s, c.id), t).addressed.sort()
    for (const t of ['What is your position on the war between Russia and Ukraine?', 'What do you think about China?', 'We must stop Russia.', 'Do you support Ukraine?']) expect(to(t), t).toEqual([])
    expect(to('And what about you, France and Spain?')).toEqual(['ESP', 'FRA'])
    expect(to('France and Spain, what do you think?')).toEqual(['ESP', 'FRA'])
  })

  it('hears a list of names, a complaint and a why', () => {
    const c = start(BIG)
    const m = (t: string) => readMatter(c.s, chat(c.s, c.id), t)
    expect(m('Germany, France, China, Russia and the United States, what would you accept to end this war?').addressed.sort()).toEqual(['CHN', 'DEU', 'FRA', 'RUS', 'USA'])
    expect(m('We must stop Russia, China and Iran.').addressed).toEqual([])
    expect(m('What about Russia, China and Iran?').addressed).toEqual(expect.not.arrayContaining(['CHN', 'IRN']))
    for (const [text, id, re] of [['China, why are you supporting Russia?', 'CHN', /Russia/], ['We are disappointed by the behaviour of the United States.', 'USA', /relations|decisions|criticism|friend|hear|marks|approval/i], ['Russia, why did you attack Ukraine?', 'RUS', /war/], ['Japan, what are your interests in Asia?', 'JPN', /concern|aim/]] as const) {
      const a = spoke(say(c.s, c.id, text), c.id)[0]
      expect(a.from, text).toBe(id)
      expect(a.text, text).toMatch(re)
    }
  })

  it('lets everyone be heard when the player asks for it, and lists where all stand', () => {
    const c = start(BIG)
    let s = say(c.s, c.id, 'What is the position of each of you on the war between Russia and Ukraine?')
    const names = chat(s, c.id).messages.find((x) => x.from === 'note')!.text
    for (const id of ['CHN', 'BRA', 'GRC']) expect(names).toContain(s.entities[id].name)
    for (let i = 0; i < 4; i++) s = say(s, c.id, 'I want to hear from everyone who has not spoken yet.')
    expect(new Set(spoke(s, c.id).map((x) => x.from)).size).toBe(BIG.length)
    expect(chat(s, c.id).messages.at(-1)!.text).toMatch(/Everyone/)
  })

  it('never turns a request for protection into a promise to fight', () => {
    for (const ids of [['DEU'], BIG]) {
      const c = start(ids)
      for (const text of ['We request a security guarantee.', 'We propose a security guarantee.', 'Would you give us a security guarantee?']) {
        const s = say(c.s, c.id, text)
        expect(Object.values(s.treaties).some((t) => t.type === 'guarantee' && t.active && t.memberIds[0] === 'ITA'), text).toBe(false)
      }
    }
  })

  it('does not mistake "us" for the United States', () => {
    const c = start(BIG)
    const m = readMatter(c.s, chat(c.s, c.id), 'Would you trade with us?')
    expect([...m.addressed, ...m.named]).not.toContain('USA')
  })

  it('gives different governments different positions, from the state of the world', () => {
    const c = start(BIG)
    let s = say(c.s, c.id, 'We should all put pressure on Russia for this war.')
    const v = chat(s, c.id).views
    expect(v.POL.view).toBe('for')
    expect(v.UKR.view).toBe('for')
    expect(v.RUS.view).toBe('against')
    // The same question in a world where Poland is Russia's friend.
    const other = edit(start(BIG, like(like(base, 'POL', 'RUS', 95), 'POL', 'UKR', -80)).s, (d) => { d.entities.POL.rivalIds = [] })
    const id = Object.keys(other.sim!.chats!)[0]
    s = say(other, id, 'We should all put pressure on Russia for this war.')
    expect(chat(s, id).views.POL.view).toBe('against')
  })

  it('has governments refer to each other and does not repeat itself', () => {
    const c = start(BIG)
    let s = c.s
    for (const t of ['What is your position on the war between Russia and Ukraine?', 'We should all put pressure on Russia.', 'What does each of you think about climate protection?', 'Should we lower our tariffs together?', 'Would you limit your military spending?', 'What should be done about migration?']) s = say(s, c.id, t)
    const l = spoke(s, c.id)
    expect(l.filter((m) => m.replyTo && !['ITA'].includes(chat(s, c.id).messages.find((x) => x.id === m.replyTo)!.from)).length).toBeGreaterThan(4)
    expect(new Set(l.map((m) => m.text)).size).toBe(l.length)
    for (const m of l) expect(m.text, m.text).not.toMatch(/undefined|NaN|\{[XYZPT]\}|\[object| {2}/)
  })

  it('asks for the missing party to be invited; it can join and leave', () => {
    const c = start(['DEU', 'FRA', 'POL', 'CHE', 'IND', 'BRA'])
    let s = say(c.s, c.id, 'What is your position on the war between Russia and Ukraine?')
    const h = chat(s, c.id).messages.find((m) => m.hint?.kind === 'invite')
    expect(h).toBeTruthy()
    s = run(s, { op: 'invite', chatId: c.id, ids: ['RUS', 'UKR'] }).state
    expect(activeMembers(s, chat(s, c.id))).toEqual(expect.arrayContaining(['RUS', 'UKR']))
    s = run(s, { op: 'remove', chatId: c.id, id: 'RUS' }).state
    expect(activeMembers(s, chat(s, c.id))).not.toContain('RUS')
    // What was said between two stays between two.
    const p = start(['DEU'])
    expect(chat(run(p.s, { op: 'invite', chatId: p.id, ids: ['FRA'] }).state, p.id).memberIds).toEqual(['DEU'])
  })

  it('leaves relations alone when the words are only friendly', () => {
    const c = start(['DEU', 'FRA', 'JPN'])
    const s = say(say(c.s, c.id, 'Good morning everyone.'), c.id, 'Thank you all for being here.')
    expect(worldOf(s)).toBe(worldOf(c.s))
  })

  it('makes speaking up for a side count, once', () => {
    const c = start(['DEU', 'FRA', 'UKR', 'RUS'])
    const a = say(c.s, c.id, 'We condemn Russia. We must put pressure on Russia for this war.')
    expect(opinionOf(a, 'RUS', 'ITA')).toBeLessThan(opinionOf(c.s, 'RUS', 'ITA'))
    const b = say(a, c.id, 'Again: we condemn Russia and want pressure on Russia.')
    expect(opinionOf(b, 'RUS', 'ITA')).toBe(opinionOf(a, 'RUS', 'ITA'))
  })
})

describe('formal proposals', () => {
  it('has each country answer for itself; only a yes changes the world', () => {
    const c = start(BIG)
    const s = run(c.s, { op: 'propose', chatId: c.id, input: { action: 'partnership', form: 'trade', toIds: BIG } }).state
    const a = chat(s, c.id).proposals[0].answers
    expect(Object.keys(a).sort()).toEqual([...BIG].sort())
    expect(new Set(Object.values(a).map((x) => x.answer)).size).toBeGreaterThan(1)
    for (const id of BIG) expect(treatiesBetween(s, 'ITA', id).some((t) => t.type === 'trade_agreement' && t.memberIds.length === 2), id).toBe(a[id].answer === 'accept')
    // Thirty signatures are not thirty headlines.
    expect(s.news.length - c.s.news.length).toBeLessThanOrEqual(3)
  })

  it('changes nothing in the world when it is refused', () => {
    const s0 = like(base, 'IRN', 'ITA', -80)
    const c = start(['IRN'], s0)
    for (const input of [{ action: 'defense', form: 'base' }, { action: 'intelligence' }, { action: 'state_visit' }, { action: 'ask_aid', usd: 5e10 }, { action: 'guarantee', form: 'ask' }] as const) {
      const s = run(c.s, { op: 'propose', chatId: c.id, input: { ...input, toIds: ['IRN'] } }).state
      expect(chat(s, c.id).proposals[0].answers.IRN.answer, input.action).toBe('reject')
      expect(worldOf(s), input.action).toBe(worldOf(c.s))
    }
  })

  it('carries out every kind of agreement a friend accepts', () => {
    const s0 = edit(like(base, 'DEU', 'ITA', 95), (d) => { d.entities.DEU.military.mobilizationLevel = 60; d.entities.ITA.economy.treasuryUsd = 5e11; d.entities.DEU.economy.treasuryUsd = 5e11 })
    const c = start(['DEU'], s0)
    const yes: [Parameters<typeof propose>[2], (s: WorldState) => unknown][] = [
      [{ action: 'partnership', form: 'technology', toIds: ['DEU'] }, (s) => treatiesBetween(s, 'ITA', 'DEU').some((t) => t.type === 'technology')],
      [{ action: 'offer_aid', usd: 1e9, toIds: ['DEU'] }, (s) => s.entities.ITA.economy.treasuryUsd < 5e11],
      [{ action: 'meeting', toIds: ['DEU'] }, (s) => s.sim!.nations.DEU.bonuses.met_ITA != null],
      [{ action: 'deescalate', toIds: ['DEU'] }, (s) => s.entities.DEU.military.mobilizationLevel < 60],
      [{ action: 'intelligence', toIds: ['DEU'] }, (s) => s.sim!.nations.ITA.bonuses.joint_intel_DEU != null],
      [{ action: 'culture', toIds: ['DEU'] }, (s) => s.sim!.nations.ITA.bonuses.joint_people_DEU != null],
      [{ action: 'infrastructure', toIds: ['DEU'] }, (s) => s.sim!.nations.ITA.bonuses.joint_link_DEU != null],
      [{ action: 'defense', form: 'exercises', toIds: ['DEU'] }, (s) => s.sim!.nations.ITA.bonuses.joint_drill_DEU != null],
      [{ action: 'summit', form: 'trade', toIds: ['DEU'] }, (s) => Object.values(s.sim!.conferences).some((x) => x.hostId === 'ITA' && x.participantIds.includes('DEU'))],
      [{ action: 'state_visit', toIds: ['DEU'] }, (s) => s.sim!.life!.visits.some((v) => v.guestId === 'DEU' && v.hostId === 'ITA')],
      [{ action: 'organization', form: 'security', name: 'Alpine Forum', toIds: ['DEU'] }, (s) => Object.values(s.sim!.orgs).some((o) => o.name === 'Alpine Forum' && o.memberIds.includes('DEU'))],
    ]
    for (const [input, check] of yes) {
      let s = run(c.s, { op: 'propose', chatId: c.id, input }).state
      const p = () => chat(s, c.id).proposals[0]
      if (p().answers.DEU.answer === 'modify') s = run(s, { op: 'answer', chatId: c.id, proposalId: p().id, countryId: 'DEU', accept: true }).state
      if (p().answers.DEU.answer === 'pending') s = edit(s, (d) => { d.turn += 6; advanceChats(d, d.turn, seeded()) })
      expect(p().answers.DEU.answer, `${input.action} ${p().answers.DEU.reason}`).toBe('accept')
      expect(check(s), input.action).toBe(true)
      expect(chat(s, c.id).messages.some((m) => m.from === 'record')).toBe(true)
    }
    expect(Object.keys(ACTIONS).length).toBeGreaterThanOrEqual(18)
  })

  it('keeps a proposal open until the government has answered, across turns', () => {
    const c = start(BIG)
    let s = run(c.s, { op: 'propose', chatId: c.id, input: { action: 'sanctions', aboutId: 'IRN', toIds: BIG.filter((x) => x !== 'IRN') } }).state
    const waiting = Object.values(chat(s, c.id).proposals[0].answers).filter((a) => a.answer === 'pending').length
    expect(waiting).toBeGreaterThan(0)
    expect(chat(s, c.id).proposals[0].status).toBe('open')
    s = advanceTurns(s, 6)
    const p = chat(s, c.id).proposals[0]
    expect(Object.values(p.answers).some((a) => a.answer === 'pending')).toBe(false)
    expect(p.status).not.toBe('open')
    expect(Object.values(s.sanctions).filter((x) => x.targetId === 'IRN').length).toBeGreaterThanOrEqual(Object.values(p.answers).filter((a) => a.answer === 'accept').length)
  })

  it('stops a war only if both sides agree', () => {
    const c = start(BIG)
    const war = Object.values(c.s.wars).find((w) => w.active && !w.isCivilWar)!
    const no = run(c.s, { op: 'propose', chatId: c.id, input: { action: 'ceasefire', aboutId: war.id, toIds: BIG.filter((x) => x !== 'UKR') } }).state
    expect((no.wars[war.id].ceasefireUntil ?? 0) > no.turn).toBe(false)
    // Exhausted, trusting the mediator, and with the world behind the plan.
    const tired = edit(like(like(c.s, 'RUS', 'ITA', 60), 'UKR', 'ITA', 60), (d) => { d.wars[war.id].warScore = 0; for (const x of ['RUS', 'UKR']) { d.entities[x].leaderBias = { aggression: -0.4, risk: -0.3, diplomacy: 0.4, economy: 0, military: 0 } } })
    let s = run(tired, { op: 'propose', chatId: c.id, input: { action: 'ceasefire', aboutId: war.id, toIds: BIG } }).state
    s = edit(s, (d) => { d.turn += 6; advanceChats(d, d.turn, seeded()) })
    expect(chat(s, c.id).proposals[0].status).toBe('done')
    expect(s.wars[war.id].ceasefireUntil!).toBeGreaterThan(s.turn)
  })

  it('understands a proposal written in words', () => {
    const c = start(BIG)
    const war = Object.values(c.s.wars).find((w) => w.active && !w.isCivilWar)!
    for (const [text, action, about] of [['We propose a ceasefire between Russia and Ukraine.', 'ceasefire', war.id], ['We propose joint sanctions against Iran.', 'sanctions', 'IRN'], ['We invite all of you to a climate summit.', 'summit', null], ['We propose a trade agreement to all of you.', 'partnership', null], ['We propose a cultural exchange program.', 'culture', null]] as const) {
      const p = chat(say(c.s, c.id, text), c.id).proposals[0]
      expect(p, text).toBeTruthy()
      expect([p.action, p.aboutId], text).toEqual([action, about])
    }
    for (const text of ['What do you think about sanctions against Iran?', 'Should there be a trade agreement between France and Brazil?', 'We are worried about the war.']) expect(chat(say(c.s, c.id, text), c.id).proposals, text).toHaveLength(0)
  })
})

describe('messages from others', () => {
  const quiet = (s: WorldState) => edit(s, (d) => { for (const c of Object.values(d.sim!.crises)) c.status = 'resolved'; d.sim!.memories = []; for (const w of Object.values(d.wars)) w.active = false })
  const always = () => 0
  it('asks about a mobilization, takes an explanation, and remembers silence', () => {
    const ready = edit(quiet(base), (d) => { d.turn = 11; advanceChats(d, 11, always); d.sim!.chats = {}; d.turn = 21; d.entities.ITA.military.mobilizationLevel = 60; d.sim!.nations.ITA.bonuses.chatNews = -99; advanceChats(d, 21, always) })
    const c = Object.values(chatsOf(ready)).find((x) => x.asked?.about === 'deployment')!
    expect(c).toBeTruthy()
    expect(c.unread).toBeGreaterThan(0)
    expect(c.messages.at(-1)!.text).toMatch(/60%/)
    const by = c.asked!.by
    const told = say(ready, c.id, 'These are exercises. They are not directed against anyone.')
    expect(opinionOf(told, by, 'ITA')).toBeGreaterThan(opinionOf(ready, by, 'ITA'))
    expect(chat(told, c.id).asked).toBeNull()
    const silent = edit(ready, (d) => { d.turn += 40; advanceChats(d, d.turn, () => 0.99) })
    expect(opinionOf(silent, by, 'ITA')).toBeLessThan(opinionOf(ready, by, 'ITA'))
  })

  it('asks for help after an attack; saying yes pays, saying no does not', () => {
    const s0 = edit(like(quiet(base), 'UKR', 'ITA', 70), (d) => { for (const w of Object.values(d.wars)) w.active = true; d.turn = 41; d.entities.ITA.economy.treasuryUsd = 1e12; advanceChats(d, 41, always) })
    const c = Object.values(chatsOf(s0)).find((x) => x.proposals.some((p) => p.action === 'ask_aid'))!
    expect(c).toBeTruthy()
    const p = c.proposals[0]
    expect(p.fromId).not.toBe('ITA')
    const yes = run(s0, { op: 'answer', chatId: c.id, proposalId: p.id, countryId: 'ITA', accept: true }).state
    expect(s0.entities.ITA.economy.treasuryUsd - yes.entities.ITA.economy.treasuryUsd).toBeCloseTo(p.usd!, -3)
    const no = run(s0, { op: 'answer', chatId: c.id, proposalId: p.id, countryId: 'ITA', accept: false }).state
    expect(worldOf(no)).toBe(worldOf(s0))
  })

  it('writes only when there is a reason, and never floods the player', () => {
    const calm = edit(quiet(base), (d) => { d.turn = 8; for (const e of Object.values(d.entities)) for (const r of e.relations) if (r.otherEntityId === 'ITA' || e.id === 'ITA') r.opinion = 0; for (let t = 8; t < 40; t++) { d.turn = t; advanceChats(d, t, always) } })
    expect(Object.values(chatsOf(calm))).toHaveLength(0)
    const year = advanceTurns(base, 60)
    const l = Object.values(chatsOf(year)).flatMap((c) => c.messages.filter((m) => m.from !== 'note' && m.from !== 'record'))
    expect(l.length).toBeLessThan(40)
    for (const m of l) expect(m.text, m.text).not.toMatch(/undefined|NaN|\{[XYZPT]\}/)
  }, 60000)

  it('survives countries that disappear', () => {
    const c = start(BIG)
    const s = edit(say(c.s, c.id, 'What is your position on the war between Russia and Ukraine?'), (d) => { delete d.entities.POL; delete d.sim!.nations.POL; for (const e of Object.values(d.entities)) e.relations = e.relations.filter((r) => r.otherEntityId !== 'POL'); d.turn += 2; advanceChats(d, d.turn, seeded()) })
    expect(() => say(s, c.id, 'What does each of you think about climate protection?')).not.toThrow()
    expect(activeMembers(s, chat(s, c.id))).not.toContain('POL')
    expect(openChat(structuredClone(s), ['POL'], s.turn)).toBeNull()
  })
})
