import { beforeAll, describe, expect, it } from 'vitest'
import { WorldState } from '@/domain/schemas'
import { advanceTurn } from '../../engine/turnEngine'
import { transferRegion } from '../../modules/territory'
import { demilitarized } from '../../modules/peace'
import { ensureFront } from '../../modules/front'
import { ensureSim } from '../core'
import { direct, edit, game, parse, say, seeded } from '../testkit'
import { activeOps, along, committed, controlMap, describeMarker, filterMarkers, findOp, markersOf, MARKER, MARKER_TYPES, opsOf, placeOf, syncOps, type MapMarker } from '.'

let usa: WorldState
let rus: WorldState
beforeAll(() => { usa = direct(game('USA')); rus = direct(game('RUS')) })
const go = async (s: WorldState, text: string) => (await say(text, s)).r
const run = (s: WorldState, n: number) => { const rng = seeded(5); for (let i = 0; i < n; i++) s = advanceTurn(s, rng); return s }
const mine = (s: WorldState, kind: string) => activeOps(s).filter((o) => o.kind === kind && o.ownerId === s.playerEntityId && !o.since)
const of = (s: WorldState, type: string, sites = null as Parameters<typeof markersOf>[1]): MapMarker[] => markersOf(s, sites).filter((m) => m.type === type)

describe('the world at the start', () => {
  it('has the real missions, the war and the occupation, each once', () => {
    const l = activeOps(usa)
    expect(l.find((o) => o.name === 'UNIFIL')).toMatchObject({ kind: 'peacekeeping', org: 'UN', hostId: 'LBN' })
    expect(l.filter((o) => o.kind === 'invasion')).toHaveLength(1)
    expect(l.find((o) => o.kind === 'occupation')).toMatchObject({ ownerId: 'RUS', hostId: 'UKR' })
    const again = edit(usa, (d) => { syncOps(d, d.turn); syncOps(d, d.turn) })
    expect(activeOps(again).length).toBe(l.length)
  })
  it('an old save gains its operations and still reads', () => {
    const old = edit(usa, (d) => { delete d.sim!.ops; d.sim!.version = 27; d.turn = 200 })
    ensureSim(old)
    expect(activeOps(old).some((o) => o.kind === 'invasion')).toBe(true)
    expect(activeOps(old).some((o) => o.since && o.kind === 'peacekeeping')).toBe(false) // missions of 2027 are not invented later
    expect(WorldState.safeParse(old).success).toBe(true)
  })
  it('markers have unique ids, a place, and a country', () => {
    const l = markersOf(usa)
    expect(new Set(l.map((m) => m.id)).size).toBe(l.length)
    for (const m of l) {
      expect(Number.isFinite(m.at[0]) && Math.abs(m.at[1]) <= 90, m.id).toBe(true)
      expect(usa.entities[m.ownerId], m.id).toBeTruthy()
      expect(describeMarker(usa, m).rows.length, m.id).toBeGreaterThan(0)
    }
  })
})

