import type { NationClimate, NationSim, WorldEntity, WorldState } from '@/domain/schemas'
import { pushNews } from '../modules/news'
import { isAlive } from '@/igpt/context'
import { composeBonuses } from './budget'
import { percentIn, refuse, registerOrders } from './civicOrders'
import { registerNationUpgrade, registerUpgrade } from './core'
import { GOOD_INDEX } from './goods'
import { clamp, drift, hash01, round } from './ids'
import { yearOf } from './people'

/**
 * Climate, pollution and water, monthly. Emissions follow the fossil fuel a
 * country burns; the world's total warms the planet; warming costs growth
 * where it is already hot, dries rivers and makes disasters more frequent.
 * A carbon price moves power generation to sun and wind, raises money and
 * energy prices. Fuel smoke shortens lives. All effects are small in any one
 * year and add up over decades.
 */
const MONTH = 10 / 121.75
/** CO2 from fuel and cement, million tonnes a year, about 2024 (Global Carbon Project, rounded). */
const CO2_MT: Record<string, number> = { CHN: 12300, USA: 4900, IND: 3200, RUS: 1780, JPN: 960, IRN: 830, SAU: 690, IDN: 810, DEU: 570, KOR: 580, CAN: 550, MEX: 490, BRA: 480, TUR: 440, ZAF: 440, AUS: 380, VNM: 370, GBR: 310, ITA: 300, POL: 280, FRA: 265, THA: 270, MYS: 280, TWN: 270, EGY: 250, KAZ: 240, ESP: 220, ARE: 220, PAK: 200, ARG: 185, IRQ: 190, DZA: 180, PHL: 165, UKR: 135, NLD: 115, NGA: 125, QAT: 130, KWT: 115, BGD: 120, UZB: 135, CZE: 85, BEL: 82, VEN: 90, COL: 100, OMN: 85, CHL: 75, ROU: 70, MAR: 70, PER: 60, AUT: 57, ISR: 56, GRC: 50, SGP: 52, HUN: 42, NOR: 40, SWE: 36, PRT: 36, CHE: 32, IRL: 34, FIN: 30, NZL: 30, DNK: 27, PRK: 60, LBY: 60 }
/** Fine particles in the air people breathe, WHO/IQAir figures, rounded. */
const PM25: Record<string, number> = { IND: 52, PAK: 70, BGD: 76, CHN: 32, EGY: 40, SAU: 40, ARE: 38, QAT: 38, KWT: 45, IRQ: 44, IRN: 30, NGA: 45, IDN: 36, VNM: 30, THA: 23, KOR: 19, TUR: 21, POL: 16, ITA: 14, DEU: 10, FRA: 10, GBR: 8, USA: 9, JPN: 9, CAN: 9, AUS: 5, NZL: 5, FIN: 5, SWE: 5, NOR: 6, ISL: 4, BRA: 13, MEX: 20, ZAF: 22, RUS: 10, ISR: 18, ESP: 10, NPL: 43, TCD: 80 }
/** Water withdrawn as % of renewable supply (FAO AQUASTAT, rounded). */
const WATER: Record<string, number> = { KWT: 100, ARE: 100, SAU: 100, LBY: 100, QAT: 100, YEM: 100, BHR: 95, EGY: 95, DZA: 90, TKM: 100, UZB: 90, PAK: 85, ISR: 85, JOR: 95, SYR: 90, TUN: 85, IRN: 80, IRQ: 70, IND: 66, MAR: 52, ZAF: 63, KOR: 60, TUR: 45, ESP: 43, MEX: 45, CHN: 42, BEL: 52, ITA: 30, USA: 28, DEU: 34, FRA: 24, GBR: 14, JPN: 36, AUS: 5, BRA: 2, CAN: 4, RUS: 4, PSE: 80, GAZ: 100, CYP: 55, LBN: 60, OMN: 100, AFG: 55, GRC: 21, KEN: 33, ETH: 32, SDN: 90, SOM: 60, NLD: 17, SGP: 82 }

