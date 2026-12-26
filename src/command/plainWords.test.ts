import { describe, expect, it } from 'vitest'
import { game } from '@/simulation/sim/testkit'
import { talk, talkWith } from '@/simulation/sim/talks'
import type { WorldState } from '@/domain/schemas'
import { validateAndApplyPlan } from '@/simulation/validators/actionValidator'
import { FallbackParser } from './fallbackParser'
import { isQuestion } from './intentClassifier'
import { settleMoney, tidy } from './plainWords'

const base = game('DEU')
const read = (text: string, s: WorldState = base) => new FallbackParser().parse(text, { worldState: s, playerEntityId: s.playerEntityId } as never)
const step = async (text: string, s?: WorldState) => (await read(text, s)).plan?.steps[0]
const order = async (text: string, s: WorldState = base) => validateAndApplyPlan(s, (await read(text, s)).plan!, s.turn)
const tell = (id: string, text: string, set?: (s: WorldState) => void) => { const s = structuredClone(base); set?.(s); return { reply: talk(s, id, text, s.turn), s } }
const like = (s: WorldState, a: string, b: string, v: number) => { const r = s.entities[a].relations.find((x) => x.otherEntityId === b); if (r) r.opinion = v; else s.entities[a].relations.push({ ...structuredClone(s.entities[a].relations[0]), otherEntityId: b, opinion: v }) }

describe('orders in everyday words', () => {
  it('"increease the defence budget to 500b euros" sets the budget to that sum', async () => {
    const p = await read('increease the defence budget to 500b euros')
    expect(p.confidence).toBeGreaterThanOrEqual(0.8)
    expect(p.plan!.steps[0].action).toBe('set_military_spending')
    expect((p.plan!.steps[0].percent! / 100) * base.entities.DEU.economy.gdpUsd / 1.1).toBeCloseTo(500e9, -9)
    const r = validateAndApplyPlan(base, p.plan!, base.turn)
    expect(r.ok).toBe(true)
    expect(r.state!.entities.DEU.economy.militarySpendingPctOfGdp).toBeGreaterThan(10)
  })
  it('reads amounts and currencies, and leaves head counts alone', () => {
    expect(settleMoney('spend €20bn')).toBe('spend $22 billion')
    expect(settleMoney('send 3 million pounds')).toBe('send $3.9 million')
    expect(settleMoney('mobilize 100k troops and hire 2 million people')).toBe('mobilize 100k troops and hire 2 million people')
    expect(settleMoney('raise it to 5%')).toBe('raise it to 5%')
  })
  it('politeness does not get in the way', () => {
    expect(tidy('can you please attack Iran?')).toBe('attack Iran')
    expect(tidy("I want you to lower taxes, please")).toBe('lower taxes')
    expect(isQuestion(tidy('can you attack Iran?'))).toBe(false)
    expect(isQuestion(tidy('what is our GDP?'))).toBe(true)
  })
  it.each([
    ['get rid of sanctions on Russia', { action: 'lift_sanction', target: 'RUS' }],
    ['raise tariffs on China to 50%', { action: 'set_tariff', target: 'CHN', percent: 50 }],
    ['stop trading with China', { action: 'impose_embargo', target: 'CHN' }],
    ['put tariffs on Chinese goods', { action: 'set_tariff', target: 'CHN' }],
    ['go to war with Iran', { action: 'declare_war', target: 'IRN' }],
    ['give Ukraine 100 tanks', { action: 'transfer_equipment', target: 'UKR', quantity: 100, unit: 'tanks' }],
    ['call the president of France', { action: 'civic_order', note: 'gesture|call', target: 'FRA' }],
    ['legalize marijuana', { action: 'civic_order', note: 'social_law|allow cannabis' }],
    ['shut down the internet', { action: 'civic_order', note: 'social_law|ban internet' }],
    ['become a dictatorship', { action: 'civic_order', note: 'regime|dictatorship' }],
    ['kick Turkey out of NATO', { action: 'civic_order', note: 'expel_member|NATO', target: 'TUR' }],
    ['close the borders', { action: 'set_immigration_policy', percent: 5 }],
    ['privatize the railways', { action: 'privatize_company' }],
  ])('%s', async (text, want) => { expect(await step(text)).toMatchObject(want) })
  it('several orders with typos are all read', async () => {
    const p = await read('Attak Iran and mobilise 50k troops')
    expect(p.confidence).toBeLessThan(0.8) // corrected spelling is shown before it is carried out
    expect(p.plan!.steps[1].action).toBe('mobilize')
    expect(p.plan!.steps[0].target).toBe('IRN')
    expect(p.plan!.steps[1].quantity).toBe(50000)
  })
  it('a refusal stays a refusal', async () => {
    for (const t of ["don't attack Iran", 'dont attack france', 'never invade Poland']) expect((await read(t)).plan?.steps.every((s) => s.action === 'unsupported') ?? true, t).toBe(true)
  })
  it('a question without a question mark is never carried out', () => {
    for (const t of ['should i invade cuba', 'how many tanks do we have', 'what happens if i attack iran', 'is it wise to raise taxes', 'why are we at war']) expect(isQuestion(tidy(t)), t).toBe(true)
    for (const t of ['do nothing', 'attack Iran', 'have elections', 'make peace']) expect(isQuestion(tidy(t)), t).toBe(false)
  })
  it('a list of countries is read whole', async () => {
    expect((await read('sanction Iran and Venezuela')).plan!.steps.map((s) => s.target)).toEqual(['IRN', 'VEN'])
  })
  it('"increase" never cuts, and "defund" never funds', async () => {
    expect((await read('increase the education budget to 1 billion')).error).toMatch(/already spend/)
    const r = await order('defund the police')
    expect(r.state!.entities.DEU.economy.treasuryUsd).toBeGreaterThan(base.entities.DEU.economy.treasuryUsd)
    expect(r.state!.entities.DEU.population.unrest).toBeGreaterThan(base.entities.DEU.population.unrest)
  })
  it('the orders it suggests are orders it understands', async () => {
    for (const t of ['launch airstrikes on Iran', 'invade Iran', 'threaten Iran', 'run an influence campaign against Iran', 'support the opposition in Iran', 'ask the IMF for a rescue loan', 'austerity program', 'take control of the central bank', 'demobilize 20,000 troops', 'lower readiness to 10%', 'cut education spending to 0.65 percent', 'cut the defence budget to $20 billion', 'cede Bayern to Austria', 'grant independence to Bayern', 'form an alliance with India']) {
      const p = await read(t)
      expect(p.plan?.steps.some((s) => s.action !== 'unsupported' && !s.note?.startsWith('initiative|')), t).toBe(true)
    }
  })
  it('what the game cannot do is said, with what it can', async () => {
    const p = await read('nuke Iran')
    expect(p.ok).toBe(false)
    expect(p.error).toMatch(/launch airstrikes on Iran/)
  })
})

