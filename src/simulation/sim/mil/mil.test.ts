import { describe, expect, it } from 'vitest'
import { WorldState } from '@/domain/schemas'
import { edit, game, me, parse, say as order } from '../testkit'
import { militaryStrength } from '../../modules/military'
import { migrateSave } from '../../migrateSave'
import { advanceDefenceIndustry } from '../defenceIndustry'
import { markersOf, visibleMarkers } from '../ops'
import { neighboursOf } from '../ops/geo'
import {
  addUnits, advanceMil, advanceProgrammes, airCounts, branchTable, busy, canBuild, formationsOf, guardMen, holdingOf, isStaff, landCounts, landPeople, menOf, openProgrammes, partnerRefuses, postureOf, retrain, routeTo,
  sendFormation, shipCounts, startProgramme, stocksOf, supplyFactor, warOutlook, worryOf,
} from '.'

const usa = game('USA')
const pol = game('POL')
const say = async (text: string, s: WorldState) => { const { r } = await order(text, s); return { ok: r.ok, message: r.message, state: r.state } }
const sum = (o: Record<string, number>) => Object.values(o).reduce((a, x) => a + x, 0)
const months = (d: WorldState, n: number, from = d.turn) => { for (let i = 1; i <= n; i++) { d.turn = from + i * 10; advanceMil(d, d.turn, true) } }

describe('branches', () => {
  it('add up to the totals of every country, which stay the only count', () => {
    for (const e of Object.values(usa.entities)) {
      expect(sum(airCounts(e)), e.id).toBe(e.military.equipment.aircraft)
      expect(sum(shipCounts(e)), e.id).toBe(e.military.equipment.ships)
      expect(sum(landCounts(e)), e.id).toBe(landPeople(e))
      expect(landPeople(e)).toBeLessThanOrEqual(e.military.personnelActive)
    }
    expect(shipCounts(usa.entities.USA)).toMatchObject({ carrier: 11, destroyer: 75, submarine: 70 })
    expect(branchTable(usa.entities.USA)).toHaveLength(21)
    const cost = branchTable(usa.entities.USA).reduce((a, r) => a + r.budgetUsd, 0)
    expect(cost / (usa.entities.USA.economy.gdpUsd * usa.entities.USA.economy.militarySpendingPctOfGdp / 100)).toBeCloseTo(1, 3)
  })
  it('new ships and retrained soldiers change only their own branch', () => {
    const s = edit(usa, (d) => { addUnits(me(d), 'sea', 'submarine', 3); retrain(me(d), 'special', 4000) })
    expect(shipCounts(me(s))).toEqual({ ...shipCounts(me(usa)), submarine: 73 })
    expect(me(s).military.equipment.ships).toBe(me(usa).military.equipment.ships + 3)
    expect(Math.abs(landCounts(me(s)).special - landCounts(me(usa)).special - 4000)).toBeLessThan(40)
    expect(sum(landCounts(me(s)))).toBe(landPeople(me(s)))
  })
})

