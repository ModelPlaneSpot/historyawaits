import type { NationInvestment, NationSim, WorldEntity, WorldState } from '@/domain/schemas'
import { adjustOpinion } from '../modules/diplomacy'
import { pushNews } from '../modules/news'
import { isAlive } from '@/igpt/context'
import { composeBonuses } from './budget'
import { recordFdi } from './fdiWorld'
import { refuse, registerOrders, usdText } from './civicOrders'
import { registerNationUpgrade } from './core'
import { clamp, drift, round } from './ids'

/**
 * Investment between countries, monthly. Firms and savers in richer
 * countries invest abroad; the money goes where markets are large and
 * growing, laws welcoming and government steady, more to friends and
 * neighbours and never through sanctions. Every dollar that leaves one
 * country arrives in another. Short-term money ("hot money") chases interest
 * rates and flees bad news, straining the reserves of weak countries.
 */
const MONTH = 10 / 121.75
/** Investment abroad a year, $ billion: roughly the 2021-2023 average of
 *  UNCTAD's World Investment Report (countries that serve only as tax
 *  conduits are set lower). Other countries follow the general formula. */
/** Where some large investors' money leans beyond their own region (China's
 *  loans and plants across Africa and Asia, Japan's and Korea's in Asia,
 *  the Gulf's in Africa and Asia). */
const LEANS: Record<string, Record<string, number>> = { CHN: { Africa: 3, Asia: 1.4, Americas: 0.8 }, JPN: { Asia: 1.2 }, KOR: { Asia: 1.5 }, SAU: { Africa: 1.8, Asia: 1.3 }, ARE: { Africa: 2, Asia: 1.3 }, QAT: { Africa: 1.5 }, TUR: { Africa: 1.5 }, IND: { Africa: 1.6 }, FRA: { Africa: 1.5 } }
const OUT_REAL: Record<string, number> = { USA: 350, JPN: 170, CHN: 150, DEU: 120, CAN: 90, GBR: 60, KOR: 60, FRA: 50, SGP: 40, CHE: 35, NLD: 35, SWE: 35, IRL: 30, ESP: 30, SAU: 25, ITA: 25, ARE: 22, AUS: 20, TWN: 20, BEL: 20, BRA: 20, IND: 15, NOR: 15, DNK: 15, MYS: 15, THA: 15, RUS: 10, MEX: 10, AUT: 10, ISR: 10, KWT: 10, CHL: 10, FIN: 8, POL: 7, IDN: 7, TUR: 6, QAT: 6, ZAF: 5 }
const OPEN: Record<string, number> = { SGP: 95, IRL: 92, NLD: 90, LUX: 95, GBR: 85, USA: 78, HKG: 95, ARE: 85, CHE: 84, DEU: 74, FRA: 72, IND: 55, CHN: 42, RUS: 22, IRN: 12, PRK: 0, CUB: 15, SAU: 50, BRA: 60, MEX: 68, JPN: 62, KOR: 66, ISR: 76, VNM: 65, POL: 74 }

registerNationUpgrade(16, (_s, e, n) => {
  if (n.investment) return
  const gdp = e.economy.gdpUsd
  const pc = e.economy.gdpPerCapitaUsd
  const open = OPEN[e.id] ?? round(clamp(35 + Math.log10(Math.max(500, pc) / 500) * 22 - (e.government.type === 'democracy' ? 0 : 10), 10, 85), 0)
  n.investment = { inStock: Math.round(gdp * open * 0.008), outStock: Math.round(gdp * clamp(pc / 90000, 0.02, 0.6)), inFlow: 0, outFlow: 0, hotStock: Math.round(gdp * clamp(pc / 80000, 0.03, 0.6)), hotFlow: 0, openness: open, open0: open, controls: ['CHN', 'RUS', 'IRN', 'PRK', 'EGY', 'NGA', 'ARG'].includes(e.id), from: [], to: [] }
})

/** How good a place this is to invest in, for its size (about 0.2 to 3). */
export function appeal(e: WorldEntity, n: NationSim): number {
  const v = n.investment!
  const f = n.finance
  const poor = clamp(1.3 - e.economy.gdpPerCapitaUsd / 120000, 0.7, 1.3)
  return poor * Math.exp(clamp(
    (v.openness - 60) * 0.02 + (e.government.stability - 55) * 0.012 - (n.politics.corruption - 40) * 0.006 + (e.economy.growthRatePct - 2) * 0.07 - (e.economy.taxRatePct - 28) * 0.008 +
      ((f?.rating ?? 55) - 55) * 0.006 + ((n.society?.educationQuality ?? 50) - 50) * 0.004 + (n.bonuses.zonePull ?? 0) - (e.population.unrest - 25) * 0.008 - (v.controls ? 0.25 : 0) - (n.epidemic ? n.epidemic.measures * 0.12 : 0), -3, 2))
}

