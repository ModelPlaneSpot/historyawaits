import { describe, expect, it } from 'vitest'
import type { WorldState } from '@/domain/schemas'
import { applyDeclareWar } from '../modules/war'
import { advanceStatecraft } from './statecraft'
import { edit, game, seeded } from './testkit'
import { opinionOf } from './negotiation'
import { relationLevel } from './relations'
import { commonEnemy, diplomaticFit, geoBriefing, landDispute, newGovernment, opinionTrend, peaceOutlook, recordRelationWatch, relationFactors } from './geopolitics'
import { think } from '@/igpt/brain'
import { buildWorldIndex } from '@/igpt/context'
import { FallbackParser } from '@/command/fallbackParser'

const start = game('ISR')
const like = (s: WorldState, a: string, b: string, v: number) => {
  for (const [x, y] of [[a, b], [b, a]]) {
    const r = s.entities[x].relations.find((q) => q.otherEntityId === y)
    if (r) r.opinion = v
    else s.entities[x].relations.push({ otherEntityId: y, opinion: v, status: 'neutral', treatyIds: [] })
  }
}

describe('relationships rest on real history', () => {
  it('starts disputing neighbours where their relations rest, not as friends', () => {
    expect(relationLevel(opinionOf(start, 'TUR', 'IRQ'))).toBe('Tense')
    expect(relationLevel(opinionOf(start, 'IRQ', 'TUR'))).toBe('Tense')
    for (const [a, b] of [['IND', 'PAK'], ['PRK', 'KOR'], ['ARM', 'AZE'], ['ISR', 'IRN'], ['CHN', 'TWN']]) expect(opinionOf(start, a, b)).toBeLessThanOrEqual(-40)
    expect(opinionOf(start, 'GRC', 'TUR')).toBeLessThan(10)
  })
  it('explains a relationship by its causes', () => {
    const f = relationFactors(start, 'TUR', 'IRQ')
    expect(f[0].kind).toBe('rivalry')
    expect(f[0].text).toMatch(/water|Tigris/)
    expect(f[0].text).toMatch(/PKK/)
    expect(relationFactors(start, 'IND', 'PAK').some((x) => /Kashmir/.test(x.text))).toBe(true)
  })
  it('uses the seven categories from extreme hostility to strategic partners', () => {
    expect([-100, -75, -74, -40, -39, -10, -9, 9, 10, 39, 40, 74, 75, 100].map(relationLevel)).toEqual([
      'Extreme hostility', 'Extreme hostility', 'Hostile', 'Hostile', 'Tense', 'Tense', 'Neutral', 'Neutral', 'Friendly', 'Friendly', 'Strong relations', 'Strong relations', 'Strategic partners', 'Strategic partners'])
  })
})

describe('proposals that make sense', () => {
  it('rules out friendship across a land dispute and trade in the middle of a war', () => {
    const s = edit(start, (d) => { like(d, 'IND', 'PAK', 20) })
    // Land each claims (Kashmir) stands in the way even with warmer relations.
    expect(landDispute(s, 'IND', 'PAK').serious || diplomaticFit(s, 'IND', 'PAK', 'alliance').ok === false).toBe(true)
    expect(diplomaticFit(start, 'IND', 'PAK', 'friendship').ok).toBe(false)
    const w = edit(start, (d) => { applyDeclareWar(d, 'AZE', 'ARM', d.turn); like(d, 'ARM', 'FRA', 25) })
    const fit = diplomaticFit(w, 'ARM', 'FRA', 'trade')
    expect(fit.ok).toBe(false)
    expect(fit.why).toMatch(/war/)
    expect(diplomaticFit(w, 'ARM', 'AZE', 'trade').ok).toBe(false)
    expect(diplomaticFit(w, 'ARM', 'AZE', 'peace').ok).toBe(true)
  })
  it('lets old rivals cooperate against a common enemy', () => {
    const s = edit(start, (d) => {
      applyDeclareWar(d, 'RUS', 'TUR', d.turn)
      applyDeclareWar(d, 'RUS', 'GRC', d.turn)
      like(d, 'GRC', 'TUR', 12)
    })
    expect(commonEnemy(s, 'GRC', 'TUR')).toBe('RUS')
    const f = diplomaticFit(s, 'GRC', 'TUR', 'technology')
    expect(f.ok).toBe(true)
    expect(f.enemy).toBe('RUS')
    // Without the war, the same rivals do not.
    expect(diplomaticFit(edit(start, (d) => like(d, 'GRC', 'TUR', 12)), 'GRC', 'TUR', 'technology').ok).toBe(false)
  })
  it('a new government may reopen what the old one closed', () => {
    const s = edit(start, (d) => { like(d, 'FRA', 'BRA', -50) })
    expect(diplomaticFit(s, 'FRA', 'BRA', 'friendship').ok).toBe(false)
    const n = edit(s, (d) => newGovernment(d, 'BRA', d.turn))
    expect(diplomaticFit(n, 'FRA', 'BRA', 'friendship').ok).toBe(true)
    expect(opinionOf(n, 'BRA', 'FRA')).toBeGreaterThan(-50)
  })
  it('the country AI does not court a country it disputes land with, or trade while at war', () => {
    const w = edit(start, (d) => { applyDeclareWar(d, 'AZE', 'ARM', d.turn) })
    const index = buildWorldIndex(w, w.turn)
    for (const id of ['ARM', 'AZE', 'IND', 'PAK']) {
      for (const d of think(index, id)) {
        if (!d.targetId) continue
        if (d.move === 'improve_relations') expect(diplomaticFit(w, id, d.targetId, 'friendship').ok, `${id} -> ${d.targetId}`).toBe(true)
        if (d.move === 'sign_trade') expect(diplomaticFit(w, id, d.targetId, 'trade').ok, `${id} trade ${d.targetId}`).toBe(true)
        if (d.move === 'form_alliance') expect(diplomaticFit(w, id, d.targetId, 'alliance').ok).toBe(true)
      }
    }
  })
  it('over a year, no agreement is signed across a war or between countries at each other\'s throats', () => {
    const s = edit(start, (d) => {
      applyDeclareWar(d, 'AZE', 'ARM', d.turn)
      const rng = seeded(4)
      for (let m = 1; m <= 12; m++) { d.turn += 10; advanceStatecraft(d, d.turn, rng) }
    })
    const before = new Set(Object.keys(start.treaties))
    const signed = Object.values(s.treaties).filter((t) => !before.has(t.id) && t.memberIds.length === 2)
    for (const t of signed) {
      const [a, b] = t.memberIds
      expect(opinionOf(s, a, b), `${t.type} ${a}-${b}`).toBeGreaterThan(-40)
      if (t.type === 'trade_agreement') expect(['ARM', 'AZE'].includes(a) || ['ARM', 'AZE'].includes(b), `${a}-${b} traded during their war`).toBe(false)
    }
  })
})