describe('formations', () => {
  it('exist for every sizeable army, never larger than the army itself', () => {
    for (const e of Object.values(usa.entities)) {
      const l = formationsOf(usa, e.id)
      if (e.military.personnelActive >= 10000 && e.territoryRegionIds.length) expect(l.length, e.id).toBeGreaterThan(0)
      expect(l.reduce((a, f) => a + menOf(e, f), 0), e.id).toBeLessThanOrEqual(e.military.personnelActive)
      for (const f of l) { expect(f.commander.length).toBeGreaterThan(5); expect(usa.regions[f.regionId]?.controllerId).toBe(e.id) }
      expect(new Set(l.map((f) => f.name)).size).toBe(l.length)
    }
    const l = formationsOf(usa, 'USA')
    expect(new Set(l.map((f) => f.kind))).toEqual(new Set(['brigade', 'division', 'corps', 'army', 'air_wing']))
    expect(l.reduce((a, f) => a + (isStaff(f) ? 0 : holdingOf(usa, f).tanks), 0)).toBeLessThanOrEqual(usa.entities.USA.military.equipment.tanks)
  })
  it('a new game keeps them off the map until they move', () => {
    const on = (s: WorldState) => visibleMarkers(s, markersOf(s)).filter((m) => m.formationId)
    expect(on(usa)).toHaveLength(0)
    const s = edit(usa, (d) => { const f = formationsOf(d, 'USA')[0]; sendFormation(d, f, formationsOf(d, 'USA')[5].regionId, 'border', null, 1) })
    expect(on(s)).toHaveLength(1)
    expect(on(s)[0].move?.path.length).toBeGreaterThan(1)
  })
  it('march, arrive, and hold the ground better', async () => {
    const r = await say('move our divisions to the border with Belarus', pol)
    expect(r.ok, r.message).toBe(true)
    const sent = formationsOf(r.state, 'POL').filter((f) => f.task === 'border')
    expect(sent.length).toBeGreaterThan(2)
    expect(sent.every((f) => f.move && f.foeId === 'BLR')).toBe(true)
    const now = guardMen(r.state, 'POL', sent[0].regionId) // nobody new is there yet
    expect(now).toBe(guardMen({ ...r.state, sim: { ...r.state.sim!, mil: { ...r.state.sim!.mil!, formations: { POL: formationsOf(r.state, 'POL').filter((f) => !f.move) } } } }, 'POL', sent[0].regionId))
    const later = edit(r.state, (d) => months(d, 3))
    expect(formationsOf(later, 'POL').some((f) => f.move)).toBe(false)
    expect(guardMen(later, 'POL', sent[0].regionId)).toBeGreaterThan(now + 3000)
  })
  it('are ordered by name, raised and disbanded', async () => {
    const f = formationsOf(pol, 'POL').find((x) => !isStaff(x) && x.regionId !== x.homeRegionId || x.name.startsWith('2nd Armoured'))!
    const r = await say(`send the ${f.name} to Lublin`, pol)
    expect(r.ok, r.message).toBe(true)
    expect(r.state.regions[formationsOf(r.state, 'POL').find((x) => x.id === f.id)!.regionId].name).toBe('Lublin')
    const a = await say('raise a new armoured brigade', edit(pol, (d) => { me(d).economy.treasuryUsd = 1e11; me(d).military.personnelReserve = 50000 }))
    expect(a.ok, a.message).toBe(true)
    expect(me(a.state).military.personnelActive).toBe(me(pol).military.personnelActive + 6000)
    expect(formationsOf(a.state, 'POL').length).toBe(formationsOf(pol, 'POL').length + 1)
    const fresh = formationsOf(a.state, 'POL').at(-1)!
    const b = await say(`disband the ${fresh.name}`, a.state)
    expect(b.ok, b.message).toBe(true)
    expect(me(b.state).military.personnelActive).toBe(me(pol).military.personnelActive)
  })
  it('may not stand on foreign ground without leave', async () => {
    const f = formationsOf(pol, 'POL')[0]
    const region = pol.entities.BLR.territoryRegionIds[0]
    const { validateAndApply } = await import('../../validators/actionValidator')
    const r = validateAndApply(pol, { actor: 'POL', action: 'civic_order', target: null, organization: null, treatyType: null, quantity: null, unit: null, percent: null, note: `formation_move|${f.id};${region}` }, pol.turn)
    expect(r.ok).toBe(false)
  })
})

describe('arms programmes', () => {
  const rich = edit(usa, (d) => { me(d).economy.treasuryUsd = 2e12 })
  it('take money, materials and time, then deliver into the one inventory', () => {
    const s = edit(rich, (d) => {
      const p = startProgramme(d, 'USA', 'fighter', 'domestic', null, 20, d.turn)
      const had = airCounts(me(d)).fighter
      const before = me(d).economy.treasuryUsd
      advanceProgrammes(d, d.turn + 10, () => {})
      expect(before - me(d).economy.treasuryUsd).toBeCloseTo(p.paidUsd, -2)
      months(d, 12)
      expect(p.done).toBe(0)
      expect(p.paidUsd).toBeGreaterThan(0)
      months(d, 30)
      expect(p.status).toBe('completed')
      expect(p.paidUsd / (20 * p.unitUsd)).toBeCloseTo(1, 2)
      expect(airCounts(me(d)).fighter).toBe(had + 20)
      expect(d.news.some((n) => /Completes Its Programme for 20 Fighters/.test(n.headline))).toBe(true)
    })
    expect(() => WorldState.parse(s)).not.toThrow()
  })
  it('stand still without money or steel', () => {
    edit(rich, (d) => {
      const p = startProgramme(d, 'USA', 'destroyer', 'domestic', null, 4, d.turn)
      me(d).economy.treasuryUsd = 0
      advanceProgrammes(d, d.turn + 10, () => {})
      expect(p.stalled).toMatch(/treasury/)
      me(d).economy.treasuryUsd = 1e12
      advanceProgrammes(d, d.turn + 20, () => {})
      const normal = p.part
      const n = d.sim!.nations.USA.trade
      n.shortage = n.cons.map((c) => c * 0.4)
      advanceProgrammes(d, d.turn + 30, () => {})
      expect(p.part - normal).toBeLessThan(normal * 0.5)
    })
  })
  it('keep state plants busy, so nothing is made twice', () => {
    edit(rich, (d) => {
      const e = me(d)
      e.built = { armour_factory: 4 }
      startProgramme(d, 'USA', 'tank', 'domestic', null, 500, d.turn)
      startProgramme(d, 'USA', 'tank', 'domestic', null, 500, d.turn)
      expect(busy(d, 'USA', 'armour_factory')).toBe(1)
      const tanks = e.military.equipment.tanks
      advanceDefenceIndustry(d, e, d.turn + 10)
      expect(e.military.equipment.tanks).toBe(tanks)
    })
  })
  it('follow who can build what, and who is willing', () => {
    expect(canBuild(usa, 'USA', 'carrier')).toBe(true)
    expect(canBuild(usa, 'POL', 'carrier')).toBe(false)
    expect(partnerRefuses(pol, 'POL', 'RUS', 'tank', 'import')).toBeTruthy()
    expect(partnerRefuses(pol, 'POL', 'USA', 'multirole', 'import')).toBeNull()
  })
  it('are understood in plain words', async () => {
    for (const [t, note, target, q] of [
      ['build 30 fighters under licence from the United States', 'arms_programme|fighter;licence', 'USA', 30],
      ['jointly build 12 frigates with Germany', 'arms_programme|frigate;joint', 'DEU', 12],
      ['start an arms programme for 40 tanks', 'arms_programme|tank;domestic', null, 40],
      ['sign an arms export agreement with the United States', 'arms_pact|buy', 'USA', null],
      ['order wartime mobilization', 'posture|wartime', null, null],
      ['set the readiness level to elevated', 'posture|elevated', null, null],
      ['adopt a mobile warfare doctrine', 'doctrine|mobile', null, null],
      ['retrain 3000 infantry for special forces', 'retrain|special', null, 3000],
      ['hold large army exercises near the border with Belarus', 'army_exercise', 'BLR', null],
      ['send supplies to the troops', 'supply_push', null, null],
    ] as const) {
      const step = await parse(t, pol)
      expect(step?.note, t).toBe(note)
      expect(step?.target ?? null, t).toBe(target)
      if (q) expect(step?.quantity, t).toBe(q)
    }
  })
})

