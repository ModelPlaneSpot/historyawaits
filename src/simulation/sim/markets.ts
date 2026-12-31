import type { Good, NationSim, WorldEntity, WorldState } from '@/domain/schemas'
import { GOODS } from '@/domain/schemas'
import { registerNationUpgrade, registerUpgrade } from './core'
import { GOOD_INFO, GOOD_INDEX, PRODUCER_SHARES, realPrice, ENERGY_GOODS, FOOD_GOODS } from './goods'
import { SEED, electricityDemandTwh, powerSupplyTwh } from './infra'
import { clamp } from './ids'
import { pushNews } from '../modules/news'
import { adjustOpinion } from '../modules/diplomacy'
import { composeBonuses } from './budget'
import { securedSupply } from './energyDeals'
const ENERGY_DEAL_INDEX = new Set([GOOD_INDEX.oil, GOOD_INDEX.gas])

/**
 * Global commodity markets and international trade (spec part 9).
 *
 * Once a month:
 *  1. Production and consumption move with each economy (manufacturing and
 *     demand grow with GDP; raw materials only change with discoveries,
 *     investment, war damage and disruptions; electricity follows the
 *     country's actual generating capacity).
 *  2. Each good's world price moves toward the balance of supply and demand
 *     (strategic reserves are released when prices spike).
 *  3. Surpluses are exported and deficits imported -- except where an
 *     embargo, sanction or war blocks the trade, or there simply isn't
 *     enough to go round; what can't be bought is a shortage.
 *  4. The results feed back: trade balances, terms-of-trade gains and
 *     losses, tariff revenue, imported inflation, shortages that slow growth
 *     and stir unrest, foreign reserves, and trade ties between countries.
 */

const zeros = () => GOODS.map(() => 0)
const MFG = new Set<Good>(['steel', 'semiconductors', 'food', 'pharmaceuticals', 'vehicles', 'machinery', 'consumer_goods', 'high_tech'])
const INCOME_ELASTICITY: Record<GoodInfoKind, number> = { energy: 0.7, metal: 0.85, agri: 0.4, industrial: 0.85, manufactured: 1 }
type GoodInfoKind = (typeof GOOD_INFO)[Good]['kind']

/** Real foreign-exchange reserves (IMF, 2025, rounded). */
const FX_RESERVES: Record<string, number> = {
  CHN: 3.3e12, JPN: 1.2e12, CHE: 0.9e12, IND: 0.65e12, RUS: 0.6e12, TWN: 0.58e12, SAU: 0.44e12, KOR: 0.41e12, SGP: 0.37e12, BRA: 0.35e12,
  DEU: 0.3e12, USA: 0.24e12, THA: 0.24e12, MEX: 0.23e12, FRA: 0.25e12, ITA: 0.23e12, ISR: 0.22e12, POL: 0.2e12, GBR: 0.18e12, IDN: 0.15e12,
  CZE: 0.15e12, TUR: 0.15e12, ARE: 0.2e12, MYS: 0.11e12, PHL: 0.1e12, VNM: 0.09e12, CAN: 0.12e12, DZA: 0.07e12, PER: 0.07e12, IRN: 0.03e12,
}

/** Issuers of reserve currencies (dollar, euro, yen, pound, franc, yuan). */
const RESERVE_CURRENCY = new Set(['USA', 'JPN', 'GBR', 'CHE', 'CHN', 'DEU', 'FRA', 'ITA', 'ESP', 'NLD', 'BEL', 'AUT', 'IRL', 'FIN', 'PRT', 'GRC'])

/** Strategic reserves, in months of consumption, for importers. */
function reserveMonths(g: Good, e: WorldEntity): number {
  const rich = e.economy.gdpPerCapitaUsd > 20000
  if (g === 'oil') return rich ? 3 : 1
  if (g === 'gas') return rich ? 1.2 : 0.3
  if (g === 'grain') return 2.5
  if (g === 'uranium') return 18
  if (g === 'electricity') return 0
  return 0.5
}

/** Builds every country's production, consumption and trade from real data
 *  (upgrade 1 -> 2 of the sim layer). */
