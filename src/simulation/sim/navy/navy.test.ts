import { describe, expect, it } from 'vitest'
import type { WorldState } from '@/domain/schemas'
import { WorldState as Schema } from '@/domain/schemas'
import { advanceTurns } from '../../engine/turnEngine'
import { direct, edit, game, parse, say, seeded } from '../testkit'
import { coastsOf, fleetPower, fleetsOf, moveFleets, navalMonth, positionOf, routeBetween, sail, seaIn, SEA, SEAS } from '.'

const usa = direct(game('USA'))
const fleet = (s: WorldState, name: string) => s.sim!.navy!.fleets.find((f) => f.name === name)!
const note = async (t: string, s: WorldState) => { const a = (await parse(t, s)) as unknown as { note?: string } | undefined; return a?.note ?? '' }

describe('the world’s fleets', () => {
  it('start in their real stations', () => {
    expect(Schema.safeParse(usa).success).toBe(true)
    expect(fleetsOf(usa, 'USA').map((f) => f.name)).toEqual(expect.arrayContaining(['US Sixth Fleet', 'US Seventh Fleet', 'US Fifth Fleet']))
    expect(fleet(usa, 'US Sixth Fleet').seaId).toBe('cmed')
    expect(fleet(usa, 'Black Sea Fleet').ownerId).toBe('RUS')
    expect(fleet(usa, 'South Sea Fleet').seaId).toBe('scs')
    expect(fleetsOf(usa, 'CHE')).toHaveLength(0)
    expect(fleetsOf(usa, 'MLI')).toHaveLength(0)
    expect(fleetPower(usa, fleet(usa, 'US Seventh Fleet'))).toBeGreaterThan(fleetPower(usa, fleet(usa, 'Israeli Navy')))
  })
  it('sail by the sea lanes, never across land', () => {
    expect(routeBetween('watl', 'gulf')!.path).toEqual(expect.arrayContaining(['gibraltar', 'red', 'aden']))
    expect(routeBetween('epac', 'carib')!.path).toContain('panama')
    expect(routeBetween('cmed', 'caspian')).toBeNull()
    for (const s of SEAS) if (s.id !== 'caspian') expect(routeBetween('natl', s.id), s.id).not.toBeNull()
    expect(seaIn('send it to the eastern mediterranean')!.id).toBe('emed')
    expect(seaIn('the gulf of mexico')!.id).toBe('gulfmex')
    expect(coastsOf(usa, 'TWN')).toContain('taiwan')
  })
  it('move each tick and arrive', () => {
    const d = structuredClone(usa)
    const f = fleet(d, 'US Second Fleet')
    const days = sail(d, f, 'emed', 'patrol', null, d.turn)!
    expect(days).toBeGreaterThan(5)
    expect(f.route.at(-1)!.seaId).toBe('emed')
    const mid = positionOf(f, d.turn + 1)
    expect(mid.lat).not.toBe(SEA.watl.lat)
    const end = f.route.at(-1)!.turn
    for (let t = d.turn + 1; t <= end; t++) moveFleets(d, t)
    expect(f.seaId).toBe('emed')
    expect(f.route).toHaveLength(0)
  })
})

describe('the player’s orders', () => {
  it.each([
    ['send the Sixth Fleet to the Black Sea', 'fleet_deploy', 'black patrol'],
    ['deploy our navy to the South China Sea to deter China', 'fleet_deploy', 'scs deterrence CHN'],
    ['send 5 ships to the Red Sea', 'fleet_deploy', 'red patrol'],
    ['send a carrier group off the coast of Iran', 'fleet_deploy', 'gulf patrol IRN'],
    ['send warships to the Persian Gulf to escort tankers', 'fleet_deploy', 'gulf escort'],
    ['move the fleet to Taiwan', 'fleet_deploy', 'patrol'],
    ['bring the fleet home', 'fleet_recall', null],
    ['recall the Seventh Fleet', 'fleet_recall', null],
  ])('understands "%s"', async (text, kind, detail) => {
    const n = await note(text, usa)
    expect(n.split('|')[0]).toBe(kind)
    if (detail) expect(n).toContain(detail)
  })
  it('reads every sea by its name, and past a fleet’s own name', async () => {
    for (const x of SEAS) expect(seaIn(`send it to ${x.name}`)?.id, x.name).toBe(x.id)
    const rus = direct(game('RUS'))
    const black = rus.sim!.navy!.fleets.find((f) => f.name === 'Black Sea Fleet')!
    expect(await note('send the Black Sea Fleet to the Baltic', rus)).toContain(`baltic patrol - ${black.id}`)
    const chn = direct(game('CHN'))
    expect(await note('send the East Sea Fleet to the South China Sea to deter Vietnam', chn)).toContain('scs deterrence VNM')
  })
  it('leaves other orders alone', async () => {
    expect((await note('send 20 warships to Ukraine', usa)).startsWith('fleet')).toBe(false)
    expect((await note('escort ships through the Strait of Hormuz', usa)).split('|')[0]).toBe('strait')
    expect((await note('adopt a naval doctrine', usa)).split('|')[0]).toBe('doctrine')
  })
  it('sends the nearest fleet, and costs money', async () => {
    const { r } = await say('deploy our navy to the South China Sea to deter China', usa)
    expect(r.message).toMatch(/Seventh Fleet|Third Fleet/)
    const f = fleetsOf(r.state, 'USA').find((x) => x.route.at(-1)?.seaId === 'scs')!
    expect(f.mission).toBe('deterrence')
    expect(r.state.entities.USA.economy.treasuryUsd).toBeLessThan(usa.entities.USA.economy.treasuryUsd)
  })
  it('refuses a blockade without a war, and the Black Sea in wartime', async () => {
    const { r } = await say('impose a naval blockade on Cuba', usa)
    expect(r.message).toMatch(/act of war/)
    const war = Object.values(usa.wars).some((w) => w.active && [...w.attackerIds, ...w.defenderIds].includes('UKR'))
    if (war) expect((await say('send the Sixth Fleet to the Black Sea', usa)).r.message).toMatch(/Montreux/)
  })
  it('a landlocked country has no fleet', async () => {
    const { r } = await say('send our navy to the Mediterranean', direct(game('AUT')))
    expect(r.message).toMatch(/no coast|too small/)
  })
})

describe('at sea', () => {
  it('a blockade hurts the enemy and enemy fleets fight', () => {
    const d = edit(usa, (s) => {
      s.wars.WTEST = { ...Object.values(s.wars)[0] ?? {}, id: 'WTEST', attackerIds: ['USA'], defenderIds: ['CUB'], startTurn: s.turn, endTurn: null, warGoal: 'regime_change', contestedRegionIds: [], warScore: 0, active: true, level: 4, isCivilWar: false, storyEventId: null } as never
    })
    const f = fleet(d, 'US Fourth Fleet')
    f.mission = 'blockade'
    f.targetId = 'CUB'
    const gdp = d.entities.CUB.economy.gdpUsd
    const rng = seeded(3)
    for (let i = 0; i < 6; i++) navalMonth(d, d.turn + i * 10, rng)
    expect(d.entities.CUB.economy.gdpUsd).toBeLessThan(gdp)
    expect(d.wars.WTEST.warScore).toBeGreaterThan(0)
  })
  it('keeps running with the rest of the world', () => {
    const d = advanceTurns(usa, 40, seeded(7))
    expect(Schema.safeParse(d).success).toBe(true)
    expect(d.sim!.navy!.fleets.length).toBeGreaterThan(40)
  })
})
