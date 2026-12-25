import type { DevelopmentLoan, NationSim, RescueProgramme, WorldEntity, WorldState } from '@/domain/schemas'
import { BUDGET_LINES } from '@/domain/schemas'
import { budgetBalancePct } from '../modules/economy'
import { pushNews } from '../modules/news'
import { isAlive } from '@/igpt/context'
import { composeBonuses } from './budget'
import { moneyIn, refuse, registerOrders, usdText } from './civicOrders'
import { clamp, nextSimId, round } from './ids'

/**
 * Lenders of last resort. A country that markets no longer trust can ask the
 * International Monetary Fund for a three-year programme: cheap money in
 * instalments, each released only if the budget is on the agreed path. It
 * restores confidence and costs popularity. The World Bank lends poorer
 * countries smaller sums for one purpose at a time. All of it is debt.
 */
const REVIEW = 61
const YEARS3 = 365
const NOT_MEMBERS = new Set(['PRK', 'CUB', 'TWN', 'LIE', 'MCO', 'VAT', 'GAZ', 'PSE', 'CYN', 'SOL'])
export const LOAN_AREAS: Record<DevelopmentLoan['area'], string> = { education: 'schools', health: 'clinics and hospitals', roads: 'roads and railways', water: 'water supply', power: 'electricity' }

/** Why a country may or may not borrow; null = it may. */
export function rescueRefusal(state: WorldState, e: WorldEntity, n: NationSim, turn: number): string | null {
  if (n.rescue && (n.rescue.status === 'active' || n.rescue.status === 'suspended')) return 'A programme is already running.'
  if (NOT_MEMBERS.has(e.id) || e.kind !== 'country') return `${e.name} is not a member of the International Monetary Fund.`
  if (Object.values(state.sanctions).filter((s) => s.targetId === e.id && ['USA', 'DEU', 'FRA', 'GBR', 'JPN'].includes(s.actorId)).length >= 2) return 'The countries that lead the Fund have sanctions on you and would vote against a loan.'
  const f = n.finance
  const months = n.trade.importsUsd > 0 ? (n.trade.foreignReservesUsd / n.trade.importsUsd) * 12 : 12
  if (f && f.rating > 42 && months > 2.5) return `The Fund lends to countries in trouble. Yours can still borrow normally: its bonds yield ${f.bondYieldPct.toFixed(1)}%, and reserves cover ${months.toFixed(0)} months of imports.`
  if (n.rescue && turn - n.rescue.startTurn < 730 && n.rescue.status === 'cancelled') return 'The Fund will not return so soon after the last programme was cancelled.'
  return null
}

function begin(state: WorldState, e: WorldEntity, n: NationSim, turn: number): RescueProgramme {
  const total = Math.round(e.economy.gdpUsd * clamp(0.03 + (45 - (n.finance?.rating ?? 40)) * 0.0008, 0.02, 0.07))
  const bal = budgetBalancePct(e)
  const r: RescueProgramme = { startTurn: turn, endTurn: turn + YEARS3, totalUsd: total, paidUsd: 0, targetPct: round(Math.min(Math.max(bal + 0.5, -6), 0.5), 1), nextReview: turn + REVIEW, missed: 0, status: 'active' }
  n.rescue = r
  pay(e, n, r)
  n.bonuses.programmeRating = 9
  n.bonuses.programmeMood = -3
  // The Fund insists that interest rates are set by the bank, not the cabinet.
  if (n.finance && n.finance.independence < 0.6) n.finance.independence = 0.6
  delete n.bonuses.rateOrdered
  if (e.economy.gdpUsd > 60e9 || e.isPlayerControlled) pushNews(state, turn, `IMF Agrees ${usdText(total)} Rescue for ${e.name}`, `The International Monetary Fund will lend ${e.name} ${usdText(total)} over three years, in seven instalments. In return the government must bring its budget balance to ${r.targetPct}% of GDP within six months and keep improving it.`, [e.id], { category: 'economy', importance: e.economy.gdpUsd > 400e9 || e.isPlayerControlled ? 'major' : 'medium', historyCategory: 'economic_crisis', causes: [`Credit score of ${Math.round(n.finance?.rating ?? 0)} out of 100`, `Debt at ${Math.round(e.economy.debtToGdpPct)}% of GDP`], consequences: ['Budget cuts or higher taxes', 'Lower borrowing costs'] })
  return r
}
/** An instalment: half to the treasury, half to the reserves; all of it owed. */
function pay(e: WorldEntity, n: NationSim, r: RescueProgramme): void {
  const part = Math.min(r.totalUsd - r.paidUsd, Math.round(r.totalUsd / 7))
  if (part <= 0) return
  r.paidUsd += part
  e.economy.treasuryUsd += part / 2
  n.trade.foreignReservesUsd += part / 2
  e.economy.debtToGdpPct = clamp(e.economy.debtToGdpPct + (part / Math.max(1, e.economy.gdpUsd)) * 100, 0, 300)
}

