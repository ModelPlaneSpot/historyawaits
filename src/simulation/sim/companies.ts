import type { Company, Good, NationSim, Sector, WorldEntity, WorldState } from '@/domain/schemas'
import { SECTORS } from '@/domain/schemas'
import { pushNews } from '../modules/news'
import { adjustOpinion } from '../modules/diplomacy'
import { turnToDate } from '../gameDate'
import { isAlive } from '@/igpt/context'
import { registerNationUpgrade } from './core'
import { corporateRate } from './taxes'
import { composeBonuses } from './budget'
import { GOOD_INDEX } from './goods'
import { clamp, drift, hash01, nextSimId, round } from './ids'
import { generateName } from './people'
import { poolFor } from './peopleData'

/**
 * Companies and stock exchanges, monthly.
 *
 * Every company is fictional, but what it lives on is not made up: its
 * revenue is a share of what its country's industry actually produces in
 * the market simulation, at current world prices. Its accounts always add
 * up: profit = revenue - inputs - wages - interest - tax. Better-run firms
 * take market share from weaker ones; firms that keep losing money run out
 * of cash, borrow, and go bankrupt; strong ones buy rivals, subject to
 * competition authorities. Share prices follow earnings, interest rates and
 * growth, and a country's stock index follows its companies.
 */
const MONTH = 10 / 121.75

interface SectorInfo {
  label: string
  goods: Good[]
  /** Size as a share of GDP, for services (goods sectors use real output). */
  gdpShare?: number
  labor: number
  margin: number
  /** Fixed assets per dollar of revenue. */
  capital: number
  /** Pay relative to the national average. */
  pay: number
  names: string[]
  /** Sectors governments guard against foreign buyers. */
  strategic?: boolean
}
export const SECTOR_INFO: Record<Sector, SectorInfo> = {
  energy: { label: 'Energy', goods: ['oil', 'gas', 'coal', 'electricity', 'uranium'], labor: 0.1, margin: 0.14, capital: 1.4, pay: 2, names: ['Energy', 'Petroleum', 'Power', 'Resources'], strategic: true },
  mining: { label: 'Mining and metals', goods: ['iron_ore', 'aluminum', 'copper', 'lithium', 'rare_earths'], labor: 0.17, margin: 0.14, capital: 1.2, pay: 1.5, names: ['Mining', 'Metals', 'Minerals'] },
  industrials: { label: 'Steel and machinery', goods: ['steel', 'machinery'], labor: 0.24, margin: 0.09, capital: 0.6, pay: 1.3, names: ['Industries', 'Engineering', 'Steelworks', 'Machine Works'] },
  automotive: { label: 'Automotive', goods: ['vehicles'], labor: 0.17, margin: 0.07, capital: 0.6, pay: 1.4, names: ['Motors', 'Automotive', 'Vehicle Works'] },
  semiconductors: { label: 'Semiconductors', goods: ['semiconductors'], labor: 0.2, margin: 0.2, capital: 1.3, pay: 2, names: ['Semiconductor', 'Microsystems', 'Silicon'], strategic: true },
  technology: { label: 'Technology', goods: ['high_tech'], labor: 0.28, margin: 0.17, capital: 0.4, pay: 2.2, names: ['Technologies', 'Systems', 'Digital', 'Networks'] },
  pharmaceuticals: { label: 'Pharmaceuticals', goods: ['pharmaceuticals'], labor: 0.25, margin: 0.18, capital: 0.6, pay: 1.8, names: ['Pharma', 'Biosciences', 'Laboratories'] },
  food: { label: 'Food and agriculture', goods: ['food', 'grain'], labor: 0.16, margin: 0.07, capital: 0.4, pay: 0.8, names: ['Foods', 'Agri', 'Farms'] },
  consumer: { label: 'Consumer goods', goods: ['consumer_goods', 'timber'], labor: 0.2, margin: 0.09, capital: 0.35, pay: 0.9, names: ['Brands', 'Textiles', 'Home', 'Goods'] },
  defense: { label: 'Aerospace and defence', goods: [], labor: 0.28, margin: 0.1, capital: 0.6, pay: 1.7, names: ['Aerospace', 'Defence Systems', 'Dynamics'], strategic: true },
  banking: { label: 'Banking and insurance', goods: [], gdpShare: 0.06, labor: 0.32, margin: 0.24, capital: 0.6, pay: 1.9, names: ['Bank', 'Financial Group', 'Insurance'] },
  telecom: { label: 'Telecommunications', goods: [], gdpShare: 0.022, labor: 0.18, margin: 0.14, capital: 1.3, pay: 1.5, names: ['Telecom', 'Mobile', 'Communications'], strategic: true },
  construction: { label: 'Construction', goods: [], gdpShare: 0.1, labor: 0.28, margin: 0.06, capital: 0.25, pay: 1, names: ['Construction', 'Building Group', 'Infrastructure'] },
  retail: { label: 'Retail', goods: [], gdpShare: 0.16, labor: 0.15, margin: 0.045, capital: 0.25, pay: 0.7, names: ['Stores', 'Markets', 'Retail Group'] },
  logistics: { label: 'Transport and logistics', goods: [], gdpShare: 0.055, labor: 0.25, margin: 0.07, capital: 0.9, pay: 1.1, names: ['Logistics', 'Airways', 'Shipping Lines', 'Freight'] },
}