describe('ending wars', () => {
  const war = (s: WorldState) => Object.values(s.wars).find((w) => w.active && w.attackerIds.includes('AZE'))!
  it('a side that is winning decisively does not seek a peace for nothing', () => {
    const s = edit(start, (d) => { applyDeclareWar(d, 'AZE', 'ARM', d.turn); d.turn += 60; war(d).warScore = 70 })
    const o = peaceOutlook(s, war(s), 'AZE')
    expect(o.want).toBeLessThan(0.3)
    if (o.seek) expect(o.reasons.join(' ')).toMatch(/accept terms that reflect its advantage/)
  })
  it('a side that is collapsing looks for a way out, and says why', () => {
    const s = edit(start, (d) => {
      applyDeclareWar(d, 'AZE', 'ARM', d.turn)
      d.turn += 300
      const w = war(d)
      w.warScore = 80
      if (w.front) w.front.weariness.ARM = 90
      d.sim!.nations.ARM.politics.approval = 20
      d.entities.ARM.economy.growthRatePct = -6
    })
    const o = peaceOutlook(s, war(s), 'ARM')
    expect(o.want).toBeGreaterThan(0.5)
    expect(o.reasons.join(' ')).toMatch(/badly|tired|support|shrinking/)
  })
  it('a winning enemy refuses the player\'s ceasefire and says what it wants', async () => {
    const s = edit(game('ARM'), (d) => { applyDeclareWar(d, 'AZE', 'ARM', d.turn); d.turn += 60; war(d).warScore = 60 })
    const p = await new FallbackParser().parse('make peace with Azerbaijan', { worldState: s, playerEntityId: 'ARM' } as never)
    const { validateAndApplyPlan } = await import('../validators/actionValidator')
    const r = validateAndApplyPlan(s, p.plan!, s.turn)
    expect(r.ok).toBe(false)
    expect(r.message).toMatch(/winning|pressure/)
  })
})

describe('the geopolitical briefing', () => {
  it('reports threats and recommendations, each with its reasons', () => {
    const s = edit(game('ARM'), (d) => { d.entities.AZE.military.mobilizationLevel = 70; recordRelationWatch(d, d.turn) })
    const b = geoBriefing(s)
    expect(b.threats.some((t) => t.ids.includes('AZE'))).toBe(true)
    for (const list of Object.values(b)) for (const x of list) {
      expect(x.why.length, x.title).toBeGreaterThan(0)
      for (const w of x.why) expect(w).not.toMatch(/undefined|NaN|null/)
    }
    expect(b.escalation.some((x) => x.ids.includes('AZE'))).toBe(true)
    expect(b.actions.length).toBeGreaterThan(0)
  })
  it('gives orders the game understands', async () => {
    const s = edit(game('ARM'), (d) => { d.entities.AZE.military.mobilizationLevel = 70 })
    const b = geoBriefing(s)
    const orders = Object.values(b).flat().map((x) => x.order).filter((x): x is string => !!x)
    expect(orders.length).toBeGreaterThan(0)
    for (const o of orders) {
      const p = await new FallbackParser().parse(o, { worldState: s, playerEntityId: 'ARM' } as never)
      expect(p.plan?.steps.length, o).toBeGreaterThan(0)
    }
  })
  it('notices a government turning against the player', () => {
    const s = edit(game('ARM'), (d) => {
      like(d, 'FRA', 'ARM', 40)
      recordRelationWatch(d, d.turn)
      for (let i = 1; i <= 3; i++) { d.turn += 10; like(d, 'FRA', 'ARM', 40 - i * 10); recordRelationWatch(d, d.turn) }
    })
    expect(opinionTrend(s, 'FRA', 3)).toBe(-30)
    expect(geoBriefing(s).turning.some((x) => x.ids[0] === 'FRA' && /hostile/.test(x.title))).toBe(true)
  })
})
