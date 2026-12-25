import { describe, it, expect } from 'vitest'
import { produce } from 'immer'
import { fallbackParser } from './fallbackParser'
import { createNewGame } from '@/simulation/newGame'
import { advanceTurns } from '@/simulation/engine/turnEngine'
import { validateAndApply, validateAndApplyPlan } from '@/simulation/validators/actionValidator'
import type { ParseContext } from './types'

function ctx(
  worldState: ReturnType<typeof createNewGame>,
  playerEntityId: string,
  selectedRegionId: string | null = null,
  lastEntityId: string | null = null,
  lastRegionId: string | null = null,
): ParseContext {
  return { worldState, playerEntityId, selectedRegionId, lastEntityId, lastRegionId }
}

describe('fallbackParser', () => {
  it('parses "declare war on Iran"', async () => {
    const state = createNewGame('USA')
    const result = await fallbackParser.parse('declare war on Iran', ctx(state, 'USA'))
    expect(result.ok).toBe(true)
    expect(result.plan?.steps[0]).toMatchObject({ action: 'declare_war', target: 'IRN' })
  })

  it('parses "mobilize 100000 troops"', async () => {
    const state = createNewGame('USA')
    const result = await fallbackParser.parse('mobilize 100000 troops', ctx(state, 'USA'))
    expect(result.plan?.steps[0]).toMatchObject({ action: 'mobilize', quantity: 100000, unit: 'troops' })
  })

  it('parses "increase military spending to 5 percent"', async () => {
    const state = createNewGame('USA')
    const result = await fallbackParser.parse('increase military spending to 5 percent', ctx(state, 'USA'))
    expect(result.plan?.steps[0]).toMatchObject({ action: 'set_military_spending', percent: 5 })
  })

  it('parses "sign a treaty with France"', async () => {
    const state = createNewGame('USA')
    const result = await fallbackParser.parse('sign a treaty with France', ctx(state, 'USA'))
    expect(result.plan?.steps[0]).toMatchObject({ action: 'sign_treaty', target: 'FRA' })
  })

  it('parses "build 100 tanks"', async () => {
    const state = createNewGame('USA')
    const result = await fallbackParser.parse('build 100 tanks', ctx(state, 'USA'))
    expect(result.plan?.steps[0]).toMatchObject({ action: 'build_units', quantity: 100, unit: 'tanks' })
  })

  it('parses "annex Gaza" as the whole territory, and governorates by name', async () => {
    const state = createNewGame('ISR')
    const result = await fallbackParser.parse('annex Gaza', ctx(state, 'ISR'))
    expect(result.plan?.steps[0]).toMatchObject({ action: 'annex', target: 'GAZ' })
    const rafah = await fallbackParser.parse('annex Rafah', ctx(state, 'ISR'))
    expect(rafah.plan?.steps[0]).toMatchObject({ action: 'annex', target: 'GAZ-RAFAH' })
  })

  it('parses "annex this region" using the current map selection', async () => {
    const state = createNewGame('ISR')
    const result = await fallbackParser.parse('annex this region', ctx(state, 'ISR', 'GAZ-RAFAH'))
    expect(result.plan?.steps[0]).toMatchObject({ action: 'annex', target: 'GAZ-RAFAH' })
  })

  it('parses the compound spec example "Annex Gaza and dissolve Hamas" as two steps', async () => {
    const state = createNewGame('ISR')
    const result = await fallbackParser.parse('Annex Gaza and dissolve Hamas', ctx(state, 'ISR'))
    expect(result.ok).toBe(true)
    expect(result.plan?.steps).toMatchObject([
      { action: 'annex', target: 'GAZ' },
      { action: 'dissolve_organization', organization: 'ORG-HAMAS' },
    ])
  })

  it('parses a longer compound command into multiple steps', async () => {
    const state = createNewGame('USA')
    const result = await fallbackParser.parse(
      'mobilize 200000 troops, increase military spending to 6 percent, and sign a defense treaty with France',
      ctx(state, 'USA'),
    )
    expect(result.ok).toBe(true)
    expect(result.plan?.steps).toMatchObject([
      { action: 'mobilize', quantity: 200000 },
      { action: 'set_military_spending', percent: 6 },
      { action: 'sign_treaty', target: 'FRA', treatyType: 'defense_pact' },
    ])
  })

  it('reports an honest "unsupported" step for a command outside the simulation model', async () => {
    const state = createNewGame('USA')
    const result = await fallbackParser.parse('move 50000 troops to the northern border', ctx(state, 'USA'))
    expect(result.plan?.steps[0].action).toBe('unsupported')
    expect(result.plan?.steps[0].note).toBeTruthy()
  })

  it('parses "sanction Russia" without requiring the word "on"', async () => {
    const state = createNewGame('USA')
    const result = await fallbackParser.parse('sanction Russia', ctx(state, 'USA'))
    expect(result.plan?.steps[0]).toMatchObject({ action: 'sanction', target: 'RUS' })
  })

  it('parses "form an alliance with Japan"', async () => {
    const state = createNewGame('USA')
    const result = await fallbackParser.parse('form an alliance with Japan', ctx(state, 'USA'))
    expect(result.plan?.steps[0]).toMatchObject({ action: 'form_alliance', target: 'JPN' })
  })

  it('parses "improve relations with Egypt"', async () => {
    const state = createNewGame('USA')
    const result = await fallbackParser.parse('improve relations with Egypt', ctx(state, 'USA'))
    expect(result.plan?.steps[0]).toMatchObject({ action: 'improve_relations', target: 'EGY' })
  })

  it('returns a helpful error and suggestions for unrecognized input', async () => {
    const state = createNewGame('USA')
    const result = await fallbackParser.parse('do a barrel roll', ctx(state, 'USA'))
    expect(result.ok).toBe(false)
    expect(result.error).toContain('declare war')
  })
})

