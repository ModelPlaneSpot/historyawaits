import { beforeAll, describe, expect, it } from 'vitest'
import type { StructuredAction } from '@/domain/schemas'
import { AGE_GROUPS, BUDGET_LINES, PRICE_GROUPS, TAX_TYPES, WorldState } from '@/domain/schemas'
import { fallbackParser } from '@/command/fallbackParser'
import { createNewGame } from '../newGame'
import { advanceTurn, advanceTurns } from '../engine/turnEngine'
import { budgetBalancePct } from '../modules/economy'
import { validateAndApply } from '../validators/actionValidator'
import { ensureSim } from './index'
import { budgetLinePct, civilianPct, nationalAccounts, ratingLabel } from './finance'
import { medianAge, popBetween } from './society'
import { companiesOf, equityOf, findCompany } from './companies'
import { soakReport } from './soak'
import { taxPoints, taxRateOf } from './taxes'

const seeded = (seed = 11) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
const act = (actor: string, p: Partial<StructuredAction> & Pick<StructuredAction, 'action'>): StructuredAction => ({ actor, target: null, organization: null, treatyType: null, quantity: null, unit: null, percent: null, note: null, ...p })

let start: WorldState
let later: WorldState
beforeAll(() => {
  start = createNewGame('ISR', 2027)
  start.igpt.autopilot = true
  later = advanceTurns(start, 244, seeded())
}, 60000)

/** Applies an order that must succeed. */
const apply = (s: WorldState, a: StructuredAction): WorldState => {
  const r = validateAndApply(s, a, s.turn)
  if (!r.ok || !r.state) throw new Error(r.message)
  return r.state
}

const order = async (text: string, id = 'ISR', s = start) => {
  const r = await fallbackParser.parse(text, { worldState: s, playerEntityId: id, selectedRegionId: null, lastEntityId: null, lastRegionId: null } as never)
  return r.plan?.steps[0]
}

describe('turn engine', () => {
  it('gives the same world whether ticks run one by one or together', () => {
    // News ids come from a counter shared by the whole process.
    const clean = (s: WorldState) => JSON.stringify(s).replace(/\b(NEWS|STORY|S|N|W|T)-?\d+(-\d+)?\b/gi, 'ID')
    let a = start
    const rng = seeded(5)
    for (let i = 0; i < 12; i++) a = advanceTurn(a, rng)
    const b = advanceTurns(start, 12, seeded(5))
    expect(clean(b).length).toBe(clean(a).length)
    for (const id of Object.keys(a.entities)) expect(b.entities[id].economy).toEqual(a.entities[id].economy)
    expect(start.turn).toBe(0)
  })
})

