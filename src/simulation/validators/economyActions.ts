import type { BudgetLine, Company, StructuredAction, TaxType, WorldState } from '@/domain/schemas'
import { BUDGET_LINES, TAX_TYPES } from '@/domain/schemas'
import { budgetBalancePct } from '../modules/economy'
import { updateProgramsFor } from '../sim/budget'
import { SECTOR_INFO, bailOut, companiesOf, findCompany, findSector, setStateShare } from '../sim/companies'
import { BUDGET_LABEL, budgetLinePct, setBudgetLine } from '../sim/finance'
import { clamp, round } from '../sim/ids'
import { MAX_TAX_RATE, TAX_LABEL, setTaxType, taxPoints, taxRateOf } from '../sim/taxes'
import type { ValidationResult } from './actionValidator'
import { withSim } from './simActions'

/** Orders of public finance, society and companies (sim/finance.ts,
 *  sim/society.ts, sim/companies.ts). */
export function validateEconomyAction(state: WorldState, a: StructuredAction, turn: number): ValidationResult | null {
  switch (a.action) {
    case 'set_budget_line':
      return budgetLine(state, a.actor, a.note, a.percent)
    case 'set_tax_type':
      return taxType(state, a.actor, a.note, a.percent)
    case 'set_interest_rate':
      return interestRate(state, a.actor, a.percent)
    case 'set_bank_independence':
      return bankIndependence(state, a.actor, a.note)
    case 'set_immigration_policy':
      return immigration(state, a.actor, a.percent)
    case 'set_retirement_age':
      return retirement(state, a.actor, a.quantity)
    case 'nationalize_company':
    case 'privatize_company':
      return ownership(state, a.actor, a.note, a.action === 'nationalize_company', turn)
    case 'bail_out_company':
      return rescue(state, a.actor, a.note, turn)
    case 'subsidize_industry':
      return subsidy(state, a.actor, a.note, a.percent)
    default:
      return null
  }
}