export function initTradeAll(state: WorldState): void {
  const sim = state.sim!
  const ents = Object.values(state.entities)
  const live = ents.filter((e) => sim.nations[e.id])
  const gdpB = (e: WorldEntity) => Math.max(0, e.economy.gdpUsd / 1e9)
  const popM = (e: WorldEntity) => Math.max(0, e.population.total / 1e6)

  for (const e of live) {
    const t = sim.nations[e.id].trade
    t.prod = zeros()
    t.cons = zeros()
    t.reserves = zeros()
  }

  const distribute = (g: Good, field: 'prod' | 'cons', total: number, named: Record<string, number> | undefined, score: (e: WorldEntity) => number) => {
    const gi = GOOD_INDEX[g]
    const namedSum = named ? Object.entries(named).filter(([id]) => state.entities[id]).reduce((a, [, v]) => a + v, 0) : 0
    const rest = live.filter((e) => !named?.[e.id])
    const scores = rest.map(score)
    const sum = scores.reduce((a, b) => a + b, 0)
    for (const e of live) {
      const share = named?.[e.id]
      const n = sim.nations[e.id]
      if (share != null) n.trade[field][gi] = total * share
    }
    if (sum > 0) rest.forEach((e, i) => (sim.nations[e.id].trade[field][gi] = (total * (1 - namedSum) * scores[i]) / sum))
  }

  // ---- production
  for (const g of GOODS) {
    const info = GOOD_INFO[g]
    if (g === 'electricity') continue
    distribute(g, 'prod', info.worldBn, PRODUCER_SHARES[g], (e) => {
      const s = SEED[e.id]
      const has = s?.resources.includes(g) ? 1 : 0
      const sells = s?.exportGoods.includes(g) ? 2 : 0
      if (info.kind === 'manufactured' || info.kind === 'industrial' || g === 'food') {
        const base = g === 'food' ? Math.sqrt(gdpB(e) * popM(e)) : Math.pow(gdpB(e), 0.9)
        return base * (1 + sells * 0.75)
      }
      if (g === 'grain' || g === 'timber') return Math.sqrt(gdpB(e)) * (0.15 + has + sells)
      return Math.sqrt(gdpB(e)) * (has + sells)
    })
  }
  // ---- consumption (scaled to equal production, so 2027 starts in balance)
  for (const g of GOODS) {
    const info = GOOD_INFO[g]
    const gi = GOOD_INDEX[g]
    if (g === 'electricity') {
      for (const e of live) {
        const n = sim.nations[e.id]
        n.trade.cons[gi] = electricityDemandTwh(e) * 0.09
        n.trade.prod[gi] = Math.min(powerSupplyTwh(n.infra), electricityDemandTwh(e) * 1.02) * 0.09
      }
      continue
    }
    const worldProd = live.reduce((a, e) => a + sim.nations[e.id].trade.prod[gi], 0)
    const mfgOf = (e: WorldEntity) => {
      const p = sim.nations[e.id].trade.prod
      return p[GOOD_INDEX.machinery] + p[GOOD_INDEX.vehicles] + p[GOOD_INDEX.high_tech]
    }
    const worldMfg = live.reduce((a, e) => a + mfgOf(e), 0) || 1
    const worldGdp = live.reduce((a, e) => a + gdpB(e), 0) || 1
    const score = (e: WorldEntity): number => {
      const pc = e.economy.gdpPerCapitaUsd
      switch (g) {
        case 'oil':
        case 'gas':
          return Math.pow(gdpB(e), 0.85) * (pc < 4000 ? 1.5 : pc < 20000 ? 1.3 : 0.9)
        case 'coal':
          return Math.pow(gdpB(e), 0.85) * (pc < 20000 ? 1.4 : 0.5)
        case 'uranium':
          return sim.nations[e.id].infra.nuclearGw
        case 'iron_ore':
          return sim.nations[e.id].trade.prod[GOOD_INDEX.steel]
        case 'steel':
          return Math.pow(gdpB(e), 0.8) * (pc < 20000 ? 1.6 : 1)
        case 'aluminum':
        case 'copper':
        case 'lithium':
        case 'rare_earths':
          return (mfgOf(e) / worldMfg) * 0.7 + (gdpB(e) / worldGdp) * 0.3
        case 'semiconductors':
          return (sim.nations[e.id].trade.prod[GOOD_INDEX.high_tech] / worldMfg) * 0.6 + (mfgOf(e) / worldMfg) * 0.15 + (gdpB(e) / worldGdp) * 0.25
        case 'grain':
          return Math.pow(popM(e), 0.8) * Math.pow(Math.max(300, pc), 0.15)
        case 'food':
          return Math.sqrt(popM(e) * gdpB(e))
        case 'timber':
          return Math.pow(gdpB(e), 0.8)
        case 'pharmaceuticals':
          return gdpB(e) * (pc > 20000 ? 1.3 : 0.8)
        default:
          return gdpB(e) * goodsIntensity(pc)
      }
    }
    const scores = live.map(score)
    const sum = scores.reduce((a, b) => a + b, 0) || 1
    live.forEach((e, i) => (sim.nations[e.id].trade.cons[gi] = (worldProd * scores[i]) / sum))
    void info
  }
  // ---- reserves, openness, partners, FX reserves
  for (const e of live) {
    const n = sim.nations[e.id]
    const t = n.trade
    for (const g of GOODS) {
      const gi = GOOD_INDEX[g]
      const deficit = Math.max(0, t.cons[gi] - t.prod[gi])
      t.reserves[gi] = (deficit > 0 || g === 'grain' ? t.cons[gi] : 0) * (reserveMonths(g, e) / 12)
    }
    calibrateOpenness(e, n)
    const s = SEED[e.id]
    t.exportPartners = (s?.exportPartners ?? []).filter((id) => state.entities[id] && id !== e.id)
    t.importPartners = (s?.importPartners ?? []).filter((id) => state.entities[id] && id !== e.id)
    t.foreignReservesUsd = FX_RESERVES[e.id] ?? Math.max(0, (s?.importsUsd ?? e.economy.gdpUsd * 0.3) * 0.25)
    t.tariffPct = e.economy.gdpPerCapitaUsd > 20000 ? 2 : 6
    n.bonuses.lastGdp = e.economy.gdpUsd
  }
  // Prices start at 1 with balanced markets; first month computes real flows.
  for (const g of GOODS) {
    const gi = GOOD_INDEX[g]
    const supply = live.reduce((a, e) => a + sim.nations[e.id].trade.prod[gi], 0)
    const demand = live.reduce((a, e) => a + sim.nations[e.id].trade.cons[gi], 0)
    sim.markets[g] = { price: 1, supply: round1(supply), demand: round1(demand), history: [1] }
  }
  computeTrade(state, false)
}

