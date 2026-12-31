import type { BudgetLine, NationFinance, NationSim, PriceGroup, WorldEntity, WorldState } from '@/domain/schemas'
import { BUDGET_LINES, GOODS, PRICE_GROUPS } from '@/domain/schemas'
import { budgetBalancePct, potentialGrowthPct, civilianSpendingPct, DEBT_INTEREST_PCT } from '../modules/economy'
import { adjustOpinion } from '../modules/diplomacy'
import { pushNews } from '../modules/news'
import { isAlive } from '@/igpt/context'
import { registerNationUpgrade } from './core'
import { composeBonuses } from './budget'
import { GOOD_INDEX } from './goods'
import { clamp, drift, hash01, round } from './ids'
import { SOCIETY_SEED } from './societySeed'
import { updateTaxEffects } from './taxes'

/**
 * Public finance and money, monthly:
 *
 * - The civilian budget split into lines. Baseline spending follows revenue
 *   (economy.ts); a government's decisions are changes on top of it, charged
 *   to the budget and felt in schools, hospitals, poverty, roads...
 * - Central banks set interest rates by inflation and growth; how freely
 *   depends on their independence. Countries sharing a currency share a rate.
 * - Exchange rates follow inflation differences (purchasing power) plus a
 *   real exchange rate moved by interest rates, credit and trade. Pegs hold
 *   until reserves run out.
 * - Sovereign ratings price the debt; the average interest a government pays
 *   follows its bond yield slowly, as old bonds mature. States can default.
 * - Banks lose money in downturns; a bank crisis spreads to others.
 */
const MONTH = 10 / 121.75 // years per simulated month (ten 3-day ticks)

// ------------------------------------------------------------------ data

/** Central bank policy rates around the start of 2027, approximate; other
 *  countries start two points above their inflation. */
const POLICY_RATES: Record<string, number> = {
  USA: 3.6, EUR: 2, GBR: 3.75, JPN: 0.75, CHN: 3, IND: 5.25, BRA: 15, RUS: 16, TUR: 38, MEX: 7, KOR: 2.5, AUS: 3.6, CAN: 2.25, CHE: 0.25, SWE: 1.75,
  NOR: 4, POL: 4, ZAF: 6.75, IDN: 4.75, ARG: 29, NGA: 27, EGY: 20, ISR: 4.25, CZE: 3.5, HUN: 6.5, ROU: 6.5, THA: 1.25, MYS: 2.75, PHL: 4.75, VNM: 4.5,
  CHL: 4.5, COL: 9.25, PER: 4.25, PAK: 10.5, SAU: 4.25, ARE: 3.65, NZL: 2.25, UKR: 15.5, KAZ: 18, TWN: 2, DNK: 1.6,
}
/** Approximate foreign-currency ratings of the main agencies, on this
 *  module's 0-100 scale; the rest are scored by the model alone. */
const RATING_START: Record<string, number> = {
  DEU: 97, CHE: 97, NLD: 97, NOR: 97, SWE: 97, DNK: 97, SGP: 97, AUS: 97, CAN: 96, LUX: 97, USA: 91, FIN: 91, AUT: 87, NZL: 91, TWN: 91, KOR: 87, GBR: 87,
  BEL: 87, FRA: 78, ARE: 87, QAT: 87, CZE: 83, IRL: 87, ISR: 74, JPN: 79, CHN: 78, SAU: 78, KWT: 78, ESP: 78, POL: 71, PRT: 78, CHL: 74, LTU: 74, EST: 79, LVA: 74,
  SVN: 80, SVK: 75, MYS: 71, THA: 67, ITA: 66, MEX: 62, IND: 61, IDN: 61, PER: 57, KAZ: 58, GRC: 61, HUN: 56, ROU: 56, PHL: 67, HRV: 71, BGR: 67, COL: 49, BRA: 47,
  ZAF: 47, VNM: 51, TUR: 44, EGY: 34, NGA: 30, PAK: 29, KEN: 32, ARG: 26, UKR: 16, VEN: 8, LBN: 8, GHA: 27, ETH: 14, LKA: 24, RUS: 50, IRN: 32, MAR: 56, OMN: 57, BHR: 38,
}
/** Codes the Factbook text doesn't state. */
const CURRENCY_FIX: Record<string, [string, string]> = {
  USA: ['USD', 'US dollars'], ECU: ['USD', 'US dollars'], SLV: ['USD', 'US dollars'], TLS: ['USD', 'US dollars'], FSM: ['USD', 'US dollars'], PLW: ['USD', 'US dollars'], MHL: ['USD', 'US dollars'],
  PAN: ['USD', 'US dollars'], ESH: ['MAD', 'Moroccan dirhams'], GAZ: ['ILS', 'new Israeli shekels'], SWZ: ['SZL', 'emalangeni'], THA: ['THB', 'baht'], BLR: ['BYN', 'Belarusian rubles'],
  KWT: ['KWD', 'Kuwaiti dinars'], CYN: ['TRY', 'Turkish liras'], SOL: ['SLS', 'Somaliland shillings'], CHN: ['CNY', 'yuan'], BGR: ['EUR', 'euros'],
}
/** Fixed to another currency: the anchor's country (or a shared currency). */
const PEGS: Record<string, string> = {
  SAU: 'USA', ARE: 'USA', QAT: 'USA', BHR: 'USA', OMN: 'USA', JOR: 'USA', DJI: 'USA', BLZ: 'USA', BRB: 'USA', BHS: 'USA', KWT: 'USA', ERI: 'USA', CUB: 'USA', XCD: 'USA',
  DNK: 'EUR', BIH: 'EUR', CPV: 'EUR', COM: 'EUR', STP: 'EUR', XOF: 'EUR', XAF: 'EUR', NAM: 'ZAF', LSO: 'ZAF', SWZ: 'ZAF', BTN: 'IND', NPL: 'IND', BRN: 'SGP',
}
const CURRENCY_UNIONS = new Set(['EUR', 'XOF', 'XAF', 'XCD'])
const RESERVE_ISSUER = new Set(['USD', 'EUR', 'JPY', 'GBP', 'CHF'])
const INDEPENDENCE: Record<string, number> = { TUR: 0.35, RUS: 0.4, CHN: 0.15, ARG: 0.4, USA: 0.85, IND: 0.65, HUN: 0.6, VEN: 0.05, EGY: 0.35, NGA: 0.45 }