const usd = (v: number) => (Math.abs(v) >= 1e12 ? `$${(v / 1e12).toFixed(2)} trillion` : Math.abs(v) >= 1e9 ? `$${(v / 1e9).toFixed(1)} billion` : `$${Math.round(v / 1e6)} million`)
const fail = (message: string): ValidationResult => ({ ok: false, message })
const signed = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)}`
const ensured = (state: WorldState) => (Object.values(state.sim?.nations ?? {})[0]?.finance?.taxMix ? state : withSim(state, () => {}))

const LINE_EFFECT: Record<BudgetLine, [string, string]> = {
  pensions: ['Pensioners are better off and inequality eases', 'Pensioners lose income and inequality rises'],
  healthcare: ['Access to care and life expectancy improve over the coming years', 'Access to care and life expectancy suffer over the coming years'],
  education: ['Schools improve slowly, and with them growth, years from now', 'Schools slowly get worse, and growth with them'],
  welfare: ['Poverty and inequality fall over the next few years', 'Poverty and inequality rise over the next few years'],
  infrastructure: ['Roads and railways are extended month by month', 'Road and rail networks slowly decay'],
  administration: ['Better policing and courts bring crime down', 'Weaker policing and courts let crime rise'],
  housing: ['More homes are built, easing prices over time', 'Fewer homes are built, and prices rise over time'],
  family: ['Births may rise a little over many years', 'Births may fall further over the years'],
  aid: ['The money goes to poorer countries on good terms with you, which will remember it', 'Poorer partners lose your support'],
}

function budgetLine(state0: WorldState, id: string, note: string | null, percent: number | null): ValidationResult {
  const state = ensured(state0)
  const line = BUDGET_LINES.find((l) => l === note)
  if (!line) return fail(`Which part of the budget? The lines are ${BUDGET_LINES.map((l) => BUDGET_LABEL[l].toLowerCase()).join(', ')}.`)
  const e = state.entities[id]
  const cur = budgetLinePct(e, state.sim!.nations[id], line)
  if (percent == null || !Number.isFinite(percent) || percent < 0) return fail(`To what level? ${BUDGET_LABEL[line]} spending is ${cur.toFixed(1)}% of GDP; for example "raise ${line} spending to ${(cur + 1).toFixed(1)}% of GDP".`)
  if (Math.abs(percent - cur) < 0.02) return fail(`${BUDGET_LABEL[line]} spending is already ${cur.toFixed(1)}% of GDP.`)
  let r = { before: cur, after: cur }
  const next = withSim(state, (d) => {
    const n = d.sim!.nations[id]
    r = setBudgetLine(n, d.entities[id], line, percent)
    updateProgramsFor(d, d.entities[id], n)
  })
  const up = r.after > r.before
  const cost = ((r.after - r.before) / 100) * e.economy.gdpUsd
  const capped = Math.abs(r.after - percent) > 0.05 ? ` (${percent}% was not possible in one step: commitments to people and staff limit how far a budget can move)` : ''
  return {
    ok: true,
    state: next,
    message: `${BUDGET_LABEL[line]} spending ${up ? 'rises' : 'falls'} from ${r.before.toFixed(1)}% to ${r.after.toFixed(1)}% of GDP${capped}, which ${up ? 'costs' : 'saves'} ${usd(Math.abs(cost))} a year. The budget balance goes from ${signed(budgetBalancePct(e))}% to ${signed(budgetBalancePct(next.entities[id]))}% of GDP. ${LINE_EFFECT[line][up ? 0 : 1]}.`,
  }
}

const TAX_EFFECT: Record<TaxType, [string, string]> = {
  income: ['Take-home pay falls; since higher earners pay most, inequality eases', 'People keep more of their pay, high earners above all, so inequality rises a little'],
  payroll: ['Hiring gets dearer, which slows growth a little', 'Hiring gets cheaper, which helps growth a little'],
  corporate: ['Company profits shrink and investment slows', 'Company profits and share prices rise and investment picks up'],
  consumption: ['Prices in the shops jump, and poorer families feel it most', 'Prices in the shops ease, which helps poorer families most'],
  property: ['Owners of homes and land pay; growth hardly suffers and inequality eases', 'Owners of homes and land gain, and inequality rises'],
}

function taxType(state0: WorldState, id: string, note: string | null, percent: number | null): ValidationResult {
  const state = ensured(state0)
  const t = TAX_TYPES.find((x) => x === note)
  if (!t) return fail(`Which tax? They are ${TAX_TYPES.map((x) => TAX_LABEL[x].toLowerCase()).join(', ')}.`)
  const e = state.entities[id]
  const n = state.sim!.nations[id]
  const cur = taxRateOf(e, n, t)
  const label = TAX_LABEL[t]
  if (percent == null || !Number.isFinite(percent) || percent < 0) return fail(`${label}: to what rate? The average rate is ${cur.toFixed(1)}%.`)
  if (percent > MAX_TAX_RATE[t]) return fail(`${label} at an average of ${percent}% could not be collected; the most that works is ${MAX_TAX_RATE[t]}% (now ${cur.toFixed(1)}%).`)
  if (Math.abs(percent - cur) < 0.05) return fail(`${label} is already at an average of ${cur.toFixed(1)}%.`)
  const before = taxPoints(e, n, t)
  const next = withSim(state, (d) => setTaxType(d.entities[id], d.sim!.nations[id], t, percent))
  const ne = next.entities[id]
  if (ne.economy.taxRatePct > 80) return fail(`That would take all taxes to ${ne.economy.taxRatePct.toFixed(0)}% of GDP; 80% is the most any government can collect.`)
  const change = taxPoints(ne, next.sim!.nations[id], t) - before
  const up = change > 0
  return {
    ok: true,
    state: next,
    message: `${label} ${up ? 'goes up' : 'comes down'} from an average rate of ${cur.toFixed(1)}% to ${percent.toFixed(1)}%, which ${up ? 'raises' : 'costs'} ${usd((Math.abs(change) / 100) * e.economy.gdpUsd)} a year. All taxes now come to ${ne.economy.taxRatePct.toFixed(1)}% of GDP. Most of that money ${up ? 'goes to' : 'is taken from'} public services, so the budget balance only moves from ${signed(budgetBalancePct(e))}% to ${signed(budgetBalancePct(ne))}% of GDP. ${TAX_EFFECT[t][up ? 0 : 1]}.`,
  }
}

function interestRate(state0: WorldState, id: string, percent: number | null): ValidationResult {
  const state = ensured(state0)
  const e = state.entities[id]
  const f = state.sim!.nations[id].finance!
  if (f.regime === 'shared') return fail(`${e.name} shares its currency, the ${f.currency}, with other countries, so its interest rate (${f.policyRatePct.toFixed(2)}%) is not ${e.name}'s to set.`)
  if (f.independence >= 0.5) return fail(`${e.name}'s central bank is independent and sets its own rate, now ${f.policyRatePct.toFixed(2)}% with inflation at ${e.economy.inflationPct.toFixed(1)}%. The government could "take control of the central bank", at a price in trust.`)
  if (percent == null || !Number.isFinite(percent) || percent < 0 || percent > 80) return fail(`Set it to what? The policy rate is ${f.policyRatePct.toFixed(2)}%; for example "set the interest rate to ${Math.max(0, f.policyRatePct - 1).toFixed(1)}%".`)
  if (Math.abs(percent - f.policyRatePct) < 0.05) return fail(`The interest rate is already ${f.policyRatePct.toFixed(2)}%.`)
  const up = percent > f.policyRatePct
  return {
    ok: true,
    state: withSim(state, (d) => {
      const n = d.sim!.nations[id]
      n.finance!.policyRatePct = round(percent)
      n.bonuses.rateOrdered = round(percent)
    }),
    message: `The central bank ${up ? 'raises' : 'cuts'} its interest rate from ${f.policyRatePct.toFixed(2)}% to ${percent.toFixed(2)}%, on the government's orders, and holds it there until told otherwise. Inflation is ${e.economy.inflationPct.toFixed(1)}%. ${up ? 'Growth and inflation will both slow, and the currency firms.' : 'Borrowing gets cheaper and growth picks up, but prices rise faster and the currency weakens.'}`,
  }
}

