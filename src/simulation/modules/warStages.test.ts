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
  it('even an overwhelming attacker advances in stages, not all at once', async () => {
    const s0 = (await order(createNewGame('USA', 2027), 'declare war on Austria')).state
    const month = advanceTurns(s0, 10, () => 0.1) // rng 0.1: every due phase succeeds
    const war = usWar(month)
    expect(war, 'the war is still going after a month').toBeTruthy()
    const taken = heldBy(month, 'USA')
    expect(taken).toBeGreaterThanOrEqual(1)
    // Overwhelming: phases every 3 days at most -> no more than ~one region per phase.
    expect(taken).toBeLessThanOrEqual(Math.ceil(10 / 3) + 1)
    expect(war.contestedRegionIds.length).toBeGreaterThan(taken)
  })

  it('the war ends only once the attacker holds most of the country', async () => {
    let s = (await order(createNewGame('USA', 2027), 'declare war on Austria')).state
    const warId = usWar(s).id
    let lastShare = 0
    for (let i = 0; i < 60 && s.wars[warId].active; i++) {
      lastShare = attackerHeldShare(s, s.wars[warId])
      s = advanceTurns(s, 3, () => 0.1)
    }
    expect(s.wars[warId].active).toBe(false)
    expect(lastShare).toBeGreaterThanOrEqual(0.5) // it had taken most of it, region by region
  })

  it('"attack Austria" during the war launches a real offensive', async () => {
    const s0 = (await order(createNewGame('USA', 2027), 'declare war on Austria')).state
    const r = await order(s0, 'send 50% of our troops to attack austria')
    expect(r.executed[0].status).toBe('executed')
    expect(r.message).toMatch(/Offensive launched against Austria: 50% of the armed forces/)
    expect(usWar(r.state).offensive).toMatchObject({ byId: 'USA', commitmentPct: 50 })
    const r2 = await order(r.state, 'invade austria')
    expect(r2.message).toMatch(/offensive against Austria presses on/) // reinforced, not "You are at war with them"
  })

  it('annexing a region during a war happens one phase at a time', async () => {
    const s0 = (await order(createNewGame('USA', 2027), 'declare war on Austria')).state
    const [first, second] = s0.entities.AUT.territoryRegionIds.map((id) => s0.regions[id].name)
    const r1 = await order(s0, `annex ${first}`)
    expect(r1.message).toMatch(/taken in this phase/)
    const r2 = await order(r1.state, `annex ${second}`)
    expect(r2.message).toMatch(/is now the objective/)
    const secondId = s0.entities.AUT.territoryRegionIds[1]
    expect(r2.state.regions[secondId].controllerId).toBe('AUT')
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
  it('"advance into Austria" invades: war, then an immediate push (two regions when overwhelming)', async () => {
    const s0 = createNewGame('DEU', 2027)
    const r = await order(s0, 'advance into austria')
    expect(r.message).toMatch(/War declared on Austria/)
    expect(r.message).toMatch(/The first push took .+ and .+\./)
    const war = Object.values(r.state.wars).find((x) => x.active && x.defenderIds.includes('AUT'))!
    expect(war.contestedRegionIds.filter((id) => r.state.regions[id].controllerId === 'DEU')).toHaveLength(2)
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