export function advanceInvestment(state: WorldState, turn: number): void {
  const sim = state.sim
  if (!sim) return
  const live = Object.values(state.entities).filter((e) => isAlive(e) && sim.nations[e.id]?.investment)
  const atWar = new Set(Object.values(state.wars).filter((w) => w.active).flatMap((w) => [...w.attackerIds, ...w.defenderIds]))
  const pull = live.map((e) => Math.pow(Math.max(1, e.economy.gdpUsd), 0.85) * appeal(e, sim.nations[e.id]) * (atWar.has(e.id) ? 0.4 : 1))
  const into = new Map<string, [string, number][]>()
  // The 40 largest investors choose partner by partner; that is nearly all of it.
  const sources = [...live].map((e) => {
    const b = sim.nations[e.id].bonuses
    const raw = e.economy.gdpUsd * clamp(0.004 + e.economy.gdpPerCapitaUsd / 3.2e6, 0.001, 0.035) * (sim.nations[e.id].investment!.controls ? 0.5 : 1)
    // The first month sets each large investor to its real yearly outflow; after that it moves with the economy.
    if (b.fdiOutCal == null) b.fdiOutCal = OUT_REAL[e.id] ? round(clamp((OUT_REAL[e.id] * 1e9) / Math.max(1, raw), 0.05, 5), 4) : 1
    return { e, usd: raw * b.fdiOutCal * clamp(1 + (e.economy.growthRatePct - 2) * 0.05, 0.4, 1.4) }
  }).sort((a, b) => b.usd - a.usd).slice(0, 40)
  const blocked = new Set(Object.values(state.sanctions).flatMap((s) => [`${s.actorId}|${s.targetId}`, `${s.targetId}|${s.actorId}`]))
  const chosen = new Set(sources.map((s) => s.e.id))
  for (const { e: src, usd } of sources) {
    const opinion = new Map(src.relations.map((r) => [r.otherEntityId, r.opinion]))
    const region = (src as { region?: string }).region
    let sum = 0
    const w = live.map((to, i) => {
      if (to.id === src.id || blocked.has(`${src.id}|${to.id}`)) return 0
      const o = opinion.get(to.id) ?? 0
      const toRegion = (to as { region?: string }).region
      const x = o < -60 ? 0 : pull[i] * clamp(1 + o / 80, 0.1, 2.2) * (toRegion === region ? 1.8 : 1) * (LEANS[src.id]?.[toRegion ?? ''] ?? 1)
      sum += x
      return x
    })
    const v = sim.nations[src.id].investment!
    const top: [string, number][] = []
    live.forEach((to, i) => {
      if (w[i] <= 0 || sum <= 0) return
      const m = (usd * w[i]) / sum
      const list = into.get(to.id) ?? []
      list.push([src.id, m])
      into.set(to.id, list)
      top.push([to.id, Math.round(m)])
    })
    v.outFlow = Math.round(usd)
    v.outStock = Math.round(v.outStock * (1 - 0.03 * MONTH) + usd * MONTH)
    v.to = top.sort((a, b) => b[1] - a[1]).slice(0, 5)
  }
  recordFdi(state, turn, into)
  const us = sim.nations.USA?.finance
  const usReal = us ? us.policyRatePct - (state.entities.USA?.economy.inflationPct ?? 2) : 1
  for (const e of live) {
    const n = sim.nations[e.id]
    const v = n.investment!
    const b = n.bonuses
    if (!chosen.has(e.id)) { v.outFlow = 0; v.to = [] }
    const list = (into.get(e.id) ?? []).sort((a, c) => c[1] - a[1])
    const flow = list.reduce((a, x) => a + x[1], 0)
    v.inFlow = Math.round(flow)
    v.from = list.slice(0, 5).map(([id, usd]) => [id, Math.round(usd)])
    v.inStock = Math.round(v.inStock * (1 - 0.03 * MONTH) + flow * MONTH)
    const pct = (flow / Math.max(1, e.economy.gdpUsd)) * 100
    // The first months set what is normal here (already in the growth rate).
    if ((b.fdiMonths ?? 0) < 6) {
      b.fdiMonths = (b.fdiMonths ?? 0) + 1
      const usual = pct * Math.exp((v.open0 - v.openness) * 0.02)
      b.fdi0 = round(b.fdi0 == null ? usual : drift(b.fdi0, usual, 0.3), 3)
    }
    b.fdiGrowth = round(clamp(drift(b.fdiGrowth ?? 0, (pct - (b.fdi0 ?? pct)) * 0.18, 0.1), -0.6, 0.8), 3)
    hotMoney(state, e, n, v, usReal, turn)
    composeBonuses(n)
  }
}

