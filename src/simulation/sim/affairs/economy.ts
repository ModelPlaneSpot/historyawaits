import type { Company, Forecast, LabourPact, WorldEntity, WorldState } from '@/domain/schemas'
import { adjustOpinion } from '../../modules/diplomacy'
import { budgetBalancePct, potentialGrowthPct } from '../../modules/economy'
import { GOODS } from '@/domain/schemas'
import { usdText } from '../civicOrders'
import { formatGameDate } from '../../gameDate'
import { sectorOutputUsd } from '../companies'
import { clamp, round } from '../ids'
import { appeal } from '../investment'
import { nudgeMood } from '../politics'
import { industrialOutputUsd, snapshotValue } from '../rankings'
import { adjectiveless as of, listed, living, nameOf, op } from '../order/base'
import { add, monthOf, recently, weighted, yearOf, type Day } from '../diary/base'
import { byGdp } from './abroad'
import { followed } from './home'
import { yearAgo } from './forces'
import { affairsOf, newId, put } from './store'

/** Items 25-32: debt, investors, the risk of bankruptcy, industry, firms that
 *  move, workers abroad, forecasts and currencies. */
const YEAR_S = 365.25 * 86400

// ------------------------------------------------------------ 25 debt clock
export interface Debt { usd: number; perHead: number; perSecond: number; interestUsd: number; pct: number }
export function debtOf(state: WorldState, id: string): Debt {
  const e = state.entities[id]
  const usd = (e.economy.debtToGdpPct / 100) * e.economy.gdpUsd
  return { usd, pct: e.economy.debtToGdpPct, perHead: usd / Math.max(1, e.population.total), perSecond: (-(budgetBalancePct(e) / 100) * e.economy.gdpUsd) / YEAR_S, interestUsd: usd * ((e.debtInterestPct ?? 2) / 100) }
}
export function debtMilestones(r: Day): void {
  if (monthOf(r.turn) !== 7 || recently(r.state, 'debt', [], 60)) return
  const l = byGdp(r.alive).slice(0, 40).map((e) => ({ e, d: debtOf(r.state, e.id) })).sort((a, b) => b.d.pct - a.d.pct)
  const sum = r.alive.reduce((a, e) => a + debtOf(r.state, e.id).usd, 0)
  add(r, 'debt', l.slice(0, 3).map((x) => x.e.id), `The World Owes ${usdText(sum)}`, `Among the large economies, ${listed(l.slice(0, 3).map((x) => `${x.e.name} (${Math.round(x.d.pct)}% of GDP)`))} carry the heaviest public debt.`, 2)
}

// ------------------------------------------------------ 26 foreign investors
export interface InvestRow { id: string; inFlow: number; outFlow: number; inStock: number; outStock: number; from: [string, number][]; to: [string, number][] }
export function investors(state: WorldState): InvestRow[] {
  return Object.values(state.entities).filter((e) => living(state, e.id) && state.sim!.nations[e.id]?.investment).map((e) => { const v = state.sim!.nations[e.id].investment!; return { id: e.id, inFlow: v.inFlow, outFlow: v.outFlow, inStock: v.inStock, outStock: v.outStock, from: v.from, to: v.to } })
}
export function investmentNews(r: Day): void {
  const seen = affairsOf(r.state).topInvestor
  for (const e of byGdp(r.alive).slice(0, 45)) {
    const v = r.state.sim!.nations[e.id].investment
    const top = v?.from[0]
    if (!top) continue
    const was = seen[e.id]
    if (was === top[0]) continue
    const old = v!.from.find((x) => x[0] === was)
    // Small leads change hands every month and say nothing.
    if (was && old && top[1] < old[1] * 1.12) continue
    seen[e.id] = top[0]
    if (was && !recently(r.state, 'fdi', [e.id], 200)) add(r, 'fdi', [e.id, top[0]], `${nameOf(r.state, top[0])} Becomes the Largest Investor in ${e.name}`, `Its companies now invest ${usdText(top[1])} a year there${old ? `, more than those of ${nameOf(r.state, was)}` : ''}. In all, ${e.name} receives ${usdText(v!.inFlow)} a year from abroad.`, 1.5)
  }
}

