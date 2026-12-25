import type { EconomicZone, NationFund, NationSim, Sector, WorldEntity, WorldState } from '@/domain/schemas'
import { pushNews } from '../modules/news'
import { isAlive } from '@/igpt/context'
import { composeBonuses } from './budget'
import { moneyIn, refuse, registerOrders, usdText } from './civicOrders'
import { SECTOR_INFO, findSector } from './companies'
import { registerNationUpgrade } from './core'
import { GOOD_INDEX } from './goods'
import { clamp, drift, nextSimId, round } from './ids'

/**
 * Public investors. A wealth fund saves money for later and earns what world
 * markets earn. A development bank lends several times its capital to one
 * industry, well or badly depending on corruption. A special economic zone
 * gives one region lower taxes and simpler rules; factories come over years,
 * and part of them would have come anyway.
 */
const MONTH = 10 / 121.75
/** Largest funds, USD billion, about 2026 (public estimates). */
const FUNDS: Record<string, [string, number]> = { NOR: ['Government Pension Fund Global', 1900], CHN: ['China Investment Corporation', 1330], ARE: ['Abu Dhabi and Dubai funds', 1900], KWT: ['Kuwait Investment Authority', 1030], SAU: ['Public Investment Fund', 930], SGP: ['GIC and Temasek', 1150], QAT: ['Qatar Investment Authority', 530], KOR: ['Korea Investment Corporation', 210], AUS: ['Future Fund', 160], TUR: ['Türkiye Wealth Fund', 200], RUS: ['National Wealth Fund', 130], KAZ: ['Samruk-Kazyna and National Fund', 140], AZE: ['State Oil Fund', 65], LBY: ['Libyan Investment Authority', 68], BRN: ['Brunei Investment Agency', 60], NZL: ['Superannuation Fund', 45], IRN: ['National Development Fund', 40], MYS: ['Khazanah Nasional', 32], OMN: ['Oman Investment Authority', 50], CHL: ['Stabilization and Pension Reserve Funds', 14], IRL: ['Ireland Strategic Investment Fund', 17], BWA: ['Pula Fund', 4], TLS: ['Petroleum Fund', 18], TTO: ['Heritage and Stabilisation Fund', 6], GHA: ['Petroleum Funds', 1.4], ISR: ['Israeli Citizens\' Fund', 2] }
const BANKS: Record<string, number> = { CHN: 230, DEU: 38, BRA: 25, KOR: 25, JPN: 30, IND: 12, TUR: 5, ZAF: 6, FRA: 25, ITA: 25, MEX: 5, RUS: 12 }

registerNationUpgrade(17, (_s, e, n) => {
  const f = FUNDS[e.id]
  if (f && n.fund === undefined) n.fund = { name: f[0], usd: f[1] * 1e9, start: f[1] * 1e9, stockPct: 60, returnPct: 3.5, history: [f[1]] }
  const b = BANKS[e.id]
  if (b && n.devBank === undefined) n.devBank = { capitalUsd: b * 1e9, loansUsd: b * 4e9, badPct: 3, sector: null, sinceTurn: 0 }
  // Lending that was there at the start is part of today's economy.
  if (b) n.bonuses.bankLoans0 = b * 4e9
})

export function advanceFunds(state: WorldState, turn: number): void {
  const sim = state.sim
  if (!sim) return
  // World share prices move every fund: the average of the big markets.
  let gdp = 0
  let move = 0
  for (const id of ['USA', 'CHN', 'JPN', 'DEU', 'GBR', 'IND', 'FRA']) {
    const h = sim.nations[id]?.stockIndex
    const g = state.entities[id]?.economy.gdpUsd ?? 0
    if (!h || h.length < 2) continue
    move += g * (h[h.length - 1] / h[h.length - 2] - 1)
    gdp += g
  }
  const stocks = gdp > 0 ? clamp(move / gdp, -0.15, 0.15) : 0
  for (const e of Object.values(state.entities)) {
    const n = sim.nations[e.id]
    if (!n || !isAlive(e)) continue
    const auto = e.id !== state.playerEntityId || state.igpt.autopilot
    if (n.fund) invest(e, n, n.fund, stocks, auto)
    if (n.devBank) bank(state, e, n, turn)
    if (n.zones?.length) zones(e, n, turn)
    else n.bonuses.zonePull = 0
    composeBonuses(n)
  }
}

