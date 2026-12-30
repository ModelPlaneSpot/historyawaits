import type { NationSim, NationSpace, NationIntel, NationPolitics, NationAI, NationTech, NationTrade, WorldEntity, WorldState, SimState, Portfolio } from '@/domain/schemas'
import { GOODS } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { initInfra } from './infra'
import { initDemography } from './demographics'
import { clamp, hash01 } from './ids'

/**
 * Creates and upgrades the living-world layer (state.sim).
 *
 * - A new game gets it from the country data in createNewGame.
 * - An old save gets it the first time it is loaded (migrateSave).
 * - A country that appears during play (a rebel state, a newly independent
 *   nation) gets its own record the first time a system asks for it.
 *
 * Each later addition to the simulation is an UPGRADE step keyed by version,
 * so a save made between two releases is brought fully up to date.
 */
export const SIM_VERSION = 1

type Upgrade = (state: WorldState) => void
/** UPGRADES[v] brings a version-v sim to v+1. Filled by the modules that own
 *  each system (registerUpgrade), so this file doesn't import all of them. */
const UPGRADES: Record<number, Upgrade[]> = {}
let registeredVersion = SIM_VERSION

export function registerUpgrade(toVersion: number, fn: Upgrade): void {
  ;(UPGRADES[toVersion - 1] ??= []).push(fn)
  registeredVersion = Math.max(registeredVersion, toVersion)
}

export function currentSimVersion(): number {
  return registeredVersion
}

export function emptySim(): SimState {
  return {
    version: 1,
    nextId: 0,
    nations: {},
    markets: {} as SimState['markets'],
    history: [],
    snapshots: [],
    people: {},
    orgs: {},
    conferences: {},
    crises: {},
    editions: [],
    disruptions: [],
    lastMonthTurn: 0,
  }
}

/** Builds or upgrades state.sim in place (works on a draft or a plain object). */
export function ensureSim(state: WorldState): void {
  if (!state.sim) {
    state.sim = emptySim()
    state.sim.lastMonthTurn = state.turn
  }
  const sim = state.sim
  sim.disruptions ??= []
  // Countries born mid-game get every per-country setup, not a bare record.
  for (const id of Object.keys(state.entities)) nationOf(state, id)
  while (sim.version < registeredVersion) {
    for (const up of UPGRADES[sim.version] ?? []) up(state)
    sim.version += 1
  }
}

/** The sim record of a country, created on first use. */
export function nationOf(state: WorldState, id: string): NationSim | null {
  const sim = state.sim
  if (!sim) return null
  const existing = sim.nations[id]
  if (existing) return existing
  const e = state.entities[id]
  if (!e) return null
  sim.nations[id] = initNation(e)
  for (let v = 1; v < sim.version; v++) for (const up of NATION_UPGRADES[v] ?? []) up(state, e, sim.nations[id])
  return sim.nations[id]
}

type NationUpgrade = (state: WorldState, e: WorldEntity, n: NationSim) => void
/** Per-country part of an upgrade, also run for countries created later. */
const NATION_UPGRADES: Record<number, NationUpgrade[]> = {}
export function registerNationUpgrade(toVersion: number, fn: NationUpgrade): void {
  ;(NATION_UPGRADES[toVersion - 1] ??= []).push(fn)
  registerUpgrade(toVersion, (state) => {
    for (const e of Object.values(state.entities)) {
      const n = state.sim!.nations[e.id]
      if (n) fn(state, e, n)
    }
  })
}

const PORTFOLIOS: Portfolio[] = ['finance', 'foreign', 'defense', 'interior', 'economy', 'health', 'education', 'energy', 'infrastructure', 'justice', 'science']

export function initNation(e: WorldEntity): NationSim {
  return {
    trade: emptyTrade(),
    tech: emptyTech(e),
    infra: initInfra(e),
    demo: initDemography(e),
    politics: initPolitics(e),
    space: initSpace(e),
    intel: initIntel(e),
    ai: initAI(e),
    cabinet: Object.fromEntries(PORTFOLIOS.map((p) => [p, null])) as NationSim['cabinet'],
    bonuses: {},
  }
}