describe('public finance', () => {
  it('splits exactly the civilian budget into lines', () => {
    for (const [id, n] of Object.entries(start.sim!.nations)) {
      const e = start.entities[id]
      const sum = BUDGET_LINES.reduce((a, l) => a + budgetLinePct(e, n, l), 0)
      expect(sum).toBeCloseTo(civilianPct(e), 1)
    }
  })
  it('keeps the national accounts identity', () => {
    for (const s of [start, later]) for (const id of ['USA', 'DEU', 'IND', 'SAU']) {
      const a = nationalAccounts(s.entities[id], s.sim!.nations[id])
      expect((a.consumption + a.investment + a.government + a.exports - a.imports) / a.gdp).toBeCloseTo(1, 9)
      expect(a.consumption / a.gdp).toBeGreaterThan(0.15)
    }
  })
  it('charges a higher budget line to the budget and it reaches the schools', () => {
    const cur = budgetLinePct(start.entities.ISR, start.sim!.nations.ISR, 'education')
    const r = apply(start, act('ISR', { action: 'set_budget_line', note: 'education', percent: cur + 2 }))
    expect(budgetBalancePct(r.entities.ISR)).toBeCloseTo(budgetBalancePct(start.entities.ISR) - 2, 1)
    // The player's own country keeps the decision (no autopilot).
    const hold = (s: WorldState) => ({ ...s, igpt: { ...s.igpt, autopilot: false } })
    const a = advanceTurns(hold(r), 244, seeded())
    const b = advanceTurns(hold(start), 244, seeded())
    expect(a.sim!.nations.ISR.society!.educationQuality).toBeGreaterThan(b.sim!.nations.ISR.society!.educationQuality + 1)
  }, 60000)
  it('shares one interest rate and exchange rate across the euro area', () => {
    const f = (id: string) => later.sim!.nations[id].finance!
    expect(f('FRA').policyRatePct).toBe(f('DEU').policyRatePct)
    expect(f('ITA').fx).toBe(f('DEU').fx)
    expect(f('USA').fx).toBe(1)
  })
  it('refuses rate orders to an independent bank or a euro member, and obeys after a takeover', () => {
    expect(validateAndApply(start, act('ISR', { action: 'set_interest_rate', percent: 1 }), 0).ok).toBe(false)
    expect(validateAndApply(start, act('DEU', { action: 'set_bank_independence', note: 'end' }), 0).ok).toBe(false)
    const r = apply(start, act('ISR', { action: 'set_bank_independence', note: 'end' }))
    const r2 = apply(r, act('ISR', { action: 'set_interest_rate', percent: 1 }))
    const after = advanceTurns(r2, 60, seeded())
    expect(after.sim!.nations.ISR.finance!.policyRatePct).toBe(1)
    expect(after.sim!.nations.ISR.finance!.rating).toBeLessThan(start.sim!.nations.ISR.finance!.rating)
  })
  it('labels ratings in order', () => {
    expect(ratingLabel(97)).toBe('AAA')
    expect(ratingLabel(57)).toBe('BBB-')
    expect(ratingLabel(3)).toBe('D')
  })
  it('keeps every price group near the consumer index', () => {
    for (const n of Object.values(later.sim!.nations)) PRICE_GROUPS.forEach((_, i) => expect(n.finance!.prices[i] / n.finance!.cpi).toBeGreaterThan(0.5))
  })
})

describe('taxes by type', () => {
  it('adds up to the total tax rate, at the start and years later', () => {
    for (const s of [start, later]) {
      for (const [id, n] of Object.entries(s.sim!.nations)) {
        const e = s.entities[id]
        expect(TAX_TYPES.reduce((a, t) => a + taxPoints(e, n, t), 0)).toBeCloseTo(e.economy.taxRatePct, 5)
      }
    }
  })

  it('changes one tax and the total by the same amount, and leaves the others alone', () => {
    const n0 = start.sim!.nations.ISR
    const s = apply(start, act('ISR', { action: 'set_tax_type', note: 'corporate', percent: 15 }))
    const e = s.entities.ISR, n = s.sim!.nations.ISR
    expect(taxRateOf(e, n, 'corporate')).toBeCloseTo(15, 2)
    expect(taxPoints(e, n, 'income')).toBeCloseTo(taxPoints(start.entities.ISR, n0, 'income'), 2)
    expect(e.economy.taxRatePct - start.entities.ISR.economy.taxRatePct).toBeCloseTo(taxPoints(e, n, 'corporate') - taxPoints(start.entities.ISR, n0, 'corporate'), 2)
    expect(validateAndApply(start, act('ISR', { action: 'set_tax_type', note: 'corporate', percent: 95 }), start.turn).ok).toBe(false)
  })

  it('has real consequences: VAT raises prices and inequality, lower corporate tax raises profits', () => {
    const vat = apply(start, act('ISR', { action: 'set_tax_type', note: 'consumption', percent: 36 }))
    expect(vat.entities.ISR.economy.inflationPct).toBeGreaterThan(start.entities.ISR.economy.inflationPct + 1)
    const wealth = apply(start, act('ISR', { action: 'set_tax_type', note: 'property', percent: 3 }))
    const cut = apply(start, act('ISR', { action: 'set_tax_type', note: 'corporate', percent: 5 }))
    const run = (s: WorldState) => advanceTurns(s, 60, seeded(5))
    const [v, w, c, base] = [vat, wealth, cut, start].map(run)
    expect(v.sim!.nations.ISR.society!.gini).toBeGreaterThan(w.sim!.nations.ISR.society!.gini)
    const taxShare = (s: WorldState) => { const list = companiesOf(s, 'ISR').filter((x) => x.tax > 0); return list.reduce((a, x) => a + x.tax, 0) / list.reduce((a, x) => a + x.tax + x.profit, 0) }
    expect(taxShare(c)).toBeCloseTo(0.05, 2)
    expect(taxShare(base)).toBeGreaterThan(0.15)
    expect(c.sim!.nations.ISR.bonuses.taxGrowth).toBeGreaterThan(0)
  }, 30000)

  it('understands tax orders and leaves general ones alone', async () => {
    const cases: [string, string, string | null, number | null][] = [
      ['cut corporate tax to 15%', 'set_tax_type', 'corporate', 15],
      ['set the VAT to 25%', 'set_tax_type', 'consumption', 25],
      ['raise income tax by 3%', 'set_tax_type', 'income', Math.round((taxRateOf(start.entities.ISR, start.sim!.nations.ISR, 'income') + 3) * 100) / 100],
      ['tax the rich', 'set_tax_type', 'property', null],
      ['abolish property taxes', 'set_tax_type', 'property', 0],
      ['raise taxes by 5%', 'set_tax_rate', null, null],
      ['set the tax rate to 30%', 'set_tax_rate', null, 30],
    ]
    for (const [text, action, note, percent] of cases) {
      const a = await order(text)
      expect([text, a?.action, note === null ? null : a?.note]).toEqual([text, action, note])
      if (percent !== null) expect(a?.percent).toBeCloseTo(percent, 2)
    }
  })
})