describe('orders', () => {
  it('troops to a border: they travel, arrive and stay counted', async () => {
    const r = await go(usa, 'deploy 20,000 troops to the border with Mexico')
    expect(r.ok).toBe(true)
    const [o] = mine(r.state, 'border')
    expect(o).toMatchObject({ foeId: 'MEX', personnel: 20000, status: 'moving' })
    expect(committed(r.state, 'USA').personnel).toBe(20000)
    const half = along(o.move!, (o.move!.depart + o.move!.arrive) / 2).at
    expect(half).not.toEqual(o.move!.path[0])
    expect(half).not.toEqual(o.at)
    const later = run(r.state, o.move!.arrive - r.state.turn + 1)
    expect(findOp(later, o.id)!.status).toBe('active')
    expect(placeOf(findOp(later, o.id)!, later.turn).at).toEqual(o.at)
    expect(later.news.some((n) => n.opId === o.id)).toBe(true)
  })
  it('an ended mission goes home and then to the archive', async () => {
    const a = await go(usa, 'send 5000 troops to Poland')
    const id = mine(a.state, 'coalition')[0].id
    const b = await go(a.state, 'withdraw our troops from Poland')
    expect(findOp(b.state, id)!.status).toBe('returning')
    const c = run(b.state, 12)
    expect(activeOps(c).some((o) => o.id === id)).toBe(false)
    expect(opsOf(c).archive.find((o) => o.id === id)).toMatchObject({ status: 'completed' })
    expect(committed(c, 'USA').personnel).toBe(0)
  })
  it('refuses what cannot be done, and starts nothing', async () => {
    for (const t of ['send troops to Iran', 'send ceasefire monitors to Lebanon', 'declare a no-fly zone over Syria', 'set up checkpoints in Mexico', 'deploy 9,000,000 troops to the border with Mexico', 'deploy 10,000 troops to the border with Japan']) {
      const r = await go(usa, t)
      expect(r.ok, t).toBe(false)
      expect(activeOps(r.state).length, t).toBe(activeOps(usa).length)
    }
  })
  it('advisers and peacekeepers never become fighters or occupiers', async () => {
    let s = (await go(usa, 'send 300 military advisers to Taiwan')).state
    s = (await go(s, 'send 2000 peacekeepers to Haiti')).state
    s = run(s, 8)
    expect(mine(s, 'advisory')[0]).toMatchObject({ hostId: 'TWN', personnel: 300 })
    expect(mine(s, 'peacekeeping')[0]).toMatchObject({ hostId: 'HTI', personnel: 2000 })
    expect(controlMap(s).get(mine(s, 'peacekeeping')[0].regionIds[0])?.status).not.toBe('occupied')
    expect(of(s, 'advisory').some((m) => m.ownerId === 'USA')).toBe(true)
  })
  it('a no-fly zone is aimed at the enemy of the country it protects', async () => {
    const r = await go(usa, 'establish a no-fly zone over Ukraine')
    expect(mine(r.state, 'no_fly')[0]).toMatchObject({ hostId: 'UKR', foeId: 'RUS', aircraft: 60 })
  })
  it('a demilitarized zone on our own border keeps troops out', async () => {
    const isr = direct(game('ISR'))
    const r = await go(isr, 'create a demilitarized zone with Egypt')
    expect(r.ok).toBe(true)
    expect(demilitarized(r.state, mine(r.state, 'dmz')[0].regionIds[0])).toBe(true)
    expect((await go(r.state, 'deploy 2000 troops to the border with Egypt')).ok).toBe(false)
  })
  it('occupied land gets an administration, and can be given back', async () => {
    const a = await go(rus, 'establish an occupation administration in Luhansk')
    expect(activeOps(a.state).find((o) => o.kind === 'occupation')!.stage).toBe(1)
    const region = activeOps(a.state).find((o) => o.kind === 'occupation')!.regionIds[0]
    expect(a.state.regions[region].countryId).toBe('UKR')
    const b = await go(a.state, 'withdraw from Ukraine')
    expect(b.state.regions[region].controllerId).toBe('UKR')
    expect(activeOps(b.state).some((o) => o.kind === 'occupation')).toBe(false)
    expect(mine(b.state, 'withdrawal')).toHaveLength(1)
  })
  it('an air campaign leaves strikes on the map', async () => {
    const r = await go(rus, 'launch airstrikes on Ukraine')
    expect(mine(r.state, 'air_campaign')[0].hostId).toBe('UKR')
    expect(of(r.state, 'airstrike').some((m) => m.ownerId === 'RUS')).toBe(true)
  })
  it('a declared war is an invasion on the map at once', async () => {
    const r = await go(direct(game('ISR')), 'invade Lebanon')
    expect(activeOps(r.state).some((o) => o.kind === 'invasion' && o.ownerId === 'ISR')).toBe(true)
    expect(of(r.state, 'invasion').find((m) => m.ownerId === 'ISR')?.from).toBeTruthy()
  })
  it('leaves other orders to their own rules', async () => {
    for (const t of ['send tanks to Ukraine', 'send aid to Gaza', 'send a fleet to the Black Sea', 'declare war on Iran', 'build 3 military bases', 'train 5000 troops', 'open an embassy in Kenya', 'send troops to attack Iran', 'withdraw from NATO', 'end the war with Mexico', 'secure the border', 'increase military spending']) {
      const a = await parse(t, usa)
      expect(a?.note ?? '', t).not.toMatch(/^(?:end_)?operation/)
    }
  })
})

