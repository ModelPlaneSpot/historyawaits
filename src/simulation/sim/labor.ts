import type { NationLabor, NationSim, WorldEntity, WorldState } from '@/domain/schemas'
import { pushNews } from '../modules/news'
import { isAlive } from '@/igpt/context'
import { composeBonuses } from './budget'
import { percentIn, refuse, registerOrders } from './civicOrders'
import { SECTOR_INFO } from './companies'
import { registerNationUpgrade } from './core'
import { clamp, drift, hash01, round } from './ids'

/**
 * The labour market, monthly. Pay follows output per worker, prices and how
 * scarce workers are. When prices run ahead of pay, workers grow angry, and
 * where unions are strong anger becomes strikes that stop part of the
 * economy until someone gives way. A minimum wage lifts the poorest and,
 * above about 60% of the median wage, starts to cost jobs.
 */
const MONTH = 10 / 121.75
/** Minimum wage as % of the median, approximate (OECD, 2023-24); 0 = none set by law. */
const MIN_WAGE: Record<string, number> = { USA: 25, FRA: 62, GBR: 62, DEU: 52, ESP: 60, PRT: 68, KOR: 61, JPN: 47, TUR: 72, BRA: 58, MEX: 68, POL: 60, CAN: 50, AUS: 53, NLD: 50, ISR: 50, CHL: 72, COL: 90, NZL: 68, GRC: 51, BEL: 48, IRL: 50, CZE: 43, HUN: 47, ROU: 56, CHN: 40, IND: 45, RUS: 40, ZAF: 55, IDN: 65, ITA: 0, DNK: 0, SWE: 0, NOR: 0, FIN: 0, AUT: 0, ISL: 0, CHE: 0, SGP: 0, ARE: 0, QAT: 0 }
/** Employees in unions, %, approximate (OECD/ILO, latest). */
const UNIONS: Record<string, number> = { ISL: 91, DNK: 67, SWE: 65, FIN: 59, NOR: 50, BEL: 49, ITA: 32, CAN: 29, AUT: 26, IRL: 25, ISR: 25, GBR: 22, DEU: 16, JPN: 16, NLD: 15, ZAF: 29, ARG: 28, BRA: 13, IND: 13, KOR: 13, AUS: 13, ESP: 13, POL: 11, TUR: 10, FRA: 11, USA: 10, MEX: 12, CHN: 44, RUS: 27, SAU: 0, ARE: 0, QAT: 0, PRK: 0 }
const PROTECTION: Record<string, number> = { USA: 15, GBR: 35, FRA: 70, DEU: 65, ITA: 68, ESP: 60, NLD: 66, SWE: 62, DNK: 40, JPN: 50, KOR: 55, IND: 60, CHN: 55, BRA: 58, CAN: 30, AUS: 40, CHE: 35, SGP: 15, ISR: 45, PRT: 72, TUR: 55, ARG: 70, MEX: 52 }

registerNationUpgrade(14, (_s, e, n) => {
  if (n.labor) return
  const min = MIN_WAGE[e.id] ?? 45
  const protection = PROTECTION[e.id] ?? 45
  n.labor = { minWagePct: min, minWage0: min, realWage: 1, wageGrowthPct: round(e.economy.inflationPct + clamp(e.economy.growthRatePct * 0.5, 0, 3)), productivity: 1, unionPct: UNIONS[e.id] ?? 15, protection, protection0: protection, workWeek: 40, anger: 15, strike: null, strikesTotal: 0, history: [1] }
})

/** Strikes are tolerated, and unions free to call them. */
const freeUnions = (e: WorldEntity) => (e.government.type === 'democracy' ? 1 : 0.25)
export const strikeName = (s: { sector: string }): string => (s.sector === 'general' ? 'General strike' : `${SECTOR_INFO[s.sector as keyof typeof SECTOR_INFO]?.label ?? s.sector} strike`)

