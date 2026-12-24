import type { Good } from '@/domain/schemas'
import { GOODS } from '@/domain/schemas'

/**
 * The traded goods of the world economy. Quantities in the simulation are in
 * "$B a year at starting prices" (so a country producing 100 of oil makes
 * $100B of oil a year at 2027 prices); prices are an index (1 = the 2027
 * price) and are shown in real units by multiplying the base price.
 *
 * World sizes are 2024 orders of magnitude; the producer shares are the
 * largest producers' approximate shares of world output (USGS, IEA, EI
 * Statistical Review, World Steel, OICA, WSTS, FAO, 2023-2024). Countries not
 * listed share the remainder according to their resources and industry.
 */
export interface GoodInfo {
  id: Good
  label: string
  /** Shown with the price. */
  unit: string
  basePrice: number
  /** World output, $B a year at starting prices. */
  worldBn: number
  kind: 'energy' | 'metal' | 'agri' | 'industrial' | 'manufactured'
  /** Price response: price index ≈ (demand / supply) ^ k. Higher = more
   *  volatile (oil, gas: hard to substitute in the short run). */
  k: number
  /** Share of world output that crosses borders in two-way trade. */
  intra: number
  /** Can it be imported at all (electricity: only between neighbours). */
  tradable: number
}

export const GOOD_INFO: Record<Good, GoodInfo> = {
  oil: { id: 'oil', label: 'Crude oil', unit: '$/bbl', basePrice: 75, worldBn: 2600, kind: 'energy', k: 2.2, intra: 0.15, tradable: 1 },
  gas: { id: 'gas', label: 'Natural gas', unit: '$/MMBtu', basePrice: 9, worldBn: 1100, kind: 'energy', k: 2.4, intra: 0.1, tradable: 1 },
  coal: { id: 'coal', label: 'Coal', unit: '$/t', basePrice: 120, worldBn: 900, kind: 'energy', k: 1.6, intra: 0.05, tradable: 1 },
  electricity: { id: 'electricity', label: 'Electricity', unit: '$/MWh', basePrice: 90, worldBn: 3000, kind: 'energy', k: 1.5, intra: 0.02, tradable: 0.05 },
  uranium: { id: 'uranium', label: 'Uranium', unit: '$/lb', basePrice: 80, worldBn: 15, kind: 'energy', k: 1.8, intra: 0.05, tradable: 1 },
  iron_ore: { id: 'iron_ore', label: 'Iron ore', unit: '$/t', basePrice: 105, worldBn: 300, kind: 'metal', k: 1.6, intra: 0.05, tradable: 1 },
  steel: { id: 'steel', label: 'Steel', unit: '$/t', basePrice: 650, worldBn: 1300, kind: 'industrial', k: 1.3, intra: 0.15, tradable: 1 },
  aluminum: { id: 'aluminum', label: 'Aluminum', unit: '$/t', basePrice: 2500, worldBn: 200, kind: 'metal', k: 1.5, intra: 0.15, tradable: 1 },
  copper: { id: 'copper', label: 'Copper', unit: '$/t', basePrice: 9500, worldBn: 250, kind: 'metal', k: 1.7, intra: 0.1, tradable: 1 },
  lithium: { id: 'lithium', label: 'Lithium', unit: '$/t', basePrice: 11000, worldBn: 25, kind: 'metal', k: 2, intra: 0.05, tradable: 1 },
  rare_earths: { id: 'rare_earths', label: 'Rare earths', unit: '$/kg', basePrice: 60, worldBn: 15, kind: 'metal', k: 2.2, intra: 0.05, tradable: 1 },
  semiconductors: { id: 'semiconductors', label: 'Semiconductors', unit: 'index', basePrice: 100, worldBn: 650, kind: 'manufactured', k: 1.8, intra: 0.35, tradable: 1 },
  grain: { id: 'grain', label: 'Grain', unit: '$/t', basePrice: 230, worldBn: 700, kind: 'agri', k: 1.8, intra: 0.05, tradable: 1 },
  food: { id: 'food', label: 'Processed food', unit: 'index', basePrice: 100, worldBn: 4500, kind: 'agri', k: 1.2, intra: 0.12, tradable: 1 },
  timber: { id: 'timber', label: 'Timber', unit: '$/m³', basePrice: 180, worldBn: 500, kind: 'agri', k: 1.2, intra: 0.08, tradable: 1 },
  pharmaceuticals: { id: 'pharmaceuticals', label: 'Pharmaceuticals', unit: 'index', basePrice: 100, worldBn: 1500, kind: 'manufactured', k: 1.1, intra: 0.35, tradable: 1 },
  vehicles: { id: 'vehicles', label: 'Vehicles', unit: 'index', basePrice: 100, worldBn: 2900, kind: 'manufactured', k: 1, intra: 0.3, tradable: 1 },
  machinery: { id: 'machinery', label: 'Industrial machinery', unit: 'index', basePrice: 100, worldBn: 3500, kind: 'manufactured', k: 1, intra: 0.3, tradable: 1 },
  consumer_goods: { id: 'consumer_goods', label: 'Consumer goods', unit: 'index', basePrice: 100, worldBn: 6000, kind: 'manufactured', k: 0.9, intra: 0.2, tradable: 1 },
  high_tech: { id: 'high_tech', label: 'Electronics & advanced tech', unit: 'index', basePrice: 100, worldBn: 4000, kind: 'manufactured', k: 1.2, intra: 0.35, tradable: 1 },
}