const latOf = (e: WorldEntity) => Math.abs(e.latlng?.[0] ?? 30)
const fuel = (n: NationSim) => n.trade.cons[GOOD_INDEX.coal] * 2 + n.trade.cons[GOOD_INDEX.oil] + n.trade.cons[GOOD_INDEX.gas] * 0.8
const totalPower = (n: NationSim) => n.infra.fossilGw * 0.5 + n.infra.nuclearGw * 0.85 + n.infra.hydroGw * 0.4 + n.infra.solarGw * 0.16 + n.infra.windGw * 0.3
/** Share of electricity from fossil fuel, 0-1. */
export const fossilShare = (n: NationSim): number => (n.infra.fossilGw * 0.5) / Math.max(0.01, totalPower(n))

registerNationUpgrade(15, (_s, e, n) => {
  if (n.climate) return
  const pc = e.economy.gdpPerCapitaUsd
  const co2 = CO2_MT[e.id] ?? (e.population.total / 1e6) * clamp(0.15 + pc / 4500, 0.1, 9)
  const pm = PM25[e.id] ?? clamp(38 - Math.log10(Math.max(500, pc) / 500) * 15, 6, 45)
  const water = WATER[e.id] ?? clamp(12 + (hash01(`${e.id}|water`) - 0.5) * 10, 4, 25)
  const lat = latOf(e)
  n.climate = { co2Mt: round(co2, 1), co20: round(co2, 1), energy0: 0, fossil0: 0, carbonPrice: ['DEU', 'FRA', 'ITA', 'ESP', 'NLD', 'BEL', 'AUT', 'SWE', 'FIN', 'DNK', 'IRL', 'PRT', 'GRC', 'POL', 'CZE', 'HUN', 'ROU', 'NOR', 'CHE'].includes(e.id) ? 70 : { GBR: 50, CAN: 55, KOR: 8, CHN: 12, NZL: 35, SGP: 35 }[e.id] ?? 0, netZeroYear: null, pm25: pm, pm0: pm, waterStress: water, water0: water, waterWorks: 0, adaptation: round(clamp(20 + pc / 900, 15, 85)), exposure: round(clamp(1.9 - lat * 0.028, 0.2, 1.8)), droughtUntil: null, spend: [0, 0, 0] }
  n.bonuses.carbon0 = n.climate.carbonPrice
})
registerUpgrade(15, (state) => {
  const mt = Object.values(state.sim!.nations).reduce((a, n) => a + (n.climate?.co2Mt ?? 0), 0)
  state.sim!.climate ??= { co2Ppm: 428, tempC: 1.4, temp0: 1.4, emissionsMt: Math.round(mt), history: [] }
})

export function advanceClimate(state: WorldState, turn: number, rng: () => number): void {
  const sim = state.sim
  const w = sim?.climate
  if (!sim || !w) return
  let world = 0
  const warm = w.tempC - w.temp0
  for (const e of Object.values(state.entities)) {
    const n = sim.nations[e.id]
    const c = n?.climate
    if (!c || !isAlive(e)) continue
    country(state, e, n, c, warm, turn, rng)
    world += c.co2Mt
  }
  w.emissionsMt = Math.round(world)
  // About 0.45 degrees per 1,000 billion tonnes; half of what is emitted stays in the air.
  w.tempC = round(w.tempC + (world / 1000) * 0.00045 * MONTH, 5)
  w.co2Ppm = round(w.co2Ppm + ((world / 1000) * 0.47 * MONTH) / 7.8, 3)
  const year = yearOf(turn)
  if (w.history[w.history.length - 1]?.[0] !== year) {
    w.history.push([year, round(w.tempC, 3), w.emissionsMt])
    const mark = Math.floor((w.tempC + 1e-9) * 2) / 2
    if (mark > Math.floor(w.temp0 * 2) / 2 && !w.history.slice(0, -1).some((h) => h[1] >= mark)) pushNews(state, turn, `World Passes ${mark.toFixed(1)}°C of Warming`, `The planet is now ${w.tempC.toFixed(2)}°C warmer than before the industrial age. The world emitted ${(w.emissionsMt / 1000).toFixed(1)} billion tonnes of carbon dioxide last year.`, [], { category: 'disaster', importance: 'major', historyCategory: 'disaster', causes: ['Burning coal, oil and gas'], consequences: ['More heatwaves, floods and droughts', 'Lost growth in hot countries'] })
  }
}