/** Sets the share of two-way trade so the country's goods exports match the
 *  real figure (about three quarters of total exports are goods). */
function calibrateOpenness(e: WorldEntity, n: NationSim): void {
  const t = n.trade
  const target = (SEED[e.id]?.exportsUsd ?? e.economy.gdpUsd * 0.25) * 0.75
  let net = 0
  let intraBase = 0
  for (const g of GOODS) {
    const gi = GOOD_INDEX[g]
    const info = GOOD_INFO[g]
    net += Math.max(0, t.prod[gi] - t.cons[gi]) * info.tradable
    intraBase += info.intra * Math.min(t.prod[gi], t.cons[gi])
  }
  t.openness = intraBase > 0 ? clamp((target / 1e9 - net * 0.9) / intraBase, 0, 6) : 0
}

const round1 = (v: number) => Math.round(v * 10) / 10
/** Goods bought per dollar of GDP: rich, service-heavy economies buy fewer. */
const goodsIntensity = (pc: number) => clamp(1.25 - 0.35 * Math.log10(Math.max(300, pc) / 3000), 0.6, 1.5)
/** Uranium burned per GW of nuclear capacity, $B a year (world ≈ $15B / 400 GW). */
const URANIUM_PER_GW = 0.038
/** Share of two-way trade with a country's 1st..5th largest partner. */
/** How much more an importer buys from its n-th largest established supplier. */
const PARTNER_BOOST = [4, 3, 2.5, 2, 1.6]
/** Share of two-way industry trade with each of the five main partners (the
 *  rest is spread over many smaller ones, as in reality: the top five take
 *  roughly 60%). */
const INTRA_WEIGHTS = [0.18, 0.14, 0.11, 0.09, 0.08]

registerUpgrade(2, (state) => initTradeAll(state))
/** A country that appears during play (a rebel state, a new nation) starts
 *  with a small, balanced economy of its own. */
registerNationUpgrade(2, (_state, e, n) => {
  if (n.trade.cons.some((v) => v > 0)) return
  const gdpB = e.economy.gdpUsd / 1e9
  n.trade.cons = GOODS.map((g) => (GOOD_INFO[g].worldBn * gdpB) / 110000)
  n.trade.prod = n.trade.cons.map((v) => v * 0.8)
  n.bonuses.lastGdp = e.economy.gdpUsd
})

// ---------------------------------------------------------------- blocking

/** Do `exporterId` and `importerId` refuse to trade (embargo, sanction, war)? */
/** Every directed exporter>importer pair that cannot trade this month: wars
 *  (both ways), embargoes (both ways) and sanctions (the sanctioning country
 *  stops selling to its target). Built once per month -- the trade loops
 *  ask it hundreds of thousands of times. */
export interface BlockSet {
  pairs: Set<string>
}
export function blockSetOf(state: WorldState): BlockSet {
  const pairs = new Set<string>()
  const both = (a: string, b: string) => {
    pairs.add(`${a}>${b}`)
    pairs.add(`${b}>${a}`)
  }
  for (const w of Object.values(state.wars)) {
    if (!w.active) continue
    for (const a of w.attackerIds) for (const d of w.defenderIds) both(a, d)
  }
  for (const [id, n] of Object.entries(state.sim?.nations ?? {})) for (const t of n.trade.embargoes) both(id, t)
  for (const x of Object.values(state.sanctions)) pairs.add(`${x.actorId}>${x.targetId}`)
  return { pairs }
}

export function tradeBlocked(state: WorldState, exporterId: string, importerId: string, blocks?: BlockSet): boolean {
  if (blocks) return blocks.pairs.has(`${exporterId}>${importerId}`)
  return blockSetOf(state).pairs.has(`${exporterId}>${importerId}`)
}

// ---------------------------------------------------------------- monthly