export const BUDGET_LABEL: Record<BudgetLine, string> = {
  pensions: 'Pensions', healthcare: 'Healthcare', education: 'Education', welfare: 'Welfare and unemployment', infrastructure: 'Infrastructure', administration: 'Public administration and justice', housing: 'Housing', family: 'Families and childcare', aid: 'Foreign aid',
}
export const PRICE_LABEL: Record<PriceGroup, string> = {
  food: 'Food', housing: 'Housing', energy: 'Energy', transport: 'Transport', healthcare: 'Healthcare', education: 'Education', consumer_goods: 'Consumer goods', industrial_inputs: 'Industrial inputs (not in the consumer index)',
}

const RATING_SCALE: [number, string][] = [
  [95, 'AAA'], [90, 'AA+'], [86, 'AA'], [82, 'AA-'], [78, 'A+'], [74, 'A'], [70, 'A-'], [65, 'BBB+'], [60, 'BBB'], [55, 'BBB-'], [50, 'BB+'], [46, 'BB'], [42, 'BB-'],
  [37, 'B+'], [32, 'B'], [27, 'B-'], [22, 'CCC+'], [16, 'CCC'], [10, 'CC'],
]
export const ratingLabel = (score: number): string => RATING_SCALE.find(([min]) => score >= min)?.[1] ?? 'D'
const letterClass = (score: number) => ratingLabel(score).replace(/[+-]/, '')

// ------------------------------------------------------------------ setup

export function civilianPct(e: WorldEntity): number {
  return civilianSpendingPct(e)
}

function initFinance(state: WorldState, e: WorldEntity, n: NationSim): void {
  if (n.finance) return
  const s = SOCIETY_SEED[e.id]
  const pc = e.economy.gdpPerCapitaUsd
  const rich = pc > 15000
  const weights: Record<BudgetLine, number> = {
    pensions: (s?.age65 ?? 7) * (rich ? 0.42 : pc > 5000 ? 0.25 : 0.1),
    healthcare: (s?.healthPctGdp ?? 5) * (pc < 5000 ? 0.45 : e.id === 'USA' ? 0.5 : 0.7),
    education: s?.eduPctGdp ?? 4,
    welfare: rich ? 6 : 2.5,
    infrastructure: 3,
    administration: 4.5,
    housing: 0.5,
    family: rich ? 1.8 : 0.5,
    aid: pc > 25000 ? 0.4 : 0.02,
  }
  const total = BUDGET_LINES.reduce((a, l) => a + weights[l], 0)
  const [currency, currencyName] = CURRENCY_FIX[e.id] ?? [s?.currency ?? `${e.id}C`, s?.currencyName ?? `${e.name} currency`]
  // Members of a currency union share a central bank; otherwise the largest
  // economy using a currency issues it and the others follow.
  const users = Object.values(state.entities).filter((x) => x.id !== e.id && currencyOfId(x.id) === currency)
  const shared = users.length > 0 && (CURRENCY_UNIONS.has(currency) || users.some((x) => x.economy.gdpUsd > e.economy.gdpUsd))
  const peg = PEGS[e.id] ?? PEGS[currency]
  const gov = e.government.type
  const independence = INDEPENDENCE[e.id] ?? (gov === 'democracy' ? (rich ? 0.9 : 0.7) : gov === 'monarchy' ? 0.45 : gov === 'communist_state' ? 0.1 : gov === 'failed_state' ? 0.05 : 0.3)
  const policy = POLICY_RATES[currency === 'EUR' ? 'EUR' : currency === 'USD' ? 'USA' : e.id] ?? clamp(e.economy.inflationPct + 2, 1, 45)
  const f: NationFinance = {
    shares: BUDGET_LINES.map((l) => round(weights[l] / total, 5)),
    adj: BUDGET_LINES.map(() => 0),
    currency,
    currencyName,
    regime: shared ? 'shared' : peg ? 'peg' : rich && gov === 'democracy' ? 'float' : pc < 4000 || gov !== 'democracy' ? 'managed' : 'float',
    fx0: currency === 'USD' ? 1 : (s?.fx ?? 1),
    fx: 1,
    reer: 1,
    fxHistory: [1],
    policyRatePct: policy,
    inflationTargetPct: rich || shared || peg || e.id === 'CHN' ? 2 : pc > 5000 ? 3 : 4,
    independence,
    rating: 60,
    bondYieldPct: 0,
    yield0Pct: 0,
    foreignDebtShare: round(clamp((s?.externalDebtUsd ?? 0) / Math.max(1, (e.economy.debtToGdpPct / 100) * e.economy.gdpUsd), 0.1, 0.8)),
    defaultTurn: null,
    cpi: 1,
    prices: PRICE_GROUPS.map(() => 1),
    realGdpUsd: e.economy.gdpUsd,
    realGrowthPct: round(e.economy.growthRatePct),
    bankCapitalPct: rich ? 14 : 12,
    badLoansPct: rich ? 2 : clamp(3 + n.politics.corruption * 0.05, 3, 9),
    creditPctGdp: rich ? 125 : pc > 5000 ? 70 : 30,
    bankCrisisTurn: null,
    balanceAvgPct: round(budgetBalancePct(e)),
  }
  n.finance = f
  const b = n.bonuses
  const model = ratingModel(e, n)
  b.ratingOffset = round(RATING_START[e.id] != null ? RATING_START[e.id] - model : pc < 3000 ? -15 : pc < 20000 ? -9 : 4)
  f.rating = round(clamp(model + b.ratingOffset, 5, 99), 1)
  b.rating0 = f.rating
  b.credit0 = f.creditPctGdp
  b.unemployment0 = e.economy.unemploymentRatePct
  b.finGdp = e.economy.gdpUsd
  b.moneyGap0 = round(f.policyRatePct - e.economy.inflationPct - neutralReal(e))
  // Where prices were already out of hand, a bank under the government's
  // thumb is not believed when it promises low inflation.
  b.anchorBias = round(clamp(e.economy.inflationPct / 10, 0, 1) * (1 - independence) * 4)
  b.inflationAnchor = anchorOf(n)
  f.bondYieldPct = yieldOf(f)
  f.yield0Pct = f.bondYieldPct
  e.debtInterestPct = DEBT_INTEREST_PCT
}
registerNationUpgrade(9, initFinance)