describe('actionValidator end-to-end via fallback parser', () => {
  it('"declare war on Hamas" is war on Gaza, the territory Hamas governs', async () => {
    const state = createNewGame('ISR')
    const parsed = await fallbackParser.parse('declare war on Hamas', ctx(state, 'ISR'))
    expect(parsed.plan!.steps[0]).toMatchObject({ action: 'declare_war', target: 'GAZ' })
    const result = validateAndApplyPlan(state, parsed.plan!, 1)
    expect(result.ok).toBe(true)
    expect(result.message).toContain('Gaza Strip')
  })

  it('"declare war on Gaza" is the same war', async () => {
    const state = createNewGame('ISR')
    const parsed = await fallbackParser.parse('declare war on Gaza', ctx(state, 'ISR'))
    expect(parsed.plan!.steps[0]).toMatchObject({ action: 'declare_war', target: 'GAZ' })
  })

  it('annexing Gaza needs a war with Gaza -- not with the Palestinian Authority', async () => {
    const state = createNewGame('ISR')
    const parsed = await fallbackParser.parse('Annex Gaza', ctx(state, 'ISR'))
    const result = validateAndApplyPlan(state, parsed.plan!, 1)
    expect(result.ok).toBe(false)
    expect(result.message).toContain('Gaza Strip')
    expect(result.message).not.toContain('Palestinian Authority')
  })

  it('takes Gaza governorate by governorate, then dissolves Hamas, without touching the West Bank', async () => {
    const state = createNewGame('ISR')
    let s = validateAndApplyPlan(state, (await fallbackParser.parse('declare war on Gaza', ctx(state, 'ISR'))).plan!, 0).state
    const warId = Object.values(s.wars).find((w) => w.active && w.defenderIds.includes('GAZ'))!.id
    const held = () => state.entities.GAZ.territoryRegionIds.filter((id) => s.regions[id].controllerId === 'ISR').length
    let most = 0
    for (let i = 0; i < 40 && s.wars[warId].active; i++) {
      const before = held()
      s = validateAndApplyPlan(s, (await fallbackParser.parse('keep advancing into gaza with 80% of our troops', ctx(s, 'ISR'))).plan!, s.turn).state
      s = advanceTurns(s, 5, () => 0.3)
      if (s.wars[warId].active) most = Math.max(most, held() - before) // a surrender hands over the rest at once
    }
    expect(s.wars[warId].active).toBe(false)
    expect(most, 'at most two governorates fall in a fortnight').toBeLessThanOrEqual(2)
    for (const id of state.entities.GAZ.territoryRegionIds) expect(s.regions[id].controllerId).toBe('ISR')
    const result = validateAndApplyPlan(s, (await fallbackParser.parse('dissolve Hamas', ctx(s, 'ISR'))).plan!, s.turn)
    expect(result.ok).toBe(true)
    expect(result.state.organizations['ORG-HAMAS'].active).toBe(false)
    expect(result.state.regions['PSE-WBK'].controllerId).toBe('PSE')
    expect(Object.values(result.state.wars).some((w) => w.active && [...w.attackerIds, ...w.defenderIds].includes('PSE'))).toBe(false)
    expect(state.regions['GAZ-CITY'].controllerId).toBe('GAZ')
  })

  it('rejects declaring war on a country the AI/fallback failed to resolve', async () => {
    const state = createNewGame('USA')
    const result = validateAndApply(
      state,
      { actor: 'USA', action: 'declare_war', target: null, organization: null, treatyType: null, quantity: null, unit: null, percent: null, note: null },
      1,
    )
    expect(result.ok).toBe(false)
  })

  it('rejects annexing a region controlled by an entity you are not at war with', () => {
    const state = createNewGame('USA')
    const canadaRegion = state.entities.CAN.territoryRegionIds[0]
    const result = validateAndApply(
      state,
      { actor: 'USA', action: 'annex', target: canadaRegion, organization: null, treatyType: null, quantity: null, unit: null, percent: null, note: null },
      1,
    )
    expect(result.ok).toBe(false)
  })

  it('during a war, annexing a region makes it the objective of an offensive', () => {
    let state = createNewGame('USA')
    state = produce(state, (draft) => {
      draft.wars['WAR-1'] = {
        id: 'WAR-1',
        attackerIds: ['USA'],
        defenderIds: ['CAN'],
        startTurn: 1,
        endTurn: null,
        warGoal: 'conquest',
        contestedRegionIds: [],
        warScore: 0,
        active: true,
        level: 4,
        isCivilWar: false,
        storyEventId: null,
      }
    })
    const canadaRegion = state.entities.CAN.territoryRegionIds[0]
    const result = validateAndApply(
      state,
      { actor: 'USA', action: 'annex', target: canadaRegion, organization: null, treatyType: null, quantity: null, unit: null, percent: null, note: null },
      2,
    )
    // During a war a region is taken by fighting for it: it becomes the objective.
    expect(result.ok).toBe(true)
    expect(result.state!.wars['WAR-1'].offensive!.objectiveRegionIds).toContain(canadaRegion)
  })

  it('a compound plan continues past a failing step and reports partial success', () => {
    const state = createNewGame('USA')
    const plan = {
      steps: [
        { actor: 'USA', action: 'set_military_spending' as const, target: null, organization: null, treatyType: null, quantity: null, unit: null, percent: 6, note: null },
        { actor: 'USA', action: 'declare_war' as const, target: null, organization: null, treatyType: null, quantity: null, unit: null, percent: null, note: null },
      ],
    }
    const result = validateAndApplyPlan(state, plan, 1)
    expect(result.ok).toBe(true)
    expect(result.state.entities.USA.economy.militarySpendingPctOfGdp).toBe(6)
    expect(result.stepResults[1].ok).toBe(false)
  })
})