export function advanceLending(state: WorldState, turn: number): void {
  const sim = state.sim
  if (!sim) return
  for (const e of Object.values(state.entities)) {
    const n = sim.nations[e.id]
    if (!n?.finance || !isAlive(e)) continue
    const auto = e.id !== state.playerEntityId || state.igpt.autopilot
    const r = n.rescue
    if (r && (r.status === 'active' || r.status === 'suspended')) review(state, e, n, r, turn)
    else if (auto && turn > 60 && n.finance.rating < 20 && turn - (n.bonuses.askedFund ?? -999) > 120) {
      n.bonuses.askedFund = turn
      if (!rescueRefusal(state, e, n, turn)) begin(state, e, n, turn)
    }
    // Cheap official money replaces dear bonds, a little every month.
    if (n.rescue?.status === 'active') e.debtInterestPct = round(Math.max(1, (e.debtInterestPct ?? 2) - 0.012), 4)
    else {
      n.bonuses.programmeRating = round((n.bonuses.programmeRating ?? 0) * 0.93)
      n.bonuses.programmeMood = round((n.bonuses.programmeMood ?? 0) * 0.85)
    }
    loans(state, e, n, turn, auto)
  }
}

function review(state: WorldState, e: WorldEntity, n: NationSim, r: RescueProgramme, turn: number): void {
  const auto = e.id !== state.playerEntityId || state.igpt.autopilot
  // Governments under a programme cut a little each month towards the target.
  if (auto && budgetBalancePct(e) < r.targetPct && n.finance) {
    const i = [BUDGET_LINES.indexOf('administration'), BUDGET_LINES.indexOf('welfare'), BUDGET_LINES.indexOf('infrastructure')][Math.floor(turn / 10) % 3]
    n.finance.adj[i] = round(Math.max(-3, n.finance.adj[i] - 0.15), 3)
  }
  if (turn < r.nextReview) return
  r.nextReview = turn + REVIEW
  const bal = budgetBalancePct(e)
  const told = e.economy.gdpUsd > 400e9 || e.isPlayerControlled
  if (bal >= r.targetPct - 0.3) {
    pay(e, n, r)
    r.status = 'active'
    r.missed = 0
    n.bonuses.programmeRating = 9
    r.targetPct = round(Math.min(r.targetPct + 0.4, 0.5), 1)
    if (turn >= r.endTurn) {
      r.status = 'completed'
      if (told) pushNews(state, turn, `${e.name} Completes IMF Programme`, `${e.name} has kept its promises for three years and leaves the care of the International Monetary Fund, having borrowed ${usdText(r.paidUsd)}.`, [e.id], { category: 'economy', importance: 'medium', historyCategory: 'economic_achievement', causes: ['Budget targets met'], consequences: ['A return to normal borrowing'] })
    } else if (e.isPlayerControlled) pushNews(state, turn, `IMF Releases Next Instalment to ${e.name}`, `The review found the budget on track at ${bal.toFixed(1)}% of GDP. The next target is ${r.targetPct}%.`, [e.id], { category: 'economy', importance: 'medium', historyCategory: 'economic_achievement' })
    return
  }
  r.missed += 1
  r.status = 'suspended'
  n.bonuses.programmeRating = r.missed > 1 ? -6 : 0
  if (r.missed >= 3) r.status = 'cancelled'
  if (told) pushNews(state, turn, r.status === 'cancelled' ? `IMF Walks Away From ${e.name}` : `IMF Withholds Money From ${e.name}`, `The budget balance is ${bal.toFixed(1)}% of GDP; ${r.targetPct}% was agreed. ${r.status === 'cancelled' ? 'After three failed reviews the programme is over.' : 'No more money will be paid until it is met.'}`, [e.id], { category: 'economy', importance: 'major', historyCategory: 'economic_crisis', causes: ['Budget target missed'], consequences: ['Higher borrowing costs'] })
}