describe('the new orders change the world', () => {
  it('a law goes through, is kept, and cannot be passed twice', async () => {
    const s = structuredClone(base)
    s.entities.DEU.government.type = 'authoritarian'
    const r = await order('ban abortion', s)
    expect(r.ok).toBe(true)
    expect(r.state!.sim!.nations.DEU.bonuses.law_abortion).toBe(-1)
    expect(r.state!.entities.DEU.population.unrest).toBeGreaterThan(s.entities.DEU.population.unrest)
    expect((await order('ban abortion', r.state!)).state ?? r.state).toEqual(r.state)
  })
  it('in a democracy such a law is a bill for parliament', async () => {
    const r = await order('ban plastic')
    expect(r.ok).toBe(true)
    expect(r.state!.sim!.nations.DEU.bonuses.law_plastic).toBeUndefined()
    expect(r.state!.sim!.nations.DEU.bills?.some((b) => b.action.note === 'social_law|ban plastic')).toBe(true)
  })
  it('one-man rule ends elections and costs friends', async () => {
    const r = await order('become a dictatorship')
    expect(r.state!.entities.DEU.government).toMatchObject({ type: 'authoritarian', electionDueTurn: null })
    const op = (s: WorldState) => s.entities.FRA.relations.find((x) => x.otherEntityId === 'DEU')!.opinion
    expect(op(r.state!)).toBeLessThan(op(base))
  })
  it('a programme is paid for and helps less when repeated', async () => {
    const one = (await order('fight crime')).state!
    const two = (await order('fight crime', one)).state!
    const d = (a: WorldState, b: WorldState) => a.entities.DEU.population.unrest - b.entities.DEU.population.unrest
    expect(one.entities.DEU.economy.treasuryUsd).toBeLessThan(base.entities.DEU.economy.treasuryUsd)
    expect(d(one, two)).toBeLessThanOrEqual(d(base, one))
  })
})

describe('talking to governments', () => {
  it('ending an agreement ends it instead of signing one', () => {
    const { s } = tell('JPN', "let's trade", (x) => like(x, 'JPN', 'DEU', 60))
    const on = () => Object.values(s.treaties).some((t) => t.active && t.type === 'trade_agreement' && t.memberIds.length === 2 && t.memberIds.includes('JPN') && t.memberIds.includes('DEU'))
    expect(on()).toBe(true)
    talk(s, 'JPN', "let's cancel our trade agreement", s.turn)
    expect(on()).toBe(false)
  })
  it('sanctions on request are really imposed, or refused', () => {
    const yes = tell('NLD', 'please sanction Russia', (s) => { like(s, 'NLD', 'DEU', 80); like(s, 'NLD', 'RUS', -70); delete s.sanctions['SANC-NLD-RUS'] })
    expect(!!yes.s.sanctions['SANC-NLD-RUS']).toBe(true)
    const no = tell('NLD', 'please sanction France', (s) => like(s, 'NLD', 'DEU', 80))
    expect(no.s.sanctions['SANC-NLD-FRA']).toBeUndefined()
    expect(talkWith(no.s, 'NLD').messages.some((m) => m.from === 'record')).toBe(false)
  })
  it('questions are answered from the figures', () => {
    expect(tell('FRA', 'do you have nuclear weapons?').reply).toMatch(/warheads/)
    expect(tell('FRA', 'what do you think of China?').reply).toMatch(/China/)
    expect(tell('FRA', 'who is your leader?').reply).toContain(base.entities.FRA.government.headOfState)
  })
  it('an insult costs goodwill; nonsense is still not understood', () => {
    const op = (s: WorldState) => s.entities.FRA.relations.find((x) => x.otherEntityId === 'DEU')!.opinion
    expect(op(tell('FRA', 'your president is an idiot').s)).toBeLessThan(op(base))
    expect(tell('FRA', 'asdf').reply).toMatch(/not certain/)
  })
})