// ------------------------------------------------------ 27 risk of bankruptcy
export interface Risk { score: number; word: string; why: string[] }
export const riskWord = (v: number): string => (v >= 75 ? 'Critical' : v >= 55 ? 'High' : v >= 35 ? 'Raised' : v >= 18 ? 'Low' : 'Very low')
/** How close a state is to not paying its debts, 0-100, and why. */
export function bankruptcyRisk(state: WorldState, id: string): Risk {
  const e = state.entities[id]
  const n = state.sim!.nations[id]
  const f = n?.finance
  const c = e.economy
  const months = n && n.trade.importsUsd > 0 ? n.trade.foreignReservesUsd / (n.trade.importsUsd / 12) : 6
  const own = f?.currency === 'USD' || (f?.foreignDebtShare ?? 0.4) < 0.15
  const parts: [number, string][] = [
    [clamp((62 - (f?.rating ?? 55)) * 0.75, 0, 40), `a credit score of only ${Math.round(f?.rating ?? 55)} out of 100`],
    [clamp((c.debtToGdpPct - 70) * 0.14, 0, 22) * (own ? 0.5 : 1), `debt of ${Math.round(c.debtToGdpPct)}% of GDP`],
    [clamp((-budgetBalancePct(e) - 3) * 2.2, 0, 20), `a deficit of ${Math.max(0, -budgetBalancePct(e)).toFixed(1)}% of GDP`],
    [own ? 0 : clamp((3 - months) * 5, 0, 15), `foreign reserves for ${Math.max(0, months).toFixed(1)} months of imports`],
    [clamp(((e.debtInterestPct ?? 2) - 6) * 1.8, 0, 15), `interest of ${(e.debtInterestPct ?? 2).toFixed(1)}% on the debt`],
    [f?.defaultTurn != null && state.turn - f.defaultTurn < 366 ? 25 : 0, 'the last default is not long ago'],
    [f?.bankCrisisTurn != null && state.turn - f.bankCrisisTurn < 120 ? 10 : 0, 'a banking crisis'],
  ]
  const score = Math.round(clamp(parts.reduce((a, x) => a + x[0], 0), 1, 99))
  return { score, word: riskWord(score), why: parts.filter((x) => x[0] >= 3).sort((a, b) => b[0] - a[0]).map((x) => x[1]).slice(0, 4) }
}
export function riskNews(r: Day): void {
  const seen = affairsOf(r.state).risk
  for (const e of r.alive) {
    const x = bankruptcyRisk(r.state, e.id)
    const was = (seen[e.id] ??= x.score)
    if (Math.abs(x.score - was) < 12) continue
    seen[e.id] = x.score
    const up = x.score > was
    if ((e.economy.gdpUsd < 4e10 && !e.isPlayerControlled) || (up ? x.score < 50 : was < 50) || recently(r.state, 'bankruptcy', [e.id], 60)) continue
    add(r, 'bankruptcy', [e.id], up ? `${e.name} Moves Closer to Bankruptcy` : `${e.name} Steps Back From the Brink`, `The risk is now rated ${x.score} out of 100, after ${was}.${x.why.length ? ` What counts most: ${listed(x.why.slice(0, 3))}.` : ''}`, up ? 3 : 2)
  }
}