/** What a country's industry in a sector sells in a year, USD. */
export function sectorOutputUsd(state: WorldState, e: WorldEntity, n: NationSim, sector: Sector): number {
  const info = SECTOR_INFO[sector]
  if (sector === 'defense') return e.economy.gdpUsd * (e.economy.militarySpendingPctOfGdp / 100) * 0.35
  if (info.gdpShare) return e.economy.gdpUsd * info.gdpShare * (sector === 'banking' && n.finance ? clamp(n.finance.creditPctGdp / 100, 0.3, 2) : 1)
  const m = state.sim!.markets
  let v = 0
  for (const g of info.goods) v += n.trade.prod[GOOD_INDEX[g]] * (m[g]?.price ?? 1)
  return v * 1e9 * (1 - (n.bonuses.warDamage ?? 0))
}

/** Output price of a sector (1 = starting prices). */
function sectorPrice(state: WorldState, n: NationSim, sector: Sector): number {
  const goods = SECTOR_INFO[sector].goods
  if (!goods.length) return 1
  let v = 0
  let q = 0
  for (const g of goods) {
    const p = n.trade.prod[GOOD_INDEX[g]]
    q += p
    v += p * (state.sim!.markets[g]?.price ?? 1)
  }
  return q > 0 ? v / q : 1
}

export const averageWage = (e: WorldEntity): number => Math.max(400, e.economy.gdpPerCapitaUsd * 1.25)
export const assetsOf = (c: Company): number => c.fixed + c.cash
export const equityOf = (c: Company): number => assetsOf(c) - c.debt
export const companiesOf = (state: WorldState, countryId: string): Company[] => Object.values(state.sim?.companies ?? {}).filter((c) => c.countryId === countryId && c.status === 'active')
/** Where the main exchange is not in the capital. */
const FINANCIAL_CENTRE: Record<string, string> = { USA: 'New York', CHN: 'Shanghai', IND: 'Mumbai', DEU: 'Frankfurt', CAN: 'Toronto', BRA: 'São Paulo', AUS: 'Sydney', TUR: 'Istanbul', CHE: 'Zurich', ITA: 'Milan', ZAF: 'Johannesburg', NGA: 'Lagos', ISR: 'Tel Aviv', VNM: 'Ho Chi Minh City', PAK: 'Karachi', KAZ: 'Almaty', MAR: 'Casablanca', TZA: 'Dar es Salaam', ARE: 'Dubai', CIV: 'Abidjan', NZL: 'Auckland' }
export const exchangeName = (e: WorldEntity): string => `${FINANCIAL_CENTRE[e.id] ? FINANCIAL_CENTRE[e.id] : e.capital && e.capital !== 'N/A' ? e.capital : e.name} Stock Exchange`

// ------------------------------------------------------------------ setup

function companyName(state: WorldState, e: WorldEntity, sector: Sector, key: string): string {
  const taken = new Set(Object.values(state.sim!.companies ?? {}).map((c) => c.name))
  const words = SECTOR_INFO[sector].names
  const surnames = poolFor(e.id).s
  for (let i = 0; i < 30; i++) {
    const word = words[Math.floor(hash01(`${key}|w|${i}`) * words.length)]
    const r = hash01(`${key}|t|${i}`)
    const surname = surnames[Math.floor(hash01(`${key}|s|${i}`) * surnames.length)]
    const second = surnames[Math.floor(hash01(`${key}|s2|${i}`) * surnames.length)]
    const stem = r < 0.3 && i < 8 ? (e.capital && e.capital !== 'N/A' && r < 0.12 ? e.capital : e.name) : r < 0.8 ? surname : `${surname} & ${second}`
    const name = `${stem} ${word}`
    if (!taken.has(name)) return name
  }
  return `${e.name} ${words[0]} ${Math.floor(hash01(key) * 900 + 100)}`
}

const targetCount = (e: WorldEntity) => (e.economy.gdpUsd < 8e9 ? 0 : e.economy.gdpUsd < 40e9 ? 1 : Math.round(clamp(1.5 + Math.sqrt(e.economy.gdpUsd / 1e9) / 11, 2, 18)))

