import type { NationSim, TaxType, WorldEntity } from '@/domain/schemas'
import { TAX_TYPES } from '@/domain/schemas'
import { registerNationUpgrade } from './core'
import { clamp, round } from './ids'

/**
 * Taxes by type. economy.taxRatePct (all taxes, % of GDP) stays the one
 * authoritative total; `finance.taxMix` only says how it is made up, so the
 * types always add up to it. Changing one type changes the total and the mix;
 * changing the total (older orders, AI governments) scales every type alike.
 *
 * Each type is charged on its own base, so its average rate is points / base.
 * What a type does is measured against the points it raised at the start.
 */
export const TAX_LABEL: Record<TaxType, string> = {
  income: 'Income tax', payroll: 'Social contributions', corporate: 'Corporate tax', consumption: 'VAT and sales taxes', property: 'Property and wealth taxes',
}
/** Average corporate rate at the start (what companies.ts charges). */
export const CORPORATE_TAX = 0.22
/** Tax base, % of GDP: earnings, wages, spending, and property worth about
 *  three years of GDP. The corporate base follows from the starting rate. */
const BASE: Record<Exclude<TaxType, 'corporate'>, number> = { income: 50, payroll: 45, consumption: 50, property: 300 }
export const MAX_TAX_RATE: Record<TaxType, number> = { income: 65, payroll: 50, corporate: 60, consumption: 40, property: 4 }

/** Growth, points a year per 1% of GDP raised above the starting level. The
 *  general drag of high taxes is in economy.ts; these are the differences
 *  between types (taxes on profits hurt investment most, on property least). */
const GROWTH: Record<TaxType, number> = { income: -0.02, payroll: -0.03, corporate: -0.07, consumption: 0.01, property: 0.02 }
/** Gini points per 1% of GDP: taxes on spending fall hardest on the poor. */
const GINI: Record<TaxType, number> = { income: -0.25, payroll: 0.05, corporate: -0.12, consumption: 0.3, property: -0.3 }
/** Approval points per 1% of GDP raised. */
export const TAX_ANGER: Record<TaxType, number> = { income: 1.6, payroll: 1.4, corporate: 0.4, consumption: 1.9, property: 1 }

/** Approximate shares of all tax revenue (income, payroll, corporate,
 *  consumption, property), entered by hand; others by income level. */
const MIX: Record<string, number[]> = {
  USA: [41, 24, 7, 17, 11], DEU: [27, 38, 6, 26, 3], FRA: [21, 34, 6, 30, 9], GBR: [29, 20, 9, 31, 11], ITA: [27, 31, 5, 31, 6], JPN: [19, 39, 13, 21, 8], CAN: [36, 14, 13, 24, 13], DNK: [57, 1, 8, 30, 4],
  SWE: [29, 33, 7, 28, 3], ESP: [23, 35, 8, 27, 7], KOR: [19, 25, 16, 27, 13], AUS: [40, 5, 21, 25, 9], ISR: [22, 17, 11, 38, 12], CHN: [6, 28, 17, 42, 7], IND: [17, 5, 18, 56, 4], BRA: [9, 26, 11, 49, 5],
}
const byIncome = (e: WorldEntity) => (e.economy.gdpPerCapitaUsd > 20000 ? [27, 26, 10, 31, 6] : e.economy.gdpPerCapitaUsd > 4500 ? [14, 18, 17, 47, 4] : [15, 3, 20, 60, 2])

function initTaxes(_state: unknown, e: WorldEntity, n: NationSim): void {
  const f = n.finance
  if (!f || f.taxMix) return
  const m = MIX[e.id] ?? byIncome(e)
  const sum = m.reduce((a, v) => a + v, 0)
  f.taxMix = m.map((v) => v / sum)
  f.taxes0 = f.taxMix.map((v) => round(v * e.economy.taxRatePct, 4))
}
registerNationUpgrade(12, initTaxes)

/** What a tax raises, % of GDP a year. */
export function taxPoints(e: WorldEntity, n: NationSim, t: TaxType): number {
  return (n.finance?.taxMix?.[TAX_TYPES.indexOf(t)] ?? 0) * e.economy.taxRatePct
}

function baseOf(n: NationSim, t: TaxType): number {
  return t === 'corporate' ? Math.max(1, (n.finance?.taxes0?.[TAX_TYPES.indexOf(t)] ?? 3) / CORPORATE_TAX) : BASE[t]
}

/** The average rate people or companies pay, %. */
export function taxRateOf(e: WorldEntity, n: NationSim, t: TaxType): number {
  return (taxPoints(e, n, t) / baseOf(n, t)) * 100
}

/** Points of GDP a tax would raise at an average rate. */
export function pointsAtRate(n: NationSim, t: TaxType, ratePct: number): number {
  return (ratePct / 100) * baseOf(n, t)
}

/** Share of profits companies pay. */
export function corporateRate(e: WorldEntity, n: NationSim): number {
  return n.finance?.taxMix ? clamp(taxRateOf(e, n, 'corporate') / 100, 0, 0.75) : CORPORATE_TAX
}

/** Sets one tax's average rate; the total changes by the difference. */
export function setTaxType(e: WorldEntity, n: NationSim, t: TaxType, ratePct: number): void {
  const f = n.finance!
  const points = TAX_TYPES.map((x) => (x === t ? pointsAtRate(n, t, ratePct) : taxPoints(e, n, x)))
  const before = e.economy.taxRatePct
  const total = points.reduce((a, v) => a + v, 0)
  e.servicesTaxPct ??= before
  e.economy.taxRatePct = round(total, 3)
  if (total > 0) f.taxMix = points.map((v) => v / total)
  // Shops pass a higher sales tax on at once; the jump then fades.
  if (t === 'consumption') e.economy.inflationPct = round(e.economy.inflationPct + (total - before) * (total > before ? 0.5 : 0.25))
  updateTaxEffects(e, n)
}

/** Monthly: what the tax mix does to growth. */
export function updateTaxEffects(e: WorldEntity, n: NationSim): void {
  n.bonuses.taxGrowth = round(clamp(weighted(e, n, GROWTH), -1.5, 0.6), 3)
}

/** Gini points added by changes in taxes since the start. */
export const taxGini = (e: WorldEntity, n: NationSim): number => clamp(weighted(e, n, GINI), -5, 5)

function weighted(e: WorldEntity, n: NationSim, w: Record<TaxType, number>): number {
  const start = n.finance?.taxes0
  if (!start) return 0
  return TAX_TYPES.reduce((a, t, i) => a + (taxPoints(e, n, t) - start[i]) * w[t], 0)
}
