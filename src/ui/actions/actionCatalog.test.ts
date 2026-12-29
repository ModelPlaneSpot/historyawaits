import { describe, expect, it } from 'vitest'
import type { WorldState } from '@/domain/schemas'
import { createNewGame } from '@/simulation/newGame'
import { validateAndApply, validateAndApplyPlan } from '@/simulation/validators/actionValidator'
import { fallbackParser } from '@/command/fallbackParser'
import { ACTIONS, ACTIONS_BY_ID, CATEGORIES, initialValues, problemsFor, type ActionDef, type FormContext } from './actionCatalog'

const PLAYER = 'USA'

// One starting world for every test: the simulation never mutates its input
// (immer), so sharing it is safe and keeps the file fast.
let base: WorldState | null = null
function freshState(): WorldState {
  return (base ??= createNewGame(PLAYER))
}

/** Every target-less action gets the player alone; others get a sensible
 *  country (a war opponent for peace, a sanctioned one for lifting). */
function prepare(def: ActionDef): { state: WorldState; ctx: FormContext } {
  let state = freshState()
  const player = state.entities[PLAYER]
  let targetIds: string[] = []
  if (def.id === 'peace-treaty' || def.id === 'ceasefire') {
    state = validateAndApply(state, { actor: PLAYER, action: 'declare_war', target: 'CUB', organization: null, treatyType: null, quantity: null, unit: null, percent: null, note: null }, state.turn).state!
    targetIds = ['CUB']
  } else if (def.id === 'lift-sanctions') {
    state = validateAndApply(state, { actor: PLAYER, action: 'sanction', target: 'VEN', organization: null, treatyType: null, quantity: null, unit: null, percent: null, note: null }, state.turn).state!
    targetIds = ['VEN']
  } else if (def.target === 'multi') targetIds = def.id === 'impose-sanctions' ? ['VEN', 'IRN'] : ['AUS', 'JPN']
  else if (def.target === 'single') targetIds = def.id === 'declare-war' ? ['CUB'] : def.id === 'peacekeeping' ? ['HTI'] : ['KEN']
  const values = initialValues(def, state, state.entities[PLAYER] ?? player)
  for (const f of def.fields) if (f.kind === 'text' && !f.optional) values[f.key] = 'cut red tape'
  const ctx: FormContext = { state, player: state.entities[PLAYER], targets: targetIds.map((id) => state.entities[id]), values }
  return { state, ctx }
}

describe('action library catalog', () => {
  it('has 50 actions across the five categories, with unique ids', () => {
    expect(ACTIONS).toHaveLength(50)
    expect(new Set(ACTIONS.map((a) => a.id)).size).toBe(50)
    for (const c of CATEGORIES) expect(ACTIONS.filter((a) => a.category === c.id)).toHaveLength(10)
  })

  it('every unsupported action says so and produces no simulation steps', () => {
    const none = ACTIONS.filter((a) => a.support === 'none')
    expect(none.map((a) => a.id).sort()).toEqual(['purchase-resources', 'ultimatum'])
    for (const def of none) {
      const { ctx } = prepare(def)
      expect(def.supportNote).toBeTruthy()
      expect(def.build(ctx).steps).toHaveLength(0)
      expect(problemsFor(def, ctx)[0]).toBe(def.supportNote)
    }
  })

  it('partly simulated actions explain what is not simulated', () => {
    for (const def of ACTIONS.filter((a) => a.support === 'partial')) expect(def.supportNote, def.id).toBeTruthy()
  })

  // The core guarantee: each executable action changes the real world state
  // (or, for proposals, gets a genuine accept/refuse decision).
  for (const def of ACTIONS.filter((a) => a.support !== 'none')) {
    it(`${def.id} runs through the simulation`, () => {
      const { state, ctx } = prepare(def)
      expect(problemsFor(def, ctx), def.id).toEqual([])
      const { text, steps } = def.build(ctx)
      expect(text.length).toBeGreaterThan(10)
      expect(steps.length).toBeGreaterThan(0)
      const result = validateAndApplyPlan(state, { steps: steps.map((s) => ({ ...s, actor: PLAYER })) }, state.turn)
      const refused = /rejected|turned down/.test(result.message)
      if (!refused) {
        expect(result.ok, `${def.id}: ${result.message}`).toBe(true)
        // immer returns the same object when nothing changed.
        expect(result.state).not.toBe(state)
      }
    })
  }
})