export function advanceMarkets(state: WorldState, turn: number, atWarIds: Set<string>): void {
  const sim = state.sim
  if (!sim || !sim.markets.oil) return
  const live = Object.values(state.entities).filter((e) => (e.territoryRegionIds.length > 0 || e.isPlayerControlled) && sim.nations[e.id])

  // 1. production & consumption drivers
  for (const e of live) {
    const n = sim.nations[e.id]
    const t = n.trade
    const lastGdp = n.bonuses.lastGdp || e.economy.gdpUsd
    const r = lastGdp > 0 ? clamp(e.economy.gdpUsd / lastGdp, 0.8, 1.2) : 1
    n.bonuses.lastGdp = e.economy.gdpUsd
    // War damages a combatant's output; it recovers in peace.
    const dmg = n.bonuses.warDamage ?? 0
    n.bonuses.warDamage = atWarIds.has(e.id) ? Math.min(0.35, dmg + 0.025) : dmg * 0.85
    const industry = 1 + (n.bonuses.industryMonthly ?? 0)
    for (const g of GOODS) {
      const gi = GOOD_INDEX[g]
      const info = GOOD_INFO[g]
      if (g === 'electricity') {
        t.cons[gi] = electricityDemandTwh(e) * 0.09 * (1 - (n.bonuses.energyEfficiency ?? 0))
        privatePowerInvestment(state, e, n, atWarIds.has(e.id), t.cons[gi] / 0.09)
        t.prod[gi] = powerSupplyTwh(n.infra) * 0.09
        continue
      }
      if (g === 'uranium') t.cons[gi] = Math.max(0, n.infra.nuclearGw * URANIUM_PER_GW)
      else t.cons[gi] *= Math.pow(r, INCOME_ELASTICITY[info.kind])
      if (MFG.has(g)) t.prod[gi] *= r * industry
      // Producers of raw materials invest when prices are high and cut back
      // when they are low (about 5% a year at a 10% price gap).
      else {
        const p = sim.markets[g]?.price ?? 1
        if (t.prod[gi] > 0 && Math.abs(p - 1) > 0.05) t.prod[gi] *= 1 + clamp((p - 1) * 0.004, -0.004, 0.006)
      }
    }
  }

  // Active disruptions (blockades, shipping incidents, export bans).
  sim.disruptions = sim.disruptions.filter((d) => d.untilTurn > turn)
  const disrupted = (id: string, g: Good) => {
    let f = 1
    for (const d of sim.disruptions) if (d.goods.includes(g) && (d.sourceId === null || d.sourceId === id)) f *= 1 - d.severity
    return f
  }

  // 2. prices
  const prevPrices: Record<string, number> = {}
  for (const g of GOODS) {
    const gi = GOOD_INDEX[g]
    const m = sim.markets[g]
    prevPrices[g] = m.price
    let supply = 0
    let demand = 0
    for (const e of live) {
      const n = sim.nations[e.id]
      supply += n.trade.prod[gi] * (1 - (n.bonuses.warDamage ?? 0)) * disrupted(e.id, g)
      demand += n.trade.cons[gi] * Math.pow(m.price, -0.15)
    }
    // Spikes bring strategic reserves onto the market; calm markets refill them.
    if (m.price > 1.35) {
      for (const e of live) {
        const t = sim.nations[e.id].trade
        const release = t.reserves[gi] * 0.08
        t.reserves[gi] -= release
        supply += release * 12
      }
    } else if (m.price < 1.05) {
      for (const e of live) {
        const t = sim.nations[e.id].trade
        const want = t.cons[gi] * (reserveMonths(g, e) / 12)
        if (t.reserves[gi] < want) {
          const add = Math.min(want - t.reserves[gi], t.cons[gi] * 0.01)
          t.reserves[gi] += add
          demand += add * 12
        }
      }
    }
    const target = clamp(Math.pow(demand / Math.max(1e-6, supply), GOOD_INFO[g].k), 0.3, 4.5)
    m.price = Math.round((m.price + (target - m.price) * 0.35) * 1000) / 1000
    m.supply = round1(supply)
    m.demand = round1(demand)
    m.history.push(m.price)
    if (m.history.length > 60) m.history.splice(0, m.history.length - 60)
  }

  // 3-4. flows and feedback
  computeTrade(state, true, prevPrices, turn)
  marketNews(state, turn, prevPrices)
}

