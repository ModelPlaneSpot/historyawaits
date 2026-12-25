import type { NationPlan, NationSim, WorldEntity, WorldState } from '@/domain/schemas'
import { TICKS_PER_YEAR } from '../gameDate'
import { pushNews } from '../modules/news'
import { isAlive } from '@/igpt/context'
import { composeBonuses } from './budget'
import { percentIn, refuse, registerOrders } from './civicOrders'
import { clamp, round } from './ids'

/**
 * National plans: a government promises to move one figure by a set date and
 * pays for it. The money has a real effect on that figure every month, and
 * at the end the promise is compared with what happened, which the public
 * and the history books remember.
 */
interface Focus {
  label: string
  /** The measured figure. */
  metric: string
  read: (e: WorldEntity, n: NationSim, s: WorldState) => number
  /** A sensible target after `years` with `spend` % of GDP a year. */
  aim: (start: number, years: number, spend: number) => number
  up: boolean
  fmt: (v: number) => string
  /** What a month of the plan does, besides its cost. */
  work: (e: WorldEntity, n: NationSim, s: WorldState, spend: number) => void
  /** Growth points while it runs, per % of GDP spent. */
  growth: number
  cost: number
}
const pc = (v: number) => `${v.toFixed(1)}%`
const score = (v: number) => `${v.toFixed(0)} / 100`
const roads = (e: WorldEntity, s: WorldState): number => {
  const r = e.territoryRegionIds.map((x) => s.regions[x]).filter(Boolean)
  return r.length ? r.reduce((a, x) => a + x.infrastructureLevel, 0) / r.length : 0
}
export const FOCUS: Record<string, Focus> = {
  growth: { label: 'Growth and industry', metric: 'Output per person', read: (e) => e.economy.gdpPerCapitaUsd, aim: (v, y, p) => v * Math.pow(1 + (v > 25000 ? 0.015 : 0.035) + p * 0.003, y), up: true, fmt: (v) => `$${Math.round(v).toLocaleString('en-US')}`, work: () => {}, growth: 0.32, cost: 1 },
  jobs: { label: 'Jobs', metric: 'Unemployment', read: (e) => e.economy.unemploymentRatePct, aim: (v, y, p) => Math.max(2, v - Math.min(v * 0.3, y * p * 0.5)), up: false, fmt: pc, work: (e, _n, _s, p) => { e.economy.unemploymentRatePct = Math.max(1.5, e.economy.unemploymentRatePct - p * 0.05) }, growth: 0.15, cost: 1 },
  schools: { label: 'Schools', metric: 'Quality of schooling', read: (_e, n) => n.society?.educationQuality ?? 0, aim: (v, y, p) => Math.min(98, v + y * p * 1.2), up: true, fmt: score, work: (_e, n, _s, p) => { if (n.society) n.society.educationQuality = clamp(n.society.educationQuality + p * 0.16, 0, 100) }, growth: 0.06, cost: 1 },
  health: { label: 'Health', metric: 'Access to healthcare', read: (_e, n) => n.society?.healthAccess ?? 0, aim: (v, y, p) => Math.min(98, v + y * p * 1.2), up: true, fmt: score, work: (_e, n, _s, p) => { if (n.society) n.society.healthAccess = clamp(n.society.healthAccess + p * 0.16, 0, 100) }, growth: 0.05, cost: 1 },
  climate: { label: 'Clean energy', metric: 'CO2 a year', read: (_e, n) => n.climate?.co2Mt ?? 0, aim: (v, y, p) => v * Math.pow(0.985 - Math.min(0.03, p * 0.02), y), up: false, fmt: (v) => `${v.toFixed(v < 10 ? 1 : 0)} Mt`, work: () => {}, growth: 0, cost: 0 },
  roads: { label: 'Roads and regions', metric: 'Roads and services', read: (e, _n, s) => roads(e, s), aim: (v, y, p) => Math.min(97, v + y * p * 1.2), up: true, fmt: score, work: (e, _n, s, p) => { for (const id of e.territoryRegionIds) { const r = s.regions[id]; if (r) r.infrastructureLevel = round(clamp(r.infrastructureLevel + p * 0.13, 0, 100)) } }, growth: 0.18, cost: 1 },
  debt: { label: 'Paying down the debt', metric: 'Public debt (% of GDP)', read: (e) => e.economy.debtToGdpPct, aim: (v, y, p) => Math.max(0, v - y * p * 0.8), up: false, fmt: pc, work: () => {}, growth: -0.18, cost: -1 },
}