describe('action effects', () => {
  const run = (id: string, mutate?: (c: FormContext) => void) => {
    const { state, ctx } = prepare(ACTIONS_BY_ID[id])
    mutate?.(ctx)
    const { steps } = ACTIONS_BY_ID[id].build(ctx)
    const r = validateAndApplyPlan(state, { steps: steps.map((s) => ({ ...s, actor: PLAYER })) }, state.turn)
    return { before: state, after: r.state, r }
  }

  it('mobilization adds personnel and raises readiness', () => {
    const { before, after } = run('mobilize-armed-forces')
    expect(after.entities.USA.military.personnelActive).toBeGreaterThan(before.entities.USA.military.personnelActive)
    expect(after.entities.USA.military.mobilizationLevel).toBe(60)
  })

  it('a national emergency raises stability and lowers unrest', () => {
    const { before, after } = run('national-emergency')
    expect(after.entities.USA.government.stability).toBeGreaterThan(before.entities.USA.government.stability)
    expect(after.entities.USA.population.unrest).toBeLessThan(before.entities.USA.population.unrest)
  })

  it('military aid moves equipment between inventories', () => {
    const { before, after } = run('military-aid', (c) => (c.values.count = '25'))
    expect(after.entities.USA.military.equipment.tanks).toBe(before.entities.USA.military.equipment.tanks - 25)
    expect(after.entities.KEN.military.equipment.tanks).toBe(before.entities.KEN.military.equipment.tanks + 25)
  })

  it('sanctions are recorded against each target', () => {
    const { after } = run('impose-sanctions')
    expect(after.sanctions['SANC-USA-VEN']).toBeTruthy()
    expect(after.sanctions['SANC-USA-IRN']).toBeTruthy()
  })

  it('foreign investment costs treasury and lifts the target’s growth', () => {
    const { before, after } = run('invest-abroad', (c) => (c.values.amount = '5'))
    expect(after.entities.USA.economy.treasuryUsd).toBeCloseTo(before.entities.USA.economy.treasuryUsd - 5e9, -3)
    expect(after.entities.KEN.economy.growthRatePct).toBeGreaterThan(before.entities.KEN.economy.growthRatePct)
  })

  it('an international loan adds cash and debt (low-debt borrowers are approved)', () => {
    const state = freshState()
    const r = validateAndApply(state, { actor: 'CHE', action: 'request_loan', target: null, organization: null, treatyType: null, quantity: 1e9, unit: null, percent: null, note: null }, state.turn)
    // Switzerland has low debt: approval is very likely; either way the answer is explicit.
    if (r.ok) {
      expect(r.state!.entities.CHE.economy.treasuryUsd).toBeGreaterThan(state.entities.CHE.economy.treasuryUsd)
      expect(r.state!.entities.CHE.economy.debtToGdpPct).toBeGreaterThan(state.entities.CHE.economy.debtToGdpPct)
    } else expect(r.message).toMatch(/turned down/)
  })

  it('trade deals can be refused, and good relations make acceptance likely', () => {
    const state = freshState()
    const step = { actor: PLAYER, action: 'sign_treaty' as const, target: 'KEN', organization: null, treatyType: 'trade_agreement' as const, quantity: null, unit: null, percent: null, note: null }
    let accepted = 0
    let refused = 0
    // Same proposal on 30 different days, once with great relations, once with terrible ones.
    for (const opinion of [90, -90]) {
      for (let t = 0; t < 30; t++) {
        const s: WorldState = structuredClone({ ...state, turn: t })
        const rel = s.entities.KEN.relations.find((x) => x.otherEntityId === PLAYER)
        if (rel) rel.opinion = opinion
        else s.entities.KEN.relations.push({ otherEntityId: PLAYER, opinion, status: 'neutral', treatyIds: [] })
        const r = validateAndApply(s, step, t)
        if (r.ok) accepted++
        else if (/rejected/.test(r.message)) refused++
      }
    }
    expect(accepted).toBeGreaterThan(20)
    expect(refused).toBeGreaterThan(20)
  })

  it('duplicates are prevented', () => {
    const { after } = run('impose-sanctions')
    const again = validateAndApply(after, { actor: PLAYER, action: 'sanction', target: 'VEN', organization: null, treatyType: null, quantity: null, unit: null, percent: null, note: null }, after.turn)
    expect(again.ok).toBe(false)
    expect(again.message).toMatch(/already sanctioning/)
  })

  it('validation blocks what the player cannot afford or do', () => {
    const def = ACTIONS_BY_ID['invest-abroad']
    const { ctx } = prepare(def)
    ctx.values.amount = String((ctx.player.economy.treasuryUsd / 1e9) * 2)
    expect(problemsFor(def, ctx).join(' ')).toMatch(/not enough/)
    const peace = ACTIONS_BY_ID['peace-treaty']
    const fresh = prepare(ACTIONS_BY_ID['hold-election'])
    expect(problemsFor(peace, { ...fresh.ctx, targets: [fresh.state.entities.KEN] })).toEqual([])
    expect(peace.targetFilter!(fresh.state.entities.KEN, fresh.state, fresh.state.entities.USA)).toBe(false)
  })
})