/** Trade flows, values and their effects on each economy. */
function computeTrade(state: WorldState, apply: boolean, prevPrices?: Record<string, number>, turn = state.turn): void {
  const sim = state.sim!
  const live = Object.values(state.entities).filter((e) => (e.territoryRegionIds.length > 0 || e.isPlayerControlled) && sim.nations[e.id])
  const warPairs = blockSetOf(state)
  const disrupted = (id: string, g: Good) => {
    let f = 1
    for (const d of sim.disruptions) if (d.goods.includes(g) && (d.sourceId === null || d.sourceId === id)) f *= 1 - d.severity
    return f
  }
  for (const e of live) {
    const t = sim.nations[e.id].trade
    t.imports = zeros()
    t.exports = zeros()
    t.shortage = zeros()
  }
  /** bilateral[i][e] = value importer i buys from exporter e, $B. */
  const bilateral = new Map<string, Map<string, number>>()
  const addFlow = (imp: string, exp: string, v: number) => {
    let m = bilateral.get(imp)
    if (!m) bilateral.set(imp, (m = new Map()))
    m.set(exp, (m.get(exp) ?? 0) + v)
  }

  for (const g of GOODS) {
    const gi = GOOD_INDEX[g]
    const info = GOOD_INFO[g]
    const price = sim.markets[g]?.price ?? 1
    const exporters: { id: string; net: number }[] = []
    const importers: { id: string; need: number }[] = []
    for (const e of live) {
      const n = sim.nations[e.id]
      const prod = n.trade.prod[gi] * (1 - (n.bonuses.warDamage ?? 0)) * disrupted(e.id, g)
      const net = prod - n.trade.cons[gi]
      if (net > 0) exporters.push({ id: e.id, net })
      else if (net < 0) {
        // Tariffs make imports dearer, so a little less is bought.
        const tariff = n.trade.tariffPct
        importers.push({ id: e.id, need: -net * info.tradable * (1 - tariff / 250) })
        // The non-tradable part (electricity) is a shortage unless built at home.
        if (info.tradable < 1) n.trade.shortage[gi] += -net * (1 - info.tradable)
      }
      // Two-way trade within the industry.
      const intra = info.intra * Math.min(prod, n.trade.cons[gi]) * n.trade.openness
      n.trade.exports[gi] += intra
      n.trade.imports[gi] += intra
      // Two-way trade runs mostly with established partners (Factbook).
      const partners = (SEED[e.id]?.importPartners ?? []).filter((p) => state.entities[p] && !tradeBlocked(state, p, e.id, warPairs))
      const duties = n.trade.tariffsOn
      partners.forEach((p, k) => addFlow(e.id, p, intra * price * INTRA_WEIGHTS[k] * (duties[p] ? Math.max(0.1, 1 - duties[p] / 80) : 1)))
    }
    const totalExp = exporters.reduce((a, x) => a + x.net, 0)
    const totalImp = importers.reduce((a, x) => a + x.need, 0)
    if (totalImp <= 0 || totalExp <= 0) {
      for (const im of importers) sim.nations[im.id].trade.shortage[gi] += im.need
      continue
    }
    // The price does the rationing: when the world is short, every importer
    // buys proportionally less at the higher price (that is demand given up,
    // not a shortage). A shortage is what a country cannot buy at any price
    // because its suppliers are cut off.
    const fill = Math.min(1, totalExp / totalImp)
    const sold = Math.min(1, totalImp / totalExp)
    for (const im of importers) {
      const tariffsOn = sim.nations[im.id].trade.tariffsOn
      let blocked = 0
      // Blocked suppliers count fully; a supplier facing a punitive tariff
      // partly (its goods are priced out).
      for (const ex of exporters) {
        if (tradeBlocked(state, ex.id, im.id, warPairs)) blocked += ex.net
        else if (tariffsOn[ex.id]) blocked += ex.net * Math.min(1, tariffsOn[ex.id] / 100) * 0.6
      }
      const access = 1 - blocked / totalExp
      // Volume under a supply agreement (energyDeals.ts) is delivered whatever
      // the price; the market rations the rest. Half of what is blocked can
      // still be bought through third countries.
      const secured = ENERGY_DEAL_INDEX.has(gi) ? securedSupply(state, im.id, gi, im.need, (sid) => tradeBlocked(state, sid, im.id, warPairs)) : 0
      const rest = im.need - secured
      const got = secured + rest * fill * (access + 0.5 * (1 - access))
      const t = sim.nations[im.id].trade
      t.imports[gi] += got
      t.shortage[gi] += Math.max(0, rest * fill - (got - secured))
      // Attribute purchases to the exporters that will sell: in proportion
      // to what each has to sell, more to established partners (Factbook
      // top-5 suppliers, the nearer the top the more) and less to those
      // facing a targeted tariff -- buyers switch to other suppliers.
      const seedPartners = SEED[im.id]?.importPartners ?? []
      const weights = exporters
        .filter((ex) => !tradeBlocked(state, ex.id, im.id, warPairs))
        .map((ex) => {
          const rank = seedPartners.indexOf(ex.id)
          const tie = rank >= 0 ? PARTNER_BOOST[rank] : 1
          const duty = tariffsOn[ex.id] ? Math.max(0.1, 1 - tariffsOn[ex.id] / 80) : 1
          return { id: ex.id, w: Math.sqrt(ex.net) * tie * duty }
        })
      const wSum = weights.reduce((acc, x) => acc + x.w, 0)
      if (wSum > 0) for (const x of weights) addFlow(im.id, x.id, (got * price * x.w) / wSum)
    }
    for (const ex of exporters) {
      let lost = 0
      for (const im of importers) if (tradeBlocked(state, ex.id, im.id, warPairs)) lost += im.need
      sim.nations[ex.id].trade.exports[gi] += ex.net * sold * (1 - (lost / totalImp) * 0.5)
    }
  }

  // Values, partners and feedback into the economy.
  for (const e of live) {
    const n = sim.nations[e.id]
    const t = n.trade
    let exp = 0
    let imp = 0
    let tot = 0
    let importedInfl = 0
    for (const g of GOODS) {
      const gi = GOOD_INDEX[g]
      const p = sim.markets[g]?.price ?? 1
      exp += t.exports[gi] * p
      imp += t.imports[gi] * p
      if (prevPrices) tot += (t.exports[gi] - t.imports[gi]) * (p - (prevPrices[g] ?? p))
      importedInfl += t.imports[gi] * Math.max(0, p - 1)
    }
    t.exportsUsd = Math.round(exp * 1e9)
    t.importsUsd = Math.round(imp * 1e9)
    let bilateralDuty = 0
    for (const [pid, v] of bilateral.get(e.id) ?? []) if (t.tariffsOn[pid]) bilateralDuty += v * 1e9 * (t.tariffsOn[pid] / 100)
    t.tariffRevenueUsd = Math.round(t.importsUsd * (t.tariffPct / 100) * 0.6 + bilateralDuty)
    const ranked = [...(bilateral.get(e.id)?.entries() ?? [])].sort((a, b) => b[1] - a[1])
    if (ranked.length && apply) t.importPartners = ranked.slice(0, 5).map(([id]) => id)
    if (!apply) continue

    const gdp = Math.max(1, e.economy.gdpUsd)
    e.economy.tradeBalanceUsd = t.exportsUsd - t.importsUsd
    e.extraRevenuePctGdp = (t.tariffRevenueUsd / gdp) * 100
    // Terms of trade: an exporter gains when its goods get dearer, an
    // importer pays more (one-off level effect, half passed through).
    e.economy.gdpUsd = Math.max(0, gdp * (1 + clamp(((tot * 1e9) / gdp) * 0.5, -0.02, 0.02)))
    // Surpluses build reserves; deficits draw them down -- except for issuers
    // of reserve currencies, whose deficits are financed by capital inflows.
    const drain = (e.economy.tradeBalanceUsd / 12) * 0.08
    t.foreignReservesUsd = Math.max(RESERVE_CURRENCY.has(e.id) && drain < 0 ? t.foreignReservesUsd : 0, t.foreignReservesUsd + drain)

    // Shortages: energy and inputs slow the economy; food shortages anger people.
    const share = (goods: Good[], arr: number[]) => {
      let s = 0
      let c = 0
      for (const g of goods) {
        s += arr[GOOD_INDEX[g]]
        c += t.cons[GOOD_INDEX[g]]
      }
      return c > 0 ? s / c : 0
    }
    const energyShort = share(ENERGY_GOODS, t.shortage)
    const foodShort = share(FOOD_GOODS, t.shortage)
    const inputShort = share(['steel', 'aluminum', 'copper', 'semiconductors', 'iron_ore', 'rare_earths', 'lithium'], t.shortage)
    n.bonuses.energyShortage = Math.round(energyShort * 1000) / 1000
    n.bonuses.foodShortage = Math.round(foodShort * 1000) / 1000
    n.bonuses.inputShortage = Math.round(inputShort * 1000) / 1000
    n.bonuses.tradeGrowth = -clamp(energyShort * 8 + inputShort * 3, 0, 7)
    n.bonuses.tradeInflation = clamp(((importedInfl * 1e9) / gdp) * 100 * 0.6 + (t.tariffPct * (t.importsUsd / gdp)) * 0.3 + energyShort * 10 + foodShort * 15, 0, 30)
    e.population.unrest = clamp(e.population.unrest + foodShort * 8 + energyShort * 3, 0, 100)
    composeBonuses(n)

    // Trade ties warm relations; tariffs on a partner cool them.
    if (turn % 30 === 0) for (const pid of t.importPartners.slice(0, 3)) if (state.entities[pid]) adjustOpinion(state, e.id, pid, t.tariffPct > 15 ? -1 : 0.5)
  }
  // Export partners: invert the importers' purchases.
  const exportersTo = new Map<string, Map<string, number>>()
  for (const [imp, m] of bilateral) for (const [exp, v] of m) {
    let x = exportersTo.get(exp)
    if (!x) exportersTo.set(exp, (x = new Map()))
    x.set(imp, (x.get(imp) ?? 0) + v)
  }
  if (!apply) return
  for (const [exp, m] of exportersTo) {
    const t = sim.nations[exp]?.trade
    if (t) t.exportPartners = [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id]) => id)
  }
}