function country(state: WorldState, e: WorldEntity, n: NationSim, c: NationClimate, warm: number, turn: number, rng: () => number): void {
  const b = n.bonuses
  const gdp = e.economy.gdpUsd
  const [adapt, water, clean] = c.spend
  // Emissions: fuel burnt, and how much of the electricity comes from it.
  const burn = Math.max(1e-6, fuel(n))
  const fs = fossilShare(n)
  if (!c.energy0) {
    c.energy0 = burn
    c.fossil0 = Math.max(0.02, fs)
  }
  const extra = c.carbonPrice - (b.carbon0 ?? 0)
  const years = turn / 121.75
  const target = c.netZeroYear ? clamp(1 - (yearOf(turn) - (b.pledgeYear ?? yearOf(turn))) / Math.max(5, c.netZeroYear - (b.pledgeYear ?? yearOf(turn))), 0.05, 1) : 1
  // Better machines everywhere, faster where carbon costs money.
  b.carbonCut = round(clamp((b.carbonCut ?? 0) + (0.012 + clamp(c.carbonPrice, 0, 300) * 0.00012 + clean * 0.01) * MONTH, 0, 0.95), 5)
  const power = 0.4 * clamp(fs / c.fossil0, 0, 2) + 0.6
  c.co2Mt = round(Math.min(c.co20 * clamp(burn / c.energy0, 0.1, 6) * power * (1 - b.carbonCut) , c.co20 * (c.netZeroYear ? Math.max(target * 1.15, 0.05) : 10)), 2)
  // Money and rules move power plants from fuel to sun and wind.
  const shift = clamp(0.004 + clamp(c.carbonPrice, 0, 200) * 0.00022 + clean * 0.03 + (c.netZeroYear ? 0.02 : 0), 0, 0.12) * MONTH
  const gw = n.infra.fossilGw * shift
  if (gw > 0 && n.infra.fossilGw > 0.01) {
    n.infra.fossilGw = round(n.infra.fossilGw - gw, 3)
    n.infra.solarGw = round(n.infra.solarGw + gw * 0.5 * 3.1 * 0.55, 3)
    n.infra.windGw = round(n.infra.windGw + gw * 0.5 * 1.7 * 0.5, 3)
  }
  // Budget: carbon revenue (above the starting price), minus the programmes.
  b.carbonRevenue = round(-clamp(((c.co2Mt * 1e6 * 0.6 * extra) / Math.max(1, gdp)) * 100, -3, 3), 3)
  b.climateCost = round(adapt + water + clean, 3)
  const costShare = (c.co2Mt * 1e6 * extra * 0.6) / Math.max(1, gdp)
  b.carbonInflation = round(clamp((b.carbonShock ?? 0) * 1, -1, 2.5), 3)
  b.carbonShock = round((b.carbonShock ?? 0) * 0.92, 3)
  b.greenGrowth = round(clamp(-costShare * 12 + clean * 0.12 - (c.netZeroYear ? 0.05 : 0), -0.8, 0.3), 3)

  // Air: smoke from power and traffic.
  c.pm25 = round(drift(c.pm25, clamp(c.pm0 * (0.35 + 0.65 * (c.co2Mt / Math.max(0.01, c.co20)) * (1 - clamp(years * 0.004, 0, 0.3))), 3, 110), 0.1 * MONTH * 3), 2)
  // Water: people and warming use more, works supply more.
  c.waterWorks = round(clamp(c.waterWorks + water * 9 * MONTH - c.waterWorks * 0.01 * MONTH, 0, 60), 3)
  b.pop0 ??= e.population.total
  c.waterStress = round(clamp(c.water0 * Math.pow(e.population.total / Math.max(1, b.pop0), 0.6) * (1 + warm * 0.18 * c.exposure) - c.waterWorks, 0, 130), 1)
  c.adaptation = round(clamp(c.adaptation + adapt * 7 * MONTH - 0.15 * MONTH, 0, 100), 2)

  // Damage: heat costs output, less where a country has prepared.
  const guard = 1 - c.adaptation / 160
  const dry = Math.max(0, c.waterStress - Math.max(60, c.water0)) * 0.01
  b.climateGrowth = round(-clamp(warm * 0.55 * c.exposure * guard + dry, 0, 2.5), 3)
  b.climateMood = round(clamp((c.pm0 - c.pm25) * 0.06, -2, 2) - clamp(dry * 3, 0, 3) - clamp(extra * 0.012, -1, 2.5), 2)
  b.airLife = round((c.pm0 - c.pm25) * 0.05, 3)

  // Droughts and floods become more frequent.
  if (c.droughtUntil != null && turn >= c.droughtUntil) c.droughtUntil = null
  const risk = 0.0012 * (0.5 + c.exposure * 0.5) * (1 + warm * 1.8)
  if (c.droughtUntil == null && rng() < risk * (1 + c.waterStress / 60)) drought(state, e, n, c, turn, guard)
  else if (rng() < risk * 0.8) flood(state, e, c, turn, guard, rng)
  composeBonuses(n)
  aiClimate(state, e, n, c, turn)
}