describe('instructions sent to the chat', () => {
  const ctxFor = (state: WorldState) => ({ worldState: state, playerEntityId: PLAYER, selectedRegionId: null, lastEntityId: null, lastRegionId: null })
  const key = (s: { action: string; target: string | null }) => `${s.action}${s.target ? `:${s.target}` : ''}`

  // When the player edits a generated instruction it goes through the normal
  // parser instead of the prepared plan -- it must mean the same thing.
  for (const def of ACTIONS.filter((a) => a.support !== 'none')) {
    it(`${def.id}: the generated instruction parses back to the same steps`, async () => {
      const { state, ctx } = prepare(def)
      for (const f of def.fields) {
        if (f.kind === 'text') ctx.values[f.key] = f.optional ? 'strengthen ties' : 'cut red tape'
        if (f.kind === 'select' && f.optional) ctx.values[f.key] = f.options[0].value
      }
      const { text, steps } = def.build(ctx)
      const parsed = await fallbackParser.parse(text, ctxFor(state))
      expect(parsed.ok, `${def.id}: ${text}`).toBe(true)
      expect(parsed.plan!.steps.filter((s) => s.action !== 'unsupported').map(key), text).toEqual(steps.map(key))
    })
  }

  it('understands the strategic-partnership example from the design brief', async () => {
    const state = freshState()
    const p = await fallbackParser.parse('Establish a strategic partnership with France, including a $15 billion investment program aimed at strengthening economic and military cooperation.', ctxFor(state))
    expect(p.plan!.steps.map((s) => [s.action, s.target, s.quantity])).toEqual([
      ['improve_relations', 'FRA', null],
      ['sign_treaty', 'FRA', null],
      ['invest_abroad', 'FRA', 15e9],
    ])
  })

  it('splits country lists but keeps names that contain "and"', async () => {
    const state = freshState()
    const list = await fallbackParser.parse('impose sanctions on Iran, Syria and North Korea', ctxFor(state))
    expect(list.plan!.steps.map((s) => s.target)).toEqual(['IRN', 'SYR', 'PRK'])
    const bih = await fallbackParser.parse('form an alliance with Bosnia and Herzegovina', ctxFor(state))
    expect(bih.plan!.steps.map((s) => s.target)).toEqual(['BIH'])
    const tha = await fallbackParser.parse('form an alliance with Thailand and Laos', ctxFor(state))
    expect(tha.plan!.steps.map((s) => s.target)).toEqual(['THA', 'LAO'])
  })

  it('understands percent signs and amounts', async () => {
    const state = freshState()
    expect((await fallbackParser.parse('set tax rate to 35%', ctxFor(state))).plan!.steps[0]).toMatchObject({ action: 'set_tax_rate', percent: 35 })
    expect((await fallbackParser.parse('lend 2bn to Egypt', ctxFor(state))).plan!.steps[0]).toMatchObject({ action: 'provide_loan', target: 'EGY', quantity: 2e9 })
    expect((await fallbackParser.parse('send aid to Kenya', ctxFor(state))).plan!.steps[0]).toMatchObject({ action: 'send_aid', target: 'KEN' })
  })
})