function currencyOfId(id: string): string {
  return CURRENCY_FIX[id]?.[0] ?? SOCIETY_SEED[id]?.currency ?? `${id}C`
}

const neutralReal = (e: WorldEntity) => (e.economy.gdpPerCapitaUsd > 15000 ? 1 : 2)
/** What the public expects inflation to be: the target, less so where the
 *  government leans on the central bank. */
const anchorOf = (n: NationSim) => round(n.finance!.inflationTargetPct + (n.bonuses.anchorBias ?? 0), 3)

// ------------------------------------------------------------------ queries

/** Spending on a line, % of GDP: baseline, decisions, and what aging adds. */
export function budgetLinePct(e: WorldEntity, n: NationSim, line: BudgetLine): number {
  const f = n.finance
  if (!f) return 0
  const i = BUDGET_LINES.indexOf(line)
  const aging = n.bonuses.agingCost ?? 0
  return civilianPct(e) * f.shares[i] + f.adj[i] + (line === 'pensions' ? aging * 0.8 : line === 'healthcare' ? aging * 0.2 : 0)
}

/** A government's decision on a line relative to its baseline, % of GDP. */
export const lineAdj = (n: NationSim, line: BudgetLine): number => n.finance?.adj[BUDGET_LINES.indexOf(line)] ?? 0

export interface NationalAccounts {
  gdp: number
  consumption: number
  investment: number
  government: number
  exports: number
  imports: number
  gni: number
  savings: number
}
/** Expenditure accounts at current prices: C + I + G + X - M = GDP exactly
 *  (household consumption is the residual, as statistical offices compute
 *  the smallest-known component). The trade model covers goods, about three
 *  quarters of all trade; services are added in the same proportion. */
export function nationalAccounts(e: WorldEntity, n: NationSim): NationalAccounts {
  const s = SOCIETY_SEED[e.id]
  const gdp = e.economy.gdpUsd
  const exports = n.trade.exportsUsd / 0.75
  const imports = n.trade.importsUsd / 0.75
  const f = n.finance
  const services = f ? ['healthcare', 'education', 'administration'].reduce((a, l) => a + lineAdj(n, l as BudgetLine), 0) : 0
  const government = (gdp * clamp((s?.government ?? 16) + services, 3, 60)) / 100
  const rateEffect = f ? clamp((f.yield0Pct - f.bondYieldPct) * 0.4, -5, 4) : 0
  const investment = (gdp * clamp((s?.investment ?? 22) + rateEffect + lineAdjSafe(n, 'infrastructure') + lineAdjSafe(n, 'housing') + clamp(e.economy.growthRatePct - 4, -4, 4) * 0.4, 4, 55)) / 100
  const consumption = gdp - investment - government - exports + imports
  const debt = (e.economy.debtToGdpPct / 100) * gdp
  const interestAbroad = f ? debt * f.foreignDebtShare * ((e.debtInterestPct ?? 2) / 100) : 0
  const gni = gdp - interestAbroad + (gdp * (s?.remittancesPct ?? 0)) / 100 + n.trade.foreignReservesUsd * 0.03
  return { gdp, consumption, investment, government, exports, imports, gni, savings: gdp - consumption - government }
}
const lineAdjSafe = (n: NationSim, l: BudgetLine) => (n.finance ? lineAdj(n, l) : 0)

/** The score behind the rating, before the starting calibration. */
function ratingModel(e: WorldEntity, n: NationSim): number {
  const f = n.finance!
  const ec = e.economy
  const tolerance = RESERVE_ISSUER.has(f.currency) ? 0.4 : 1
  return (
    60 -
    clamp((ec.debtToGdpPct - 60) * 0.32 * tolerance, -8, 45) +
    clamp((f.realGrowthPct - 1) * 1.5, -8, 5) -
    clamp((ec.inflationPct - 4) * 0.5, 0, 18) +
    (e.government.stability - 50) * 0.2 +
    clamp(budgetBalancePct(e) + 2, -10, 4) -
    (n.politics.corruption - 40) * 0.2 +
    14 * Math.log10(Math.max(500, ec.gdpPerCapitaUsd) / 10000) +
    clamp((n.trade.foreignReservesUsd / Math.max(1, ec.gdpUsd)) * 20, 0, 6)
  )
}