function bankIndependence(state0: WorldState, id: string, note: string | null): ValidationResult {
  const state = ensured(state0)
  const e = state.entities[id]
  const f = state.sim!.nations[id].finance!
  if (f.regime === 'shared') return fail(`${e.name} shares the ${f.currency} with other countries and has no monetary policy of its own to control.`)
  const free = /restore|grant|free|independen/.test(note ?? '')
  if (free && f.independence >= 0.7) return fail(`${e.name}'s central bank is already independent.`)
  if (!free && f.independence < 0.3) return fail(`${e.name}'s central bank already takes its orders from the government.`)
  return {
    ok: true,
    state: withSim(state, (d) => {
      const n = d.sim!.nations[id]
      n.finance!.independence = free ? 0.85 : 0.15
      n.bonuses.ratingOffset = round((n.bonuses.ratingOffset ?? 0) + (free ? 4 : -7))
      if (free) delete n.bonuses.rateOrdered
    }),
    message: free
      ? `The central bank of ${e.name} becomes independent and will set interest rates by inflation alone. Lenders approve: the credit rating should improve over the coming year.`
      : `The government of ${e.name} takes control of the central bank and can now set interest rates itself ("set the interest rate to ${Math.max(0, f.policyRatePct - 1).toFixed(1)}%"). Lenders are alarmed: expect a weaker credit rating, dearer borrowing and, over time, less faith in low inflation.`,
  }
}