export function emptyTrade(): NationTrade {
  const zeros = () => GOODS.map(() => 0)
  return {
    prod: zeros(),
    cons: zeros(),
    reserves: zeros(),
    imports: zeros(),
    exports: zeros(),
    shortage: zeros(),
    exportPartners: [],
    importPartners: [],
    tariffPct: 0,
    embargoes: [],
    tariffsOn: {},
    exportsUsd: 0,
    importsUsd: 0,
    tariffRevenueUsd: 0,
    foreignReservesUsd: 0,
    openness: 0,
  }
}

function emptyTech(e: WorldEntity): NationTech {
  const pc = e.economy.gdpPerCapitaUsd
  return { done: [], current: null, queue: [], budgetPctGdp: clamp(0.2 + 2.6 * Math.log10(Math.max(1000, pc) / 1000) / 1.8, 0.1, 3.5), patents: 0 }
}

/** Head-of-government term limits, in terms (null: none). */
const TERM_LIMITS: Record<string, number> = {
  USA: 2, BRA: 2, MEX: 1, ARG: 2, COL: 1, CHL: 1, PER: 1, KOR: 1, PHL: 1, IDN: 2, FRA: 2, RUS: 2, UKR: 2, POL: 2, NGA: 2, ZAF: 2, KEN: 2,
  GHA: 2, TUR: 2, PRT: 2, ROU: 2, BGR: 2, LTU: 2, ECU: 2, URY: 1, PRY: 1, GTM: 1, CRI: 1, HND: 1, SLV: 1, DOM: 2, BOL: 2, TWN: 2,
}

function initPolitics(e: WorldEntity): NationPolitics {
  const ruling = e.parties.find((p) => p.ruling)
  const g = e.government
  const pc = e.economy.gdpPerCapitaUsd
  const typeCorruption: Record<string, number> = { democracy: 0, monarchy: 10, authoritarian: 20, communist_state: 18, theocracy: 18, military_junta: 25, failed_state: 35 }
  const corruption = clamp(75 - 14 * Math.log10(Math.max(500, pc) / 500) + (typeCorruption[g.type] ?? 10) - 10, 5, 95)
  const approval = clamp(ruling ? Math.max(ruling.approval, 30) + (g.stability - 50) * 0.3 : g.stability * 0.8, 10, 85)
  const seats: Record<string, number> = {}
  for (const p of e.parties) if (p.seatShare != null) seats[p.id] = p.seatShare
  return {
    approval: Math.round(approval),
    factors: { economy: 0, employment: 0, inflation: 0, services: 0, security: 0, corruption: 0, stability: 0, decisions: 0 },
    decisionMood: 0,
    corruption: Math.round(corruption),
    expectations: 50,
    separatism: 0,
    strikes: 0,
    lastElectionTurn: null,
    seats,
    coalition: ruling ? [ruling.id] : [],
    termLimit: TERM_LIMITS[e.id] ?? null,
    termsServed: 1,
  }
}

/** National space agencies and their satellite fleets (UCS / agency data,
 *  2025, government and national commercial operators, rounded). */