export function foundCompany(state: WorldState, e: WorldEntity, n: NationSim, sector: Sector, share: number, turn: number, opts: { startup?: boolean; stateShare?: number; name?: string } = {}): Company {
  const id = nextSimId(state, 'C')
  const key = `${e.id}|${sector}|${id}`
  const info = SECTOR_INFO[sector]
  const quality = round(opts.startup ? 52 + hash01(`${key}|q`) * 34 : 42 + hash01(`${key}|q`) * 36, 1)
  const revenue = sectorOutputUsd(state, e, n, sector) * share
  const real = revenue / sectorPrice(state, n, sector)
  const debt = revenue * info.capital * (0.25 + hash01(`${key}|d`) * 0.35)
  const rate = ((n.finance?.bondYieldPct ?? 4) + 1.5) / 100
  // The input share that yields the sector's usual margin before tax.
  const margin = info.margin * (0.7 + quality / 170) + (opts.startup ? -0.04 : 0)
  const inputShare = clamp(1 - info.labor - margin - (debt * rate) / Math.max(1, revenue), 0.05, 0.93)
  const year = turnToDate(turn).getUTCFullYear()
  const c: Company = {
    id,
    name: opts.name ?? companyName(state, e, sector, key),
    countryId: e.id,
    sector,
    foundedYear: opts.startup ? year : year - Math.round(12 + hash01(`${key}|y`) * 100),
    ceo: generateName(state, e.id, `${key}|ceo`, hash01(`${key}|g`) < 0.25 ? 'f' : 'm'),
    share,
    quality,
    employees: Math.max(5, Math.round((info.labor * revenue) / (averageWage(e) * info.pay))),
    revenue: Math.round(revenue),
    inputs: 0,
    wages: 0,
    interest: 0,
    tax: 0,
    profit: 0,
    cash: Math.round(revenue * 0.08),
    debt: Math.round(debt),
    fixed: Math.round(real * info.capital),
    inputShare: round(inputShare, 5),
    marketCap: 0,
    priceHistory: [100],
    stateShare: opts.stateShare ?? 0,
    foreignShare: round(clamp(hash01(`${key}|f`) * (e.economy.gdpPerCapitaUsd > 15000 ? 0.45 : 0.25), 0, 1)),
    status: 'active',
    ownerId: null,
    lossMonths: 0,
    log: [{ turn, text: opts.startup ? 'Founded' : opts.stateShare === 1 ? 'State-owned company' : 'Listed' }],
  }
  account(state, e, n, c, quality)
  c.marketCap = Math.round(fairValue(n, c, e.economy.inflationPct))
  ;(state.sim!.companies ??= {})[id] = c
  return c
}

function initCompanies(state: WorldState, e: WorldEntity, n: NationSim): void {
  state.sim!.companies ??= {}
  if (n.stockIndex) return
  n.stockIndex = [100]
  n.subsidies ??= {}
  const count = targetCount(e)
  if (!count) return
  const sizes = SECTORS.map((s) => ({ s, v: sectorOutputUsd(state, e, n, s) })).filter((x) => x.v > 1e8)
  const statist = e.government.type !== 'democracy'
  const top = e.economy.gdpUsd > 10e12 ? 0.14 : e.economy.gdpUsd > 1e12 ? 0.2 : 0.3
  const made = new Map<Sector, number>()
  for (let i = 0; i < count && sizes.length; i++) {
    // The next largest unrepresented industry (each firm halves the pull).
    const next = [...sizes].sort((a, b) => b.v / Math.pow(2.2, made.get(b.s) ?? 0) - a.v / Math.pow(2.2, made.get(a.s) ?? 0))[0]
    const k = made.get(next.s) ?? 0
    made.set(next.s, k + 1)
    const info = SECTOR_INFO[next.s]
    const owned = statist && (info.strategic || next.s === 'banking') ? 1 : info.strategic && hash01(`${e.id}|${next.s}|st`) < 0.3 ? 0.4 : 0
    foundCompany(state, e, n, next.s, round((top / (1 + k * 0.6)) * (0.8 + hash01(`${e.id}|${next.s}|${k}`) * 0.4), 4), state.turn, { stateShare: owned })
  }
}
registerNationUpgrade(11, initCompanies)

// ------------------------------------------------------------------ accounts