function yieldOf(f: NationFinance): number {
  const base = f.policyRatePct * 0.4 + (f.inflationTargetPct + (1 - f.independence) * 1.5 + 1) * 0.6
  return round(clamp(base + 0.8 * Math.exp((75 - f.rating) / 18), 0.3, 35))
}

export function setBudgetLine(n: NationSim, e: WorldEntity, line: BudgetLine, pctOfGdp: number): { before: number; after: number } {
  const i = BUDGET_LINES.indexOf(line)
  const before = budgetLinePct(e, n, line)
  const base = civilianPct(e) * n.finance!.shares[i]
  // No government can stop paying for schools or pensions overnight.
  const after = clamp(pctOfGdp, base * 0.3, base + 12)
  n.finance!.adj[i] = round(n.finance!.adj[i] + (after - before), 4)
  return { before, after }
}

// ------------------------------------------------------------------ monthly

export function advanceFinance(state: WorldState, turn: number, rng: () => number): void {
  const sim = state.sim
  if (!sim) return
  const live = Object.values(state.entities).filter((e) => isAlive(e) && sim.nations[e.id]?.finance)
  const us = sim.nations.USA?.finance
  const usInflation = state.entities.USA?.economy.inflationPct ?? 2
  const usRealRate = us ? us.policyRatePct - usInflation : 1

  setPolicyRates(state, live)
  for (const e of live) {
    const n = sim.nations[e.id]
    const f = n.finance!
    const b = n.bonuses
    const ec = e.economy

    // The simulation's GDP is in constant prices (its growth rates start
    // from real growth statistics), so real growth is what it grew, leaving
    // out this module's own exchange-rate effect, applied below.
    const growth = Math.log(Math.max(1, ec.gdpUsd) / Math.max(1, b.finGdp ?? ec.gdpUsd))
    f.realGdpUsd *= Math.exp(growth)
    f.realGrowthPct = round(drift(f.realGrowthPct, (growth / MONTH) * 100, 0.15))

    // Money: rates above neutral slow the economy and prices.
    b.moneyGap0 = round((b.moneyGap0 ?? 0) * 0.97, 3)
    const gap = clamp(f.policyRatePct - ec.inflationPct - neutralReal(e) - b.moneyGap0, -5, 8)
    b.moneyGrowth = round(drift(b.moneyGrowth ?? 0, -0.22 * gap, 0.15), 3)
    b.moneyInflation = round(drift(b.moneyInflation ?? 0, -0.25 * gap, 0.12), 3)
    // Credibility is earned (or lost) over years of actual inflation.
    b.anchorBias = round(drift(b.anchorBias ?? 0, clamp((ec.inflationPct - f.inflationTargetPct) / 8, 0, 1) * (1 - f.independence) * 4, 0.02), 3)
    b.inflationAnchor = anchorOf(n)

    // Fiscal impulse: a budget looser than of late lifts demand, a tighter
    // one drags on it; the effect fades as the new balance becomes normal.
    const balance = budgetBalancePct(e)
    b.fiscalGrowth = round(clamp(-(balance - f.balanceAvgPct) * 0.35, -2.5, 2), 3)
    f.balanceAvgPct = round(drift(f.balanceAvgPct, balance, 0.06), 3)

    updateTaxEffects(e, n)
    prices(state, e, n)
    exchangeRate(state, e, n, usRealRate, turn, rng)
    publicWorksAndAid(state, e, n, live)
    credit(state, e, n, turn, rng)
    banks(state, e, n, live, turn, rng)
    composeBonuses(n)
    b.finGdp = ec.gdpUsd
  }
}

/** Interest rates: one decision per currency, on the average of its area. */
function setPolicyRates(state: WorldState, live: WorldEntity[]): void {
  const sim = state.sim!
  const zones = new Map<string, WorldEntity[]>()
  for (const e of live) {
    const f = sim.nations[e.id].finance!
    const key = f.currency
    zones.set(key, [...(zones.get(key) ?? []), e])
  }
  for (const [key, members] of zones) {
    let w = 0
    let infl = 0
    let slack = 0
    let target = 0
    let neutral = 0
    for (const e of members) {
      const g = e.economy.gdpUsd + 1
      w += g
      infl += g * e.economy.inflationPct
      slack += g * (e.economy.growthRatePct - potentialGrowthPct(e))
      target += g * sim.nations[e.id].finance!.inflationTargetPct
      neutral += g * neutralReal(e)
    }
    infl /= w
    const lead = [...members].sort((a, c) => c.economy.gdpUsd - a.economy.gdpUsd)[0]
    const f = sim.nations[lead.id].finance!
    // A government-run bank keeps money cheap when support is low.
    const pressure = (1 - f.independence) * clamp((50 - sim.nations[lead.id].politics.approval) / 10, 0, 3)
    const fixed = sim.nations[lead.id].bonuses.rateOrdered
    let want = clamp(neutral / w + infl + 0.5 * (infl - target / w) + (0.25 * slack) / w - pressure, 0, 60)
    // A rate ordered by a government that runs its bank stays until changed.
    if (fixed != null && f.independence < 0.5) want = fixed
    const step = Math.max(0.25, Math.abs(want - f.policyRatePct) * 0.12)
    const rate = round(Math.round(clamp(want, f.policyRatePct - step, f.policyRatePct + step) * 20) / 20)
    void key
    for (const e of members) sim.nations[e.id].finance!.policyRatePct = rate
  }
}