describe('supply, readiness and the assessment of a war', () => {
  it('an enclave without a port is cut off, home ground is not', () => {
    expect(routeTo(pol, 'POL', formationsOf(pol, 'POL')[3].regionId).state).toBe('open')
    const s = edit(pol, (d) => {
      // A region far inside Russia that Poland somehow holds.
      const r = d.entities.RUS.territoryRegionIds.find((x) => d.regions[x].name.includes('Omsk')) ?? d.entities.RUS.territoryRegionIds[20]
      d.regions[r].controllerId = 'POL'
      d.entities.POL.territoryRegionIds.push(r)
      sendFormation(d, formationsOf(d, 'POL')[0], r, 'abroad', null, d.turn)
    })
    expect(routeTo(s, 'POL', formationsOf(s, 'POL')[0].regionId).state).not.toBe('open')
  })
  it('poor supply weakens an army', () => {
    const s = edit(pol, (d) => { const r = me(d).military.ready!; r.fuel = 5; r.spares = 5; me(d).military.forces!.munitions = 5; months(d, 4) })
    expect(stocksOf(s, 'POL').overall).toBeLessThan(stocksOf(pol, 'POL').overall - 10)
    expect(supplyFactor(me(s))).toBeLessThan(0.97)
  })
  it('five readiness levels, and neighbours answer', async () => {
    expect(postureOf(pol, 'POL')).toBe('normal')
    const r = await say('order wartime mobilization', pol)
    expect(r.ok, r.message).toBe(true)
    expect(postureOf(r.state, 'POL')).toBe('wartime')
    expect(worryOf(r.state, 'BLR', neighboursOf(r.state, 'BLR'))?.id).toBe('POL')
    const back = await say('set the readiness level to peaceful', r.state)
    expect(postureOf(back.state, 'POL')).toBe('peaceful')
    expect(militaryStrength(me(back.state))).toBeLessThanOrEqual(militaryStrength(me(r.state)))
  })
  it('strength is not everything', () => {
    const o = warOutlook(usa, 'USA', 'IRN')
    expect(o.factors).toHaveLength(9)
    expect(o.factors.find((f) => f.key === 'strength')!.value).toBeGreaterThan(0.5)
    expect(o.factors.find((f) => f.key === 'logistics')!.value).toBeLessThan(0)
    // Asked by a player who knows nothing of a country, it gives no exact figures away.
    const blind = edit(pol, (d) => { d.sim!.nations.POL.intel.coverage = {} })
    const seen = (v: string | null) => warOutlook(blind, 'POL', 'UKR', v).score
    expect(seen('POL')).not.toBe(seen(null))
    // Without land border, ships or aircraft there is no war to win.
    expect(warOutlook(usa, 'PRY', 'MNG').score).toBeLessThan(0)
  })
})

describe('saves', () => {
  it('older saves get formations, newer ones keep theirs', () => {
    const old = edit(pol, (d) => { delete d.sim!.mil; d.turn = 300 })
    const up = migrateSave(old)
    expect(formationsOf(up, 'POL').length).toBe(formationsOf(pol, 'POL').length)
    const moved = edit(pol, (d) => { const f = formationsOf(d, 'POL')[0]; sendFormation(d, f, formationsOf(d, 'POL')[2].regionId, 'border', null, 5); startProgramme(d, 'POL', 'apc', 'domestic', null, 30, 5) })
    const loaded = migrateSave(JSON.parse(JSON.stringify(moved)))
    expect(loaded.sim!.mil!.formations.POL).toEqual(moved.sim!.mil!.formations.POL)
    expect(openProgrammes(loaded, 'POL')).toEqual(openProgrammes(moved, 'POL'))
  })
})