export function advanceLabor(state: WorldState, turn: number, rng: () => number): void {
  const sim = state.sim
  if (!sim) return
  for (const e of Object.values(state.entities)) {
    const n = sim.nations[e.id]
    const l = n?.labor
    if (!l || !isAlive(e) || !n.finance) continue
    const b = n.bonuses
    const ec = e.economy
    const force = Math.max(1, b.force ?? e.population.total * 0.4)
    const perWorker = n.finance.realGdpUsd / (force * (1 - ec.unemploymentRatePct / 100))
    b.perWorker0 ??= perWorker
    const was = l.productivity
    l.productivity = round(perWorker / b.perWorker0, 4)
    b.outputTrend = round(drift(b.outputTrend ?? 1, clamp((l.productivity / was - 1) / MONTH, -0.1, 0.15) * 100, 0.06), 3)
    // Pay: expected prices, output per worker, and how scarce workers are.
    // It corrects slowly when it has fallen behind (or run ahead).
    const scarcity = clamp(((b.unemployment0 ?? 6) - ec.unemploymentRatePct) * 0.35, -2, 2)
    const behind = clamp((l.productivity / l.realWage - 1) * 100, -40, 40)
    // Employers stop paying for past inflation sooner than workers forget it.
    const strength = behind < 0 ? 0.3 : 0.12 + l.unionPct * 0.002
    b.priceMemory = round(drift(b.priceMemory ?? ec.inflationPct, ec.inflationPct, ec.inflationPct < (b.priceMemory ?? 0) ? 0.25 : 0.1), 3)
    const pay = b.priceMemory + b.outputTrend + scarcity + behind * strength + (b.payDeal ?? 0)
    b.payDeal = round((b.payDeal ?? 0) * 0.85, 3)
    l.wageGrowthPct = round(drift(l.wageGrowthPct, clamp(pay, -5, 80), 0.3))
    l.realWage = round(clamp(l.realWage * (1 + ((l.wageGrowthPct - ec.inflationPct) / 100) * MONTH), 0.2, 10), 4)
    b.wageInflation = round(clamp((scarcity - behind * 0.02 + (b.payDeal ?? 0)) * 0.12, -0.3, 1), 3)

    // The minimum wage erodes with pay, and the rest of its effects.
    const jobs = Math.max(0, l.minWagePct - Math.max(60, l.minWage0)) * 0.06
    b.minWageJobs = round(drift(b.minWageJobs ?? 0, jobs, 0.1), 3)
    ec.unemploymentRatePct = clamp(ec.unemploymentRatePct + (b.minWageJobs ?? 0) * 0.02, 0, 60)
    b.minWageGini = round(-clamp((l.minWagePct - l.minWage0) * 0.04, -2, 1.6), 3)
    // Looser rules speed up hiring and firing: a little growth, less security.
    const hours = (l.workWeek - 40) * 0.05
    b.laborLawGrowth = round(clamp((l.protection0 - l.protection) * 0.006 + hours, -0.8, 0.5), 3)

    // Anger, and what it turns into.
    const target = clamp(12 + Math.max(0, behind) * 3 + Math.max(0, ec.inflationPct - l.wageGrowthPct) * 2.5 + (l.protection0 - l.protection) * 0.4 + (l.workWeek - 40) * 2 + (35 - n.politics.approval) * 0.4, 0, 100)
    l.anger = round(drift(l.anger, target, 0.15), 1)
    b.laborMood = round(clamp((l.realWage / Math.max(0.2, l.productivity) - 1) * 25 + (l.minWagePct - l.minWage0) * 0.05 + (l.protection - l.protection0) * 0.04 - (l.strike ? 1.5 : 0), -5, 3), 2)
    if (l.strike) endStrike(state, e, n, l, turn)
    else if (rng() < (l.anger / 100) ** 2 * (0.02 + l.unionPct / 700) * freeUnions(e)) startStrike(state, e, n, l, turn, rng)
    b.strikeGrowth = l.strike ? (l.strike.sector === 'general' ? -2.2 : -0.7) : round((b.strikeGrowth ?? 0) * 0.5, 2)
    l.history.push(l.realWage)
    if (l.history.length > 60) l.history.splice(0, l.history.length - 60)
    aiLabor(state, e, n, l, turn)
    composeBonuses(n)
  }
}

