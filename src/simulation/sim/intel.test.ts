import { describe, expect, it } from 'vitest'
import { produce } from 'immer'
import type { WorldState } from '@/domain/schemas'
import { createNewGame } from '../newGame'
import { validateAndApply } from '../validators/actionValidator'
import { fallbackParser } from '@/command/fallbackParser'
import { advanceIntel, estimate, opProblem, startOp } from './intel'
import { advanceCrises, applyCrisisResponse, crisisOptions, startCrisis } from './crises'

let base: WorldState | null = null
const fresh = () => (base ??= createNewGame('GBR'))
const act = (s: WorldState, actor: string, action: string, fields: Record<string, unknown> = {}) =>
  validateAndApply(s, { actor, action, target: null, organization: null, treatyType: null, quantity: null, unit: null, percent: null, note: null, ...fields } as never, s.turn)
const parse = async (s: WorldState, text: string) => {
  const r = await fallbackParser.parse(text, { worldState: s, playerEntityId: s.playerEntityId, selectedRegionId: null, lastEntityId: null, lastRegionId: null })
  return 'plan' in r && r.plan ? r.plan.steps[0] : null
}
const low = () => 0.01
let seed = 5
const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)

describe('intelligence', () => {
  it('agencies build coverage of the countries they watch', () => {
    const s = fresh()
    expect(s.sim!.nations.GBR.intel.agency).toMatch(/MI6/)
    const after = produce(s, (d) => {
      for (let k = 1; k <= 3; k++) advanceIntel(d, d.turn + k * 10, rng)
    })
    const cov = after.sim!.nations.GBR.intel.coverage
    expect(cov.RUS).toBeGreaterThan(0)
    expect(Object.keys(cov).length).toBeLessThanOrEqual(12)
    expect(after.sim!.nations.GBR.intel.reports.length).toBeGreaterThan(0)
  })

  it('estimates are exact for oneself and fuzzy without coverage', () => {
    const s = fresh()
    expect(estimate(s, 'GBR', 'GBR', 'x', 100).value).toBe(100)
    const blind = produce(s, (d) => { d.sim!.nations.GBR.intel.coverage = {} })
    const e = estimate(blind, 'GBR', 'BRA', 'treasury', 1000)
    expect(e.confidence).toBe('speculation')
    expect(e.high - e.low).toBeGreaterThan(500)
    const full = produce(s, (d) => { d.sim!.nations.GBR.intel.coverage = { BRA: 95 } })
    const f = estimate(full, 'GBR', 'BRA', 'treasury', 1000)
    expect(f.confidence).toBe('confirmed')
    expect(Math.abs(f.value - 1000)).toBeLessThan(60)
  })

  it('an operation order starts a costed covert operation that completes and reports', () => {
    const s = fresh()
    const r = act(s, 'GBR', 'intel_operation', { note: 'gather', target: 'RUS' })
    expect(r.ok).toBe(true)
    if (!r.ok || !r.state) return
    const ops = r.state.sim!.nations.GBR.intel.ops
    expect(ops).toHaveLength(1)
    expect(r.state.entities.GBR.economy.treasuryUsd).toBeLessThan(s.entities.GBR.economy.treasuryUsd)
    expect(r.state.news.length).toBe(s.news.length) // nothing announced
    const done = produce(r.state, (d) => advanceIntel(d, ops[0].completeTurn, low))
    expect(done.sim!.nations.GBR.intel.ops).toHaveLength(0)
    expect(done.sim!.nations.GBR.intel.reports.some((x) => x.topic === 'espionage' && /Intelligence gathering against Russia/.test(x.text))).toBe(true)
    expect(act(s, 'GBR', 'intel_operation', { note: 'sabotage', target: 'GBR' }).ok).toBe(false)
    const none = produce(s, (d) => { d.sim!.nations.GBR.intel.agency = null })
    expect(opProblem(none, 'GBR', 'gather', 'RUS')).toMatch(/no intelligence agency/)
  })

  it('a caught hostile operation is an incident and starts a crisis', () => {
    const s = produce(fresh(), (d) => {
      const op = startOp(d, 'RUS', 'cyber_attack', 'GBR', d.turn)
      advanceIntel(d, op.completeTurn, low)
    })
    expect(s.news.some((n) => /Kingdom Accuses Russia of Cyber Attack/.test(n.headline))).toBe(true)
    expect(Object.values(s.sim!.crises).some((c) => c.kind === 'cyber_incident' && c.partyIds.includes('RUS') && c.status === 'active')).toBe(true)
  })

  it('a counter-intelligence sweep exposes foreign operations', () => {
    const s = produce(fresh(), (d) => {
      startOp(d, 'CHN', 'gather', 'GBR', d.turn)
      const sweep = startOp(d, 'GBR', 'counterintel', null, d.turn)
      d.sim!.nations.CHN.intel.ops[0].completeTurn = d.turn + 100
      advanceIntel(d, sweep.completeTurn, low)
    })
    expect(s.news.some((n) => /Kingdom Exposes Foreign Spy Network/.test(n.headline))).toBe(true)
    expect(s.sim!.nations.CHN.intel.ops.filter((o) => o.targetId === 'GBR')).toHaveLength(0)
  })
})