export const GOOD_INDEX = Object.fromEntries(GOODS.map((g, i) => [g, i])) as Record<Good, number>

/** Approximate shares of world production (2023-24). */
export const PRODUCER_SHARES: Partial<Record<Good, Record<string, number>>> = {
  oil: { USA: 0.2, SAU: 0.11, RUS: 0.11, CAN: 0.06, IRQ: 0.045, CHN: 0.045, ARE: 0.04, BRA: 0.04, IRN: 0.04, KWT: 0.03, KAZ: 0.02, NOR: 0.02, MEX: 0.02, QAT: 0.018, NGA: 0.015, LBY: 0.013, DZA: 0.013, AGO: 0.012, OMN: 0.011, VEN: 0.009, COL: 0.008, ARG: 0.008, GUY: 0.007, AZE: 0.007, IND: 0.007, IDN: 0.007, GBR: 0.007, MYS: 0.006, EGY: 0.006 },
  gas: { USA: 0.25, RUS: 0.15, IRN: 0.065, CHN: 0.06, CAN: 0.045, QAT: 0.045, AUS: 0.037, NOR: 0.03, SAU: 0.03, DZA: 0.025, TKM: 0.02, MYS: 0.018, EGY: 0.015, ARE: 0.015, IDN: 0.015, UZB: 0.012, NGA: 0.011, ARG: 0.011, AZE: 0.009, OMN: 0.009, GBR: 0.008, MEX: 0.007, TTO: 0.007, PAK: 0.007, IND: 0.007, BGD: 0.006, THA: 0.006 },
  coal: { CHN: 0.5, IND: 0.11, IDN: 0.09, USA: 0.06, AUS: 0.06, RUS: 0.05, ZAF: 0.03, KAZ: 0.015, DEU: 0.012, POL: 0.01, TUR: 0.01, MNG: 0.008, COL: 0.007, VNM: 0.006, CAN: 0.005 },
  uranium: { KAZ: 0.4, CAN: 0.15, NAM: 0.11, AUS: 0.08, UZB: 0.07, RUS: 0.05, NER: 0.03, CHN: 0.03, IND: 0.01, ZAF: 0.01, UKR: 0.01, USA: 0.01 },
  iron_ore: { AUS: 0.37, BRA: 0.17, CHN: 0.11, IND: 0.1, RUS: 0.04, IRN: 0.03, ZAF: 0.03, CAN: 0.025, USA: 0.02, UKR: 0.02, SWE: 0.015, KAZ: 0.01, CHL: 0.006, MRT: 0.006, PER: 0.006 },
  steel: { CHN: 0.54, IND: 0.075, JPN: 0.045, USA: 0.043, RUS: 0.037, KOR: 0.035, DEU: 0.019, TUR: 0.019, BRA: 0.017, IRN: 0.016, VNM: 0.012, ITA: 0.011, TWN: 0.011, MEX: 0.008, UKR: 0.004, FRA: 0.006, ESP: 0.006, EGY: 0.005, IDN: 0.008, POL: 0.003, SAU: 0.005, CAN: 0.006 },
  aluminum: { CHN: 0.57, IND: 0.06, RUS: 0.055, CAN: 0.04, ARE: 0.04, GIN: 0.03, AUS: 0.025, BHR: 0.02, NOR: 0.02, BRA: 0.02, IDN: 0.02, SAU: 0.015, MYS: 0.01, ISL: 0.01, QAT: 0.01, ZAF: 0.01, USA: 0.01, MOZ: 0.008 },
  copper: { CHL: 0.24, COD: 0.14, PER: 0.1, CHN: 0.08, USA: 0.05, RUS: 0.04, IDN: 0.04, AUS: 0.035, ZMB: 0.035, MEX: 0.03, KAZ: 0.03, CAN: 0.02, POL: 0.015, MNG: 0.01, IRN: 0.01 },
  lithium: { AUS: 0.37, CHL: 0.2, CHN: 0.18, ARG: 0.07, ZWE: 0.06, BRA: 0.04, CAN: 0.02, USA: 0.01, PRT: 0.005, NAM: 0.005 },
  rare_earths: { CHN: 0.69, USA: 0.11, MMR: 0.08, AUS: 0.05, THA: 0.03, COD: 0.03, IND: 0.01, RUS: 0.01, VNM: 0.005, BRA: 0.005, MDG: 0.005 },
  semiconductors: { TWN: 0.22, KOR: 0.17, CHN: 0.15, USA: 0.12, JPN: 0.09, NLD: 0.03, DEU: 0.03, MYS: 0.03, SGP: 0.03, ISR: 0.02, VNM: 0.02, IRL: 0.015, PHL: 0.015, THA: 0.01, FRA: 0.01, IND: 0.01, GBR: 0.005, ITA: 0.005 },
  grain: { CHN: 0.22, USA: 0.16, IND: 0.12, BRA: 0.07, RUS: 0.05, ARG: 0.04, UKR: 0.03, IDN: 0.03, CAN: 0.025, FRA: 0.025, BGD: 0.02, VNM: 0.015, PAK: 0.015, AUS: 0.015, DEU: 0.015, MEX: 0.015, TUR: 0.012, POL: 0.012, THA: 0.012, NGA: 0.012, ETH: 0.01, EGY: 0.008, KAZ: 0.008 },
  timber: { USA: 0.14, CHN: 0.1, RUS: 0.09, CAN: 0.08, BRA: 0.08, IND: 0.05, SWE: 0.03, FIN: 0.03, IDN: 0.03, DEU: 0.025, CHL: 0.015, POL: 0.015, NZL: 0.01, AUS: 0.01 },
  vehicles: { CHN: 0.32, USA: 0.11, JPN: 0.1, DEU: 0.07, IND: 0.06, KOR: 0.05, MEX: 0.045, ESP: 0.03, BRA: 0.03, THA: 0.02, FRA: 0.015, CAN: 0.015, CZE: 0.015, TUR: 0.015, IDN: 0.015, SVK: 0.01, GBR: 0.01, ITA: 0.01 },
  pharmaceuticals: { USA: 0.3, CHN: 0.1, CHE: 0.07, DEU: 0.07, IRL: 0.06, JPN: 0.05, IND: 0.04, GBR: 0.04, FRA: 0.04, BEL: 0.03, ITA: 0.03, DNK: 0.03, NLD: 0.02, KOR: 0.02, ESP: 0.015, SWE: 0.015, SGP: 0.015, ISR: 0.01 },
  high_tech: { CHN: 0.32, USA: 0.17, JPN: 0.07, KOR: 0.06, TWN: 0.05, DEU: 0.04, VNM: 0.04, MYS: 0.02, MEX: 0.02, IND: 0.02, SGP: 0.02, NLD: 0.015, THA: 0.015, GBR: 0.015, ISR: 0.01, IRL: 0.01 },
  machinery: { CHN: 0.3, USA: 0.16, DEU: 0.09, JPN: 0.08, ITA: 0.04, KOR: 0.035, FRA: 0.025, GBR: 0.02, IND: 0.02, CHE: 0.015, NLD: 0.015, MEX: 0.015, TWN: 0.015, SWE: 0.01, AUT: 0.01, ESP: 0.01, CAN: 0.01 },
  consumer_goods: { CHN: 0.3, USA: 0.12, IND: 0.04, VNM: 0.03, JPN: 0.03, DEU: 0.03, BGD: 0.02, IDN: 0.02, ITA: 0.02, TUR: 0.015, MEX: 0.015, KOR: 0.015, FRA: 0.015, GBR: 0.015, BRA: 0.015, THA: 0.012, PAK: 0.008, KHM: 0.005 },
}

/** Fraction of each good's world output given to countries NOT in the share
 *  table, spread by resources (raw goods) or industry (manufactured). */
export function namedShare(g: Good): number {
  return Object.values(PRODUCER_SHARES[g] ?? {}).reduce((a, b) => a + b, 0)
}

/** Map from the old resource-stock keys (economy.resources) to goods. */
export const RESOURCE_TO_GOOD: Record<string, Good> = {
  oil: 'oil',
  naturalGas: 'gas',
  coal: 'coal',
  rareMinerals: 'rare_earths',
  timber: 'timber',
  arableLand: 'grain',
}

/** Real price of a good at a price index. */
export function realPrice(g: Good, index: number): string {
  const info = GOOD_INFO[g]
  const v = info.basePrice * index
  if (info.unit === 'index') return `${v.toFixed(0)}`
  return `$${v >= 1000 ? Math.round(v).toLocaleString() : v.toFixed(v < 20 ? 2 : 0)}`
}

export const ENERGY_GOODS: Good[] = ['oil', 'gas', 'coal', 'electricity', 'uranium']
export const FOOD_GOODS: Good[] = ['grain', 'food']