// ------------------------------------------------------------- World Bank

const maxLoan = (e: WorldEntity) => clamp(e.economy.gdpUsd * 0.01, 5e7, 8e9)
export function loanRefusal(state: WorldState, e: WorldEntity, n: NationSim): string | null {
  if (NOT_MEMBERS.has(e.id) && e.id !== 'PSE' && e.id !== 'GAZ') return `${e.name} is not a member of the World Bank.`
  if (e.economy.gdpPerCapitaUsd > 14000) return 'The World Bank lends to poorer countries; yours is too rich to qualify.'
  if (Object.values(state.wars).some((w) => w.active && w.attackerIds.includes(e.id))) return 'The World Bank does not lend to a country that is waging a war.'
  if (e.economy.debtToGdpPct > 150) return 'Your debt is too high for another loan.'
  return (n.devLoans?.length ?? 0) >= 3 ? 'Three World Bank projects are already running, the most it will support at once.' : null
}
function lend(state: WorldState, e: WorldEntity, n: NationSim, area: DevelopmentLoan['area'], usd: number, turn: number): void {
  n.devLoans = [...(n.devLoans ?? []), { id: nextSimId(state, 'WB'), area, usd: Math.round(usd), startTurn: turn, endTurn: turn + YEARS3 }]
  e.economy.debtToGdpPct = clamp(e.economy.debtToGdpPct + (usd / Math.max(1, e.economy.gdpUsd)) * 100, 0, 300)
}
/** The money is spent on its purpose over three years; corruption takes a cut. */
function loans(state: WorldState, e: WorldEntity, n: NationSim, turn: number, auto: boolean): void {
  if (auto && turn % 240 < 10 && !loanRefusal(state, e, n) && e.economy.gdpPerCapitaUsd < 7000 && (n.devLoans?.length ?? 0) < 1) {
    const s = n.society
    const need: [DevelopmentLoan['area'], number][] = [['education', 60 - (s?.educationQuality ?? 50)], ['health', 62 - (s?.healthAccess ?? 50)], ['water', (n.climate?.waterStress ?? 20) - 50], ['roads', 15], ['power', (n.bonuses.energyShortage ?? 0) * 300]]
    lend(state, e, n, need.sort((a, b) => b[1] - a[1])[0][0], maxLoan(e) * 0.6, turn)
  }
  if (!n.devLoans?.length) return
  for (const l of n.devLoans) {
    const usd = (l.usd / 36) * (1 - n.politics.corruption / 180)
    const perHead = usd / Math.max(1, e.population.total)
    const pct = (usd * 12 * 100) / Math.max(1, e.economy.gdpUsd)
    const s = n.society
    if (l.area === 'education' && s) { s.educationQuality = round(clamp(s.educationQuality + pct * 0.12, 0, 97), 3); s.education0 = round(s.education0 + pct * 0.06, 3) }
    else if (l.area === 'health' && s) { s.healthAccess = round(clamp(s.healthAccess + pct * 0.12, 0, 99), 3); s.health0 = round(s.health0 + pct * 0.08, 3); n.infra.hospitals = round(n.infra.hospitals + usd / 6e7, 2) }
    else if (l.area === 'roads') { n.infra.roadKm = round(n.infra.roadKm + usd / 1.2e6, 1); n.infra.railKm = round(n.infra.railKm + usd / 4e7, 1) }
    else if (l.area === 'water' && n.climate) n.climate.waterWorks = round(clamp(n.climate.waterWorks + pct * 0.25, 0, 60), 3)
    else if (l.area === 'power') n.infra.solarGw = round(n.infra.solarGw + usd / 9e8, 3)
    n.bonuses.loanPerHead = round(perHead, 3)
  }
  const done = n.devLoans.filter((l) => turn >= l.endTurn)
  n.devLoans = n.devLoans.filter((l) => turn < l.endTurn)
  if (e.isPlayerControlled) for (const l of done) pushNews(state, turn, `World Bank Project Completed in ${e.name}`, `The ${usdText(l.usd)} project for ${LOAN_AREAS[l.area]} is finished.`, [e.id], { category: 'economy', importance: 'medium', historyCategory: 'infrastructure', causes: ['A World Bank loan'] })
}