/** Fills in the year's accounts at the current rate of business. */
function account(state: WorldState, e: WorldEntity, n: NationSim, c: Company, peers: number): void {
  const info = SECTOR_INFO[c.sector]
  const m = state.sim!.markets
  const price = sectorPrice(state, n, c.sector)
  c.revenue = Math.round(sectorOutputUsd(state, e, n, c.sector) * c.share)
  // Inputs scale with what is made, not with what it sells for; energy and
  // metals are part of everyone's costs. Weaker firms waste more.
  const materials = 1 + (((m.oil?.price ?? 1) + (m.electricity?.price ?? 1) + (m.steel?.price ?? 1)) / 3 - 1) * (info.goods.length && c.sector !== 'energy' ? 0.22 : 0.08)
  // Suppliers, royalties and windfall levies take over half of a price
  // rise; in a slump suppliers have to cut their prices most of the way too.
  c.inputs = Math.round((c.revenue / Math.pow(price, price > 1 ? 0.45 : 0.2)) * c.inputShare * materials * (1 + (peers - c.quality) * 0.003))
  c.wages = Math.round(c.employees * averageWage(e) * info.pay)
  c.interest = Math.round((c.debt * ((n.finance?.bondYieldPct ?? 4) + 1.5)) / 100)
  const before = c.revenue - c.inputs - c.wages - c.interest
  c.tax = Math.round(Math.max(0, before) * corporateRate(e, n))
  c.profit = before - c.tax
}

function fairValue(n: NationSim, c: Company, inflation: number): number {
  const f = n.finance
  const realYield = f ? clamp(f.bondYieldPct - (f.inflationTargetPct + inflation) / 2, -1, 12) : 2
  const growth = clamp((f?.realGrowthPct ?? 1.5) * 0.3 + (c.quality - 55) * 0.03, -2, 3)
  const multiple = clamp(100 / Math.max(3, 5 + realYield * 0.6 - growth), 5, 30)
  return Math.max(c.revenue * 0.04, equityOf(c) * 0.25, c.profit * multiple)
}

const note = (c: Company, turn: number, text: string) => {
  c.log.push({ turn, text })
  if (c.log.length > 10) c.log.splice(0, c.log.length - 10)
}
const usd = (v: number) => (Math.abs(v) >= 1e12 ? `$${(v / 1e12).toFixed(2)} trillion` : Math.abs(v) >= 1e9 ? `$${(v / 1e9).toFixed(1)} billion` : `$${Math.round(v / 1e6)} million`)

// ------------------------------------------------------------------ monthly

export function advanceCompanies(state: WorldState, turn: number, rng: () => number): void {
  const sim = state.sim
  if (!sim?.companies) return
  const byCountry = new Map<string, Company[]>()
  for (const c of Object.values(sim.companies)) if (c.status === 'active') byCountry.set(c.countryId, [...(byCountry.get(c.countryId) ?? []), c])

  for (const e of Object.values(state.entities)) {
    const n = sim.nations[e.id]
    if (!n) continue
    support(state, e, n)
    const list = byCountry.get(e.id) ?? []
    if (!isAlive(e)) {
      for (const c of list) close(c, turn, 'bankrupt', 'Closed when the state it was based in ceased to exist')
      continue
    }
    const capBefore = list.reduce((a, c) => a + c.marketCap, 0)
    const jobsBefore = list.reduce((a, c) => a + c.employees, 0)
    for (const c of list) operate(state, e, n, c, list, turn, rng)
    compete(list)
    const survivors = list.filter((c) => c.status === 'active')
    const capAfter = list.reduce((a, c) => a + (c.status === 'active' ? c.marketCap : 0), 0)
    const index = (n.stockIndex ??= [100])
    index.push(round(clamp(index[index.length - 1] * (capBefore > 0 ? clamp(capAfter / capBefore, 0.6, 1.4) : 1), 1, 1e6), 1))
    if (index.length > 60) index.splice(0, index.length - 60)
    marketNews(state, e, n, turn)
    // Mass lay-offs (and hiring) at large employers show in the economy.
    const force = Math.max(1, n.bonuses.force ?? e.population.total * 0.4)
    const jobs = survivors.reduce((a, c) => a + c.employees, 0)
    const change = ((jobs - jobsBefore) / force) * 100
    e.economy.unemploymentRatePct = clamp(e.economy.unemploymentRatePct - clamp(change, -0.6, 0.6) * 0.3, 0, 100)
    n.bonuses.corporateGrowth = round(clamp(drift(n.bonuses.corporateGrowth ?? 0, clamp(change * 0.8, -0.8, 0.4), 0.2), -0.8, 0.4), 3)
    composeBonuses(n)
    // Dividends of state-owned companies go to the treasury.
    for (const c of survivors) if (c.stateShare > 0 && c.profit > 0) e.economy.treasuryUsd += Math.round(c.profit * 0.4 * c.stateShare * MONTH)
    // New firms fill gaps in the market.
    if (survivors.length < targetCount(e) && rng() < 0.05) startup(state, e, n, turn, rng)
  }
  mergers(state, turn, rng)
  prune(state, turn)
}

/** Industrial policy: support money becomes capacity and better firms, and
 *  the countries whose exporters lose business resent it. */
