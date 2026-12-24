import type { NationInfra, WorldEntity } from '@/domain/schemas'
import simSeed from '@/data/generated/sim-seed.json'
import { clamp, round } from './ids'

export interface SeedRow {
  roadKm: number | null
  railKm: number | null
  airports: number | null
  ports: number | null
  exportsUsd: number | null
  importsUsd: number | null
  exportPartners: string[]
  importPartners: string[]
  resources: string[]
  exportGoods: string[]
  educationPctGdp: number | null
  schoolYears: number | null
}

export const SEED = simSeed as unknown as Record<string, SeedRow>

/** Operating high-speed rail, km (UIC, 2024-25). */
const HSR_KM: Record<string, number> = {
  CHN: 46000, ESP: 3970, JPN: 3100, FRA: 2800, DEU: 1630, TUR: 1400, ITA: 1050, KOR: 1000, SAU: 450, MAR: 200, USA: 60, GBR: 110,
  BEL: 200, NLD: 90, CHE: 140, AUT: 290, PRT: 0, POL: 230, SWE: 0, TWN: 350, UZB: 600, IDN: 140, RUS: 650, IND: 0,
}

/** Operating nuclear capacity, GW (IAEA PRIS, 2025). */
const NUCLEAR_GW: Record<string, number> = {
  USA: 97, FRA: 61, CHN: 58, RUS: 27, KOR: 26, CAN: 13, UKR: 13, JPN: 12, IND: 8, ESP: 7, SWE: 7, GBR: 6, FIN: 4.4, CZE: 4, BEL: 3.9,
  PAK: 3.5, CHE: 3, ARE: 5.6, SVK: 2.3, BLR: 2.2, HUN: 1.9, BRA: 1.9, ZAF: 1.9, BGR: 2, ARG: 1.6, MEX: 1.6, ROU: 1.3, IRN: 0.9, SVN: 0.7,
  ARM: 0.4, NLD: 0.5, BGD: 1.2, TUR: 1.2, EGY: 0, TWN: 0,
}

/** Installed solar and wind, GW (IRENA 2025, rounded). */
const SOLAR_GW: Record<string, number> = {
  CHN: 890, USA: 200, IND: 100, DEU: 100, JPN: 95, BRA: 50, AUS: 40, ESP: 40, ITA: 37, KOR: 30, NLD: 28, FRA: 25, VNM: 19, POL: 20, MEX: 12,
  TUR: 20, GBR: 18, CHL: 12, PAK: 10, SAU: 8, ARE: 7, ZAF: 7, ISR: 6, EGY: 3, GRC: 9, BEL: 10, PRT: 5, CHE: 7, AUT: 8, TWN: 14,
}
const WIND_GW: Record<string, number> = {
  CHN: 520, USA: 155, DEU: 73, IND: 50, ESP: 32, GBR: 31, BRA: 33, FRA: 24, CAN: 17, SWE: 17, TUR: 13, ITA: 13, AUS: 13, NLD: 12, POL: 10,
  DNK: 8, PRT: 6, MEX: 8, BEL: 6, FIN: 8, NOR: 5, GRC: 5, JPN: 5, IRL: 5, ZAF: 3, CHL: 5, KOR: 2, VNM: 6, EGY: 2, MAR: 2,
}

/** Large hydro producers, GW. */
const HYDRO_GW: Record<string, number> = {
  CHN: 420, BRA: 110, USA: 102, CAN: 83, RUS: 56, IND: 52, JPN: 50, NOR: 34, TUR: 32, FRA: 26, VNM: 23, ITA: 23, ESP: 20, CHE: 17, SWE: 16,
  VEN: 16, IRN: 13, AUT: 15, COL: 13, PRY: 9, ETH: 5, ARG: 11, MEX: 13, PAK: 11, PER: 6, DEU: 11, TJK: 6, LAO: 9, COD: 3, ZMB: 3,
}

/** Orbital launch sites in use. */
export const LAUNCH_SITES: Record<string, number> = {
  USA: 6, RUS: 4, CHN: 5, FRA: 1, IND: 2, JPN: 2, KOR: 1, IRN: 2, ISR: 1, PRK: 1, NZL: 1, BRA: 1, KAZ: 1, GBR: 1, AUS: 1, NOR: 1,
}