/** Price moves and shortages make the news -- with their causes. */
function marketNews(state: WorldState, turn: number, prevPrices: Record<string, number>): void {
  const sim = state.sim!
  for (const g of GOODS) {
    const m = sim.markets[g]
    const hist = m.history
    const ref = hist.length > 3 ? hist[hist.length - 4] : prevPrices[g]
    const change = ref > 0 ? m.price / ref - 1 : 0
    // Report a big move once: only when this month crossed the threshold.
    const prevChange = hist.length > 4 ? hist[hist.length - 2] / hist[hist.length - 5] - 1 : 0
    const big = Math.abs(change) >= 0.25 && Math.abs(prevChange) < 0.25
    if (!big) continue
    const info = GOOD_INFO[g]
    const up = change > 0
    const causes = priceCauses(state, g, up)
    const affected = topTraders(state, g, up ? 'importers' : 'exporters')
    const winners = topTraders(state, g, up ? 'exporters' : 'importers')
    pushNews(
      state,
      turn,
      `${info.label} Prices ${up ? 'Surge' : 'Slump'} ${Math.round(Math.abs(change) * 100)}% to ${realPrice(g, m.price)}${info.unit === 'index' ? '' : info.unit.replace('$', '')}`,
      `World ${info.label.toLowerCase()} prices have ${up ? 'risen' : 'fallen'} ${Math.round(Math.abs(change) * 100)}% in three months as ${up ? 'demand outruns supply' : 'supply outruns demand'} (world supply $${Math.round(m.supply)}B a year against demand of $${Math.round(m.demand)}B). ${causes.length ? `Behind the move: ${causes.join('; ')}.` : ''} ${up ? 'Importers' : 'Exporters'} such as ${affected.map((id) => state.entities[id]?.name).filter(Boolean).join(', ')} feel the pressure${winners.length ? `, while ${winners.map((id) => state.entities[id]?.name).filter(Boolean).join(', ')} stand to gain` : ''}.`,
      [...affected, ...winners].slice(0, 6),
      { category: 'economy', importance: Math.abs(change) > 0.45 || ENERGY_GOODS.includes(g) ? 'major' : 'medium', historyCategory: up ? 'economic_crisis' : 'trade', causes, consequences: [up ? `Higher import bills and inflation for ${info.label.toLowerCase()} importers` : `Lower export revenue for ${info.label.toLowerCase()} producers`] },
    )
  }
  // Severe national shortages (reported when they begin).
  for (const [id, n] of Object.entries(sim.nations)) {
    const e = state.entities[id]
    if (!e || e.territoryRegionIds.length === 0) continue
    const energy = n.bonuses.energyShortage ?? 0
    const food = n.bonuses.foodShortage ?? 0
    const wasEnergy = n.bonuses.reportedEnergyShortage ?? 0
    const wasFood = n.bonuses.reportedFoodShortage ?? 0
    if (energy > 0.12 && !wasEnergy) {
      n.bonuses.reportedEnergyShortage = 1
      const causes = shortageCauses(state, id, ENERGY_GOODS)
      pushNews(state, turn, `Energy Shortage Grips ${e.name}`, `${e.name} cannot import enough fuel and power to meet demand: about ${Math.round(energy * 100)}% of its energy needs are going unmet. ${causes.length ? `Causes: ${causes.join('; ')}.` : ''} Factories are cutting shifts and households face rationing.`, [id], { category: 'economy', importance: 'major', historyCategory: 'economic_crisis', causes, consequences: ['Slower growth', 'Higher inflation', 'Rising unrest'] })
    } else if (energy < 0.05 && wasEnergy) n.bonuses.reportedEnergyShortage = 0
    if (food > 0.1 && !wasFood) {
      n.bonuses.reportedFoodShortage = 1
      const causes = shortageCauses(state, id, FOOD_GOODS)
      pushNews(state, turn, `Food Shortages Spread in ${e.name}`, `Imports cover only part of ${e.name}'s food needs (about ${Math.round(food * 100)}% unmet). ${causes.length ? `Causes: ${causes.join('; ')}.` : ''} Prices for staples are climbing and protests are feared.`, [id], { category: 'economy', importance: 'major', historyCategory: 'economic_crisis', causes, consequences: ['Food price inflation', 'Rising unrest'] })
    } else if (food < 0.04 && wasFood) n.bonuses.reportedFoodShortage = 0
  }
}