function support(state: WorldState, e: WorldEntity, n: NationSim): void {
  for (const [sector, pct] of Object.entries(n.subsidies ?? {})) {
    if (!(pct > 0)) continue
    const info = SECTOR_INFO[sector as Sector]
    const money = (pct / 100) * e.economy.gdpUsd * MONTH
    for (const g of info.goods) {
      const gi = GOOD_INDEX[g]
      const own = n.trade.prod[gi]
      const add = clamp((money / 1e9 / info.goods.length) * 0.4, 0, Math.max(own * 0.012, 0.02))
      n.trade.prod[gi] = own + add
    }
    for (const c of companiesOf(state, e.id)) if (c.sector === sector) c.quality = clamp(c.quality + 0.12, 5, 98)
    if (!info.goods.length) continue
    const rivals = Object.keys(n.trade.tariffsOn).concat(n.trade.importPartners).slice(0, 4)
    for (const id of new Set(rivals)) if (state.entities[id] && id !== e.id) adjustOpinion(state, id, e.id, -clamp(pct * 0.3, 0, 0.3))
  }
}

function operate(state: WorldState, e: WorldEntity, n: NationSim, c: Company, list: Company[], turn: number, rng: () => number): void {
  const info = SECTOR_INFO[c.sector]
  const peers = list.filter((x) => x.sector === c.sector)
  const avg = (peers.reduce((a, x) => a + x.quality, 0) + 50) / (peers.length + 1)
  // Management drifts: investment and research help, luck does the rest.
  const invest = c.profit > 0 ? clamp((c.profit / Math.max(1, c.revenue)) * 2.5, 0, 0.5) : -0.25
  c.quality = round(clamp(c.quality + (52 - c.quality) * 0.02 + invest * 0.6 + (n.bonuses.ministerResearch ?? 0) + (rng() - 0.5) * 2.2, 5, 98), 2)
  // Hiring and firing follow business with a lag.
  const need = (info.labor * (c.revenue / sectorPrice(state, n, c.sector))) / (averageWage(e) * info.pay) / (0.88 + c.quality / 450)
  c.employees = Math.max(5, Math.round(drift(c.employees, need, 0.12)))
  account(state, e, n, c, avg)

  // Cash: profits are partly paid out, partly invested, the rest pays debt.
  const dividends = c.profit > 0 ? c.profit * 0.4 : 0
  const capex = c.profit > 0 ? c.profit * 0.35 : 0
  c.fixed = Math.round(c.fixed + (capex - (c.fixed * 0.02)) * MONTH)
  c.cash = Math.round(c.cash + (c.profit - dividends - capex + c.fixed * 0.02) * MONTH)
  if (c.cash < 0) {
    c.debt += -c.cash
    c.cash = 0
  } else if (c.cash > c.revenue * 0.12 && c.debt > 0) {
    const pay = Math.min(c.debt, (c.cash - c.revenue * 0.12) * 0.5)
    c.debt = Math.round(c.debt - pay)
    c.cash = Math.round(c.cash - pay)
  }
  c.lossMonths = c.profit < 0 ? c.lossMonths + 1 : Math.max(0, c.lossMonths - 2)
  const capBefore = Math.max(1, c.marketCap)
  c.marketCap = Math.max(1, Math.round(drift(c.marketCap, fairValue(n, c, e.economy.inflationPct), 0.2) * (1 + (rng() - 0.5) * 0.05)))
  c.priceHistory.push(round((c.priceHistory[c.priceHistory.length - 1] * c.marketCap) / capBefore, 1))
  if (c.priceHistory.length > 24) c.priceHistory.splice(0, c.priceHistory.length - 24)

  if (c.lossMonths > 15 && (c.debt > assetsOf(c) * 0.6 || (c.lossMonths > 30 && c.profit < -c.revenue * 0.02))) insolvency(state, e, n, c, turn, rng)
}

/** Out of money: the state steps in for the largest employers it can afford
 *  to save; the rest close and rivals take over their customers. */