/** Electricity demand, TWh a year, from the size and wealth of the economy. */
export function electricityDemandTwh(entity: WorldEntity): number {
  const gdpT = entity.economy.gdpUsd / 1e12
  const pc = entity.economy.gdpPerCapitaUsd
  // Middle-income industrial economies are the most electricity-intensive.
  const intensity = pc < 4000 ? 200 : pc < 20000 ? 330 : 260
  return gdpT * intensity
}

export function initInfra(entity: WorldEntity): NationInfra {
  const s = SEED[entity.id]
  const gdpB = entity.economy.gdpUsd / 1e9
  const pc = entity.economy.gdpPerCapitaUsd
  const popM = entity.population.total / 1e6
  const rich = clamp(Math.log10(Math.max(500, pc) / 500) / 2, 0, 1.2)
  const roadKm = s?.roadKm ?? Math.max(50, popM * 1500)
  const airports = s?.airports ?? Math.max(1, Math.round(popM / 2))
  const ports = s?.ports ?? 0
  const ships = entity.military.equipment.ships
  const twh = electricityDemandTwh(entity)
  const nuclear = NUCLEAR_GW[entity.id] ?? 0
  const hydro = HYDRO_GW[entity.id] ?? (s?.resources.includes('electricity') ? (twh / 8.76 / 0.45) * 0.35 : (twh / 8.76 / 0.45) * 0.08)
  const solar = SOLAR_GW[entity.id] ?? (twh / 8.76 / 0.45) * 0.06
  const wind = WIND_GW[entity.id] ?? (twh / 8.76 / 0.45) * 0.04
  // Fossil plants cover the rest of demand at a typical capacity factor.
  const otherTwh = nuclear * 8.76 * 0.9 + hydro * 8.76 * 0.4 + solar * 8.76 * 0.15 + wind * 8.76 * 0.3
  const fossil = Math.max(0, (twh * 1.08 - otherTwh) / (8.76 * 0.55))
  return {
    roadKm: Math.round(roadKm),
    highwayKm: Math.round(roadKm * (0.005 + 0.02 * Math.min(1, rich))),
    railKm: Math.round(s?.railKm ?? 0),
    hsrKm: HSR_KM[entity.id] ?? 0,
    commercialPorts: ports,
    navalPorts: ships > 0 ? Math.max(1, Math.round(ships / 25)) : 0,
    intlAirports: Math.max(airports > 0 ? 1 : 0, Math.round(Math.sqrt(airports) * 0.35 + gdpB / 400)),
    regionalAirports: Math.max(0, Math.round(airports * 0.15)),
    fossilGw: round(fossil, 1),
    nuclearGw: nuclear,
    hydroGw: round(hydro, 1),
    solarGw: round(solar, 1),
    windGw: round(wind, 1),
    industrialZones: Math.max(1, Math.round(gdpB / 60)),
    researchCenters: Math.max(0, Math.round((gdpB / 25) * rich)),
    universities: Math.max(1, Math.round(popM * (1.5 + 3 * Math.min(1, rich)))),
    hospitals: Math.max(1, Math.round(popM * (8 + 18 * Math.min(1, rich)))),
    logisticsHubs: Math.max(0, Math.round(gdpB / 150)),
    telecom: Math.round(clamp(15 + 25 * Math.log10(Math.max(300, pc) / 300), 5, 98)),
    launchSites: LAUNCH_SITES[entity.id] ?? 0,
  }
}

/** Generating capacity, GW, and what it delivers in a year, TWh. */
export function powerSupplyTwh(i: NationInfra): number {
  return i.fossilGw * 8.76 * 0.55 + i.nuclearGw * 8.76 * 0.9 + i.hydroGw * 8.76 * 0.4 + i.solarGw * 8.76 * 0.15 + i.windGw * 8.76 * 0.3
}

export function totalGw(i: NationInfra): number {
  return i.fossilGw + i.nuclearGw + i.hydroGw + i.solarGw + i.windGw
}
