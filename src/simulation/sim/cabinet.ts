import type { Portfolio, WorldState } from '@/domain/schemas'
import { budgetBalancePct } from '../modules/economy'
import { electricityDemandTwh, powerSupplyTwh, transportIndex } from './infra'
import { countVotes, hasParliament, pendingBill } from './laws'
import { activeEpidemic } from './epidemics'
import { loanRefusal, rescueRefusal } from './lending'
import { askText } from './lobbying'
import { activePlan } from './plans'
import { movementsIn } from './regions'
import { clamp } from './ids'

/**
 * The cabinet meeting: each minister reads the figures of their field and
 * speaks up when something is wrong, with the order they would give. All of
 * it is worked out from the live simulation; no one says anything the
 * numbers do not support.
 */
export interface Advice {
  portfolio: Portfolio
  minister: string | null
  /** 0-100; the meeting's agenda is in this order. */
  urgency: number
  title: string
  facts: string
  /** Orders the player can give, in plain language. */
  options: { label: string; order: string; effect: string }[]
}

export function cabinetAdvice(state: WorldState, id: string): Advice[] {
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  if (!e || !n) return []
  const out: Advice[] = []
  const add = (portfolio: Portfolio, urgency: number, title: string, facts: string, ...options: Advice['options']) => {
    const p = n.cabinet[portfolio]
    out.push({ portfolio, minister: p ? (state.sim!.people[p]?.name ?? null) : null, urgency: Math.round(clamp(urgency, 0, 100)), title, facts, options })
  }
  const opt = (label: string, order: string, effect: string) => ({ label, order, effect })
  const f = n.finance
  const s = n.society
  const l = n.labor
  const c = n.climate
  const gdp = e.economy.gdpUsd
  const balance = budgetBalancePct(e)

  if (f) {
    const refused = rescueRefusal(state, e, n, state.turn)
    if (!refused) add('finance', 88, 'We are running out of money', `Our credit score is ${Math.round(f.rating)} out of 100 and bonds yield ${f.bondYieldPct.toFixed(1)}%.`, opt('Ask the IMF for a loan', 'ask the IMF for a rescue loan', 'Money at once, budget cuts for three years'))
    if (balance < -5 || (balance < -3 && e.economy.debtToGdpPct > 80)) add('finance', 45 - balance * 4, 'The deficit is too large', `We spend ${Math.abs(balance).toFixed(1)}% of GDP a year more than we raise, and owe ${Math.round(e.economy.debtToGdpPct)}% of GDP.`, opt('Raise VAT by 2 points', 'raise VAT by 2 percent', 'More income, higher prices once'), opt('Cut administration', 'cut police spending by 0.5% of GDP', 'Saves money, more crime'))
    else if (balance > 1.5 && e.economy.treasuryUsd > gdp * 0.05) add('finance', 24, 'We can afford to save', `The budget has a surplus of ${balance.toFixed(1)}% of GDP.`, opt('Save in a wealth fund', `put $${Math.max(1, Math.round((gdp * 0.005) / 1e9))} billion into the national wealth fund`, 'Income for later years'))
    if (e.economy.inflationPct > f.inflationTargetPct + 3) add('economy', 35 + (e.economy.inflationPct - f.inflationTargetPct) * 2.5, 'Prices rise too fast', `Inflation is ${e.economy.inflationPct.toFixed(1)}%, against a target of ${f.inflationTargetPct.toFixed(1)}%. The interest rate is ${f.policyRatePct.toFixed(2)}%${f.regime === 'shared' || f.independence >= 0.5 ? ', and the central bank decides on it alone' : ''}.`, ...(f.regime === 'shared' || f.independence >= 0.5 ? [] : [opt('Raise the interest rate', `set the interest rate to ${(f.policyRatePct + 1).toFixed(1)}%`, 'Slower prices, slower growth')]))
    if (f.realGrowthPct < 0.3) add('economy', 50 - f.realGrowthPct * 6, 'The economy is not growing', `Real growth is ${f.realGrowthPct.toFixed(1)}% a year.`, ...(activePlan(n) ? [] : [opt('Start a growth plan', 'launch a five-year national plan for growth', 'Costs 0.5% of GDP a year')]), opt('Build and repair more', 'raise infrastructure spending by 0.5% of GDP', 'More growth, larger deficit'))
  }
  if (e.economy.unemploymentRatePct > 9) add('economy', 30 + e.economy.unemploymentRatePct * 1.5, 'Too many people have no work', `Unemployment is ${e.economy.unemploymentRatePct.toFixed(1)}%.`, ...(activePlan(n) ? [] : [opt('Start a jobs plan', 'launch a five-year national plan for jobs', 'Costs 0.5% of GDP a year')]))
  if (l?.strike) add('economy', 72, 'Workers are on strike', `They ask for ${l.strike.demandPct.toFixed(1)}% more pay; real wages stand at ${Math.round(l.realWage * 100)}% of their starting level.`, opt('Meet the demands', "meet the strikers' demands", 'Work resumes, wages and prices rise'), opt('Send in the police', 'break the strike', 'Work resumes, anger grows'))
  const plague = activeEpidemic(state)
  if (plague && n.epidemic && n.epidemic.infected > 1e-5) add('health', 60 + Math.min(38, n.epidemic.infected * 2000), `${plague.name} is spreading`, `About ${Math.round(n.epidemic.infected * e.population.total).toLocaleString('en-US')} people are infected now; ${Math.round(n.epidemic.deaths).toLocaleString('en-US')} have died.`, ...(n.epidemic.measures < 2 ? [opt('Close schools and events', 'close schools and shops', 'Slows the disease, costs growth')] : []), ...(n.epidemic.measures < 3 ? [opt('Lock down', 'impose a lockdown', 'Stops most infections, hits the economy')] : []), ...(plague.vaccine < 1 ? [opt('Fund a vaccine', `spend $${Math.max(1, Math.round(gdp * 0.0004 / 1e9))} billion on vaccine research`, 'Vaccines come sooner')] : []))
  if (s && s.healthAccess < 55) add('health', 62 - s.healthAccess * 0.5, 'Many people cannot see a doctor', `Access to healthcare is ${Math.round(s.healthAccess)} out of 100.`, opt('Raise the health budget', 'raise healthcare spending by 0.5% of GDP', 'Longer lives, larger deficit'), ...(loanRefusal(state, e, n) ? [] : [opt('Borrow for clinics', 'ask the World Bank for a loan for health', 'Cheap money for clinics')]))
  if (s && s.educationQuality < 50) add('education', 55 - s.educationQuality * 0.5, 'Our schools are falling behind', `Quality of schooling is ${Math.round(s.educationQuality)} out of 100.`, opt('Raise the school budget', 'raise education spending by 0.5% of GDP', 'Better workers in some years'))
  if (c && c.waterStress > 80 && c.spend[1] < 0.1) add('energy', 30 + (c.waterStress - 80) * 0.5, 'We are using up our water', `We use ${Math.round(c.waterStress)}% of our renewable water.`, opt('Build water works', 'spend 0.2% of gdp on water supply', 'Desalination and reuse'))
  if (c && c.pm25 > 40) add('energy', 22 + c.pm25 * 0.3, 'The air makes people ill', `The air holds ${Math.round(c.pm25)} micrograms of fine dust; 5 is healthy.`, opt('Build clean power', 'spend 0.3% of gdp on clean energy', 'Cleaner air, fewer emissions'))
  if (c && c.exposure > 1 && c.adaptation < 35 && c.spend[0] < 0.1) add('interior', 28, 'We are not ready for floods and heat', `Our protection stands at ${Math.round(c.adaptation)} out of 100.`, opt('Protect the country', 'spend 0.2% of gdp on climate adaptation', 'Less damage from disasters'))
  for (const m of movementsIn(state, id).filter((x) => x.referendumTurn == null && (x.demandTurn != null || x.support > 50)).slice(0, 2)) add('interior', 40 + m.support * 0.5, `${m.name} wants to leave`, `Support for independence is ${Math.round(m.support)}%${m.armed ? ', and some have taken up arms' : ''}.`, ...(m.autonomy < 95 ? [opt('Offer more self-rule', `grant autonomy to ${m.name}`, 'Fewer want to leave, costs a little')] : []), opt('Invest there', `invest in ${m.name}`, 'Less unrest'), opt('Crack down', `crack down on separatists in ${m.name}`, 'Quiet now, more anger later'))
  {
    const demand = electricityDemandTwh(e)
    const supply = powerSupplyTwh(n.infra)
    if (demand > 0 && supply < demand * 0.92) add('infrastructure', 40 + (1 - supply / demand) * 120, 'We do not make enough electricity', `Power stations can supply ${Math.round(supply)} TWh a year against demand of ${Math.round(demand)} TWh.`, opt('Build power plants', 'build 4 power plants', 'About $10 billion, three years'), opt('Build solar farms', 'build 20 solar farms', 'About $7 billion, a year'))
    const perM = transportIndex(n.infra) / Math.max(0.05, e.population.total / 1e6)
    if (perM < 900 && e.economy.gdpPerCapitaUsd > 4000) add('infrastructure', 26 + (900 - perM) / 40, 'Our roads and railways hold the economy back', `The transport network is thin for a country of ${(e.population.total / 1e6).toFixed(0)} million people.`, opt('Build railways', 'build 500 km of railway', 'About $10 billion, three years'), opt('Build highways', 'build 800 km of highway', 'About $8 billion, two years'))
  }
  const bill = pendingBill(n)
  if (bill && hasParliament(e, n)) {
    const v = countVotes(e, n, bill.lean, bill.deals, bill.id)
    if (v.forPct <= 50 && !bill.popular) add('justice', 66, 'Our bill is about to fail', `"${bill.title}" has ${v.forPct}% of the seats behind it.`, opt('Win votes', 'negotiate with the opposition', 'Costs money, may save the bill'), opt('Ask the voters', 'put the bill to a referendum', 'The public decides in two months'), opt('Withdraw it', 'withdraw the bill', 'Avoids a defeat'))
  }
  for (const r of (n.scandals ?? []).slice(0, 1)) {
    const co = state.sim!.companies![r.companyId]
    if (co) add('justice', 48, `Scandal at ${co.name}`, `The company is accused of ${r.what}.`, opt('Investigate', `investigate ${co.name}`, 'Trust in the law, the company suffers'))
  }
  for (const r of (n.lobby ?? []).slice(0, 1)) {
    const co = state.sim!.companies![r.companyId]
    if (co) add('economy', 20, `${co.name} wants a favour`, `It asks for ${askText(r)}.`, opt('Agree', `accept the request of ${co.name}`, 'Helps the company, looks bad'), opt('Refuse', `reject the request of ${co.name}`, 'Costs nothing but goodwill'))
  }
  if (e.economy.militarySpendingPctOfGdp < 1.2 && Object.values(state.wars).some((w) => w.active && (w.attackerIds.includes(id) || w.defenderIds.includes(id)))) add('defense', 75, 'We are at war on a peacetime budget', `Defence gets ${e.economy.militarySpendingPctOfGdp.toFixed(1)}% of GDP.`, opt('Raise the defence budget', 'increase military spending by 1%', 'A stronger army, larger deficit'))
  const hostile = e.relations.filter((r) => r.opinion < -50 && (state.entities[r.otherEntityId]?.economy.gdpUsd ?? 0) > gdp * 0.3).sort((a, b) => a.opinion - b.opinion)[0]
  if (hostile && hostile.status !== 'war') add('foreign', 18 - hostile.opinion * 0.2, `Relations with ${state.entities[hostile.otherEntityId].name} are dangerous`, `Their opinion of us is ${Math.round(hostile.opinion)}.`, opt('Try to mend relations', `improve relations with ${state.entities[hostile.otherEntityId].name}`, 'Slowly warmer relations'))
  if (!activePlan(n)) add('economy', 12, 'We have no national plan', 'A plan gives the country one goal and money to reach it; the result is judged at the end.', opt('Plan for better schools', 'launch a five-year national plan for schools', 'Costs 0.5% of GDP a year'), opt('Plan for better roads', 'launch a five-year national plan for infrastructure', 'Costs 0.5% of GDP a year'))
  return out.sort((a, b) => b.urgency - a.urgency)
}