function drought(state: WorldState, e: WorldEntity, n: NationSim, c: NationClimate, turn: number, guard: number): void {
  c.droughtUntil = turn + 60
  const cut = 0.14 * guard
  for (const g of ['grain', 'food'] as const) n.trade.prod[GOOD_INDEX[g]] *= 1 - cut
  e.population.unrest = clamp(e.population.unrest + 3 * guard, 0, 100)
  if (e.economy.gdpUsd > 200e9 || e.isPlayerControlled) pushNews(state, turn, `Drought Withers Harvests in ${e.name}`, `A long drought has cut ${e.name}'s harvest by about ${Math.round(cut * 100)}%. The country uses ${Math.round(c.waterStress)}% of its renewable water.`, [e.id], { category: 'disaster', importance: e.isPlayerControlled ? 'major' : 'medium', historyCategory: 'disaster', causes: ['Too little rain', `World temperatures ${state.sim!.climate!.tempC.toFixed(1)}°C above pre-industrial levels`], consequences: ['Lower food production', 'Higher food imports'] })
}
function flood(state: WorldState, e: WorldEntity, c: NationClimate, turn: number, guard: number, rng: () => number): void {
  const loss = (0.001 + rng() * 0.003) * guard
  e.economy.gdpUsd *= 1 - loss
  const r = state.regions[e.territoryRegionIds[Math.floor(rng() * e.territoryRegionIds.length)]]
  if (r) r.infrastructureLevel = clamp(r.infrastructureLevel - 8 * guard, 0, 100)
  if (e.economy.gdpUsd > 200e9 || e.isPlayerControlled) pushNews(state, turn, `Floods Devastate ${r?.name ?? e.name}`, `Record rain has flooded ${r?.name ?? 'parts of the country'} in ${e.name}, with damage of about ${(loss * 100).toFixed(1)}% of GDP.${c.adaptation > 60 ? ' Flood defences prevented far worse.' : ''}`, [e.id], { category: 'disaster', importance: 'medium', historyCategory: 'disaster', causes: ['Extreme rainfall'], consequences: ['Damaged roads and homes'], locationRegionId: r?.id, locationEntityId: e.id })
}