// --------------------------------------------------- 28 industrial production
export interface Industry { usd: number; share: number; yearPct: number | null }
export function industry(state: WorldState, id: string): Industry {
  const usd = industrialOutputUsd(state.sim!.nations[id], state)
  const s = yearAgo(state)
  const was = s && snapshotValue(s, id, 'industry')
  return { usd, share: (usd / Math.max(1, state.entities[id].economy.gdpUsd)) * 100, yearPct: was ? (usd / was - 1) * 100 : null }
}
const FACTORY: [string, string][] = [['steel', 'Steel'], ['aluminum', 'Aluminium'], ['semiconductors', 'Computer chips'], ['vehicles', 'Vehicles'], ['machinery', 'Machinery'], ['pharmaceuticals', 'Medicines'], ['consumer_goods', 'Consumer goods'], ['high_tech', 'High technology'], ['food', 'Food']]
export function industryParts(state: WorldState, id: string): { label: string; usd: number }[] {
  const n = state.sim!.nations[id]
  return FACTORY.map(([g, label]) => { const i = (GOODS as readonly string[]).indexOf(g); return { label, usd: i < 0 ? 0 : n.trade.prod[i] * (state.sim!.markets[g]?.price ?? 1) * 1e9 } }).filter((x) => x.usd > 0).sort((a, b) => b.usd - a.usd)
}
export function industryReport(r: Day): void {
  if (![1, 4, 7, 10].includes(monthOf(r.turn)) || recently(r.state, 'industry', [], 20)) return
  const l = byGdp(r.alive).slice(0, 25).map((e) => ({ e, x: industry(r.state, e.id) })).filter((y) => y.x.yearPct != null).sort((a, b) => b.x.yearPct! - a.x.yearPct!)
  if (l.length < 5) return
  const say = (y: (typeof l)[number]) => `${y.e.name} (${y.x.yearPct! > 0 ? '+' : ''}${y.x.yearPct!.toFixed(1)}%)`
  add(r, 'industry', [l[0].e.id, l[l.length - 1].e.id], `${of(l[0].e.name)} Factories Grow Fastest`, `Industrial production compared with a year ago. Strongest: ${listed(l.slice(0, 3).map(say))}. Weakest: ${listed(l.slice(-2).map(say))}.`, 1.5)
}