function topTraders(state: WorldState, g: Good, side: 'importers' | 'exporters', count = 3): string[] {
  const gi = GOOD_INDEX[g]
  return Object.entries(state.sim!.nations)
    .filter(([id]) => state.entities[id]?.territoryRegionIds.length)
    .map(([id, n]) => ({ id, v: side === 'importers' ? n.trade.imports[gi] : n.trade.exports[gi] }))
    .sort((a, b) => b.v - a.v)
    .slice(0, count)
    .map((x) => x.id)
}

function priceCauses(state: WorldState, g: Good, up: boolean): string[] {
  const sim = state.sim!
  const out: string[] = []
  for (const d of sim.disruptions) if (d.goods.includes(g)) out.push(d.cause)
  if (up) {
    const atWar = new Set(Object.values(state.wars).filter((w) => w.active).flatMap((w) => [...w.attackerIds, ...w.defenderIds]))
    const producers = topTraders(state, g, 'exporters', 8).filter((id) => atWar.has(id))
    if (producers.length) out.push(`war involving major producer${producers.length > 1 ? 's' : ''} ${producers.map((id) => state.entities[id]?.name).join(', ')}`)
    const sanctioned = new Set(Object.values(state.sanctions).map((s) => s.targetId))
    const hit = topTraders(state, g, 'exporters', 8).filter((id) => sanctioned.has(id) || (sim.nations[id]?.trade.embargoes.length ?? 0) > 0)
    if (hit.length) out.push(`sanctions and embargoes on ${hit.map((id) => state.entities[id]?.name).join(', ')}`)
    const m = sim.markets[g]
    if (m.demand > m.supply * 1.05) out.push('demand growing faster than production')
  } else {
    const m = sim.markets[g]
    if (m.supply > m.demand * 1.05) out.push('production running ahead of demand')
  }
  return out.slice(0, 4)
}