function startStrike(state: WorldState, e: WorldEntity, n: NationSim, l: NationLabor, turn: number, rng: () => number): void {
  const firms = Object.values(state.sim!.companies ?? {}).filter((c) => c.countryId === e.id && c.status === 'active').sort((a, b) => b.employees - a.employees)
  const general = l.anger > 60 && rng() < 0.3
  const sector = general || !firms.length ? 'general' : firms[Math.floor(rng() * Math.min(5, firms.length))].sector
  const force = n.bonuses.force ?? e.population.total * 0.4
  const workers = Math.round(force * (sector === 'general' ? 0.12 : 0.015) * (0.6 + l.unionPct / 60))
  const demandPct = round(clamp(l.wageGrowthPct + 3 + l.anger * 0.08, 3, 60), 1)
  l.strike = { sector, startTurn: turn, endTurn: turn + (sector === 'general' ? 10 : 20) + Math.floor(rng() * 20), demandPct, workers }
  l.strikesTotal += 1
  for (const c of firms) if (sector === 'general' || c.sector === sector) c.cash = Math.round(c.cash - c.revenue * 0.01)
  const big = e.economy.gdpUsd > 400e9 || e.isPlayerControlled
  if (big) pushNews(state, turn, `${sector === 'general' ? 'General Strike' : `${SECTOR_INFO[sector as keyof typeof SECTOR_INFO].label} Workers Strike`} in ${e.name}`, `About ${workers.toLocaleString()} workers have stopped work in ${e.name}, demanding pay rises of ${demandPct}%. Prices are rising ${e.economy.inflationPct.toFixed(1)}% a year and pay ${l.wageGrowthPct.toFixed(1)}%.${e.isPlayerControlled ? ' You can "meet the strikers\' demands", "break the strike", or wait it out.' : ''}`, [e.id], { category: 'economy', importance: e.isPlayerControlled ? 'major' : 'medium', historyCategory: 'protest', causes: [`Real pay is ${Math.abs(Math.round((l.realWage / l.productivity - 1) * 100))}% ${l.realWage < l.productivity ? 'behind' : 'ahead of'} output per worker`, `Inflation of ${e.economy.inflationPct.toFixed(1)}%`], consequences: ['Lost output'] })
}

/** Strikes that nobody settles end by themselves, with part of the demand. */
function endStrike(state: WorldState, e: WorldEntity, n: NationSim, l: NationLabor, turn: number): void {
  if (!l.strike || turn < l.strike.endTurn) return
  settle(n, l, 0.4)
  if (e.isPlayerControlled) pushNews(state, turn, `Strike Ends in ${e.name}`, `Workers in ${e.name} are back at work after accepting part of the pay rise they asked for.`, [e.id], { category: 'economy', importance: 'minor', historyCategory: 'protest' })
}
function settle(n: NationSim, l: NationLabor, share: number): number {
  const s = l.strike!
  const extra = Math.max(0, s.demandPct - l.wageGrowthPct) * share * (s.sector === 'general' ? 1 : 0.3)
  n.bonuses.payDeal = round((n.bonuses.payDeal ?? 0) + extra)
  l.anger = clamp(l.anger - 15 - 25 * share, 0, 100)
  l.strike = null
  return extra
}

/** AI governments settle or break strikes, and adjust the minimum wage. */
function aiLabor(state: WorldState, e: WorldEntity, n: NationSim, l: NationLabor, turn: number): void {
  if (e.id === state.playerEntityId && !state.igpt.autopilot) return
  if (l.strike && turn - l.strike.startTurn >= 10) {
    if (e.government.type === 'democracy') settle(n, l, 0.6)
    else breakUp(e, l)
  }
  // A review every other year: raised by the left or where it fell behind.
  if (l.minWagePct > 0 && (turn + Math.floor(hash01(e.id) * 240)) % 240 < 10) {
    const party = e.parties.find((p) => p.id === e.government.rulingPartyId)
    const left = ((party?.ideology.economicLeft ?? 50) - 50) / 50
    l.minWagePct = round(clamp(l.minWagePct + left * 3 - (e.economy.unemploymentRatePct > 12 ? 2 : 0), 15, 95), 1)
  }
}
function breakUp(e: WorldEntity, l: NationLabor): void {
  l.anger = clamp(l.anger + 12, 0, 100)
  l.strike = null
  e.population.unrest = clamp(e.population.unrest + 5, 0, 100)
  e.government.stability = clamp(e.government.stability - 2, 0, 100)
}