// ---------------------------------------------------- 29 companies that move
/** Why a company would leave for another country (above zero: it would). */
export function pullOf(state: WorldState, c: Company, toId: string): number {
  const [a, b] = [state.entities[c.countryId], state.entities[toId]]
  const [m, n] = [state.sim!.nations[a.id], state.sim!.nations[toId]]
  if (!m?.investment || !n?.investment) return -9
  return round((appeal(b, n) - appeal(a, m)) * 0.6 + (a.economy.taxRatePct - b.economy.taxRatePct) * 0.012 + (a.population.unrest - b.population.unrest) * 0.006 - 0.35 - c.stateShare, 3)
}
export const moveReason = (state: WorldState, c: Company, toId: string): string => { const [a, b] = [state.entities[c.countryId], state.entities[toId]]; return a.population.unrest - b.population.unrest > 25 ? 'the unrest at home' : a.economy.taxRatePct - b.economy.taxRatePct > 6 ? 'lower taxes' : b.economy.growthRatePct - a.economy.growthRatePct > 2 ? 'a faster growing market' : 'better conditions for business' }
export function moveCompany(state: WorldState, c: Company, toId: string, why: string, turn: number): { fromId: string; jobs: number } {
  const [a, b] = [state.entities[c.countryId], state.entities[toId]]
  const out = (e: WorldEntity) => Math.max(1, sectorOutputUsd(state, e, state.sim!.nations[e.id], c.sector))
  // The same business is a different share of the new country's industry.
  c.share = round(clamp((c.share * out(a)) / out(b), 0.002, 0.6), 4)
  const jobs = Math.min(40000, Math.round(c.employees * 0.12))
  const work = (e: WorldEntity) => Math.max(1, e.population.total * 0.45)
  a.economy.unemploymentRatePct = round(clamp(a.economy.unemploymentRatePct + (jobs / work(a)) * 100, 0.5, 100), 3)
  b.economy.unemploymentRatePct = round(clamp(b.economy.unemploymentRatePct - (jobs / work(b)) * 100, 0.5, 100), 3)
  put(affairsOf(state).moves, { turn, companyId: c.id, name: c.name, fromId: a.id, toId, why }, 60)
  c.countryId = toId
  c.stateShare = 0
  c.log = [...c.log, { turn, text: `Moved its headquarters from ${a.name} to ${b.name}` }].slice(-20)
  adjustOpinion(state, a.id, toId, -1.5)
  nudgeMood(state, a.id, -0.6)
  nudgeMood(state, toId, 0.5)
  return { fromId: a.id, jobs }
}
export function moves(r: Day): void {
  if (r.rng() > 0.35) return
  const count = new Map<string, number>()
  const all = Object.values(r.state.sim!.companies ?? {}).filter((c) => c.status === 'active')
  for (const c of all) count.set(c.countryId, (count.get(c.countryId) ?? 0) + 1)
  const c = weighted(r, all.filter((x) => x.stateShare < 0.2 && !x.ownerId && living(r.state, x.countryId) && (count.get(x.countryId) ?? 0) > 2 && x.sector !== 'defense' && x.sector !== 'food' && x.sector !== 'mining' && x.sector !== 'energy' && !recently(r.state, 'relocation', [x.countryId], 200)), (x) => { const e = r.state.entities[x.countryId]; return Math.max(0.1, e.population.unrest - 20) * Math.max(1, e.economy.taxRatePct - 15) })
  if (!c) return
  const x = weighted(r, r.alive.filter((e) => e.id !== c.countryId && !r.atWar.has(e.id) && e.economy.gdpUsd > 1e11 && op(r, c.countryId, e.id) > -30).map((e) => ({ e, v: pullOf(r.state, c, e.id) })).filter((y) => y.v > 0), (y) => y.v * Math.pow(y.e.economy.gdpUsd, 0.25))
  if (!x) return
  const why = moveReason(r.state, c, x.e.id)
  const m = moveCompany(r.state, c, x.e.id, why, r.turn)
  add(r, 'relocation', [m.fromId, x.e.id], `${c.name} Moves From ${nameOf(r.state, m.fromId)} to ${x.e.name}`, `The company moves its headquarters and about ${m.jobs.toLocaleString('en-US')} jobs. The reason is ${why}.`, 2)
}