function hotMoney(state: WorldState, e: WorldEntity, n: NationSim, v: NationInvestment, usReal: number, turn: number): void {
  const f = n.finance
  if (!f) return
  const b = n.bonuses
  const real = clamp(f.policyRatePct - e.economy.inflationPct, -10, 12)
  b.hotGap0 ??= round(real - usReal)
  const risk = (f.rating - (b.rating0 ?? f.rating)) * 0.4 + (f.bankCrisisTurn != null && turn - f.bankCrisisTurn < 60 ? -12 : 0) - Math.max(0, e.population.unrest - 60) * 0.2
  // % of the stock moving in (or out) a year; controls dam it both ways.
  const pct = clamp((real - usReal - b.hotGap0) * 1.2 + risk, -45, 12) * (v.controls ? 0.35 : 1)
  v.hotFlow = Math.round((v.hotStock * pct) / 100)
  v.hotStock = Math.max(0, Math.round(v.hotStock + v.hotFlow * MONTH + (e.economy.gdpUsd * 0.25 - v.hotStock) * 0.01 * MONTH))
  if (f.currency !== 'USD' && f.regime !== 'shared') n.trade.foreignReservesUsd = Math.max(0, Math.round(n.trade.foreignReservesUsd + v.hotFlow * 0.3 * MONTH))
  if (pct < -20 && turn - (b.flightTurn ?? -999) > 365 && v.hotStock > e.economy.gdpUsd * 0.05) {
    b.flightTurn = turn
    e.economy.growthRatePct -= 0.6
    f.bankCapitalPct = round(f.bankCapitalPct - 0.7)
    if (e.economy.gdpUsd > 200e9 || e.isPlayerControlled) pushNews(state, turn, `Investors Pull Their Money Out of ${e.name}`, `Foreign investors are selling shares and bonds in ${e.name} at a rate of ${usdText(-v.hotFlow)} a year. The currency and the banks are under pressure.`, [e.id], { category: 'economy', importance: e.isPlayerControlled ? 'major' : 'medium', historyCategory: 'economic_crisis', causes: [risk < -6 ? 'A falling credit rating and unrest' : 'Interest rates too low to hold investors'], consequences: ['Shrinking reserves', 'Slower growth'] })
  }
}

const inv = (s: WorldState, id: string): NationInvestment => s.sim!.nations[id].investment ?? refuse('There are no investment figures for this country yet.')
registerOrders(
  {
    kind: 'fdi_rules', category: 'economy', prompt: 'fdi_rules|open or fdi_rules|restrict (rules for foreign investors)',
    parse: (t) => {
      if (!/\bforeign\s+(?:direct\s+)?(?:invest\w*|ownership|capital|companies|firms)\b/i.test(t)) return null
      if (/\b(?:restrict|limit|screen|block|ban|tighten|curb|reduce)\b/i.test(t)) return { detail: 'restrict' }
      return /\b(?:attract|welcome|open|encourage|allow|liberali[sz]e|promote|increase|ease|invite)\b/i.test(t) ? { detail: 'open' } : null
    },
    label: (p) => (p.detail === 'restrict' ? 'Restrict foreign investment' : 'Open the economy to foreign investors'),
    headline: (p, _w, A) => (p.detail === 'restrict' ? `${A} Tightens Rules on Foreign Investors` : `${A} Opens Its Doors to Foreign Investors`),
    lean: (p) => (p.detail === 'restrict' ? 0.4 : -0.5),
    mood: (p) => (p.detail === 'restrict' ? 0.8 : -0.8),
    apply: (d, id, p) => {
      const v = inv(d, id)
      const before = v.openness
      v.openness = clamp(before + (p.detail === 'restrict' ? -15 : 15), 0, 100)
      if (v.openness === before) refuse(p.detail === 'restrict' ? 'Foreign investors are already kept out.' : 'The rules are already as open as they can be.')
      if (p.detail === 'restrict') for (const [src] of v.from.slice(0, 3)) adjustOpinion(d, src, id, -2)
      return `Openness to foreign investors goes from ${before} to ${v.openness} out of 100. They invest ${usdText(v.inFlow)} a year at present; that will ${p.detail === 'restrict' ? 'shrink, and so will growth. The countries they come from are displeased' : 'rise over the coming months'}.`
    },
  },
  {
    kind: 'capital_controls', category: 'economy', importance: 'major', prompt: 'capital_controls|impose or capital_controls|lift',
    parse: (t) => (/\bcapital\s+controls?\b/i.test(t) ? { detail: /\b(?:lift|end|remove|abolish|scrap|ease)\b/i.test(t) ? 'lift' : 'impose' } : null),
    label: (p) => (p.detail === 'lift' ? 'Lift capital controls' : 'Impose capital controls'),
    headline: (p, _w, A) => (p.detail === 'lift' ? `${A} Lifts Capital Controls` : `${A} Imposes Capital Controls`),
    mood: (p) => (p.detail === 'lift' ? 0.5 : -2),
    apply: (d, id, p) => {
      const v = inv(d, id)
      const on = p.detail !== 'lift'
      if (v.controls === on) refuse(on ? 'Capital controls are already in force.' : 'There are no capital controls to lift.')
      v.controls = on
      const f = d.sim!.nations[id].finance
      if (on && f) f.rating = round(clamp(f.rating - 2, 3, 99), 1)
      return on ? 'Money may no longer leave the country freely. Panic selling slows to about a third, but new foreign investment falls and rating agencies frown.' : 'Money may move freely again. Investors return, and can leave as easily.'
    },
  },
)