function shortageCauses(state: WorldState, id: string, goods: Good[]): string[] {
  const sim = state.sim!
  const out: string[] = []
  const t = sim.nations[id].trade
  const blockers = new Set<string>()
  for (const [oid, n] of Object.entries(sim.nations)) if (n.trade.embargoes.includes(id)) blockers.add(oid)
  for (const s of Object.values(state.sanctions)) if (s.targetId === id) blockers.add(s.actorId)
  if (t.embargoes.length) out.push(`its own embargo on ${t.embargoes.map((x) => state.entities[x]?.name).filter(Boolean).slice(0, 3).join(', ')}`)
  if (blockers.size) out.push(`trade restrictions imposed by ${[...blockers].map((x) => state.entities[x]?.name).filter(Boolean).slice(0, 4).join(', ')}`)
  for (const g of goods) {
    const m = sim.markets[g]
    if (m.price > 1.4) out.push(`world ${GOOD_INFO[g].label.toLowerCase()} prices ${Math.round((m.price - 1) * 100)}% above 2027 levels`)
  }
  const elec = GOOD_INDEX.electricity
  if (goods.includes('electricity') && t.shortage[elec] > t.cons[elec] * 0.05) out.push('generating capacity has not kept up with demand')
  for (const d of sim.disruptions) if (d.goods.some((g) => goods.includes(g))) out.push(d.cause)
  return out.slice(0, 4)
}

// ---------------------------------------------------------------- derived

/** Share of a country's consumption of `goods` that it imports (0..1). */
export function importDependence(n: NationSim, goods: Good[]): number {
  let imp = 0
  let cons = 0
  for (const g of goods) {
    imp += Math.max(0, n.trade.imports[GOOD_INDEX[g]] - n.trade.exports[GOOD_INDEX[g]])
    cons += n.trade.cons[GOOD_INDEX[g]]
  }
  return cons > 0 ? clamp(imp / cons, 0, 1) : 0
}

/** The goods a country exports most of (by value), with values in USD. */
export function topExports(state: WorldState, id: string, count = 3): { good: Good; usd: number }[] {
  const n = state.sim?.nations[id]
  if (!n) return []
  return GOODS.map((g) => ({ good: g, usd: n.trade.exports[GOOD_INDEX[g]] * (state.sim!.markets[g]?.price ?? 1) * 1e9 }))
    .sort((a, b) => b.usd - a.usd)
    .slice(0, count)
}

/** Resource discovery or loss (worldEvents): changes the good's output. */
export function changeProduction(state: WorldState, id: string, g: Good, factor: number): void {
  const n = state.sim?.nations[id]
  if (!n) return
  const gi = GOOD_INDEX[g]
  // A discovery where there was nothing starts a modest new industry.
  const base = n.trade.prod[gi] > 0 ? n.trade.prod[gi] : (GOOD_INFO[g].worldBn * 0.002)
  n.trade.prod[gi] = base * factor
}

/** Utilities and private investors keep adding generating capacity as demand
 *  grows -- but not in a country at war, in turmoil, or cut off by
 *  sanctions, where shortages then build up until the government acts
 *  (power plant projects, infrastructure.ts). Rich countries build mostly
 *  solar and wind, others mostly fossil plants. */
function privatePowerInvestment(state: WorldState, e: WorldEntity, n: NationSim, atWar: boolean, demandTwh: number): void {
  const supply = powerSupplyTwh(n.infra)
  const gapTwh = demandTwh * 1.04 - supply
  if (gapTwh <= 0) return
  const sanctioned = Object.values(state.sanctions).some((x) => x.targetId === e.id)
  if (atWar || e.government.stability < 30 || sanctioned) return
  const addTwh = gapTwh * 0.04
  const greenShare = clamp((e.economy.gdpPerCapitaUsd - 5000) / 50000, 0.2, 0.75) + (n.bonuses.renewableShare ?? 0) + (n.bonuses.pledgeRenewable ?? 0)
  const green = clamp(greenShare, 0, 0.95)
  n.infra.solarGw = Math.round((n.infra.solarGw + (addTwh * green * 0.6) / (8.76 * 0.15)) * 10) / 10
  n.infra.windGw = Math.round((n.infra.windGw + (addTwh * green * 0.4) / (8.76 * 0.3)) * 10) / 10
  n.infra.fossilGw = Math.round((n.infra.fossilGw + (addTwh * (1 - green)) / (8.76 * 0.55)) * 10) / 10
}

/** Tariffs in force at the start of the campaign (2025-26 measures, rounded):
 *  the US baseline duty and its extra duties on China, and China's
 *  counter-tariffs on US goods. */
export const STARTING_TARIFFS: { actor: string; general?: number; on?: Record<string, number> }[] = [
  { actor: 'USA', general: 10, on: { CHN: 20 } },
  { actor: 'CHN', on: { USA: 10 } },
]
registerUpgrade(4, (state) => {
  for (const x of STARTING_TARIFFS) {
    const t = state.sim?.nations[x.actor]?.trade
    if (!t) continue
    if (x.general != null) t.tariffPct = x.general
    for (const [id, r] of Object.entries(x.on ?? {})) if (state.entities[id]) t.tariffsOn[id] = r
  }
})
