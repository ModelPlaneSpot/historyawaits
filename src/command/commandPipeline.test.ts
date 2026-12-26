import { describe, expect, it } from 'vitest'
import type { WorldState } from '@/domain/schemas'
import { fallbackParser } from './fallbackParser'
import { createNewGame } from '@/simulation/newGame'
import { validateAndApplyPlan } from '@/simulation/validators/actionValidator'
import { advanceTurns } from '@/simulation/engine/turnEngine'
import { budgetBalancePct } from '@/simulation/modules/economy'
import { migrateSave } from '@/simulation/migrateSave'

const ctx = (state: WorldState, player = 'USA') => ({ worldState: state, playerEntityId: player, selectedRegionId: null, lastEntityId: null, lastRegionId: null })

/** Parse + execute one command the way the game does. */
async function run(state: WorldState, text: string, player = 'USA') {
  const parsed = await fallbackParser.parse(text, ctx(state, player))
  if (!parsed.plan) return { parsed, result: null, state }
  const result = validateAndApplyPlan(state, parsed.plan, state.turn)
  return { parsed, result, state: result.state }
}

describe('command pipeline: the brief’s test commands', () => {
  it('1. "Increase defence spending to 8% of GDP" sets the defence budget', async () => {
    const s0 = createNewGame('USA', 2027)
    const { result, state } = await run(s0, 'Increase defence spending to 8% of GDP')
    expect(result!.executed[0].status).toBe('executed')
    expect(state.entities.USA.economy.militarySpendingPctOfGdp).toBe(8)
    expect(result!.executed[0].changes.find((c) => c.stat === 'defence')).toMatchObject({ after: 8 })
  })

  it('2. "Mobilize 50,000 military personnel" adds 50,000 troops', async () => {
    const s0 = createNewGame('USA', 2027)
    const { state } = await run(s0, 'Mobilize 50,000 military personnel')
    expect(state.entities.USA.military.personnelActive).toBe(s0.entities.USA.military.personnelActive + 50000)
  })

  it('3. "Establish a strategic partnership with France" improves relations and proposes a pact', async () => {
    const s0 = createNewGame('USA', 2027)
    const { result } = await run(s0, 'Establish a strategic partnership with France')
    expect(result!.executed.map((e) => e.action)).toEqual(['improve_relations', 'sign_treaty'])
    expect(result!.executed[0].changes.some((c) => c.entityId === 'FRA' && c.stat === 'opinion')).toBe(true)
  })

  it('4. "Invest $25 billion in domestic infrastructure" builds at home -- not in the Dominican Republic', async () => {
    const s0 = createNewGame('USA', 2027)
    const { parsed, state } = await run(s0, 'Invest $25 billion in domestic infrastructure')
    expect(parsed.plan!.steps[0]).toMatchObject({ action: 'start_project', target: null, note: 'infrastructure', quantity: 25 })
    expect(state.entities.USA.economy.treasuryUsd).toBeCloseTo(s0.entities.USA.economy.treasuryUsd - 25e9, -3)
    expect(state.entities.DOM.economy.treasuryUsd).toBe(s0.entities.DOM.economy.treasuryUsd)
  })

  it('5/9. construction orders become real projects: paid now, built later', async () => {
    for (const [cmd, type, qty] of [['Construct 10 new factories', 'factory', 10], ['Begin constructing a naval base', 'naval_base', 1], ['Begin construction of a new aircraft carrier', 'aircraft_carrier', 1], ['Expand the national railway network', 'railway', 500]] as const) {
      const s0 = createNewGame('USA', 2027)
      const { result, state } = await run(s0, cmd)
      expect(result!.executed[0].status, cmd).toBe('executed')
      const project = state.entities.USA.projects!.at(-1)!
      expect(project).toMatchObject({ type, quantity: qty, status: 'in_progress' })
      expect(state.entities.USA.economy.treasuryUsd, cmd).toBeLessThan(s0.entities.USA.economy.treasuryUsd)
    }
  })

  it('6. "Impose sanctions on Germany" puts sanctions in force', async () => {
    const s0 = createNewGame('USA', 2027)
    const { result, state } = await run(s0, 'Impose sanctions on Germany')
    expect(state.sanctions['SANC-USA-DEU']).toBeTruthy()
    expect(result!.executed[0].facts).toContain('Sanctions by United States on Germany are in force')
  })

  it('7. "Sign a trade agreement with Japan" is a real proposal (accepted or refused, never faked)', async () => {
    const s0 = createNewGame('USA', 2027)
    const { result, state } = await run(s0, 'Sign a trade agreement with Japan')
    const e = result!.executed[0]
    if (e.status === 'executed') expect(Object.values(state.treaties).some((t) => t.active && t.type === 'trade_agreement' && t.memberIds.includes('JPN') && t.memberIds.includes('USA'))).toBe(true)
    else expect(e.status).toBe('refused')
  })

  it('8. "Declare a national emergency for 90 days" records the emergency and it expires', async () => {
    const s0 = createNewGame('USA', 2027)
    const { state } = await run(s0, 'Declare a national emergency for 90 days')
    expect(state.entities.USA.emergency).toMatchObject({ kind: 'emergency', sinceTurn: 0, untilTurn: 30 })
    const later = advanceTurns(state, 31, () => 0.5)
    expect(later.entities.USA.emergency).toBeNull()
    expect(later.news.some((n) => /Ends State of Emergency/.test(n.headline))).toBe(true)
  })

  it('10. "Propose a military alliance with ..." is understood', async () => {
    const s0 = createNewGame('USA', 2027)
    const { parsed } = await run(s0, 'Propose a military alliance with Brazil')
    expect(parsed.plan!.steps[0]).toMatchObject({ action: 'form_alliance', target: 'BRA' })
  })
})

