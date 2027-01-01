import { describe, expect, it } from 'vitest'
import { WorldState } from '@/domain/schemas'
import { buildWorldIndex, isAlive } from '@/igpt/context'
import { think } from '@/igpt/brain'
import { computeLayer, FOCUS_LAYERS, type MapLayer } from '@/ui/map/mapLayers'
import { advanceTurns } from '../../engine/turnEngine'
import { weighDeal, newDeal } from '../agreements'
import { ensureSim } from '../core'
import { crisisOptions, startCrisis } from '../crises'
import { diplomaticFit } from '../geopolitics'
import { game, seeded } from '../testkit'
import { adjustOpinion } from '../../modules/diplomacy'
import { assess, confrontationRisk, crisisMove, dependence, dossier, keepRecords, noteIncident, pairKey, pairOf, postureBias, trustBetween, worldPicture } from '.'

const fresh = (id = 'FRA') => structuredClone(game(id))

describe('the relationship record', () => {
  it('has a complete file on every pair of countries', () => {
    const s = fresh()
    const ids = Object.values(s.entities).filter(isAlive).map((e) => e.id)
    expect(ids.length).toBeGreaterThanOrEqual(195)
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j += 7) {
      const d = dossier(s, ids[i], ids[j])
      for (const v of [d.trust, d.compatibility.value, d.dependenceA.value, d.dependenceB.value]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(100) }
      expect(Math.abs(d.opinion)).toBeLessThanOrEqual(100)
    }
  })
  it('knows real wars, rivalries and disputes, and the war under way', () => {
    const s = fresh()
    const ip = dossier(s, 'PAK', 'IND')
    expect(ip.wars.length).toBeGreaterThanOrEqual(4)
    expect(ip.rivalry).toBeTruthy()
    expect(dossier(s, 'RUS', 'UKR').wars.some((w) => w.to === null)).toBe(true)
    expect(s.sim!.geo!.postures.UKR.kind).toBe('war')
    expect(trustBetween(s, 'FRA', 'DEU')).toBeGreaterThan(trustBetween(s, 'IND', 'PAK') + 20)
  })
  it('trust falls at once with a bad incident and comes back slowly', () => {
    const s = fresh()
    const before = pairOf(s, 'BRA', 'ARG').trust
    noteIncident(s, 'BRA', 'ARG', -20, 'Brazil broke the pact', 1)
    const low = pairOf(s, 'BRA', 'ARG').trust
    expect(low).toBeCloseTo(before - 12, 0)
    keepRecords(s, 10)
    expect(pairOf(s, 'BRA', 'ARG').trust - low).toBeLessThan(2)
    expect(dossier(s, 'ARG', 'BRA').incidents[0].text).toBe('Brazil broke the pact')
  })
  it('distrust speaks against a deal, and rules an alliance out', () => {
    const s = fresh()
    const deal = newDeal('defense_pact', 'FRA', 'BRA')
    const base = weighDeal(s, deal, 'BRA').score
    pairOf(s, 'FRA', 'BRA').trust = 10
    expect(weighDeal(s, deal, 'BRA').score).toBeLessThan(base)
    adjustOpinion(s, 'FRA', 'BRA', 100)
    expect(diplomaticFit(s, 'FRA', 'BRA', 'alliance').why).toMatch(/trust/)
    pairOf(s, 'FRA', 'BRA').trust = 80
    expect(diplomaticFit(s, 'FRA', 'BRA', 'alliance').ok).toBe(true)
  })
  it('an old save gets its files when it is loaded', () => {
    const s = fresh()
    delete s.sim!.geo
    s.sim!.version = 30
    ensureSim(s)
    expect(Object.keys(s.sim!.geo!.pairs).length).toBeGreaterThan(300)
    expect(WorldState.safeParse(s).success).toBe(true)
  })
})

describe('the decision engine', () => {
  it('weighs all eight questions for every country', () => {
    const s = fresh()
    const index = buildWorldIndex(s, 0)
    for (const e of Object.values(s.entities)) {
      if (!isAlive(e)) continue
      const a = assess(s, index, e.id)
      expect(a.factors.map((f) => f.id)).toEqual(['interests', 'economy', 'military', 'wars', 'relations', 'stability', 'threats', 'alliances'])
      for (const f of a.factors) { expect(f.text.length).toBeGreaterThan(5); expect(Number.isFinite(f.score)).toBe(true) }
    }
  })
  it('a country in trouble at home turns inward', () => {
    const s = fresh()
    const e = s.entities.ESP
    e.government.stability = 8; e.population.unrest = 92; s.sim!.nations.ESP.politics.approval = 10
    const a = assess(s, buildWorldIndex(s, 0), 'ESP')
    expect(a.posture).toBe('recover')
    expect(postureBias(s, a, 'ESP', 'declare_war', 'MAR').delta).toBeLessThan(-0.2)
  })
  it('sanctions on a country one depends on cost more', () => {
    const s = fresh()
    const a = assess(s, buildWorldIndex(s, 0), 'MEX')
    expect(dependence(s, 'MEX', 'USA').value).toBeGreaterThan(30)
    expect(postureBias(s, a, 'MEX', 'sanction', 'USA').delta).toBeLessThan(postureBias(s, a, 'MEX', 'sanction', 'MNG').delta - 0.2)
  })
  it('every country has several long-term objectives, each with a reason', () => {
    const s = fresh()
    for (const e of Object.values(s.entities)) {
      if (!isAlive(e) || e.kind !== 'country') continue
      const l = s.sim!.nations[e.id].ai.objectives
      expect(l.length, e.id).toBeGreaterThanOrEqual(3)
      for (const o of l) expect(o.reason).not.toMatch(/undefined|NaN/)
    }
  })
  it('nobody at war courts the sworn ally of its attacker', () => {
    const s = fresh()
    expect(diplomaticFit(s, 'UKR', 'BLR', 'friendship').ok).toBe(false)
    expect(think(buildWorldIndex(s, 0), 'UKR').some((d) => d.move === 'improve_relations' && d.targetId === 'BLR')).toBe(false)
  })
})