describe('crises', () => {
  it('responses move escalation and are used once', () => {
    let id = ''
    const s = produce(fresh(), (d) => {
      const c = startCrisis(d, 'border_dispute', ['IND', 'PAK'], d.turn, 'Clashes on the border.', ['Hostile neighbours'], 40)!
      id = c.id
      const before = c.escalation
      expect(crisisOptions(d, c, 'GBR').map((o) => o.id)).toContain('mediate')
      applyCrisisResponse(d, c, 'GBR', 'mediate', d.turn, rng)
      expect(c.escalation).toBe(before - 12)
    })
    const c = s.sim!.crises[id]
    expect(c.playerResponses).toEqual(['mediate'])
    expect(crisisOptions(s, c, 'GBR').map((o) => o.id)).not.toContain('mediate')
    expect(c.stances.GBR).toBe('mediates')
  })

  it('a territorial crisis at the breaking point becomes a war for an aggressive AI party', () => {
    let id = ''
    const s = produce(fresh(), (d) => {
      id = startCrisis(d, 'territorial_dispute', ['RUS', 'GEO'], d.turn, 'Claim revived.', [], 95)!.id
      advanceCrises(d, d.turn + 10, () => 0.9)
    })
    const c = s.sim!.crises[id]
    expect(['war', 'active']).toContain(c.status)
    if (c.status === 'war') expect(Object.values(s.wars).some((w) => w.active && w.attackerIds.includes('RUS') && w.defenderIds.includes('GEO'))).toBe(true)
  })

  it('an economic crisis drags on growth while it lasts', () => {
    const s = produce(fresh(), (d) => {
      startCrisis(d, 'financial_crisis', ['ITA'], d.turn, 'Bond sell-off.', [], 60)
      advanceCrises(d, d.turn + 10, () => 0.5)
    })
    expect(s.sim!.nations.ITA.bonuses.crisisGrowth).toBeLessThan(0)
    expect(s.sim!.nations.ITA.bonuses.crisisInflation).toBeGreaterThan(0)
  })

  it('the crisis order applies a named response', () => {
    const s = produce(fresh(), (d) => { startCrisis(d, 'border_dispute', ['IND', 'PAK'], d.turn, 'Clashes.', [], 40) })
    const r = act(s, 'GBR', 'crisis_response', { note: 'India|mediate' })
    expect(r.ok).toBe(true)
    if (!r.ok || !r.state) return
    expect(Object.values(r.state.sim!.crises)[0].escalation).toBeLessThan(40)
    expect(r.state.news.at(-1)?.headline).toMatch(/United Kingdom Offers to Mediate/)
  })

  it('parses intelligence and crisis orders', async () => {
    const s = fresh()
    expect(await parse(s, 'spy on Iran')).toMatchObject({ action: 'intel_operation', target: 'IRN', note: 'gather' })
    expect(await parse(s, 'launch a cyber attack on Russia')).toMatchObject({ action: 'intel_operation', target: 'RUS', note: 'cyber_attack' })
    expect(await parse(s, 'hunt for foreign spies')).toMatchObject({ action: 'intel_operation', note: 'counterintel' })
    expect(await parse(s, 'raise the intelligence budget to 0.1% of GDP')).toMatchObject({ action: 'set_intel_budget', percent: 0.1 })
    expect(await parse(s, 'mediate between India and Pakistan')).toMatchObject({ action: 'crisis_response', note: 'India and Pakistan|mediate' })
    expect(await parse(s, 'seek an IMF bailout')).toMatchObject({ action: 'civic_order', note: 'imf_ask' })
    // During a financial crisis it is the answer to that crisis.
    const debt = produce(s, (d) => { startCrisis(d, 'financial_crisis', [d.playerEntityId], d.turn, 'Debt.', [], 40) })
    expect(await parse(debt, 'seek an IMF bailout')).toMatchObject({ action: 'crisis_response', note: '|seek_bailout' })
    expect(await parse(s, 'attack Russia')).toMatchObject({ action: 'declare_war', target: 'RUS' })
  })
})