const SPACE: Record<string, { agency: string; comm: number; nav: number; weather: number; science: number; recon: number; launches: number; crewed?: boolean; stations?: number; lunar?: number; deep?: number }> = {
  USA: { agency: 'NASA', comm: 8000, nav: 31, weather: 18, science: 70, recon: 160, launches: 150, crewed: true, stations: 1, lunar: 12, deep: 40 },
  CHN: { agency: 'China National Space Administration', comm: 450, nav: 45, weather: 22, science: 45, recon: 250, launches: 68, crewed: true, stations: 1, lunar: 7, deep: 3 },
  RUS: { agency: 'Roscosmos', comm: 110, nav: 26, weather: 10, science: 12, recon: 80, launches: 17, crewed: true, stations: 1, lunar: 3, deep: 6 },
  IND: { agency: 'Indian Space Research Organisation', comm: 22, nav: 9, weather: 8, science: 8, recon: 15, launches: 6, lunar: 3, deep: 2 },
  JPN: { agency: 'Japan Aerospace Exploration Agency', comm: 40, nav: 5, weather: 4, science: 14, recon: 12, launches: 6, lunar: 2, deep: 4 },
  FRA: { agency: 'CNES', comm: 40, nav: 0, weather: 4, science: 10, recon: 10, launches: 4, deep: 1 },
  DEU: { agency: 'German Aerospace Center (DLR)', comm: 25, nav: 0, weather: 2, science: 8, recon: 10, launches: 0 },
  ITA: { agency: 'Italian Space Agency', comm: 15, nav: 0, weather: 1, science: 5, recon: 8, launches: 1 },
  GBR: { agency: 'UK Space Agency', comm: 700, nav: 0, weather: 1, science: 5, recon: 6, launches: 0 },
  KOR: { agency: 'Korea AeroSpace Administration', comm: 15, nav: 0, weather: 3, science: 6, recon: 8, launches: 1, lunar: 1 },
  ISR: { agency: 'Israel Space Agency', comm: 10, nav: 0, weather: 0, science: 3, recon: 12, launches: 1, lunar: 1 },
  IRN: { agency: 'Iranian Space Agency', comm: 2, nav: 0, weather: 0, science: 2, recon: 4, launches: 3 },
  PRK: { agency: 'National Aerospace Technology Administration', comm: 0, nav: 0, weather: 0, science: 0, recon: 2, launches: 1 },
  CAN: { agency: 'Canadian Space Agency', comm: 40, nav: 0, weather: 2, science: 6, recon: 4, launches: 0 },
  BRA: { agency: 'Brazilian Space Agency', comm: 12, nav: 0, weather: 1, science: 3, recon: 2, launches: 0 },
  ARE: { agency: 'UAE Space Agency', comm: 12, nav: 0, weather: 1, science: 3, recon: 3, launches: 0, deep: 1 },
  SAU: { agency: 'Saudi Space Agency', comm: 12, nav: 0, weather: 0, science: 2, recon: 2, launches: 0 },
  TUR: { agency: 'Turkish Space Agency', comm: 8, nav: 0, weather: 0, science: 2, recon: 4, launches: 0 },
  AUS: { agency: 'Australian Space Agency', comm: 15, nav: 0, weather: 0, science: 3, recon: 2, launches: 0 },
  NZL: { agency: 'New Zealand Space Agency', comm: 2, nav: 0, weather: 0, science: 1, recon: 0, launches: 15 },
  ESP: { agency: 'Spanish Space Agency', comm: 12, nav: 0, weather: 0, science: 3, recon: 3, launches: 0 },
  LUX: { agency: 'Luxembourg Space Agency', comm: 60, nav: 0, weather: 0, science: 0, recon: 0, launches: 0 },
  ARG: { agency: 'CONAE', comm: 4, nav: 0, weather: 0, science: 4, recon: 0, launches: 0 },
  PAK: { agency: 'SUPARCO', comm: 3, nav: 0, weather: 0, science: 2, recon: 2, launches: 0 },
  IDN: { agency: 'National Research and Innovation Agency (BRIN)', comm: 12, nav: 0, weather: 0, science: 1, recon: 0, launches: 0 },
  UKR: { agency: 'State Space Agency of Ukraine', comm: 1, nav: 0, weather: 0, science: 1, recon: 1, launches: 0 },
  KAZ: { agency: 'Kazcosmos', comm: 4, nav: 0, weather: 0, science: 1, recon: 1, launches: 0 },
  EGY: { agency: 'Egyptian Space Agency', comm: 2, nav: 0, weather: 0, science: 1, recon: 2, launches: 0 },
  NOR: { agency: 'Norwegian Space Agency', comm: 8, nav: 0, weather: 0, science: 2, recon: 1, launches: 0 },
  MEX: { agency: 'Mexican Space Agency', comm: 4, nav: 0, weather: 0, science: 0, recon: 0, launches: 0 },
  NGA: { agency: 'National Space Research and Development Agency', comm: 2, nav: 0, weather: 0, science: 1, recon: 1, launches: 0 },
}