describe('crises follow decisions', () => {
  it('the weaker, cautious side looks for a way out; the stronger, hostile one does not', () => {
    const s = fresh()
    const c = startCrisis(s, 'airspace_violation', ['ERI', 'USA'], 1, 'Test', [], 60)!
    const index = buildWorldIndex(s, 1)
    const opts = (id: string) => crisisOptions(s, c, id).map((o) => o.id)
    adjustOpinion(s, 'ERI', 'USA', -60)
    expect(['talks', 'de_escalate', undefined]).toContain(crisisMove(s, index, c, 'ERI', 'USA', opts('ERI'), 0.5)?.option)
    expect(['talks', 'de_escalate']).not.toContain(crisisMove(s, index, c, 'USA', 'ERI', opts('USA'), 0.5)?.option)
  })
  it('the steps taken are on record with their reasons', () => {
    const s = fresh()
    const c = startCrisis(s, 'border_dispute', ['IND', 'PAK'], 1, 'Shots across the line.', [], 30)!
    const n = advanceTurns(s, 60, seeded(5))
    const after = n.sim!.crises[c.id]
    expect(after.moves!.length).toBeGreaterThan(0)
    for (const m of after.moves!) expect(m.why.length).toBeGreaterThan(8)
    expect(n.sim!.geo!.decisions.some((d) => d.kind === 'crisis' && ['IND', 'PAK'].includes(d.actorId))).toBe(true)
  })
  it('two countries already at war do not have a crisis as well', () => {
    const s = fresh()
    expect(startCrisis(s, 'border_dispute', ['RUS', 'UKR'], 1, 'x', [], 30)).toBeNull()
  })
})

describe('the world picture and the map', () => {
  it('draws on the state, and every line has a reason', () => {
    const s = advanceTurns(fresh(), 60, seeded(2))
    const w = worldPicture(s)
    expect(w.alliances[0].id).toBe('NATO')
    expect(w.balance.length).toBeGreaterThan(12)
    for (const l of [w.hostile, w.friendly, w.confrontations, w.rivalries]) { expect(l.length).toBeGreaterThan(0); for (const p of l) expect(p.why.length).toBeGreaterThan(0) }
    for (const r of w.balance) expect(r.top.reduce((a, x) => a + x.share, 0)).toBeLessThanOrEqual(100.5)
    for (const p of w.confrontations) expect(confrontationRisk(s, p.a, p.b).value).toBe(p.value)
    expect(WorldState.safeParse(s).success).toBe(true)
    expect(s.sim!.geo!.decisions.length).toBeLessThanOrEqual(220)
    expect(JSON.stringify(w)).not.toMatch(/undefined|NaN/)
  })
  it('each overlay follows the state and the country it is seen from', () => {
    const s = fresh()
    for (const l of ['hostile', 'friendly', 'alliances', 'partners', 'disputes', 'influence', 'tensions'] as MapLayer[]) {
      const d = computeLayer(s, l, 'NATO', 'IND')!
      expect(d.colors.size).toBe(Object.keys(s.entities).length)
      expect([...d.values.values()].join()).not.toMatch(/undefined|NaN/)
      if (FOCUS_LAYERS.includes(l)) expect(d.colors.get('IND')).toBe('#efefef')
    }
    const before = computeLayer(s, 'hostile', 'NATO', 'BRA')!.colors.get('ARG')
    adjustOpinion(s, 'BRA', 'ARG', -120)
    expect(computeLayer(s, 'hostile', 'NATO', 'BRA')!.colors.get('ARG')).not.toBe(before)
    expect(dossier(s, 'IND', 'PAK').dispute).toMatch(/Kashmir/)
    expect(computeLayer(s, 'disputes')!.values.get('IND')).toMatch(/Dispute/)
    expect(pairKey('B', 'A')).toBe('A|B')
  })
})