const yoy = (h: number[] | undefined): number => (h && h.length > 1 ? (h[h.length - 1] / h[Math.max(0, h.length - 13)] - 1) * 100 : 0)

/** Price groups move apart with their own causes, but always average out
 *  (by household spending weights) to the headline inflation rate. */
function prices(state: WorldState, e: WorldEntity, n: NationSim): void {
  const f = n.finance!
  const m = state.sim!.markets
  const energy = (yoy(m.oil?.history) * 0.5 + yoy(m.gas?.history) * 0.3 + yoy(m.electricity?.history) * 0.2)
  const poor = e.economy.gdpPerCapitaUsd < 5000
  const rel: Record<PriceGroup, number> = {
    food: yoy(m.food?.history) * 0.4 + yoy(m.grain?.history) * 0.2 + (n.bonuses.foodShortage ?? 0) * 40,
    housing: n.bonuses.rentInflation ?? 0,
    energy: energy * 0.5 + (n.bonuses.energyShortage ?? 0) * 30,
    transport: energy * 0.2,
    healthcare: 1 - lineAdj(n, 'healthcare') * 0.5,
    education: 0.7 - lineAdj(n, 'education') * 0.4,
    consumer_goods: yoy(m.consumer_goods?.history) * 0.4 - 0.5 + n.trade.tariffPct * 0.02,
    industrial_inputs: 0,
  }
  const w: Record<PriceGroup, number> = { food: poor ? 0.42 : 0.16, housing: poor ? 0.15 : 0.28, energy: 0.08, transport: 0.12, healthcare: 0.09, education: 0.05, consumer_goods: poor ? 0.09 : 0.22, industrial_inputs: 0 }
  const sum = PRICE_GROUPS.reduce((a, g) => a + w[g], 0)
  const mean = PRICE_GROUPS.reduce((a, g) => a + w[g] * clamp(rel[g], -15, 25), 0) / sum
  const headline = e.economy.inflationPct
  f.cpi = round(f.cpi * (1 + (headline / 100) * MONTH), 5)
  PRICE_GROUPS.forEach((g, i) => {
    const inputs = (yoy(m.steel?.history) + yoy(m.copper?.history) + yoy(m.oil?.history)) / 3
    const rate = g === 'industrial_inputs' ? headline * 0.85 + inputs * 0.6 : headline + clamp(rel[g], -15, 25) - mean
    f.prices[i] = round(Math.max(0.01, f.prices[i] * (1 + (rate / 100) * MONTH)), 4)
  })
}

/** Current inflation of each group, weights and headline, for the interface. */
export function currencyLabel(f: NationFinance): string {
  const v = f.fx0 * f.fx
  return f.currency === 'USD' ? 'US dollar' : `${v >= 100 ? Math.round(v).toLocaleString() : v.toFixed(v < 10 ? 3 : 2)} ${f.currency} per dollar`
}

function anchorFinance(state: WorldState, e: WorldEntity, f: NationFinance): NationFinance | null {
  const peg = PEGS[e.id] ?? PEGS[f.currency]
  if (!peg) return null
  return state.sim!.nations[peg === 'EUR' ? 'DEU' : peg]?.finance ?? null
}

function exchangeRate(state: WorldState, e: WorldEntity, n: NationSim, usRealRate: number, turn: number, rng: () => number): void {
  const sim = state.sim!
  const f = n.finance!
  const ec = e.economy
  const us = sim.nations.USA?.finance
  if (f.currency === 'USD' || !us) {
    f.fx = 1
    if (f.fxHistory.length > 60) f.fxHistory.shift()
    return
  }
  const before = f.reer
  // Members of a shared currency other than its largest economy follow it.
  if (f.regime === 'shared') {
    const lead = Object.values(state.entities).filter((x) => sim.nations[x.id]?.finance?.currency === f.currency && isAlive(x)).sort((a, b) => b.economy.gdpUsd - a.economy.gdpUsd)[0]
    if (lead && lead.id !== e.id) {
      const lf = sim.nations[lead.id].finance!
      f.fx = lf.fx
      f.reer = lf.reer
    }
  }
  const leads = f.regime !== 'shared' || Object.values(state.entities).every((x) => x.id === e.id || sim.nations[x.id]?.finance?.currency !== f.currency || x.economy.gdpUsd <= ec.gdpUsd)
  if (leads) {
    const parity = f.cpi / us.cpi
    const anchor = f.regime === 'float' || f.regime === 'managed' ? null : anchorFinance(state, e, f)
    const realRate = f.policyRatePct - ec.inflationPct
    const target = clamp(1 + (realRate - usRealRate - (n.bonuses.realRateGap0 ??= round(realRate - usRealRate))) * 0.02 + (f.rating - (n.bonuses.rating0 ?? f.rating)) * 0.008 + clamp(ec.tradeBalanceUsd / Math.max(1, ec.gdpUsd) - (n.bonuses.tradeBal0 ??= round(ec.tradeBalanceUsd / Math.max(1, ec.gdpUsd), 4)), -0.1, 0.1) * 1.2, 0.55, 1.4)
    if (anchor) {
      // The peg holds the rate; inflation above the anchor's makes the
      // currency overvalued, until reserves can no longer defend it.
      f.fx = round(anchor.fx * (n.bonuses.pegLevel ?? 1), 4)
      f.reer = round(parity / f.fx, 4)
      const months = n.trade.importsUsd > 0 ? (n.trade.foreignReservesUsd / n.trade.importsUsd) * 12 : 12
      if (f.reer > target + 0.35 && months < 4 && rng() < 0.2) {
        n.bonuses.pegLevel = round((n.bonuses.pegLevel ?? 1) * (f.reer / target), 4)
        currencyCrisis(state, e, n, turn, `the ${f.currency} was ${Math.round((f.reer / target - 1) * 100)}% overvalued and reserves covered only ${months.toFixed(1)} months of imports`, true)
        f.fx = round(anchor.fx * n.bonuses.pegLevel, 4)
        f.reer = round(parity / f.fx, 4)
      }
    } else {
      const noise = (rng() - 0.5) * (f.regime === 'managed' ? 0.008 : 0.02)
      f.reer = round(clamp(drift(f.reer, target, 0.08) + noise, 0.4, 1.6), 4)
      f.fx = round(parity / f.reer, 4)
      const h = f.fxHistory
      const yearAgo = h[Math.max(0, h.length - 12)] ?? 1
      const fall = 1 - yearAgo / f.fx
      if (fall > 0.3 && f.rating < 45 && turn - (n.bonuses.currencyCrisisTurn ?? -999) > 365) currencyCrisis(state, e, n, turn, `the ${f.currency} has lost ${Math.round(fall * 100)}% of its value in a year`, false)
    }
  }
  f.fxHistory.push(f.fx)
  if (f.fxHistory.length > 60) f.fxHistory.splice(0, f.fxHistory.length - 60)
  // A weaker currency makes the economy smaller in dollars and imports
  // dearer, but its exports more competitive. Only the real move counts.
  const move = Math.log(f.reer / before)
  if (move !== 0 && f.regime !== 'peg') ec.gdpUsd *= Math.exp(clamp(move, -0.3, 0.3) * 0.4)
  if (move < 0) ec.inflationPct += -move * 100 * clamp(n.trade.importsUsd / Math.max(1, ec.gdpUsd), 0.05, 0.5) * 0.3
  n.bonuses.fxGrowth = round(clamp((1 - f.reer) * 2, -1, 1), 3)
}