// --------------------------------------------------- 30 workers for abroad
export const SECTORS = ['nursing and care', 'building', 'farming', 'hotels and restaurants', 'computer science', 'shipping']
export const activePacts = (state: WorldState, id?: string): LabourPact[] => (state.sim?.affairs?.labour ?? []).filter((x) => x.untilTurn > state.turn && (!id || x.fromId === id || x.toId === id))
export function signLabour(state: WorldState, fromId: string, toId: string, sector: string, workers: number, turn: number): LabourPact {
  const [a, b] = [state.entities[fromId], state.entities[toId]]
  const x = put(affairsOf(state).labour, { id: newId(state, 'LAB'), turn, fromId, toId, sector, workers, untilTurn: turn + 487 }, 80)
  a.population.total = Math.round(a.population.total - workers)
  b.population.total = Math.round(b.population.total + workers)
  a.economy.unemploymentRatePct = round(clamp(a.economy.unemploymentRatePct - (workers / Math.max(1, a.population.total * 0.45)) * 60, 0.5, 100), 3)
  b.economy.gdpUsd = Math.round(b.economy.gdpUsd + workers * b.economy.gdpPerCapitaUsd * 0.5)
  adjustOpinion(state, fromId, toId, 3)
  adjustOpinion(state, toId, fromId, 2)
  return x
}
/** What workers send home in a year. */
export const sentHome = (state: WorldState, x: LabourPact): number => Math.round(x.workers * Math.min(9000, (state.entities[x.toId]?.economy.gdpPerCapitaUsd ?? 0) * 0.12))
export const pactSize = (a: WorldEntity, b: WorldEntity): number => Math.max(500, Math.round(Math.min(a.population.total * 0.0006, b.population.total * 0.0012) / 500) * 500)
export function labour(r: Day): void {
  const a = affairsOf(r.state)
  for (const x of a.labour) {
    if (x.untilTurn <= r.from || !living(r.state, x.fromId) || !living(r.state, x.toId)) continue
    if (x.untilTurn > r.turn) { const e = r.state.entities[x.fromId]; e.economy.treasuryUsd += (sentHome(r.state, x) / 12) * 0.15; continue }
    add(r, 'labour_pact', [x.fromId, x.toId], `Labour Agreement Between ${nameOf(r.state, x.fromId)} and ${nameOf(r.state, x.toId)} Runs Out`, `Those who came can stay. New workers in ${x.sector} need an agreement again.`, 1)
  }
  if (r.rng() > 0.3) return
  const host = weighted(r, r.alive.filter((e) => !e.isPlayerControlled && !r.atWar.has(e.id) && e.economy.gdpPerCapitaUsd > 22000 && e.economy.unemploymentRatePct < 7 && e.population.total > 1e6 && !recently(r.state, 'labour_pact', [e.id], 200)), (e) => Math.sqrt(e.economy.gdpUsd))
  const from = host && weighted(r, r.alive.filter((e) => !e.isPlayerControlled && e.population.total > 3e6 && e.economy.gdpPerCapitaUsd < host.economy.gdpPerCapitaUsd * 0.45 && op(r, host.id, e.id) > 0 && op(r, e.id, host.id) > 0 && !activePacts(r.state, host.id).some((x) => x.fromId === e.id)), (e) => Math.sqrt(e.population.total) * (1 + e.economy.unemploymentRatePct / 10))
  if (!host || !from) return
  const sector = SECTORS[Math.floor(r.rng() * SECTORS.length)]
  const x = signLabour(r.state, from.id, host.id, sector, pactSize(from, host), r.turn)
  add(r, 'labour_pact', [host.id, from.id], `${host.name} and ${from.name} Sign a Labour Agreement`, `${x.workers.toLocaleString('en-US')} people from ${from.name} can work in ${sector} in ${host.name}. They will send home about ${usdText(sentHome(r.state, x))} a year.`, 1.5)
}