describe('what the map shows', () => {
  it('occupied, then annexed: one status replaces the other', () => {
    const region = usa.entities.MEX.territoryRegionIds[0]
    const taken = edit(usa, (d) => { d.regions[region].isCapitalRegion = false; transferRegion(d, region, 'USA', d.turn); syncOps(d, d.turn) })
    const held = controlMap(taken).get(region)
    expect(held?.status).toBe(taken.regions[region].countryId === 'USA' ? 'annexed' : 'occupied')
  })
  it('civil war, encirclement, landings, ports and airfields come from the state', () => {
    const s = edit(rus, (d) => {
      const war = Object.values(d.wars).find((w) => w.active)!
      const r = d.entities.UKR.territoryRegionIds[0]
      ensureFront(d, war).progress = { [r]: { by: 'RUS', pct: 40 } }
      const occ = activeOps(d).find((o) => o.kind === 'occupation')!
      occ.stage = 2
      opsOf(d).incidents.push({ id: 'INC-t', kind: 'airstrike', turn: 0, untilTurn: 9, regionId: r, at: [30, 50], byId: 'RUS', onId: 'UKR', text: 'x', opId: null })
    })
    const occ = activeOps(s).find((o) => o.kind === 'occupation')!
    const hit = opsOf(s).incidents.at(-1)!.regionId!
    const sites = { [occ.regionIds[0]]: { ports: ['Test Port'] }, [hit]: { airports: [{ name: 'Test Airport', large: true }] } }
    const types = new Set(markersOf(s, sites).map((m) => m.type))
    for (const t of ['contested', 'defence', 'port_occupation', 'damaged_airfield', 'occupation', 'occupied', 'frontline', 'supply'] as const) expect(types.has(t), t).toBe(true)
  })
  it('every kind of marker has a name, a group and a meaning', () => {
    expect(MARKER_TYPES.length).toBeGreaterThanOrEqual(50)
    for (const t of MARKER_TYPES) expect(MARKER[t].every((x) => x.length > 2)).toBe(true)
  })
  it('filters narrow by country and side, and groups add up', () => {
    const all = markersOf(rus)
    const none = { countryId: null, sides: [], groups: [], occupation: false }
    expect(filterMarkers(rus, all, none)).toHaveLength(all.length)
    const naval = filterMarkers(rus, all, { ...none, groups: ['naval'] })
    const both = filterMarkers(rus, all, { ...none, groups: ['naval', 'international'] })
    expect(naval.length).toBeGreaterThan(0)
    expect(both.length).toBeGreaterThan(naval.length)
    expect(filterMarkers(rus, all, { ...none, sides: ['enemy'] }).every((m) => m.ownerId !== 'RUS')).toBe(true)
    expect(filterMarkers(rus, all, { ...none, countryId: 'UKR' }).every((m) => m.ownerId === 'UKR' || m.others.includes('UKR'))).toBe(true)
  })
})

describe('the other governments', () => {
  it('act for reasons, in moderation, and the state stays valid', () => {
    const s = run(usa, 80)
    const ai = activeOps(s).filter((o) => o.ownerId !== 'USA' && !o.since && ['border', 'air_deploy', 'air_defence', 'advisory', 'training', 'recon', 'corridor'].includes(o.kind))
    expect(ai.length).toBeGreaterThan(0)
    expect(ai.length).toBeLessThan(45)
    for (const o of ai) expect(o.reason, o.id).toBeTruthy()
    expect(WorldState.safeParse(s).success).toBe(true)
  }, 60000)
})