function immigration(state0: WorldState, id: string, percent: number | null): ValidationResult {
  const state = ensured(state0)
  const e = state.entities[id]
  const s = state.sim!.nations[id].society!
  if (percent == null) return fail(`Immigration policy is ${s.immigrationPolicy}/100 (0 closed, 100 open). You can "open the borders to immigrants" or "restrict immigration".`)
  const next = Math.round(clamp(percent, 0, 100))
  if (next === s.immigrationPolicy) return fail(`Immigration policy is already ${next}/100.`)
  const more = next > s.immigrationPolicy
  return {
    ok: true,
    state: withSim(state, (d) => {
      d.sim!.nations[id].society!.immigrationPolicy = next
    }),
    message: `${e.name}'s immigration policy ${more ? 'opens' : 'tightens'} from ${s.immigrationPolicy} to ${next} out of 100. About ${Math.round(s.immigrants).toLocaleString()} people a year were arriving and ${Math.round(s.emigrants).toLocaleString()} leaving; arrivals will ${more ? 'rise, adding workers but also demand for homes' : 'fall, which means fewer workers and a faster-aging population'}.`,
  }
}

function retirement(state0: WorldState, id: string, age: number | null): ValidationResult {
  const state = ensured(state0)
  const s = state.sim!.nations[id].society!
  if (age == null || !Number.isFinite(age)) return fail(`The retirement age is ${s.retirementAge}. To what age should it change?`)
  const next = Math.round(age)
  if (next < 50 || next > 75) return fail(`A retirement age of ${next} is not realistic; choose between 50 and 75 (now ${s.retirementAge}).`)
  if (next === s.retirementAge) return fail(`The retirement age is already ${next}.`)
  const up = next > s.retirementAge
  return {
    ok: true,
    state: withSim(state, (d) => {
      const n = d.sim!.nations[id]
      // Recorded before the change, so participation is measured against it.
      n.bonuses.retire0 ??= s.retirementAge
      n.society!.retirementAge = next
    }),
    message: `The retirement age goes ${up ? 'up' : 'down'} from ${s.retirementAge} to ${next}. ${up ? 'More people stay at work and pension costs fall, but the reform is deeply unpopular.' : 'Voters are pleased, but the workforce shrinks and pension costs rise.'}`,
  }
}

function pickCompanies(state: WorldState, id: string, note: string | null): { list: Company[]; label: string } | null {
  const c = findCompany(state, note, id)
  if (c) return { list: [c], label: c.name }
  const sector = findSector(note)
  if (!sector) return null
  return { list: companiesOf(state, id).filter((x) => x.sector === sector), label: `the ${SECTOR_INFO[sector].label.toLowerCase()} industry` }
}

function ownership(state0: WorldState, id: string, note: string | null, take: boolean, turn: number): ValidationResult {
  const state = ensured(state0)
  const e = state.entities[id]
  const pick = pickCompanies(state, id, note)
  if (!pick) return fail(`I don't know a company called "${note ?? ''}". The Companies tab of the World window lists them all.`)
  const foreign = pick.list.find((c) => c.countryId !== id)
  if (foreign) return fail(`${foreign.name} is based in ${state.entities[foreign.countryId]?.name}; ${e.name} can only ${take ? 'nationalize' : 'sell'} companies at home.`)
  const list = pick.list.filter((c) => c.status === 'active' && (take ? c.stateShare < 1 : c.stateShare > 0))
  if (!list.length) return fail(take ? `${pick.list.length ? `${pick.label} is already in state hands` : `${e.name} has no large companies in ${pick.label}`}.` : `The state owns no part of ${pick.label}.`)
  if (take) {
    const cost = list.reduce((a, c) => a + (1 - c.stateShare) * c.marketCap * 1.15, 0)
    if (cost > e.economy.gdpUsd * 0.1) return fail(`Buying out the owners of ${pick.label} would cost ${usd(cost)}, over 10% of GDP. That is more than ${e.name} can finance at once; try one company.`)
  }
  let paid = 0
  const foreignOwned = list.some((c) => c.foreignShare > 0.3)
  const next = withSim(state, (d) => {
    for (const c of list) paid += setStateShare(d.entities[id], d.sim!.companies![c.id], take ? 1 : 0, turn)
    const n = d.sim!.nations[id]
    n.bonuses.ratingOffset = round((n.bonuses.ratingOffset ?? 0) + (take ? -1 : 0.5) * Math.min(3, list.length))
  })
  const borrowed = take && paid > e.economy.treasuryUsd ? ' The treasury does not hold that much, so part of it is borrowed.' : ''
  return {
    ok: true,
    state: next,
    message: take
      ? `${e.name} buys out the owners of ${list.map((c) => c.name).join(', ')} for ${usd(paid)}, 15% above the market price.${borrowed} Future dividends go to the treasury, but state companies tend to be run less efficiently${foreignOwned ? ', and foreign investors take note' : ''}.`
      : `${e.name} sells its shares in ${list.map((c) => c.name).join(', ')} for ${usd(-paid)}. The money goes to the treasury; the dividends it earned there stop, and private owners will push for efficiency.`,
  }
}