function invest(e: WorldEntity, n: NationSim, f: NationFund, stocks: number, auto: boolean): void {
  // Dividends and interest on top of price moves, after inflation.
  const month = (f.stockPct / 100) * (stocks * 0.6 + 0.025 * MONTH) + (1 - f.stockPct / 100) * 0.015 * MONTH
  f.returnPct = round(drift(f.returnPct, (month / MONTH) * 100, 0.08))
  f.usd = Math.round(f.usd * (1 + month))
  // About 3% a year already pays for the budget where the fund is old;
  // earnings on what was added since are extra income.
  const old = Math.min(f.usd, f.start)
  f.usd = Math.round(f.usd - old * 0.03 * MONTH - Math.max(0, f.usd - f.start) * 0.03 * MONTH)
  n.bonuses.fundCost = round(-clamp(((f.usd - f.start) * 0.03) / Math.max(1, e.economy.gdpUsd), -0.05, 0.05) * 100, 3)
  f.history.push(round(f.usd / 1e9, 2))
  if (f.history.length > 60) f.history.splice(0, f.history.length - 60)
  if (!auto) return
  const t = e.economy.treasuryUsd
  const g = e.economy.gdpUsd
  if (t > g * 0.06) move(e, f, (t - g * 0.06) * 0.5)
  // In deep trouble the savings are used.
  else if (t < g * 0.012 && (e.economy.growthRatePct < -1 || e.economy.debtToGdpPct > 100)) move(e, f, -Math.min(f.usd * 0.02, g * 0.003))
}
function move(e: WorldEntity, f: NationFund, usd: number): void {
  f.usd = Math.round(f.usd + usd)
  e.economy.treasuryUsd -= usd
}

function bank(state: WorldState, e: WorldEntity, n: NationSim, turn: number): void {
  const b = n.devBank!
  const goal = b.capitalUsd * 4
  const lent = Math.max(0, (goal - b.loansUsd) * 0.06)
  b.loansUsd = Math.round(b.loansUsd + lent)
  b.badPct = round(drift(b.badPct, clamp(1 + n.politics.corruption * 0.09 + Math.max(0, 1 - e.economy.growthRatePct) * 1.2, 1, 25), 0.05))
  b.capitalUsd = Math.max(0, Math.round(b.capitalUsd + (b.loansUsd * (0.012 - b.badPct * 0.0035)) * MONTH))
  b.loansUsd = Math.min(b.loansUsd, b.capitalUsd * 5)
  // Loans beyond the starting level build capacity in the chosen industry.
  const extra = Math.max(0, b.loansUsd - (n.bonuses.bankLoans0 ?? 0)) * (1 - b.badPct / 30)
  const s = b.sector as Sector | null
  if (s && SECTOR_INFO[s]) {
    const usd = Math.max(extra, b.loansUsd * 0.15) * 0.1 * MONTH
    for (const g of SECTOR_INFO[s].goods) {
      const own = n.trade.prod[GOOD_INDEX[g]]
      n.trade.prod[GOOD_INDEX[g]] = own + clamp((usd / 1e9 / SECTOR_INFO[s].goods.length) * 0.5, 0, Math.max(own * 0.01, 0.02))
    }
    for (const c of Object.values(state.sim!.companies ?? {})) if (c.countryId === e.id && c.sector === s && c.status === 'active') c.quality = clamp(c.quality + 0.06, 5, 98)
  }
  n.bonuses.zoneBankGrowth = round(clamp((extra / Math.max(1, e.economy.gdpUsd)) * 2.5, 0, 0.35), 3)
  if (b.capitalUsd < 1e6) {
    n.devBank = null
    n.bonuses.zoneBankGrowth = 0
    if (e.isPlayerControlled) pushNews(state, turn, `${e.name}'s Development Bank Collapses`, 'Bad loans have eaten all of its capital.', [e.id], { category: 'economy', importance: 'major', historyCategory: 'economic_crisis', causes: ['Loans to firms that could not repay'] })
  }
}