describe('command pipeline: edge cases', () => {
  it('another country cannot be ordered around -- and nothing is spent', async () => {
    const s0 = createNewGame('USA', 2027)
    const { parsed, result } = await run(s0, 'Germany will invest $100 billion into expanding its domestic industrial sector')
    expect(result).toBeNull()
    expect(parsed.error).toMatch(/only give orders to your own government/)
  })

  it('the same sentence works when you are that country', async () => {
    const s0 = createNewGame('DEU', 2027)
    const { parsed, state } = await run(s0, 'Germany will invest $100 billion into expanding its domestic industrial sector', 'DEU')
    expect(parsed.plan!.steps[0]).toMatchObject({ action: 'start_project', note: 'factory', quantity: 250 })
    expect(state.entities.DEU.economy.treasuryUsd).toBeLessThan(s0.entities.DEU.economy.treasuryUsd)
    expect(state.entities.AND.economy.treasuryUsd).toBe(s0.entities.AND.economy.treasuryUsd)
  })

  it('country codes no longer match inside ordinary words', async () => {
    const s0 = createNewGame('USA', 2027)
    for (const text of ['expand the economy and its industry', 'focus on domestic production']) {
      const p = await fallbackParser.parse(text, ctx(s0))
      expect(p.plan?.steps.some((s) => s.target === 'AND' || s.target === 'DOM') ?? false, text).toBe(false)
    }
    // ...while demonyms still find their country.
    const war = await fallbackParser.parse('attack iranian forces', ctx(s0))
    expect(war.plan!.steps[0]).toMatchObject({ action: 'declare_war', target: 'IRN' })
  })

  it('universal healthcare costs 2% of GDP every year through the budget', async () => {
    const s0 = createNewGame('USA', 2027)
    const { state, result } = await run(s0, 'Introduce universal healthcare')
    expect(result!.executed[0].status).toBe('executed')
    expect(budgetBalancePct(state.entities.USA)).toBeCloseTo(budgetBalancePct(s0.entities.USA) - 2, 5)
    const again = await run(state, 'Introduce universal healthcare')
    expect(again.result!.executed[0]).toMatchObject({ status: 'invalid' })
    const repealed = await run(state, 'Repeal universal healthcare')
    expect(budgetBalancePct(repealed.state.entities.USA)).toBeCloseTo(budgetBalancePct(s0.entities.USA), 5)
  })

  it('insufficient funds are refused with a reason, and nothing changes', async () => {
    const s0 = createNewGame('NRU', 2027)
    const { result, state } = await run(s0, 'Invest $500 billion in national infrastructure', 'NRU')
    expect(result!.executed[0].status).toBe('invalid')
    expect(result!.message).toMatch(/treasury holds|cannot|too|beyond/)
    expect(state.entities.NRU.economy.treasuryUsd).toBe(s0.entities.NRU.economy.treasuryUsd)
  })

  it('repeated and contradictory orders are caught', async () => {
    let s = createNewGame('USA', 2027)
    s = (await run(s, 'Impose sanctions on Germany')).state
    expect((await run(s, 'Impose sanctions on Germany')).result!.message).toMatch(/already sanctioning/)
    s = (await run(s, 'Declare a national emergency')).state
    expect((await run(s, 'Declare a national emergency')).result!.message).toMatch(/already in force/)
    expect((await run(s, 'end the state of emergency')).state.entities.USA.emergency).toBeNull()
  })

  it('an unusual order is offered as a government decree; nonsense is said to be unrecognised', async () => {
    const s0 = createNewGame('USA', 2027)
    const odd = await fallbackParser.parse('paint the parliament purple', ctx(s0))
    expect(odd.plan!.steps[0].note).toMatch(/^initiative\|/)
    expect(odd.confidence).toBeLessThan(0.8) // asked first, never carried out unseen
    const p = await fallbackParser.parse('purple monkey dishwasher', ctx(s0))
    expect(p.ok).toBe(false)
    expect(p.error).toMatch(/Didn't recognize/)
  })

  it('a missing target is asked for, not guessed', async () => {
    const s0 = createNewGame('USA', 2027)
    const { result } = await run(s0, 'impose sanctions on')
    expect(result?.executed.every((e) => e.status !== 'executed') ?? true).toBe(true)
  })

  it('action records, emergencies and policies survive save/load', async () => {
    let s = createNewGame('USA', 2027)
    s = (await run(s, 'Introduce universal healthcare')).state
    s = (await run(s, 'Declare a national emergency for 30 days')).state
    const reloaded = migrateSave(structuredClone(s))
    expect(reloaded.entities.USA.policies?.map((p) => p.id)).toEqual(['universal_healthcare'])
    expect(reloaded.entities.USA.emergency?.kind).toBe('emergency')
  })
})
