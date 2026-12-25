import { describe, expect, it } from 'vitest'
import type { WorldState } from '@/domain/schemas'
import { createNewGame } from '../newGame'
import { advanceTurns } from '../engine/turnEngine'
import { executePlayerOrder } from '../playerOrders'
import { fallbackParser } from '@/command/fallbackParser'
import { attackerHeldShare } from './war'

async function order(state: WorldState, text: string) {
  const parsed = await fallbackParser.parse(text, { worldState: state, playerEntityId: state.playerEntityId, selectedRegionId: null, lastEntityId: null, lastRegionId: null })
  expect(parsed.plan, `${text}: ${parsed.error}`).toBeTruthy()
  return executePlayerOrder(state, parsed.plan!, text)
}
const usWar = (s: WorldState) => Object.values(s.wars).find((w) => w.active && w.attackerIds.includes('USA') && w.defenderIds.includes('AUT'))!
const heldBy = (s: WorldState, id: string) => usWar(s).contestedRegionIds.filter((r) => s.regions[r]?.controllerId === id).length

describe('wars happen in stages', () => {
  it('even an overwhelming attacker advances region by region, not all at once', async () => {
    const s0 = (await order(createNewGame('USA', 2027), 'invade austria')).state
    const month = advanceTurns(s0, 10, () => 0.1)
    const war = usWar(month)
    expect(war, 'the war is still going after a month').toBeTruthy()
    const taken = heldBy(month, 'USA')
    expect(taken).toBeLessThanOrEqual(3)
    expect(Object.keys(war.front!.progress).length + taken, 'the front has moved').toBeGreaterThan(0)
    expect(war.front!.losses.USA.personnel).toBeGreaterThan(0)
    expect(war.front!.losses.AUT.personnel).toBeGreaterThan(0)
  })

  it('the war ends only once the attacker holds most of the country', async () => {
    let s = (await order(createNewGame('DEU', 2027), 'invade austria')).state
    const war = () => Object.values(s.wars).find((w) => w.attackerIds.includes('DEU') && w.defenderIds.includes('AUT'))!
    const warId = war().id
    let lastShare = 0
    for (let i = 0; i < 40 && s.wars[warId].active; i++) {
      lastShare = attackerHeldShare(s, s.wars[warId])
      if (i % 6 === 5) s = (await order(s, 'keep advancing')).state
      s = advanceTurns(s, 3, () => 0.1)
    }
    expect(s.wars[warId].active).toBe(false)
    expect(lastShare).toBeGreaterThanOrEqual(0.5)
  })

  it('a war the player declares but does not fight stays quiet', async () => {
    const s0 = (await order(createNewGame('USA', 2027), 'declare war on Austria')).state
    const later = advanceTurns(s0, 30, () => 0.1)
    expect(usWar(later).active).toBe(true)
    expect(heldBy(later, 'USA')).toBe(0)
  })

  it('"attack Austria" during the war launches a real offensive', async () => {
    const s0 = (await order(createNewGame('USA', 2027), 'declare war on Austria')).state
    const r = await order(s0, 'send 50% of our troops to attack austria')
    expect(r.executed[0].status).toBe('executed')
    expect(r.message).toMatch(/Offensive launched against Austria: 50% of the armed forces/)
    expect(usWar(r.state).offensive).toMatchObject({ byId: 'USA', commitmentPct: 50 })
    const r2 = await order(r.state, 'invade austria')
    expect(r2.message).toMatch(/offensive against Austria presses on/)
  })

  it('a region named during the war becomes the objective, and is fought for', async () => {
    const s0 = (await order(createNewGame('DEU', 2027), 'declare war on Austria')).state
    const r = await order(s0, 'take vienna')
    expect(r.message).toMatch(/Objective: Wien/)
    expect(r.state.regions['AUT-2331'].controllerId).toBe('AUT') // not on the front yet
    expect(Object.values(r.state.wars).find((w) => w.active && w.defenderIds.includes('AUT'))!.offensive!.objectiveRegionIds[0]).toBe('AUT-2331')
    const r2 = await order(s0, 'capture salzburg')
    expect(r2.message).toMatch(/Objective: Salzburg/)
    expect(r2.message).toMatch(/Salzburg 0% → \d+%/)
  })

  it('annexing the whole country first needs most of it, and says how far you are', async () => {
    const s0 = (await order(createNewGame('USA', 2027), 'declare war on Austria')).state
    const r = await order(s0, 'annex Austria')
    expect(r.executed[0].status).toBe('invalid')
    expect(r.message).toMatch(/you hold 0 of Austria's \d+ contested regions/)
  })

  it('the transcript commands are understood correctly without the AI', async () => {
    const s0 = createNewGame('USA', 2027)
    const r = await order(s0, 'annex austroa')
    expect(r.message).toMatch(/Austria/)
    expect(r.message).not.toMatch(/Malta/)
    const p = await fallbackParser.parse('attack austria with 50% of our troops', { worldState: s0, playerEntityId: 'USA', selectedRegionId: null, lastEntityId: null, lastRegionId: null })
    expect(p.plan!.steps[0]).toMatchObject({ action: 'declare_war', target: 'AUT', percent: 50 })
  })
})

describe('vague orders and overwhelming strength', () => {
  it('"advance into Austria" invades: war, then an immediate push that shows its progress', async () => {
    const s0 = createNewGame('DEU', 2027)
    const r = await order(s0, 'advance into austria')
    expect(r.message).toMatch(/War declared on Austria/)
    expect(r.message).toMatch(/Today's push: .+ 0% → \d+%/)
    expect(r.message).toMatch(/Losses: about [\d,]+ of your troops/)
    const war = Object.values(r.state.wars).find((x) => x.active && x.defenderIds.includes('AUT'))!
    expect(Object.values(war.front!.progress).some((p) => p.by === 'DEU' && p.pct > 0)).toBe(true)
  })

  it('orders that name no target go to the current war; one push a day', async () => {
    const s0 = (await order(createNewGame('DEU', 2027), 'invade austria')).state
    for (const text of ['invade deeper', 'push deeper', 'keep advancing', 'continue the offensive', 'go further', 'launch an offensive', 'escalate the war']) {
      const p = await fallbackParser.parse(text, { worldState: s0, playerEntityId: 'DEU', selectedRegionId: null, lastEntityId: null, lastRegionId: null })
      expect(p.plan?.steps[0], text).toMatchObject({ action: 'declare_war', target: 'AUT', note: 'invade' })
    }
    const again = await order(s0, 'keep advancing')
    expect(again.message).toMatch(/already made today's push/)
    const next = await order({ ...s0, turn: s0.turn + 1 }, 'keep advancing with 80% of our troops')
    expect(next.message).toMatch(/80% of the armed forces/)
    expect(next.message).toMatch(/Today's push/)
  })

  it('bombing during a war is an air campaign; before a war it is refused', async () => {
    const s0 = createNewGame('DEU', 2027)
    const before = await order(s0, 'bomb vienna')
    expect(before.message).toMatch(/act of war/)
    const atWar = (await order(s0, 'declare war on Austria')).state
    const r = await order(atWar, 'bomb vienna')
    expect(r.message).toMatch(/Air strikes on Wien, Austria/)
  })

  it('understands other vague advances', async () => {
    const s0 = createNewGame('DEU', 2027)
    for (const text of ['push into austria', 'march on austria', 'send the army into austria', 'push deeper into austria', 'take more ground in austria']) {
      const p = await fallbackParser.parse(text, { worldState: s0, playerEntityId: 'DEU', selectedRegionId: null, lastEntityId: null, lastRegionId: null })
      expect(p.plan?.steps[0], text).toMatchObject({ action: 'declare_war', target: 'AUT', note: 'invade' })
    }
  })

  it('"declare war" alone is only a declaration', async () => {
    const r = await order(createNewGame('DEU', 2027), 'declare war on Austria')
    expect(r.message).toBe('War declared on Austria.')
  })
})
