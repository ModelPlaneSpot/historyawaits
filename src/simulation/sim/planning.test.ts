import { describe, expect, it } from 'vitest'
import { executePlayerOrder } from '../playerOrders'
import { advanceTurns } from '../engine/turnEngine'
import { projectRun, bandOf, effectOf } from '../projection'
import { exportText } from '@/state/exportData'
import { wants } from '@/state/preferences'
import { cabinetAdvice } from './cabinet'
import { buildDocumentary } from './documentary'
import { activePlan } from './plans'
import { startEpidemic } from './epidemics'
import { direct, edit, game, me, nat, parse, say, seeded } from './testkit'

const start = game('ESP')

describe('national plans', () => {
  it('runs a plan, pays for it, changes its figure and judges it at the end', async () => {
    const r = (await say('launch a two-year national plan for schools with 1% of gdp', start)).r
    expect(activePlan(nat(r.state))).toMatchObject({ focus: 'schools', spendPct: 1 })
    const [a, b] = [r.state, start].map((x) => advanceTurns(x, 122, seeded()))
    expect(nat(a).society!.educationQuality).toBeGreaterThan(nat(b).society!.educationQuality + 0.8)
    expect(nat(a).bonuses.planCost).toBe(1)
    const end = advanceTurns(edit(a, (d) => { activePlan(nat(d))!.endTurn = d.turn + 5 }), 12, seeded())
    expect(nat(end).plans!.at(-1)!.status).not.toBe('active')
    expect(nat(end).plans!.at(-1)!.final).toBeGreaterThan(0)
    expect(nat(end).bonuses.planCost).toBe(0)
  })
  it('allows one plan at a time and frees the money when cancelled', async () => {
    const r = (await say('launch a five-year national plan for clean energy', start)).r.state
    expect(nat(r).climate!.spend[2]).toBeCloseTo(nat(start).climate!.spend[2] + 0.5)
    expect((await say('start a national plan for jobs', r)).r.ok).toBe(false)
    const c = (await say('cancel the national plan', r)).r.state
    expect(nat(c).climate!.spend[2]).toBeCloseTo(nat(start).climate!.spend[2])
  })
})

describe('the cabinet meeting', () => {
  it('only offers orders that the game understands and can carry out', async () => {
    const bad = edit(direct(start), (d) => {
      const n = nat(d)
      const e = me(d)
      e.economy.inflationPct = 14; e.economy.unemploymentRatePct = 16; e.economy.debtToGdpPct = 130; e.economy.taxRatePct -= 6
      n.finance!.realGrowthPct = -2; n.finance!.rating = 15; n.finance!.regime = 'free' as never
      n.society!.healthAccess = 40; n.society!.educationQuality = 35
      Object.assign(n.climate!, { waterStress: 95, pm25: 60, exposure: 1.5, adaptation: 10 })
      d.sim!.movements!.find((m) => m.name === 'Catalonia')!.demandTurn = 0
      n.labor!.strike = { sector: 'general', startTurn: 0, endTurn: 30, demandPct: 5, workers: 1e6 }
      startEpidemic(d, 'ESP', 0, { name: 'influenza', r0: 2, ifr: 0.005 })
    })
    const advice = cabinetAdvice(bad, 'ESP')
    expect(advice.length).toBeGreaterThan(9)
    expect(advice[0].urgency).toBeGreaterThanOrEqual(advice.at(-1)!.urgency)
    const failed: string[] = []
    for (const o of advice.flatMap((a) => a.options)) {
      const step = await parse(o.order, bad)
      const r = step ? executePlayerOrder(bad, { steps: [step] }) : null
      if (!r?.ok) failed.push(`${o.order}: ${r?.message ?? 'not understood'}`)
    }
    expect(failed).toEqual([])
  }, 60000)
})

describe('looking ahead', () => {
  it('repeats the same future for the same chances and shows what an order changes', async () => {
    const step = await parse('raise VAT by 3 percent', start)
    const run = (seed: number) => projectRun({ state: start, plan: { steps: [step!] }, years: 0.5, seed })
    const a = run(5)
    expect(a.base).toEqual(run(5).base)
    expect(a.changed).toHaveLength(a.base.length)
    expect(effectOf([a], 'balance')!.mid).toBeGreaterThan(0.3)
    expect(bandOf([a], 'base', 'gdp')[0]).toMatchObject({ turn: 0, mid: me(start).economy.gdpUsd })
    expect(start.turn).toBe(0)
  }, 60000)
  it('says why an order cannot be tried', () => {
    const r = projectRun({ state: start, plan: { steps: [{ action: 'civic_order', actor: 'ESP', note: 'imf_leave' } as never] }, years: 0.1, seed: 1 })
    expect(r.refused).toBeTruthy()
  })
})

describe('the record', () => {
  const later = advanceTurns(start, 245, seeded())
  it('tells the campaign in chapters made of recorded events', () => {
    const c = buildDocumentary(later, 'ESP')
    expect(c.length).toBeGreaterThan(1)
    const ids = new Set(later.sim!.history.map((h) => h.id))
    for (const x of c) for (const h of x.events) expect(ids.has(h.id)).toBe(true)
    expect(c[0].figures.find((f) => f.field === 'gdp')!.from).toBeGreaterThan(1e12)
  })
  it('exports every country and safe cells', () => {
    const rows = exportText(later, 'countries').split('\r\n')
    expect(rows.length).toBeGreaterThan(190)
    expect(rows.join()).not.toMatch(/NaN|undefined|Infinity/)
    const odd = edit(later, (d) => { d.sim!.history = [{ ...d.sim!.history[0], title: '=1+1, "x"' }] })
    expect(exportText(odd, 'history')).toContain('"\'=1+1, ""x"""')
  })
  it('reports only the news the player asked for', () => {
    const n = { importance: 'medium', category: 'economy', entityIds: ['FRA'] } as const
    const p = { minImportance: 'minor', muted: [], scope: 'world' } as const
    const w = (x: object, y: object = {}) => wants({ ...p, muted: [], ...x } as never, { ...n, ...y } as never, 'ESP')
    expect(w({})).toBe(true)
    expect([w({ minImportance: 'major' }), w({ muted: ['economy'] }), w({ scope: 'own' })]).toEqual([false, false, false])
    expect(w({ muted: ['economy'], minImportance: 'critical' }, { importance: 'critical', entityIds: ['ESP'] })).toBe(true)
  })
})