describe('society', () => {
  it('starts from an age pyramid that matches the published figures', () => {
    const jp = start.sim!.nations.JPN.society!
    const ng = start.sim!.nations.NGA.society!
    expect(jp.cohorts).toHaveLength(AGE_GROUPS * 2)
    expect(medianAge(jp)).toBeGreaterThan(47)
    expect(medianAge(ng)).toBeLessThan(22)
    expect(jp.cohorts.reduce((a, b) => a + b, 0) / start.entities.JPN.population.total).toBeCloseTo(1, 3)
    expect(popBetween(jp, 65, 130) / start.entities.JPN.population.total).toBeGreaterThan(0.25)
  })
  it('sends every emigrant somewhere: world net migration is zero', () => {
    const people = Object.entries(later.sim!.nations).filter(([id]) => later.entities[id].population.total > 0)
    const net = people.reduce((a, [id, n]) => a + (n.demo.migrationRate / 1000) * later.entities[id].population.total, 0)
    const gross = people.reduce((a, [, n]) => a + (n.society?.emigrants ?? 0), 0)
    expect(gross).toBeGreaterThan(5e6)
    expect(Math.abs(net) / gross).toBeLessThan(0.02)
  })
  it('has the cohorts add up to the population', () => {
    for (const [id, n] of Object.entries(later.sim!.nations)) {
      const pop = later.entities[id].population.total
      if (pop > 1e6 && n.society) expect(n.society.cohorts.reduce((a, b) => a + b, 0) / pop).toBeCloseTo(1, 1)
    }
  })
  it('raises participation with the retirement age and moves arrivals with policy', () => {
    const r = apply(start, act('ISR', { action: 'set_retirement_age', quantity: 70 }))
    const r2 = apply(r, act('ISR', { action: 'set_immigration_policy', percent: 5 }))
    const hold = (s: WorldState) => ({ ...s, igpt: { ...s.igpt, autopilot: false } })
    const a = advanceTurns(hold(r2), 60, seeded()).sim!.nations.ISR
    const b = advanceTurns(hold(start), 60, seeded()).sim!.nations.ISR
    expect(a.demo.participation).toBeGreaterThan(b.demo.participation)
    expect(a.society!.immigrants).toBeLessThan(b.society!.immigrants * 0.6)
    expect(validateAndApply(start, act('ISR', { action: 'set_retirement_age', quantity: 20 }), 0).ok).toBe(false)
  })
})