function initSpace(e: WorldEntity): NationSpace {
  const s = SPACE[e.id]
  const sats = s ?? { comm: 0, nav: 0, weather: 0, science: 0, recon: 0 }
  const prestige = s
    ? Math.round(clamp(Math.log10(1 + sats.comm + sats.nav * 20 + sats.science * 10 + sats.recon * 5) * 12 + (s.crewed ? 25 : 0) + (s.lunar ?? 0) * 2 + (s.deep ?? 0) + (s.stations ?? 0) * 8, 0, 100))
    : 0
  return {
    agency: s?.agency ?? null,
    budgetPctGdp: s ? clamp(e.id === 'USA' ? 0.11 : e.id === 'RUS' ? 0.15 : 0.04 + prestige / 1500, 0.01, 0.2) : 0,
    satellites: { comm: sats.comm, nav: sats.nav, weather: sats.weather, science: sats.science, recon: sats.recon },
    launches: s?.launches ?? 0,
    crewed: s?.crewed ?? false,
    stations: s?.stations ?? 0,
    lunarMissions: s?.lunar ?? 0,
    deepSpaceMissions: s?.deep ?? 0,
    prestige,
    programs: [],
  }
}

/** Foreign intelligence services (the best-known agency of each). */
export const INTEL_AGENCIES: Record<string, string> = {
  USA: 'Central Intelligence Agency', GBR: 'Secret Intelligence Service (MI6)', ISR: 'Mossad', RUS: 'Foreign Intelligence Service (SVR)',
  CHN: 'Ministry of State Security', FRA: 'DGSE', DEU: 'Federal Intelligence Service (BND)', IND: 'Research and Analysis Wing',
  PAK: 'Inter-Services Intelligence', IRN: 'Ministry of Intelligence', TUR: 'National Intelligence Organization (MIT)', JPN: 'Cabinet Intelligence and Research Office',
  KOR: 'National Intelligence Service', PRK: 'Reconnaissance General Bureau', AUS: 'Australian Secret Intelligence Service', CAN: 'Canadian Security Intelligence Service',
  SAU: 'General Intelligence Presidency', EGY: 'General Intelligence Directorate', UKR: 'Foreign Intelligence Service of Ukraine', ITA: 'AISE',
  ESP: 'National Intelligence Centre (CNI)', NLD: 'AIVD', POL: 'Foreign Intelligence Agency (AW)', BRA: 'Brazilian Intelligence Agency (ABIN)',
  ARE: 'Signals Intelligence Agency', SYR: 'General Intelligence Directorate', JOR: 'General Intelligence Directorate', TWN: 'National Security Bureau',
  ZAF: 'State Security Agency', NGA: 'National Intelligence Agency', MEX: 'National Intelligence Center (CNI)', IDN: 'State Intelligence Agency (BIN)',
}

function initIntel(e: WorldEntity): NationIntel {
  const gdp = e.economy.gdpUsd
  const militaryFocus = e.economy.militarySpendingPctOfGdp
  const agency = INTEL_AGENCIES[e.id] ?? (gdp > 20e9 ? `${e.name} National Intelligence Service` : null)
  const budgetUsd = agency ? gdp * clamp(0.0006 + militaryFocus * 0.00012, 0.0004, 0.004) : 0
  return {
    agency,
    budgetUsd: Math.round(budgetUsd),
    alloc: { foreign: 0.3, counter: 0.2, analysis: 0.15, cyber: 0.15, diplomatic: 0.08, satellite: 0.07, research: 0.05 },
    reports: [],
    coverage: {},
    ops: [],
  }
}

function initAI(e: WorldEntity): NationAI {
  const d = doctrineFor(e)
  const jitter = hash01(e.id) * 0.1 - 0.05
  return {
    objectives: [],
    riskTolerance: clamp(d.riskTolerance + jitter, 0, 1),
    doctrine: d.summary,
    priorities: {
      military: clamp(d.militaryFocus, 0, 1),
      economy: clamp(d.economicFocus, 0, 1),
      diplomacy: clamp(d.diplomacy, 0, 1),
      domestic: clamp(0.4 + (60 - e.government.stability) / 100, 0.2, 1),
    },
    lastEvalTurn: -1,
    cooldowns: {},
  }
}