function insolvency(state: WorldState, e: WorldEntity, n: NationSim, c: Company, turn: number, rng: () => number): void {
  const need = Math.max(c.debt * 0.6, c.revenue * 0.1)
  const vital = SECTOR_INFO[c.sector].strategic || c.sector === 'banking' || c.stateShare >= 0.5
  const isPlayer = e.id === state.playerEntityId && !state.igpt.autopilot
  const big = c.revenue > e.economy.gdpUsd * 0.004
  if (isPlayer && c.lossMonths < 22) {
    // The player hears first, and has half a year to decide.
    if (c.lossMonths === 16) pushNews(state, turn, `${c.name} Warns It Is Running Out of Money`, `${c.name}, a ${SECTOR_INFO[c.sector].label.toLowerCase()} company with ${c.employees.toLocaleString()} employees, has lost money for over a year and owes ${usd(c.debt)}. Without a rescue ("bail out ${c.name}") it may close within months.`, [e.id], { category: 'economy', importance: 'major', historyCategory: 'economic_crisis', causes: ['Continued losses', `Debt of ${usd(c.debt)}`], consequences: [`${c.employees.toLocaleString()} jobs at risk`] })
    return
  }
  if (!isPlayer && vital && big && need < e.economy.gdpUsd * 0.01 && rng() < 0.7) {
    bailOut(e, c, turn)
    if (e.economy.gdpUsd > 300e9) pushNews(state, turn, `${e.name} Rescues ${c.name}`, `The government of ${e.name} has put ${usd(need)} into ${c.name}, which was close to collapse, and now owns ${Math.round(c.stateShare * 100)}% of it.`, [e.id], { category: 'economy', importance: 'medium', historyCategory: 'economic_crisis', causes: ['Continued losses', `Debt of ${usd(c.debt + need)}`], consequences: [`The state takes a ${Math.round(c.stateShare * 100)}% stake`] })
    return
  }
  close(c, turn, 'bankrupt', `Bankrupt with debts of ${usd(c.debt)}`)
  if (n.finance) n.finance.badLoansPct = round(Math.min(40, n.finance.badLoansPct + clamp((c.debt / Math.max(1, (n.finance.creditPctGdp / 100) * e.economy.gdpUsd)) * 100 * 0.6, 0, 3)))
  if (e.economy.gdpUsd > 250e9 || isPlayer) pushNews(state, turn, `${c.name} Goes Bankrupt`, `${c.name} of ${e.name} has filed for bankruptcy after more than a year of losses, owing ${usd(c.debt)}. ${c.employees.toLocaleString()} people lose their jobs, and competitors are moving in on its customers.`, [e.id], { category: 'economy', importance: big || isPlayer ? 'medium' : 'minor', historyCategory: 'economic_crisis', causes: ['Continued losses', c.quality < 45 ? 'Uncompetitive products' : 'High debt and costs'], consequences: [`${c.employees.toLocaleString()} jobs lost`, 'Losses for its lenders'] })
}

function close(c: Company, turn: number, status: 'bankrupt' | 'acquired', text: string): void {
  c.status = status
  c.marketCap = 0
  c.lossMonths = 0
  note(c, turn, text)
}

/** Puts state money into a company in exchange for shares. Returns the cost. */
export function bailOut(e: WorldEntity, c: Company, turn: number): number {
  const cost = Math.round(Math.max(c.debt * 0.6, c.revenue * 0.1))
  e.economy.treasuryUsd -= cost
  const pay = Math.min(c.debt, cost * 0.8)
  c.debt = Math.round(c.debt - pay)
  c.cash = Math.round(c.cash + cost - pay)
  c.stateShare = round(clamp(c.stateShare + (1 - c.stateShare) * (cost / Math.max(cost, c.marketCap + cost)), 0, 1))
  c.quality = clamp(c.quality + 6, 5, 98)
  c.lossMonths = 0
  note(c, turn, `Rescued by the government with ${usd(cost)}`)
  return cost
}

/** Customers move, slowly, from weaker firms to stronger ones. */
function compete(list: Company[]): void {
  for (const sector of new Set(list.map((c) => c.sector))) {
    const firms = list.filter((c) => c.sector === sector && c.status === 'active')
    if (!firms.length) continue
    // The rest of the industry competes too, at average quality.
    const total = firms.reduce((a, c) => a + c.share, 0)
    const avg = (firms.reduce((a, c) => a + c.quality * c.share, 0) + 54 * (1 - total)) / 1
    for (const c of firms) c.share = clamp(c.share * (1 + (c.quality - avg) * 0.00025), 0.002, 0.45)
    const after = firms.reduce((a, c) => a + c.share, 0)
    if (after > 0.85) for (const c of firms) c.share *= 0.85 / after
    for (const c of firms) c.share = round(c.share, 5)
  }
}

function startup(state: WorldState, e: WorldEntity, n: NationSim, turn: number, rng: () => number): void {
  const sizes = SECTORS.map((s) => ({ s, w: Math.sqrt(sectorOutputUsd(state, e, n, s)) * (s === 'technology' || s === 'pharmaceuticals' || s === 'semiconductors' ? 2 : 1) })).filter((x) => x.w > 1e4)
  let r = rng() * sizes.reduce((a, x) => a + x.w, 0)
  const pick = sizes.find((x) => (r -= x.w) <= 0) ?? sizes[0]
  if (!pick) return
  const c = foundCompany(state, e, n, pick.s, 0.02 + rng() * 0.03, turn, { startup: true })
  if (e.economy.gdpUsd > 1.5e12 || e.isPlayerControlled) pushNews(state, turn, `${c.name} Joins the ${exchangeName(e)}`, `${c.name}, a young ${SECTOR_INFO[c.sector].label.toLowerCase()} company led by ${c.ceo}, has gone public in ${e.name} at a value of ${usd(c.marketCap)}.`, [e.id], { category: 'economy', importance: 'minor', historyCategory: 'economic_achievement', causes: ['Room in the market for new firms'], consequences: [`${c.employees.toLocaleString()} jobs`] })
}