// ------------------------------------------------------------ 31 forecasts
/** What the figures of today mean for the coming year. */
export function forecast(state: WorldState, id: string): Forecast {
  const e = state.entities[id]
  const n = state.sim!.nations[id]
  const c = e.economy
  const real = n.finance?.realGrowthPct ?? c.growthRatePct
  const growth = round(clamp(real * 0.7 + (potentialGrowthPct(e) + (n.bonuses.growthAdd ?? 0)) * 0.3 - Math.max(0, bankruptcyRisk(state, id).score - 60) * 0.03, -12, 14), 1)
  const inflation = round(clamp(c.inflationPct + ((n.finance?.inflationTargetPct ?? 2.5) - c.inflationPct) * 0.35, -2, 300), 1)
  const jobless = round(clamp(c.unemploymentRatePct - (growth - 2) * 0.2, 0.5, 60), 1)
  return { turn: state.turn, dueTurn: state.turn + 122, growth, inflation, jobless, gdpUsd: Math.round(c.gdpUsd * (1 + growth / 100)) }
}
export function forecasts(r: Day): void {
  const a = affairsOf(r.state)
  const l = followed(r.state, r.alive)
  for (const e of l) {
    const f = a.forecasts[e.id]
    if (f && f.dueTurn > r.turn) continue
    if (f) a.scored[e.id] = { forecast: f, growth: round(r.state.sim!.nations[e.id].finance?.realGrowthPct ?? e.economy.growthRatePct, 1), inflation: round(e.economy.inflationPct, 1), jobless: round(e.economy.unemploymentRatePct, 1) }
    a.forecasts[e.id] = { ...forecast(r.state, e.id), turn: r.turn, dueTurn: r.turn + 122 }
  }
  for (const id of Object.keys(a.forecasts)) if (!l.some((e) => e.id === id)) delete a.forecasts[id]
  if (![1, 7].includes(monthOf(r.turn)) || recently(r.state, 'forecast', [], 40)) return
  const big = byGdp(r.alive).slice(0, 20).map((e) => ({ e, f: forecast(r.state, e.id) }))
  const sum = big.reduce((x, y) => x + y.e.economy.gdpUsd, 0)
  const world = big.reduce((x, y) => x + y.f.growth * y.e.economy.gdpUsd, 0) / Math.max(1, sum)
  const s = [...big].sort((x, y) => y.f.growth - x.f.growth)
  const me = r.state.entities[r.state.playerEntityId]
  const mine = r.alive.includes(me) ? forecast(r.state, me.id) : null
  add(r, 'forecast', [s[0].e.id, s[s.length - 1].e.id], `Economists Expect ${world.toFixed(1)}% Growth in the Large Economies`, `Best outlook: ${s[0].e.name} (${s[0].f.growth.toFixed(1)}%). Worst: ${s[s.length - 1].e.name} (${s[s.length - 1].f.growth.toFixed(1)}%).${mine ? ` For ${me.name}: growth ${mine.growth.toFixed(1)}%, inflation ${mine.inflation.toFixed(1)}%, unemployment ${mine.jobless.toFixed(1)}%.` : ''}`, 2.2)
}

// ------------------------------------------------------------ 32 currencies
export interface Currency { code: string; name: string; perUsd: number; yearPct: number; realPct: number; shared: boolean; history: number[] }
/** Strength against the dollar; above zero the currency has gained. */
export function currencyOf(state: WorldState, id: string): Currency | null {
  const f = state.sim?.nations[id]?.finance
  if (!f) return null
  const h = [...f.fxHistory, f.fx]
  const was = h[Math.max(0, h.length - 13)]
  return { code: f.currency, name: f.currencyName, perUsd: f.fx, yearPct: (was / Math.max(1e-9, f.fx) - 1) * 100, realPct: (f.reer - 1) * 100, shared: f.regime === 'shared', history: h.slice(-25) }
}
/** One row per currency, led by its largest country. */
export function currencies(state: WorldState): (Currency & { id: string })[] {
  const seen = new Set<string>()
  return byGdp(Object.values(state.entities).filter((e) => living(state, e.id))).flatMap((e) => { const c = currencyOf(state, e.id); if (!c || seen.has(c.code)) return []; seen.add(c.code); return [{ ...c, id: e.id }] })
}
export function currencyNews(r: Day): void {
  const seen = affairsOf(r.state).currencySeen
  for (const c of currencies(r.state).slice(0, 60)) {
    if (c.code === 'USD') continue
    const was = (seen[c.code] ??= c.perUsd)
    const d = (was / Math.max(1e-9, c.perUsd) - 1) * 100
    if (Math.abs(d) < 14) continue
    seen[c.code] = c.perUsd
    if (recently(r.state, 'currency', [c.id], 60)) continue
    add(r, 'currency', [c.id], d < 0 ? `${of(nameOf(r.state, c.id))} Currency Loses ${Math.abs(d).toFixed(0)}% Against the Dollar` : `${of(nameOf(r.state, c.id))} Currency Gains ${d.toFixed(0)}% Against the Dollar`, d < 0 ? `One dollar now buys more ${c.name}. Imports become dearer in ${nameOf(r.state, c.id)}, while its exports sell more easily.` : `Imports become cheaper in ${nameOf(r.state, c.id)}, but exporters complain.`, 2)
  }
}
export { formatGameDate, yearOf }