export const activePlan = (n: NationSim | undefined): NationPlan | undefined => n?.plans?.find((p) => p.status === 'active')
/** Progress towards the target, 0-1 (may go below 0). */
export const planProgress = (p: NationPlan, now: number): number => (p.target === p.start ? 1 : clamp((now - p.start) / (p.target - p.start), -1, 1.5))

function applyBudget(n: NationSim, p: NationPlan | undefined): void {
  const f = p ? FOCUS[p.focus] : null
  const b = n.bonuses
  const spend = p?.spendPct ?? 0
  if (n.climate) {
    const clean = f && p!.focus === 'climate' ? spend : 0
    n.climate.spend[2] = round(Math.max(0, n.climate.spend[2] - (b.planClean ?? 0) + clean), 3)
    b.planClean = clean
  }
  b.planCost = f ? round(spend * f.cost, 3) : 0
  b.planGrowth = f ? round(spend * f.growth, 3) : 0
  b.planMood = f ? round((p!.focus === 'debt' ? -spend * 1.2 : 0.8) + (b.planVerdict ?? 0), 2) : round(b.planVerdict ?? 0, 2)
  composeBonuses(n)
}

export function startPlan(state: WorldState, e: WorldEntity, n: NationSim, focus: string, years: number, spend: number, turn: number): NationPlan {
  const f = FOCUS[focus]
  const start = f.read(e, n, state)
  const p: NationPlan = { focus, startTurn: turn, endTurn: turn + Math.round(years * TICKS_PER_YEAR), spendPct: spend, start: round(start, 3), target: round(f.aim(start, years, spend), 3), final: null, status: 'active' }
  ;(n.plans ??= []).push(p)
  if (n.plans.length > 12) n.plans.shift()
  applyBudget(n, p)
  return p
}

export function advancePlans(state: WorldState, turn: number, rng: () => number): void {
  const sim = state.sim
  if (!sim) return
  for (const [id, n] of Object.entries(sim.nations)) {
    const e = state.entities[id]
    if (!e || !isAlive(e)) continue
    const b = n.bonuses
    if (b.planVerdict) b.planVerdict = Math.abs(b.planVerdict) < 0.05 ? 0 : round(b.planVerdict * 0.92, 3)
    const p = activePlan(n)
    if (!p) {
      if (b.planMood || b.planCost) applyBudget(n, undefined)
      // Governments that plan the economy usually have a five-year plan.
      const player = e.isPlayerControlled && !state.igpt.autopilot
      if (!player && e.government.type !== 'democracy' && e.economy.gdpUsd > 1e11 && e.economy.debtToGdpPct < 110 && rng() < 0.02) startPlan(state, e, n, aiFocus(state, e, n), 5, 0.5, turn)
      continue
    }
    const f = FOCUS[p.focus]
    f.work(e, n, state, p.spendPct)
    if (turn >= p.endTurn) finish(state, e, n, p, turn)
    applyBudget(n, activePlan(n))
  }
}

function aiFocus(state: WorldState, e: WorldEntity, n: NationSim): string {
  if (e.economy.unemploymentRatePct > 9) return 'jobs'
  if ((n.society?.healthAccess ?? 70) < 55) return 'health'
  if ((n.society?.educationQuality ?? 70) < 50) return 'schools'
  if (roads(e, state) < 45) return 'roads'
  return (n.climate?.pm25 ?? 0) > 45 && n.climate!.spend[2] === 0 ? 'climate' : 'growth'
}

function finish(state: WorldState, e: WorldEntity, n: NationSim, p: NationPlan, turn: number): void {
  const f = FOCUS[p.focus]
  p.final = round(f.read(e, n, state), 3)
  const done = planProgress(p, p.final)
  p.status = done >= 0.95 ? 'met' : done >= 0.45 ? 'partly' : 'missed'
  n.bonuses.planVerdict = p.status === 'met' ? 4 : p.status === 'partly' ? 0.5 : -4
  if (!e.isPlayerControlled && e.economy.gdpUsd < 8e11) return
  const how = p.status === 'met' ? 'Meets Its Targets' : p.status === 'partly' ? 'Falls Short of Its Targets' : 'Fails'
  pushNews(state, turn, `${e.name}'s National Plan ${how}`, `The plan "${f.label}" has ended. ${f.metric} went from ${f.fmt(p.start)} to ${f.fmt(p.final)}; the target was ${f.fmt(p.target)}.`, [e.id], { category: 'politics', importance: e.isPlayerControlled ? 'major' : 'medium', historyCategory: p.status === 'met' ? 'economic_achievement' : 'government', causes: [`${Math.abs(p.spendPct)}% of GDP a year ${p.spendPct * f.cost < 0 ? 'saved' : 'spent'} on the plan`], consequences: [p.status === 'met' ? 'The government gains trust' : p.status === 'missed' ? 'The government loses trust' : 'Mixed reviews'] })
}