/** Once a year AI governments review carbon prices, water and defences. */
function aiClimate(state: WorldState, e: WorldEntity, n: NationSim, c: NationClimate, turn: number): void {
  if ((e.id === state.playerEntityId && !state.igpt.autopilot) || (turn + Math.floor(hash01(`${e.id}|clim`) * 120)) % 120 >= 10) return
  const rich = e.economy.gdpPerCapitaUsd > 15000
  const party = e.parties.find((p) => p.id === e.government.rulingPartyId)
  const green = (party?.ideology.socialLiberal ?? 45) / 100
  const exporter = n.trade.exports[GOOD_INDEX.oil] > n.trade.imports[GOOD_INDEX.oil] * 1.5
  if (rich && !exporter && n.politics.approval > 32 && c.carbonPrice < 180) setCarbon(n, c, round(c.carbonPrice + 5 * green + (c.waterStress > 60 ? 1 : 0), 1))
  const poorFit = e.economy.debtToGdpPct > 110 ? 0.4 : 1
  c.spend = [round(clamp((60 - c.adaptation) * 0.004 * c.exposure, 0, 0.25) * poorFit), round(clamp((c.waterStress - 70) * 0.004, 0, 0.2) * poorFit), c.spend[2]]
}
export function setCarbon(n: NationSim, c: NationClimate, price: number): void {
  // A higher price reaches shops and heating bills within a year.
  n.bonuses.carbonShock = round((n.bonuses.carbonShock ?? 0) + clamp((price - c.carbonPrice) * 0.02, -1, 3), 3)
  c.carbonPrice = price
}
const climateOf = (s: WorldState, id: string): NationClimate => s.sim!.nations[id].climate ?? refuse('There is no climate data for this country yet.')
const PROGRAMMES = { adaptation: 'flood defences and heat protection', water: 'desalination, reuse and irrigation', clean: 'clean energy' } as const
type Programme = keyof typeof PROGRAMMES