function currencyCrisis(state: WorldState, e: WorldEntity, n: NationSim, turn: number, why: string, peg: boolean): void {
  n.bonuses.currencyCrisisTurn = turn
  e.economy.inflationPct += 6
  e.economy.growthRatePct -= 1.5
  n.finance!.bankCapitalPct = round(n.finance!.bankCapitalPct - 2)
  n.politics.decisionMood -= 4
  pushNews(state, turn, peg ? `${e.name} Abandons Its Currency Peg` : `${e.name}'s Currency Plunges`, `${e.name} is in a currency crisis: ${why}. Import prices are jumping and banks with foreign debts are under strain.`, [e.id], {
    category: 'economy', importance: e.economy.gdpUsd > 300e9 || e.isPlayerControlled ? 'major' : 'medium', historyCategory: 'economic_crisis', causes: [why[0].toUpperCase() + why.slice(1)], consequences: ['Higher inflation', 'Weaker banks', 'Exports become cheaper abroad'],
  })
}

/** What extra (or less) infrastructure and aid money does. */
function publicWorksAndAid(state: WorldState, e: WorldEntity, n: NationSim, live: WorldEntity[]): void {
  const works = (lineAdj(n, 'infrastructure') / 100) * e.economy.gdpUsd * MONTH
  if (works !== 0) {
    const i = n.infra
    const cap = (v: number, per: number) => clamp(works * 0.45 / per, -v * 0.002, v * 0.01 + 20)
    i.highwayKm = Math.max(0, round(i.highwayKm + cap(i.highwayKm, 12e6), 1))
    i.railKm = Math.max(0, round(i.railKm + cap(i.railKm, 10e6), 1))
  }
  const aid = (lineAdj(n, 'aid') / 100) * e.economy.gdpUsd * MONTH
  if (aid > 0) {
    // To the poorest countries on speaking terms with the donor.
    const opinion = new Map(e.relations.map((r) => [r.otherEntityId, r.opinion]))
    const to = live.filter((x) => x.id !== e.id && x.economy.gdpPerCapitaUsd < 5000 && (opinion.get(x.id) ?? 0) > -20).sort((a, b) => (opinion.get(b.id) ?? 0) - (opinion.get(a.id) ?? 0)).slice(0, 10)
    for (const x of to) {
      x.economy.treasuryUsd += aid / to.length
      adjustOpinion(state, x.id, e.id, clamp((aid / to.length / Math.max(1, x.economy.gdpUsd)) * 200, 0.05, 1))
    }
  }
}