const WORDS: [string, RegExp][] = [
  ['debt', /\bdebt\b/i], ['jobs', /\b(?:jobs?|unemployment|employment)\b/i], ['schools', /\b(?:schools?|education)\b/i], ['health', /\b(?:health\w*|hospitals?)\b/i],
  ['climate', /\b(?:climate|clean\s+energy|green|emissions?|renewable\w*)\b/i], ['roads', /\b(?:roads?|infrastructure|regions?|regional)\b/i], ['growth', /\b(?:growth|industr\w+|economy|economic|development|modern\w*)\b/i],
]
const NUM: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }

registerOrders(
  {
    kind: 'national_plan', category: 'government', importance: 'major', prompt: 'national_plan|<growth, jobs, schools, health, climate, roads or debt> (quantity = years 2-10, percent = % of GDP a year)',
    parse: (t) => {
      if (!/\b(?:launch|start|adopt|announce|create|make|begin|introduce)\b.*\b(?:national|\w+[- ]year|development|economic)\s+(?:\w+\s+)?plan\b/i.test(t)) return null
      const y = t.match(/\b(\d+|two|three|four|five|six|seven|eight|nine|ten)[- ]years?\b/i)?.[1]?.toLowerCase()
      return { detail: WORDS.find(([, re]) => re.test(t.replace(/\b(?:development|economic)\s+plan\b/i, '')))?.[0] ?? 'growth', quantity: clamp(y ? (NUM[y] ?? Number(y)) : 5, 2, 10), percent: clamp(percentIn(t) ?? 0.5, 0.1, 3) }
    },
    label: (p) => `Start a ${p.quantity ?? 5}-year national plan: ${FOCUS[p.detail]?.label ?? p.detail}, ${p.percent ?? 0.5}% of GDP a year`,
    headline: (p, _w, A) => `${A} Unveils ${p.quantity ?? 5}-Year Plan for ${FOCUS[p.detail]?.label ?? 'Growth'}`,
    mood: () => 0.8,
    apply: (d, id, p, turn) => {
      const n = d.sim!.nations[id]
      const f = FOCUS[p.detail] ?? refuse(`A plan can be for ${Object.values(FOCUS).map((x) => x.label.toLowerCase()).join(', ')}.`)
      if (activePlan(n)) refuse(`A national plan ("${FOCUS[activePlan(n)!.focus].label}") is already running. "Cancel the national plan" first.`)
      const plan = startPlan(d, d.entities[id], n, p.detail, clamp(p.quantity ?? 5, 2, 10), clamp(p.percent ?? 0.5, 0.1, 3), turn)
      return `${f.metric} is ${f.fmt(plan.start)} today; the promise is ${f.fmt(plan.target)} in ${p.quantity ?? 5} years. ${p.detail === 'debt' ? `The budget saves ${plan.spendPct}% of GDP a year, which slows growth and is unpopular.` : `It costs ${plan.spendPct}% of GDP a year.`} At the end the result is compared with the promise, and voters will remember.`
    },
  },
  {
    kind: 'plan_cancel', category: 'government', prompt: 'plan_cancel (give up the running national plan)',
    parse: (t) => (/\b(?:cancel|abandon|end|stop|scrap|drop)\b.*\b(?:national|\w+[- ]year|development)\s+plan\b/i.test(t) ? {} : null),
    label: () => 'Cancel the national plan',
    headline: (_p, _w, A) => `${A} Abandons Its National Plan`,
    mood: () => -1.5,
    apply: (d, id) => {
      const n = d.sim!.nations[id]
      const p = activePlan(n) ?? refuse('No national plan is running.')
      p.status = 'cancelled'
      p.final = round(FOCUS[p.focus].read(d.entities[id], n, d), 3)
      applyBudget(n, undefined)
      return `The plan "${FOCUS[p.focus].label}" ends early, with ${Math.round(clamp(planProgress(p, p.final), 0, 1) * 100)}% of the way to its target covered. Its budget is freed.`
    },
  },
)