function zones(e: WorldEntity, n: NationSim, turn: number): void {
  let jobs = 0
  const pull = clamp((e.government.stability - 30) / 40, 0.1, 1.4) * clamp(1.2 - n.politics.corruption / 120, 0.4, 1.1) * clamp((n.investment?.openness ?? 50) / 55, 0.3, 1.6)
  for (const z of n.zones!) {
    const years = (turn - z.sinceTurn) / 121.75
    const cap = e.economy.gdpUsd * 0.012 * pull
    z.investedUsd = Math.round(z.investedUsd + Math.max(0, cap - z.investedUsd) * clamp(0.1 + years * 0.03, 0, 0.3) * MONTH)
    z.jobs = Math.round(z.investedUsd / Math.max(15000, e.economy.gdpPerCapitaUsd * 5))
    jobs += z.jobs
    const s = z.sector as Sector | null
    if (s && SECTOR_INFO[s]) for (const g of SECTOR_INFO[s].goods) n.trade.prod[GOOD_INDEX[g]] *= 1 + 0.004 * MONTH * pull
  }
  const share = n.zones!.reduce((a, z) => a + z.investedUsd, 0) / Math.max(1, e.economy.gdpUsd)
  // Four fifths of it is new; the rest moved in from elsewhere in the country.
  n.bonuses.zoneGrowth = round(clamp(share * 6, 0, 0.5) + (n.bonuses.zoneBankGrowth ?? 0), 3)
  n.bonuses.zonePull = round(clamp(n.zones!.length * 0.07, 0, 0.25), 3)
  n.bonuses.zoneCost = round(n.zones!.length * 0.06 + share * 1.5, 3)
  n.bonuses.zoneJobs = jobs
}

const fundOf = (s: WorldState, id: string): NationFund => s.sim!.nations[id].fund ?? refuse('Your country has no wealth fund. You can "create a wealth fund with $5 billion".')
const pays = (e: WorldEntity, usd: number) => { if (usd > e.economy.treasuryUsd) refuse(`The treasury holds ${usdText(e.economy.treasuryUsd)}, less than the ${usdText(usd)} needed.`) }