/** Ratings, bond yields, interest and default. */
function credit(state: WorldState, e: WorldEntity, n: NationSim, turn: number, rng: () => number): void {
  const f = n.finance!
  const ec = e.economy
  const b = n.bonuses
  const sinceDefault = f.defaultTurn == null ? Infinity : (turn - f.defaultTurn) / 121.75
  const scar = sinceDefault < 8 ? 35 * (1 - sinceDefault / 8) : 0
  // Contagion from a default nearby fades over about two years.
  if (b.contagion) b.contagion = Math.abs(b.contagion) < 0.2 ? 0 : round(b.contagion * 0.92, 2)
  const target = clamp(ratingModel(e, n) + (b.ratingOffset ?? 0) + (b.programmeRating ?? 0) - scar - (b.contagion ?? 0), 3, 99)
  const before = f.rating
  f.rating = round(drift(f.rating, target, 0.06), 1)
  f.bondYieldPct = yieldOf(f)
  // Public services grow into new revenue, and shrink after tax cuts, over years.
  e.servicesTaxPct = round(drift(e.servicesTaxPct ?? e.economy.taxRatePct, e.economy.taxRatePct, 1 / 72), 4)
  // Debt is refinanced over about seven years, half of the change passed on
  // (the rest is held at home, by banks and pension funds, on softer terms).
  e.debtInterestPct = round(drift(e.debtInterestPct ?? DEBT_INTEREST_PCT, clamp(DEBT_INTEREST_PCT + (f.bondYieldPct - f.yield0Pct) * 0.5, 0.5, 9), 1 / 84), 4)

  const reported = b.ratingReported ?? before
  if (b.ratingReported == null) b.ratingReported = before
  if (letterClass(f.rating) !== letterClass(reported) && Math.abs(f.rating - reported) > 3) {
    b.ratingReported = f.rating
    const down = f.rating < reported
    if (e.economy.gdpUsd > 400e9 || e.isPlayerControlled) {
      const why = ratingReasons(e, n, down)
      pushNews(state, turn, `${e.name}'s Credit Rating ${down ? 'Cut' : 'Raised'} to ${ratingLabel(f.rating)}`, `Rating agencies have ${down ? 'downgraded' : 'upgraded'} ${e.name} from ${ratingLabel(reported)} to ${ratingLabel(f.rating)}, citing ${why.join(' and ')}. Its ten-year bonds now yield ${f.bondYieldPct.toFixed(1)}%.`, [e.id], {
        category: 'economy', importance: e.isPlayerControlled || e.economy.gdpUsd > 2e12 ? 'major' : 'medium', historyCategory: down ? 'economic_crisis' : 'economic_achievement', causes: why.map((w) => w[0].toUpperCase() + w.slice(1)), consequences: [down ? 'Higher borrowing costs' : 'Lower borrowing costs'],
      })
    }
  }

  if (f.rating < 17 && ec.debtToGdpPct > 80 && ec.treasuryUsd <= ec.gdpUsd * 0.012 && sinceDefault > 10 && rng() < 0.03) {
    const old = ec.debtToGdpPct
    ec.debtToGdpPct = round(old * 0.6)
    f.defaultTurn = turn
    f.rating = 5
    ec.growthRatePct -= 3
    ec.inflationPct += 4
    f.bankCapitalPct = round(f.bankCapitalPct - 4)
    e.government.stability = clamp(e.government.stability - 6, 0, 100)
    n.politics.decisionMood -= 8
    for (const c of Object.values(state.entities).filter((x) => x.id !== e.id && isAlive(x)).sort((a, x) => x.economy.gdpUsd - a.economy.gdpUsd).slice(0, 8)) adjustOpinion(state, c.id, e.id, -6)
    pushNews(state, turn, `${e.name} Defaults on Its Debt`, `${e.name} has stopped paying its creditors. Under the restructuring, debt falls from ${Math.round(old)}% to ${Math.round(ec.debtToGdpPct)}% of GDP, but the country is shut out of bond markets, its banks are badly hit and lenders abroad are furious.`, [e.id], {
      category: 'economy', importance: 'major', historyCategory: 'economic_crisis', causes: [`Debt at ${Math.round(old)}% of GDP`, `Bond yields at ${f.bondYieldPct.toFixed(0)}%`], consequences: ['Deep recession', 'Years without affordable credit', 'Bank losses'],
    })
    contagion(state, e, turn)
  }
}

/** A default spreads: banks abroad that lent to the country lose money,
 *  investors pull out of countries that look alike (same region, high debt),
 *  and its trading partners lose a market. The harder hit, the more of it. */
export function contagion(state: WorldState, e: WorldEntity, turn: number): string[] {
  const sim = state.sim!
  const t = sim.nations[e.id]?.trade
  const partners = new Set([...(t?.exportPartners ?? []), ...(t?.importPartners ?? [])].slice(0, 10))
  const region = (x: WorldEntity) => (x as { subregion?: string }).subregion
  const size = Math.min(1.5, Math.log10(Math.max(1e9, e.economy.gdpUsd) / 1e9) / 2)
  const hit: { id: string; v: number }[] = []
  for (const x of Object.values(state.entities)) {
    if (x.id === e.id || !isAlive(x) || x.kind !== 'country') continue
    const n = sim.nations[x.id]
    if (!n?.finance) continue
    let v = 0
    if (partners.has(x.id)) v += 1
    if (region(x) && region(x) === region(e)) v += 0.8
    if (v === 0) continue
    // The weaker its own finances, the more investors fear the same.
    v *= size * (0.6 + Math.max(0, x.economy.debtToGdpPct - 60) / 80 + Math.max(0, 50 - n.finance.rating) / 60)
    if (v < 0.15) continue
    n.bonuses.contagion = round(Math.min(15, (n.bonuses.contagion ?? 0) + v * 4), 2)
    n.finance.bankCapitalPct = round(n.finance.bankCapitalPct - Math.min(2, v * 0.5), 2)
    x.economy.growthRatePct = round(x.economy.growthRatePct - Math.min(1.5, v * 0.35), 2)
    hit.push({ id: x.id, v })
  }
  hit.sort((a, b) => b.v - a.v)
  if (hit.length) {
    const names = hit.slice(0, 5).map((h) => state.entities[h.id].name)
    pushNews(state, turn, `Markets Fall After ${e.name}'s Default`, `Investors are pulling money out of ${names.join(', ')}${hit.length > 5 ? ` and ${hit.length - 5} other countries` : ''}: their banks lent to ${e.name}, trade with it, or look too much like it. Bond yields there are rising.`, [e.id, ...hit.slice(0, 5).map((h) => h.id)], { category: 'economy', importance: hit.length > 4 ? 'major' : 'medium', historyCategory: 'economic_crisis', causes: [`${e.name} stopped paying its creditors`], consequences: hit.slice(0, 5).map((h) => `${state.entities[h.id].name}: dearer credit, slower growth`) })
  }
  return hit.map((h) => h.id)
}