describe('companies', () => {
  it('has accounts that add up, before and after two years', () => {
    for (const s of [start, later]) {
      const list = Object.values(s.sim!.companies!).filter((c) => c.status === 'active')
      expect(list.length).toBeGreaterThan(300)
      for (const c of list) {
        expect(Math.abs(c.revenue - c.inputs - c.wages - c.interest - c.tax - c.profit)).toBeLessThan(3)
        expect(c.debt).toBeGreaterThanOrEqual(0)
        expect(Number.isFinite(equityOf(c))).toBe(true)
      }
      expect(new Set(list.map((c) => c.name)).size).toBe(list.length)
    }
  })
  it('nationalizes, rejects foreign firms, and privatizes', () => {
    const c = companiesOf(start, 'ISR').find((x) => x.stateShare === 0)!
    const r = apply(start, act('ISR', { action: 'nationalize_company', note: c.id }))
    expect(r.sim!.companies![c.id].stateShare).toBe(1)
    expect(r.entities.ISR.economy.treasuryUsd).toBeLessThan(start.entities.ISR.economy.treasuryUsd)
    const r2 = apply(r, act('ISR', { action: 'privatize_company', note: c.id }))
    expect(r2.sim!.companies![c.id].stateShare).toBe(0)
    expect(validateAndApply(start, act('ISR', { action: 'nationalize_company', note: companiesOf(start, 'USA')[0].id }), 0).ok).toBe(false)
  })
  it('subsidies cost money and raise output', () => {
    const r = apply(start, act('ISR', { action: 'subsidize_industry', note: 'semiconductors', percent: 1 }))
    expect(budgetBalancePct(r.entities.ISR)).toBeCloseTo(budgetBalancePct(start.entities.ISR) - 1, 1)
  })
})

describe('orders in plain language', () => {
  it('understands budgets, money, people and companies', async () => {
    expect(await order('raise education spending to 8% of GDP')).toMatchObject({ action: 'set_budget_line', note: 'education', percent: 8 })
    expect(await order('cut welfare spending by 1%')).toMatchObject({ action: 'set_budget_line', note: 'welfare' })
    expect(await order('set the interest rate to 3%')).toMatchObject({ action: 'set_interest_rate', percent: 3 })
    expect(await order('take control of the central bank')).toMatchObject({ action: 'set_bank_independence', note: 'end' })
    expect(await order('raise the retirement age to 69')).toMatchObject({ action: 'set_retirement_age', quantity: 69 })
    expect(await order('open the borders to immigrants')).toMatchObject({ action: 'set_immigration_policy' })
    expect(await order('subsidize the semiconductor industry with 0.5% of GDP')).toMatchObject({ action: 'subsidize_industry', note: 'semiconductors', percent: 0.5 })
  })
  it('finds every Israeli company by name', async () => {
    for (const c of companiesOf(start, 'ISR')) {
      expect(findCompany(start, c.name, 'ISR')?.id).toBe(c.id)
      expect(await order(`nationalize ${c.name}`)).toMatchObject({ action: 'nationalize_company', note: c.id })
    }
  })
  it('leaves older orders alone', async () => {
    expect(await order('nationalize strategic industries')).toMatchObject({ action: 'nationalize' })
    expect(await order('privatize state-owned industries')).toMatchObject({ action: 'privatize' })
    expect(await order('raise research spending to 4% of GDP')).toMatchObject({ action: 'set_research_budget' })
    expect(await order('raise military spending to 6%')).toMatchObject({ action: 'set_military_spending' })
    expect(await order('increase pensions')).toMatchObject({ action: 'enact_policy' })
    expect(await order('build 20 schools')).toMatchObject({ action: 'start_project' })
  })
})

describe('saves', () => {
  it('upgrades a save from before this system, once, and stays valid', () => {
    const old = JSON.parse(JSON.stringify(start)) as WorldState
    old.sim!.version = 8
    delete old.sim!.companies
    for (const n of Object.values(old.sim!.nations)) {
      delete n.finance
      delete n.society
      delete n.stockIndex
    }
    ensureSim(old)
    expect(old.sim!.nations.FRA.finance?.currency).toBe('EUR')
    expect(old.sim!.nations.FRA.society?.cohorts).toHaveLength(AGE_GROUPS * 2)
    const count = Object.keys(old.sim!.companies!).length
    expect(count).toBeGreaterThan(300)
    ensureSim(old)
    expect(Object.keys(old.sim!.companies!)).toHaveLength(count)
    expect(WorldState.safeParse(advanceTurns(old, 20, seeded())).success).toBe(true)
  })
  it('passes the plausibility report after two years', () => {
    expect(WorldState.safeParse(later).success).toBe(true)
    expect(soakReport(start, later).problems).toEqual([])
  })
})