registerOrders(
  {
    kind: 'fund_move', category: 'economy', prompt: 'fund_move|deposit or fund_move|withdraw (quantity = USD; national wealth fund; deposit creates it)',
    parse: (t) => {
      if (!/\b(?:wealth\s+fund|sovereign\s+fund|national\s+fund)\b/i.test(t)) return null
      const out = /\b(?:withdraw|take|use|spend|draw)\b/i.test(t)
      if (!out && !/\b(?:create|establish|set\s+up|found|start|put|add|deposit|invest|save|move)\b/i.test(t)) return null
      return { detail: out ? 'withdraw' : 'deposit', quantity: moneyIn(t) }
    },
    label: (p) => (p.detail === 'withdraw' ? `Withdraw ${p.quantity ? usdText(p.quantity) : 'money'} from the wealth fund` : `Put ${p.quantity ? usdText(p.quantity) : 'money'} into the national wealth fund`),
    headline: (p, _w, A) => (p.detail === 'withdraw' ? `${A} Dips Into Its Wealth Fund` : `${A} Saves for the Future in Its Wealth Fund`),
    apply: (d, id, p) => {
      const e = d.entities[id]
      const n = d.sim!.nations[id]
      if (p.detail === 'withdraw') {
        const f = fundOf(d, id)
        const usd = Math.min(p.quantity ?? f.usd * 0.1, f.usd)
        if (usd <= 0) refuse('The fund is empty.')
        move(e, f, -usd)
        return `${usdText(usd)} moves from the fund to the treasury. The fund now holds ${usdText(f.usd)}; it will earn less from here on.`
      }
      const usd = p.quantity ?? e.economy.gdpUsd * 0.005
      pays(e, usd)
      const fresh = !n.fund
      n.fund ??= { name: `National Wealth Fund of ${e.name}`, usd: 0, start: 0, stockPct: 60, returnPct: 3.5, history: [] }
      move(e, n.fund, usd)
      return `${usdText(usd)} goes ${fresh ? `into the new ${n.fund.name}` : 'into the fund'}, which holds ${usdText(n.fund.usd)}. It is invested in shares and bonds abroad, and pays about 3% of its value a year to the budget.`
    },
  },
  {
    kind: 'dev_bank', category: 'economy', prompt: 'dev_bank|<industry or empty> (quantity = USD capital; national development bank lending to that industry)',
    parse: (t) => (/\b(?:development|investment|industrial)\s+bank\b/i.test(t) && !/\b(?:asian|african|join|brics)\b/i.test(t) && /\b(?:create|establish|set\s+up|found|start|give|add|put|tell|direct|order|lend|capital)/i.test(t) ? { detail: findSector(t.replace(/\b(?:development|investment|industrial)\s+bank\b/i, '')) ?? '', quantity: moneyIn(t) } : null),
    label: (p) => `National development bank: ${[p.quantity ? `${usdText(p.quantity)} of capital` : '', p.detail ? `lend to ${SECTOR_INFO[p.detail as Sector]?.label.toLowerCase() ?? p.detail}` : ''].filter(Boolean).join(', ') || 'set up'}`,
    headline: (p, _w, A) => `${A}'s Development Bank ${p.detail ? `Backs ${SECTOR_INFO[p.detail as Sector]?.label ?? 'Industry'}` : 'Gets New Capital'}`,
    apply: (d, id, p, turn) => {
      const e = d.entities[id]
      const n = d.sim!.nations[id]
      const usd = p.quantity ?? (n.devBank ? 0 : e.economy.gdpUsd * 0.003)
      if (!usd && !p.detail) refuse('Say how much capital to add, or which industry the bank should lend to.')
      pays(e, usd)
      e.economy.treasuryUsd -= usd
      n.devBank ??= { capitalUsd: 0, loansUsd: 0, badPct: 2, sector: null, sinceTurn: turn }
      n.devBank.capitalUsd += usd
      if (p.detail) n.devBank.sector = p.detail
      return `The development bank has ${usdText(n.devBank.capitalUsd)} of capital and can lend about four times that${n.devBank.sector ? `, first of all to ${SECTOR_INFO[n.devBank.sector as Sector]?.label.toLowerCase()}` : ''}. With corruption at ${Math.round(n.politics.corruption)} out of 100, about ${Math.round(1 + n.politics.corruption * 0.09)}% of the loans will go bad.`
    },
  },
  {
    kind: 'zone', category: 'economy', prompt: 'zone|<region name> (special economic zone in one of your regions)',
    parse: (t) => {
      const m = t.match(/\b(?:create|establish|set\s+up|open|build|start)\b.*\b(?:special\s+economic|free[- ]trade|free\s+economic|economic|enterprise)\s+zone\b(?:\s+(?:in|at|near|around)\s+(?:the\s+)?(.+?))?(?:\s+(?:for|focused\s+on|specializing\s+in)\s+(.+))?$/i)
      return m ? { detail: `${(m[1] ?? '').trim()}~${findSector(m[2]) ?? ''}` } : null
    },
    label: (p) => `Create a special economic zone${p.detail.split('~')[0] ? ` in ${p.detail.split('~')[0]}` : ''}`,
    headline: (_p, _w, A) => `${A} Opens a Special Economic Zone`,
    lean: () => null,
    apply: (d, id, p, turn) => {
      const e = d.entities[id]
      const n = d.sim!.nations[id]
      const [where, sector] = p.detail.split('~')
      const own = e.territoryRegionIds.map((r) => d.regions[r]).filter(Boolean)
      const plain = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      const r = where ? (own.find((x) => plain(x.name) === plain(where)) ?? own.find((x) => plain(x.name).includes(plain(where)))) : [...own].filter((x) => !n.zones?.some((z) => z.regionId === x.id)).sort((a, b) => b.gdpShare - a.gdpShare)[0]
      if (!r) refuse(where ? `${e.name} has no region called "${where}".` : 'No region is left for another zone.')
      if (n.zones?.some((z) => z.regionId === r!.id)) refuse(`${r!.name} already has a special economic zone.`)
      if ((n.zones?.length ?? 0) >= 6) refuse('Six zones are the most the country can run at once.')
      const cost = e.economy.gdpUsd * 0.0008
      pays(e, cost)
      e.economy.treasuryUsd -= cost
      const z: EconomicZone = { id: nextSimId(d, 'ZONE'), regionId: r!.id, name: `${r!.name} Special Economic Zone`, sector: sector || null, sinceTurn: turn, investedUsd: 0, jobs: 0 }
      n.zones = [...(n.zones ?? []), z]
      r!.infrastructureLevel = clamp(r!.infrastructureLevel + 6, 0, 100)
      r!.unrest = clamp(r!.unrest - 4, 0, 100)
      return `The ${z.name} opens with lower taxes and simpler rules${sector ? `, aimed at ${SECTOR_INFO[sector as Sector].label.toLowerCase()}` : ''}. Preparing the site costs ${usdText(cost)}, and the tax breaks cost the budget a little every year. Factories will arrive over the next years.`
    },
  },
)