const laborOf = (s: WorldState, id: string): NationLabor => s.sim!.nations[id].labor ?? refuse('There is no labour data for this country yet.')

registerOrders(
  {
    kind: 'min_wage', category: 'economy', prompt: 'min_wage (percent = minimum wage as % of the median wage, 0 abolishes it)',
    parse: (t, { me, world }) => {
      if (!/\bminimum\s+wage\b/i.test(t)) return null
      if (/\b(?:abolish|scrap|remove|end)\b/i.test(t)) return { percent: 0 }
      const now = world.sim?.nations[me.id]?.labor?.minWagePct ?? 45
      const v = percentIn(t)
      const down = /\b(?:cut|lower|reduce|decrease)\b/i.test(t)
      if (/\bto\s+[\d.]+/i.test(t) && v != null) return { percent: clamp(v, 0, 120) }
      if (/\b(?:raise|increase|hike|lift|boost|cut|lower|reduce|decrease)\b/i.test(t)) return { percent: round(clamp((now || 40) * (1 + ((down ? -1 : 1) * (v ?? 10)) / 100), 0, 120), 1) }
      return v != null ? { percent: clamp(v, 0, 120) } : /\b(?:introduce|create|set)\b/i.test(t) ? { percent: 50 } : null
    },
    label: (p) => (p.percent ? `Set the minimum wage to ${p.percent}% of the median wage` : 'Abolish the minimum wage'),
    headline: (p, _w, A) => (p.percent ? `${A} Sets Minimum Wage at ${p.percent}% of Median Pay` : `${A} Abolishes the Minimum Wage`),
    lean: (p, s, id) => { const d = (p.percent ?? 0) - (s.sim?.nations[id]?.labor?.minWagePct ?? 0); return Math.abs(d) > 6.5 ? Math.sign(d) * 0.8 : null },
    mood: (p, s, id) => clamp(((p.percent ?? 0) - (s.sim?.nations[id]?.labor?.minWagePct ?? 0)) * 0.2, -6, 3),
    apply: (d, id, p) => {
      const l = laborOf(d, id)
      const before = l.minWagePct
      if (Math.abs(before - (p.percent ?? 0)) < 0.05) refuse(before ? `The minimum wage is already ${before}% of the median wage.` : 'There is no minimum wage to abolish.')
      l.minWagePct = round(p.percent ?? 0, 1)
      return `The minimum wage goes from ${before ? `${before}%` : 'none'} to ${l.minWagePct ? `${l.minWagePct}%` : 'none'} of the median wage. ${l.minWagePct > before ? `Inequality and poverty will ease.${l.minWagePct > Math.max(60, l.minWage0) ? ' At this level some employers will cut jobs.' : ''}` : 'Hiring gets cheaper, and the lowest-paid lose out.'}`
    },
  },
  {
    kind: 'strike_settle', category: 'economy', prompt: 'strike_settle (meet the strikers\' demands)',
    parse: (t) => (/\b(?:meet|accept|agree\s+to|grant)\b.*\b(?:striker|union|worker)s?\W*\s*(?:demand|pay)/i.test(t) || /\b(?:settle|end|resolve)\s+the\s+strike/i.test(t) || /\bnegotiate\s+with\s+(?:the\s+)?(?:strikers|unions|workers)/i.test(t) ? {} : null),
    label: () => 'Meet the strikers\' demands',
    headline: (_p, _w, A) => `${A} Agrees Pay Deal to End Strike`,
    mood: () => 1.5,
    apply: (d, id) => {
      const l = laborOf(d, id)
      const s = l.strike ?? refuse('No strike is under way.')
      const e = d.entities[id]
      const n = d.sim!.nations[id]
      const cost = Math.round(e.economy.gdpUsd * (s.sector === 'general' ? 0.002 : 0.0004))
      e.economy.treasuryUsd -= cost
      const extra = settle(n, l, 0.9)
      n.bonuses.strikeGrowth = 0
      composeBonuses(n)
      return `The ${strikeName(s).toLowerCase()} is over. Pay rises faster by about ${extra.toFixed(1)}% for a while, which will push prices up a little, and the state adds $${(cost / 1e6).toFixed(0)} million to the deal.`
    },
  },
  {
    kind: 'strike_break', category: 'government', importance: 'major', prompt: 'strike_break (use police to end the strike)',
    parse: (t) => (/\b(?:break|crush|ban|outlaw|suppress)\s+(?:up\s+)?(?:the\s+|all\s+)?strikes?\b/i.test(t) ? {} : null),
    label: () => 'Break the strike by force of law',
    headline: (_p, _w, A) => `${A}'s Government Breaks Strike`,
    mood: () => -4,
    apply: (d, id) => {
      const l = laborOf(d, id)
      const s = l.strike ?? refuse('No strike is under way.')
      const n = d.sim!.nations[id]
      breakUp(d.entities[id], l)
      n.bonuses.strikeGrowth = 0
      composeBonuses(n)
      return `The government orders the workers back and the ${strikeName(s).toLowerCase()} ends without a pay deal. The unions are furious: unrest rises, and the next strike becomes more likely.`
    },
  },
  {
    kind: 'labor_law', category: 'economy', prompt: 'labor_law|strengthen or labor_law|loosen (worker protection laws)',
    parse: (t) => {
      const about = /\b(?:labou?r\s+(?:law|rule|market|protection|code)s?|workers?'?\s+(?:rights|protections?)|employment\s+(?:law|protection)s?|hiring\s+and\s+firing|union\s+rights)\b/i.test(t)
      if (!about) return null
      if (/\b(?:strengthen|improve|expand|protect|raise|tighten|more)\b/i.test(t)) return { detail: 'strengthen' }
      return /\b(?:loosen|weaken|relax|reform|deregulate|liberali[sz]e|cut|reduce|flexib)/i.test(t) ? { detail: 'loosen' } : null
    },
    label: (p) => (p.detail === 'loosen' ? 'Loosen labour laws' : 'Strengthen worker protection'),
    headline: (p, _w, A) => (p.detail === 'loosen' ? `${A} Loosens Labour Laws` : `${A} Strengthens Workers' Rights`),
    lean: (p) => (p.detail === 'loosen' ? -0.9 : 0.8),
    mood: (p) => (p.detail === 'loosen' ? -4 : 1.5),
    apply: (d, id, p) => {
      const l = laborOf(d, id)
      const before = l.protection
      l.protection = clamp(before + (p.detail === 'loosen' ? -15 : 15), 0, 100)
      if (l.protection === before) refuse(p.detail === 'loosen' ? 'There are hardly any labour rules left to loosen.' : 'Workers are already protected as far as the law can go.')
      return `Worker protection goes from ${before} to ${l.protection} out of 100. ${p.detail === 'loosen' ? 'Firms hire more easily and growth gains a little, but workers feel less secure and strikes become likelier.' : 'Jobs are safer and unions calmer, at a small cost in growth.'}`
    },
  },
  {
    kind: 'work_week', category: 'economy', prompt: 'work_week (quantity = hours per week)',
    parse: (t) => {
      const m = t.match(/\b(\d{2})[\s-]*hours?(?:\s+(?:work(?:ing|week)?|week)|\b)/i)
      return m && /\bwork(?:ing)?[\s-]*week\b|\bhour\s+week\b/i.test(t) ? { quantity: Number(m[1]) } : null
    },
    label: (p) => `Set the working week to ${p.quantity} hours`,
    headline: (p, _w, A) => `${A} Moves to a ${p.quantity}-Hour Week`,
    lean: (p, s, id) => { const d = (s.sim?.nations[id]?.labor?.workWeek ?? 40) - (p.quantity ?? 40); return d ? Math.sign(d) * 0.8 : null },
    mood: (p, s, id) => clamp(((s.sim?.nations[id]?.labor?.workWeek ?? 40) - (p.quantity ?? 40)) * 0.6, -6, 3),
    apply: (d, id, p) => {
      const l = laborOf(d, id)
      const h = p.quantity ?? 40
      if (h < 28 || h > 60) refuse('The working week can be set between 28 and 60 hours.')
      if (h === l.workWeek) refuse(`The working week is already ${h} hours.`)
      const before = l.workWeek
      l.workWeek = h
      return `The standard working week goes from ${before} to ${h} hours. ${h < before ? 'Workers are pleased; output grows a little more slowly.' : 'Output grows a little faster, and workers are angry about it.'}`
    },
  },
)