function ratingReasons(e: WorldEntity, n: NationSim, down: boolean): string[] {
  const f = n.finance!
  const s = down ? 1 : -1
  const list: [string, number][] = [
    [`debt of ${Math.round(e.economy.debtToGdpPct)}% of GDP`, (e.economy.debtToGdpPct - 60) * 0.25 * s],
    [`a budget balance of ${budgetBalancePct(e).toFixed(1)}% of GDP`, -(budgetBalancePct(e) + 2) * s * 2],
    [`real growth of ${f.realGrowthPct.toFixed(1)}%`, -(f.realGrowthPct - 1) * 1.5 * s],
    [`inflation of ${e.economy.inflationPct.toFixed(1)}%`, (e.economy.inflationPct - 4) * 0.5 * s],
    [`political stability (${Math.round(e.government.stability)}/100)`, -(e.government.stability - 50) * 0.2 * s],
  ]
  return list.sort((a, b) => b[1] - a[1]).slice(0, 2).map(([t]) => t)
}

function banks(state: WorldState, e: WorldEntity, n: NationSim, live: WorldEntity[], turn: number, rng: () => number): void {
  const f = n.finance!
  const b = n.bonuses
  const ec = e.economy
  const boom = f.creditPctGdp / Math.max(1, b.credit0 ?? f.creditPctGdp)
  const bad = clamp((e.economy.gdpPerCapitaUsd > 15000 ? 2 : 4) + Math.max(0, ec.unemploymentRatePct - (b.unemployment0 ?? 6)) * 0.6 + Math.max(0, -f.realGrowthPct) * 1.2 + Math.max(0, boom - 1.15) * 10 + (b.houseFall ?? 0) * 25, 0.5, 40)
  f.badLoansPct = round(drift(f.badLoansPct, bad, 0.07))
  f.creditPctGdp = round(clamp(f.creditPctGdp * (1 + ((f.realGrowthPct * 0.4 - (b.moneyGap0 != null ? clamp(f.policyRatePct - ec.inflationPct - neutralReal(e) - b.moneyGap0, -4, 4) : 0) * 0.8 - (boom - 1) * 3) / 100) * MONTH), 5, 320), 1)
  f.bankCapitalPct = round(clamp(f.bankCapitalPct + (1.1 - f.badLoansPct * 0.16) * MONTH + (13 - f.bankCapitalPct) * 0.006, 0, 22))
  b.bankGrowth = round((b.bankGrowth ?? 0) * 0.94, 3)
  const since = f.bankCrisisTurn == null ? Infinity : turn - f.bankCrisisTurn
  if (f.bankCapitalPct < 6.5 && since > 730 && rng() < 0.15) {
    const cost = clamp(f.creditPctGdp * 0.05, 1, 10)
    f.bankCrisisTurn = turn
    f.bankCapitalPct = 10
    f.badLoansPct = round(f.badLoansPct * 0.6)
    f.creditPctGdp = round(f.creditPctGdp * 0.85, 1)
    b.bankGrowth = -3.5
    ec.debtToGdpPct = round(clamp(ec.debtToGdpPct + cost, 0, 300))
    n.politics.decisionMood -= 5
    // Lenders abroad take losses in proportion to the size of the country.
    const world = live.reduce((a, x) => a + x.economy.gdpUsd, 0)
    const weight = Math.sqrt(ec.gdpUsd / Math.max(1, world))
    const hit: string[] = []
    for (const x of live) {
      const xf = state.sim!.nations[x.id].finance!
      if (x.id === e.id) continue
      const tie = n.trade.importPartners.includes(x.id) || n.trade.exportPartners.includes(x.id) ? 2 : 1
      const loss = weight * tie * (x.economy.gdpPerCapitaUsd > 15000 ? 2.2 : 1)
      xf.bankCapitalPct = round(Math.max(0, xf.bankCapitalPct - loss))
      if (loss > 0.8 && x.economy.gdpUsd > 500e9) hit.push(x.name)
    }
    const big = e.economy.gdpUsd > 500e9 || e.isPlayerControlled
    pushNews(state, turn, `Banking Crisis Hits ${e.name}`, `Several of ${e.name}'s banks have failed after bad loans ate through their capital. The government is spending ${cost.toFixed(1)}% of GDP to rescue the system.${hit.length ? ` Banks in ${hit.slice(0, 3).join(', ')} face losses too.` : ''}`, [e.id], {
      category: 'economy', importance: big ? 'major' : 'medium', historyCategory: 'economic_crisis', causes: [boom > 1.15 ? 'A credit boom that went too far' : 'Rising bad loans in a weak economy', `Unemployment at ${ec.unemploymentRatePct.toFixed(1)}%`], consequences: ['Recession', 'Higher public debt', ...(hit.length ? ['Losses for foreign banks'] : [])],
    })
  }
}

/** Tick-stable pseudo-random used by other systems for a country's traits. */
export const trait = (id: string, key: string): number => hash01(`${id}|${key}`)
export const marketPrice = (state: WorldState, g: (typeof GOODS)[number]): number => state.sim?.markets[g]?.price ?? 1
export const prodOf = (n: NationSim, g: (typeof GOODS)[number]): number => n.trade.prod[GOOD_INDEX[g]]