registerOrders(
  {
    kind: 'imf_ask', category: 'economy', importance: 'major', prompt: 'imf_ask (ask the IMF for a rescue loan)',
    // In a declared financial crisis a "bailout" is one of its own answers (crises.ts).
    parse: (t, { world, me }) => (!(/\bbail/i.test(t) && Object.values(world.sim?.crises ?? {}).some((c) => c.status === 'active' && ['economic_collapse', 'financial_crisis'].includes(c.kind) && c.partyIds[0] === me.id)) && /\b(?:imf|international\s+monetary\s+fund)\b/i.test(t) && !/\b(?:leave|quit|cancel|end|exit|reject|withdraw|join)\b/i.test(t) && /\b(?:ask|request|seek|borrow|get|apply|take|loan|bail|help|programme|program)\b/i.test(t) ? {} : null),
    label: () => 'Ask the International Monetary Fund for a rescue programme',
    apply: (d, id, _p, turn) => {
      const e = d.entities[id]
      const n = d.sim!.nations[id]
      const no = rescueRefusal(d, e, n, turn)
      if (no) refuse(no)
      const r = begin(d, e, n, turn)
      composeBonuses(n)
      return `The Fund agrees to lend ${usdText(r.totalUsd)} over three years; the first ${usdText(r.paidUsd)} arrives now. In six months it checks that the budget balance is at least ${r.targetPct}% of GDP (today ${budgetBalancePct(e).toFixed(1)}%). The central bank becomes more independent, markets calm down, and the public resents the conditions.`
    },
  },
  {
    kind: 'imf_leave', category: 'economy', importance: 'major', prompt: 'imf_leave (end the IMF programme)',
    parse: (t) => (/\b(?:imf|international\s+monetary\s+fund)\b/i.test(t) && /\b(?:leave|quit|cancel|end|exit|reject)\b/i.test(t) ? {} : null),
    label: () => 'End the IMF programme',
    headline: (_p, _w, A) => `${A} Breaks Off Its IMF Programme`,
    mood: () => 2.5,
    apply: (d, id) => {
      const n = d.sim!.nations[id]
      const r = n.rescue
      if (!r || (r.status !== 'active' && r.status !== 'suspended')) refuse('No IMF programme is running.')
      n.rescue!.status = 'cancelled'
      n.bonuses.programmeRating = -8
      n.bonuses.programmeMood = 0
      return `The programme ends with ${usdText(n.rescue!.paidUsd)} of ${usdText(n.rescue!.totalUsd)} paid out, all of which is still owed. The public approves; investors do not, and borrowing will cost more.`
    },
  },
  {
    kind: 'world_bank', category: 'economy', prompt: 'world_bank|education, |health, |roads, |water or |power (quantity = USD; loan for poorer countries)',
    parse: (t) => {
      if (!/\bworld\s+bank\b/i.test(t) || /\b(?:join|leave)\b/i.test(t)) return null
      const area = /\b(?:school|educat)/i.test(t) ? 'education' : /\b(?:health|hospital|clinic)/i.test(t) ? 'health' : /\bwater|irrigat/i.test(t) ? 'water' : /\b(?:power|electric|energy|solar)/i.test(t) ? 'power' : 'roads'
      return { detail: area, quantity: moneyIn(t) }
    },
    label: (p) => `Ask the World Bank for ${p.quantity ? usdText(p.quantity) : 'a loan'} for ${LOAN_AREAS[p.detail as DevelopmentLoan['area']] ?? 'development'}`,
    headline: (p, _w, A) => `World Bank to Finance ${A}'s ${(LOAN_AREAS[p.detail as DevelopmentLoan['area']] ?? 'development').replace(/^\w/, (x) => x.toUpperCase())}`,
    mood: () => 0.8,
    apply: (d, id, p, turn) => {
      const e = d.entities[id]
      const n = d.sim!.nations[id]
      const no = loanRefusal(d, e, n)
      if (no) refuse(no)
      const area = p.detail as DevelopmentLoan['area']
      if (!LOAN_AREAS[area]) refuse('The World Bank finances schools, health, roads, water or electricity.')
      const usd = Math.min(p.quantity ?? maxLoan(e) * 0.6, maxLoan(e))
      lend(d, e, n, area, usd, turn)
      return `The World Bank lends ${usdText(usd)}${p.quantity && usd < p.quantity ? ` (the most it offers a country of this size)` : ''} for ${LOAN_AREAS[area]}, spent over three years. It adds to the public debt, and corruption will swallow about ${Math.round((n.politics.corruption / 180) * 100)}% of it.`
    },
  },
)