/** A few takeovers a year, worldwide, reviewed by the authorities. */
function mergers(state: WorldState, turn: number, rng: () => number): void {
  const sim = state.sim!
  if (rng() > 0.3) return
  const active = Object.values(sim.companies!).filter((c) => c.status === 'active')
  const buyers = active.filter((c) => c.profit > 0 && c.quality > 62 && c.marketCap > 5e9 && c.stateShare < 0.5).sort((a, b) => b.marketCap - a.marketCap)
  const buyer = buyers[Math.floor(rng() * Math.min(60, buyers.length))]
  if (!buyer) return
  const targets = active.filter((t) => t.id !== buyer.id && t.sector === buyer.sector && !t.ownerId && t.stateShare < 0.5 && t.marketCap < buyer.marketCap * 0.35 && t.quality < buyer.quality - 8)
  const t = targets[Math.floor(rng() * targets.length)]
  if (!t) return
  const eb = state.entities[buyer.countryId]
  const et = state.entities[t.countryId]
  const price = Math.round(t.marketCap * 1.3)
  const domestic = buyer.countryId === t.countryId
  const opinion = et.relations.find((r) => r.otherEntityId === eb.id)?.opinion ?? 0
  const blocked = domestic
    ? buyer.share + t.share > 0.4 && et.government.type === 'democracy' ? `the two would control ${Math.round((buyer.share + t.share) * 100)}% of the market` : null
    : opinion < -10 ? `relations between ${eb.name} and ${et.name} are poor` : SECTOR_INFO[t.sector].strategic && opinion < 40 ? `${SECTOR_INFO[t.sector].label.toLowerCase()} is considered vital to national security` : null
  const large = price > 5e9 || eb.isPlayerControlled || et.isPlayerControlled
  if (blocked) {
    note(buyer, turn, `Bid for ${t.name} blocked`)
    if (large) pushNews(state, turn, `${et.name} Blocks Takeover of ${t.name}`, `Regulators in ${et.name} have stopped ${buyer.name}${domestic ? '' : ` of ${eb.name}`} from buying ${t.name} for ${usd(price)}, because ${blocked}.`, domestic ? [et.id] : [et.id, eb.id], { category: 'economy', importance: 'minor', historyCategory: 'trade', causes: [blocked[0].toUpperCase() + blocked.slice(1)], consequences: ['The two companies remain rivals'] })
    return
  }
  buyer.debt = Math.round(buyer.debt + Math.max(0, price - buyer.cash * 0.6))
  buyer.cash = Math.round(Math.max(0, buyer.cash - Math.min(buyer.cash * 0.6, price)))
  note(buyer, turn, `Bought ${t.name}${domestic ? '' : ` (${et.name})`} for ${usd(price)}`)
  if (domestic) {
    buyer.share = round(Math.min(0.6, buyer.share + t.share * 0.9), 5)
    buyer.employees += Math.round(t.employees * 0.85)
    buyer.debt += t.debt
    buyer.cash += t.cash
    buyer.fixed += t.fixed
    close(t, turn, 'acquired', `Bought by ${buyer.name}`)
    t.ownerId = buyer.id
  } else {
    // It keeps operating in its own country, under foreign ownership.
    t.ownerId = buyer.id
    t.foreignShare = 1
    t.quality = clamp(t.quality + 5, 5, 98)
    note(t, turn, `Bought by ${buyer.name} (${eb.name})`)
    et.economy.treasuryUsd += price * 0.05
  }
  if (large) pushNews(state, turn, `${buyer.name} Buys ${t.name} for ${usd(price)}`, `${buyer.name}${domestic ? '' : ` of ${eb.name}`} is taking over its ${domestic ? 'rival' : `${et.name} competitor`} ${t.name}, adding ${t.employees.toLocaleString()} employees.`, domestic ? [et.id] : [eb.id, et.id], { category: 'economy', importance: price > 40e9 ? 'medium' : 'minor', historyCategory: 'trade', causes: [`${t.name} was the weaker of the two`], consequences: [domestic ? 'Less competition' : `${et.name} company in foreign hands`] })
}