registerOrders(
  {
    kind: 'carbon_price', category: 'economy', prompt: 'carbon_price (quantity = USD per tonne of CO2, 0 abolishes it)',
    parse: (t, { me, world }) => {
      if (!/\bcarbon\s+(?:tax|price|levy)\b/i.test(t)) return null
      if (/\b(?:abolish|scrap|remove|end|cancel)\b/i.test(t)) return { quantity: 0 }
      const now = world.sim?.nations[me.id]?.climate?.carbonPrice ?? 0
      const m = t.match(/(?:\$\s*)?(\d+(?:\.\d+)?)/)
      const v = m ? Number(m[1]) : null
      if (/\bby\b/i.test(t) && v != null) return { quantity: Math.max(0, now + (/\b(?:cut|lower|reduce)\b/i.test(t) ? -v : v)) }
      return { quantity: v ?? now + 30 }
    },
    label: (p) => (p.quantity ? `Set a carbon price of $${p.quantity} per tonne` : 'Abolish the carbon price'),
    headline: (p, _w, A) => (p.quantity ? `${A} Sets Carbon Price at $${p.quantity} a Tonne` : `${A} Scraps Its Carbon Price`),
    lean: (p, s, id) => { const d = (p.quantity ?? 0) - (s.sim?.nations[id]?.climate?.carbonPrice ?? 0); return Math.abs(d) > 20 ? Math.sign(d) * 0.6 : null },
    mood: (p, s, id) => clamp(-((p.quantity ?? 0) - (s.sim?.nations[id]?.climate?.carbonPrice ?? 0)) * 0.04, -6, 2),
    apply: (d, id, p) => {
      const c = climateOf(d, id)
      const v = clamp(p.quantity ?? 0, 0, 500)
      if (v === c.carbonPrice) refuse(`The carbon price is already $${v} a tonne.`)
      const before = c.carbonPrice
      setCarbon(d.sim!.nations[id], c, v)
      const raise = ((c.co2Mt * 1e6 * 0.6 * (v - before)) / Math.max(1, d.entities[id].economy.gdpUsd)) * 100
      return `Emitting a tonne of carbon dioxide now costs $${v} (was $${before}). It ${raise >= 0 ? 'brings in' : 'gives up'} about ${Math.abs(raise).toFixed(1)}% of GDP a year; energy gets ${v > before ? 'dearer' : 'cheaper'}, and power plants move to sun and wind ${v > before ? 'faster' : 'more slowly'}.`
    },
  },
  {
    kind: 'net_zero', category: 'government', prompt: 'net_zero (quantity = target year)',
    parse: (t) => (/\b(?:net[- ]?zero|carbon[- ]neutral)\b/i.test(t) ? (/\b(?:abandon|drop|scrap|cancel)\b/i.test(t) ? { quantity: 0 } : { quantity: Number(t.match(/\b(20[3-9]\d|21\d\d)\b/)?.[1] ?? 2055) }) : null),
    label: (p) => (p.quantity ? `Commit to net zero emissions by ${p.quantity}` : 'Drop the net zero target'),
    headline: (p, _w, A) => (p.quantity ? `${A} Pledges Net Zero Emissions by ${p.quantity}` : `${A} Drops Its Net Zero Target`),
    apply: (d, id, p, turn) => {
      const c = climateOf(d, id)
      const y = yearOf(turn)
      if (p.quantity && p.quantity < y + 5) refuse(`That is too soon: the earliest realistic target is ${y + 5}.`)
      c.netZeroYear = p.quantity || null
      d.sim!.nations[id].bonuses.pledgeYear = y
      return p.quantity ? `By law, emissions must fall every year and reach almost nothing by ${p.quantity}. Fossil power closes faster, at a small cost in growth.` : 'Emissions are no longer capped by law.'
    },
  },
  {
    kind: 'climate_spend', category: 'economy', prompt: 'climate_spend|adaptation, climate_spend|water or climate_spend|clean (percent = % of GDP a year)',
    parse: (t) => {
      const k: Programme | null = /\b(?:flood\s+(?:defen[cs]es?|protection)|sea\s?walls?|climate\s+(?:adaptation|protection|defen[cs]e)|heat\s+protection)\b/i.test(t) ? 'adaptation' : /\b(?:desalinat\w*|water\s+(?:supply|infrastructure|security|recycling|works|programme|program)|irrigation)\b/i.test(t) ? 'water' : /\b(?:clean|green|renewable)\s+energy\b/i.test(t) && /\b(?:%|percent|gdp|programme|program|subsid)/i.test(t) ? 'clean' : null
      if (!k || !/\b(?:invest|build|spend|fund|increase|raise|expand|cut|stop|set|put|subsidi[sz]e)\b/i.test(t)) return null
      return { detail: k, percent: /\b(?:stop|end|cancel)\b/i.test(t) ? 0 : clamp(percentIn(t) ?? 0.3, 0, 3) }
    },
    label: (p) => (p.percent ? `Spend ${p.percent}% of GDP a year on ${PROGRAMMES[p.detail as Programme] ?? p.detail}` : `Stop spending on ${PROGRAMMES[p.detail as Programme] ?? p.detail}`),
    headline: (p, _w, A) => (p.percent ? `${A} Invests in ${(PROGRAMMES[p.detail as Programme] ?? p.detail).replace(/^\w/, (x) => x.toUpperCase())}` : null),
    mood: () => 0.5,
    apply: (d, id, p) => {
      const c = climateOf(d, id)
      const i = { adaptation: 0, water: 1, clean: 2 }[p.detail as Programme]
      if (i === undefined) refuse('Choose flood defences, water supply or clean energy.')
      const before = c.spend[i]
      if (before === (p.percent ?? 0)) refuse(`Spending on this is already ${before}% of GDP a year.`)
      c.spend[i] = p.percent ?? 0
      const b = d.sim!.nations[id].bonuses
      b.climateCost = round(c.spend[0] + c.spend[1] + c.spend[2], 3)
      return `Spending on ${PROGRAMMES[p.detail as Programme]} goes from ${before}% to ${p.percent}% of GDP a year. ${p.detail === 'water' ? `Water stress is ${Math.round(c.waterStress)}% and will ease over some years.` : p.detail === 'adaptation' ? `Protection is ${Math.round(c.adaptation)} out of 100 and will rise year by year.` : `Fossil fuel makes ${Math.round(fossilShare(d.sim!.nations[id]) * 100)}% of the electricity; that share will now fall faster.`}`
    },
  },
)