function rescue(state0: WorldState, id: string, note: string | null, turn: number): ValidationResult {
  const state = ensured(state0)
  const e = state.entities[id]
  const c = findCompany(state, note, id)
  if (!c) return fail(`I don't know a company called "${note ?? ''}". The Companies tab of the World window lists them all.`)
  if (c.countryId !== id) return fail(`${c.name} is based in ${state.entities[c.countryId]?.name}, whose government would have to rescue it.`)
  if (c.lossMonths === 0 && c.profit > 0) return fail(`${c.name} made ${usd(c.profit)} last year and needs no rescue.`)
  let cost = 0
  let share = 0
  const next = withSim(state, (d) => {
    const dc = d.sim!.companies![c.id]
    cost = bailOut(d.entities[id], dc, turn)
    share = dc.stateShare
  })
  if (cost > e.economy.gdpUsd * 0.05) return fail(`Rescuing ${c.name} would cost ${usd(cost)}, over 5% of GDP. ${e.name} cannot afford it.`)
  return { ok: true, state: next, message: `${e.name} puts ${usd(cost)} into ${c.name}, mostly to pay off its debts, and now owns ${Math.round(share * 100)}% of it. ${c.employees.toLocaleString()} jobs are safe for now.${cost > e.economy.treasuryUsd ? ' The treasury does not hold that much, so part of it is borrowed.' : ''}` }
}

function subsidy(state0: WorldState, id: string, note: string | null, percent: number | null): ValidationResult {
  const state = ensured(state0)
  const e = state.entities[id]
  const n = state.sim!.nations[id]
  const sector = findSector(note)
  if (!sector) return fail(`Subsidize which industry? Choose from ${Object.values(SECTOR_INFO).map((s) => s.label.toLowerCase()).join(', ')}.`)
  const label = SECTOR_INFO[sector].label.toLowerCase()
  const cur = n.subsidies?.[sector] ?? 0
  const next = round(clamp(percent ?? 0.2, 0, 3))
  if (Math.abs(next - cur) < 0.005) return fail(next === 0 ? `${e.name} does not subsidize ${label}.` : `Subsidies for ${label} are already ${cur}% of GDP.`)
  const out = withSim(state, (d) => {
    const dn = d.sim!.nations[id]
    dn.subsidies ??= {}
    if (next === 0) delete dn.subsidies[sector]
    else dn.subsidies[sector] = next
    updateProgramsFor(d, d.entities[id], dn)
  })
  const firms = companiesOf(state, id).filter((c) => c.sector === sector)
  return {
    ok: true,
    state: out,
    message: next === 0
      ? `${e.name} ends its subsidies for ${label}, saving ${usd((cur / 100) * e.economy.gdpUsd)} a year.`
      : `${e.name} will support ${label} with ${next}% of GDP (${usd((next / 100) * e.economy.gdpUsd)}) a year${firms.length ? `, to the benefit of ${firms.slice(0, 3).map((c) => c.name).join(', ')}` : ''}. ${SECTOR_INFO[sector].goods.length ? 'Output grows month by month, and trading partners who compete with it will resent it.' : 'Its companies become more competitive over time.'}`,
  }
}