function marketNews(state: WorldState, e: WorldEntity, n: NationSim, turn: number): void {
  const h = n.stockIndex!
  if (h.length < 7 || (e.economy.gdpUsd < 1e12 && !e.isPlayerControlled)) return
  const now = h[h.length - 1]
  const peak = Math.max(...h.slice(-7, -1))
  if (now < peak * 0.72 && turn - (n.bonuses.crashTurn ?? -999) > 240) {
    n.bonuses.crashTurn = turn
    e.economy.growthRatePct -= 0.4
    n.politics.decisionMood -= 2
    const f = n.finance
    const cause = f && f.bankCrisisTurn != null && turn - f.bankCrisisTurn < 90 ? 'the banking crisis' : f && f.realGrowthPct < 0 ? 'the recession' : f && f.bondYieldPct > f.yield0Pct + 2 ? 'rising interest rates' : 'falling company profits'
    pushNews(state, turn, `Stocks Crash in ${e.name}`, `The ${exchangeName(e)} has lost ${Math.round((1 - now / peak) * 100)}% within six months, as investors react to ${cause}.`, [e.id], { category: 'economy', importance: 'major', historyCategory: 'economic_crisis', causes: [cause[0].toUpperCase() + cause.slice(1)], consequences: ['Households and firms cut spending'] })
  }
}

/** Keeps closed companies for five years of history, then drops them. */
function prune(state: WorldState, turn: number): void {
  const all = state.sim!.companies!
  for (const c of Object.values(all)) {
    if (c.status === 'active') {
      if (c.ownerId && all[c.ownerId]?.status !== 'active') c.ownerId = null
      continue
    }
    if (turn - (c.log[c.log.length - 1]?.turn ?? 0) > 609) delete all[c.id]
  }
}

// ------------------------------------------------------------------ orders

/** Finds a company by id or by (part of) its name, at home first. */
export function findCompany(state: WorldState, text: string | null | undefined, countryId?: string): Company | null {
  if (!text) return null
  const all = state.sim?.companies ?? {}
  if (all[text]) return all[text]
  const q = text.toLowerCase().replace(/^the\s+/, '').trim()
  if (q.length < 3) return null
  const list = Object.values(all).filter((c) => c.status === 'active').sort((a, b) => Number(b.countryId === countryId) - Number(a.countryId === countryId) || b.marketCap - a.marketCap)
  return list.find((c) => c.name.toLowerCase() === q) ?? list.find((c) => c.name.toLowerCase().includes(q) || q.includes(c.name.toLowerCase())) ?? null
}

export function findSector(text: string | null | undefined): Sector | null {
  if (!text) return null
  const t = text.toLowerCase()
  if ((SECTORS as readonly string[]).includes(t)) return t as Sector
  const map: [RegExp, Sector][] = [
    [/chip|semiconductor|microchip/, 'semiconductors'], [/\b(cars?|auto|automotive|automobile|vehicle|ev)s?\b/, 'automotive'], [/pharma|medicine|drug|biotech/, 'pharmaceuticals'],
    [/defen[cs]e|arms|aerospace|weapon/, 'defense'], [/bank|insurance|financ/, 'banking'], [/telecom|mobile/, 'telecom'], [/tech|software|electronic|computer|\bai\b/, 'technology'],
    [/farm|agricultur|food/, 'food'], [/mining|mine|metal|mineral/, 'mining'], [/steel|machin|manufactur|industr/, 'industrials'], [/energy|oil|gas|power|electric/, 'energy'],
    [/construct|building/, 'construction'], [/retail|shop/, 'retail'], [/transport|logistic|shipping|airline|freight/, 'logistics'], [/consumer|textile|cloth|furniture/, 'consumer'],
  ]
  return map.find(([re]) => re.test(t))?.[1] ?? null
}

/** Changes the state's stake; pays for (or receives) the shares. */
export function setStateShare(e: WorldEntity, c: Company, share: number, turn: number): number {
  const cost = Math.round((share - c.stateShare) * c.marketCap * (share > c.stateShare ? 1.15 : 0.95))
  e.economy.treasuryUsd -= cost
  const up = share > c.stateShare
  c.stateShare = round(share)
  if (up) {
    c.foreignShare = round(Math.min(c.foreignShare, 1 - share))
    c.ownerId = null
    c.quality = clamp(c.quality - 3, 5, 98)
  } else c.quality = clamp(c.quality + 4, 5, 98)
  note(c, turn, up ? `Nationalized for ${usd(cost)}` : `Privatized for ${usd(-cost)}`)
  return cost
}

/** Label for the last change of a share price, for the interface. */
export function yearChangePct(h: number[]): number {
  if (h.length < 2) return 0
  return round((h[h.length - 1] / Math.max(0.01, h[Math.max(0, h.length - 13)]) - 1) * 100, 1)
}

/** A company id or sector in plain words. */
export function companyLabel(state: WorldState, note: string | null | undefined): string {
  const c = note ? state.sim?.companies?.[note] : null
  if (c) return c.name
  const s = findSector(note)
  return s ? `the ${SECTOR_INFO[s].label.toLowerCase()} industry` : (note ?? 'the company')
}
