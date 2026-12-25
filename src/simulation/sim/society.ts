import type { NationSim, NationSociety, WorldEntity, WorldState } from '@/domain/schemas'
import { AGE_GROUPS } from '@/domain/schemas'
import { pushNews } from '../modules/news'
import { isAlive } from '@/igpt/context'
import { registerNationUpgrade } from './core'
import { composeBonuses, systemsMood } from './budget'
import { civilianPct, lineAdj } from './finance'
import { taxGini } from './taxes'
import { targetLifeExpectancy } from './demographics'
import { clamp, drift, round } from './ids'
import { SOCIETY_SEED } from './societySeed'

/**
 * Society, monthly: a cohort model of every country's population (17 age
 * groups by sex), and the conditions people live in.
 *
 * - Births come from fertility and the number of women of each age, deaths
 *   from mortality by age. The month's rates then drive the population
 *   through demographics.ts, which stays the only place the total changes.
 * - Everyone who leaves a country arrives in another: emigration follows
 *   income, jobs, unrest and war; destinations are chosen by income, jobs,
 *   safety and immigration policy. Refugees go mostly to nearby countries
 *   and return after the war.
 * - Aging raises pension and care costs and shrinks the workforce;
 *   schooling, care, housing, inequality and crime respond to budgets and
 *   the economy, slowly, and feed back into growth and approval.
 */
const MONTH = 10 / 121.75
const FERTILE = [0.05, 0.2, 0.28, 0.25, 0.15, 0.06, 0.01] // share of births at 15-19 ... 45-49
/** Deaths per 1,000 a year by age group where life expectancy is 78. */
const MORTALITY = [1, 0.15, 0.2, 0.5, 0.8, 1, 1.3, 1.8, 2.7, 4.2, 6.6, 10, 15, 22, 35, 58, 115]
const MIGRANT_AGES = [0.05, 0.05, 0.05, 0.09, 0.18, 0.19, 0.14, 0.09, 0.06, 0.04, 0.02, 0.01, 0.01, 0.01, 0.005, 0.003, 0.002]
const RETIREMENT: Record<string, number> = { CHN: 61, IND: 60, FRA: 63, ITA: 67, DEU: 66, ESP: 66, GBR: 66, USA: 66, NLD: 67, DNK: 67, GRC: 67, ISL: 67, NOR: 67, RUS: 63, TUR: 60, SAU: 60, JPN: 65, KOR: 63, BRA: 64, IDN: 59 }
const IMMIGRATION_POLICY: Record<string, number> = { CAN: 65, AUS: 62, ARE: 80, QAT: 80, SGP: 65, DEU: 55, ESP: 60, JPN: 35, CHN: 20, KOR: 35, HUN: 30, POL: 42, USA: 42, GBR: 48, DNK: 38, PRK: 0, SAU: 70 }

export const popOf = (s: NationSociety, i: number): number => s.cohorts[i] + s.cohorts[i + AGE_GROUPS]
export function popBetween(s: NationSociety, from: number, to: number): number {
  let v = 0
  for (let i = 0; i < AGE_GROUPS; i++) {
    const lo = i * 5
    const hi = i === AGE_GROUPS - 1 ? 120 : lo + 5
    const part = Math.max(0, Math.min(hi, to) - Math.max(lo, from)) / (i === AGE_GROUPS - 1 ? 120 - lo : 5)
    if (part > 0) v += popOf(s, i) * (lo >= from && i === AGE_GROUPS - 1 ? 1 : part)
  }
  return v
}
export function medianAge(s: NationSociety): number {
  const total = s.cohorts.reduce((a, b) => a + b, 0)
  let acc = 0
  for (let i = 0; i < AGE_GROUPS; i++) {
    const p = popOf(s, i)
    if (acc + p >= total / 2) return round(i * 5 + ((total / 2 - acc) / Math.max(1, p)) * 5, 1)
    acc += p
  }
  return 80
}

// ------------------------------------------------------------------ setup

/** An age pyramid matching the real shares under 15 and over 64, the real
 *  birth rate and the real median age. */
function buildCohorts(total: number, age0: number, age65: number, birth: number, median: number): number[] {
  const young = age0 / 100
  const old = age65 / 100
  const work = 1 - young - old
  const first = clamp((birth / 1000) * 5, young * 0.2, young * 0.45)
  const step = (young - 3 * first) / 3
  const kids = [first, first + step, first + 2 * step]
  const seniors = [0.32, 0.26, 0.19, 0.23].map((w) => w * old)
  // Tilt the ten working-age groups until the median age comes out right.
  let lo = -0.3
  let hi = 0.3
  let groups: number[] = []
  for (let it = 0; it < 30; it++) {
    const tilt = (lo + hi) / 2
    const w = Array.from({ length: 10 }, (_, i) => Math.exp(tilt * (i - 4.5)))
    const sum = w.reduce((a, b) => a + b, 0)
    groups = [...kids, ...w.map((x) => (x / sum) * work), ...seniors]
    let acc = 0
    let m = 0
    for (let i = 0; i < groups.length; i++) {
      if (acc + groups[i] >= 0.5) {
        m = i * 5 + ((0.5 - acc) / groups[i]) * 5
        break
      }
      acc += groups[i]
    }
    if (m < median) lo = tilt
    else hi = tilt
  }
  const male = (i: number) => (i < 10 ? 0.508 - i * 0.0008 : Math.max(0.39, 0.5 - (i - 9) * 0.015))
  return [...groups.map((g, i) => Math.round(g * total * male(i))), ...groups.map((g, i) => Math.round(g * total * (1 - male(i))))]
}

function initSociety(state: WorldState, e: WorldEntity, n: NationSim): void {
  if (n.society) return
  const s = SOCIETY_SEED[e.id]
  const d = n.demo
  const ec = e.economy
  const pc = Math.max(300, ec.gdpPerCapitaUsd)
  const rich = pc > 15000
  const birth = s?.birth ?? d.birthRate
  const death = s?.death ?? d.deathRate
  const life = s?.lifeExp ?? d.lifeExpectancy
  const age0 = s?.age0 ?? clamp(birth * 1.25, 12, 46)
  const age65 = s?.age65 ?? clamp((life - 58) * 0.7, 2, 24)
  const median = s?.medianAge ?? clamp(52 - birth * 1.05, 16, 47)
  const cohorts = buildCohorts(e.population.total, age0, age65, birth, median)
  const gini = s?.gini ?? 38
  const poverty = s?.poverty || clamp(48 - 11 * Math.log10(pc / 500) * 2, 3, 55)
  const infantMortality = s?.infantMortality ?? clamp(120 * Math.pow(pc / 500, -0.8), 2, 70)
  const literacy = s?.literacy ?? clamp(rich ? 99 : 60 + 16 * Math.log10(pc / 300), 35, 99)
  const education = round(clamp((s?.schoolYears ?? clamp(8 + 3.2 * Math.log10(pc / 500), 6, 17)) * 4 + ((s?.eduPctGdp ?? 4) - 4) * 1.5 + (literacy - 85) * 0.4, 8, 92), 1)
  const physicians = s?.physicians ?? clamp(pc / 12000, 0.1, 3.5)
  const beds = s?.beds ?? clamp(pc / 12000 + 0.5, 0.4, 5)
  const access = round(clamp(20 + physicians * 9 + beds * 3 + (s?.healthPctGdp ?? 5) * 2, 8, 97), 1)
  const net = clamp(s?.migration ?? d.migrationRate, -12, 12)
  d.birthRate = birth
  d.deathRate = death
  d.lifeExpectancy = life
  d.migrationRate = net
  const soc: NationSociety = {
    cohorts,
    tfr: s?.tfr ?? clamp(birth / 7.5, 1, 6.5),
    birthCal: 1,
    deathCal: 1,
    lifeExp0: life,
    lifeOffset: round(life - targetLifeExpectancy(e, n.infra.hospitals / Math.max(0.01, e.population.total / 1e6), n.bonuses.lifeExpectancy ?? 0)),
    infantMortality,
    outBase: round(1.8 + Math.max(0, -net), 3),
    inBase: round(1.8 + Math.max(0, net), 3),
    push0: 1,
    pull0: 1,
    births: Math.round((birth / 1000) * e.population.total),
    deaths: Math.round((death / 1000) * e.population.total),
    immigrants: Math.round(((1.8 + Math.max(0, net)) / 1000) * e.population.total),
    emigrants: Math.round(((1.8 + Math.max(0, -net)) / 1000) * e.population.total),
    refugees: {},
    immigrationPolicy: IMMIGRATION_POLICY[e.id] ?? 50,
    retirementAge: RETIREMENT[e.id] ?? (rich ? 65 : 61),
    gini,
    gini0: gini,
    povertyPct: round(poverty, 1),
    poverty0: round(poverty, 1),
    educationQuality: education,
    education0: education,
    literacyPct: round(literacy, 1),
    physiciansPer1000: physicians,
    bedsPer1000: beds,
    healthAccess: access,
    health0: access,
    housingShortagePct: rich ? 3 : pc > 5000 ? 6 : 12,
    housePriceIndex: 1,
    crime: round(clamp(12 + (gini - 30) * 1.2 + (55 - e.government.stability) * 0.4 + n.politics.corruption * 0.15 + (poverty - 15) * 0.2, 5, 95), 1),
    agingPressure: 1,
    laborGrowth0: 0,
    estimated: !s,
  }
  n.society = soc
  soc.birthCal = round(birth / Math.max(0.1, (rawBirths(soc) / e.population.total) * 1000), 4)
  soc.deathCal = round(death / Math.max(0.1, (rawDeaths(soc, life) / e.population.total) * 1000), 4)
  soc.push0 = pushOf(state, e, n)
  soc.pull0 = pullOf(e, n)
  const b = n.bonuses
  b.oldAge0 = round(oldAgeRatio(soc), 4)
  b.tfr0 = soc.tfr
  b.crime0 = soc.crime
  b.shortage0 = soc.housingShortagePct
  b.pcReal0 = pc
  d.workingAgeShare = round(popBetween(soc, 15, 65) / e.population.total, 4)
}
registerNationUpgrade(10, initSociety)

// ------------------------------------------------------------------ vital rates

function rawBirths(s: NationSociety): number {
  let v = 0
  for (let i = 0; i < 7; i++) v += s.cohorts[AGE_GROUPS + 3 + i] * ((s.tfr * FERTILE[i]) / 5)
  return v
}
function mortalityAt(s: NationSociety, i: number, life: number): number {
  const base = i === 0 ? s.infantMortality * 0.26 : MORTALITY[i]
  // Each year of life expectancy is worth about 9% of mortality.
  return i === 0 ? base : base * Math.exp((78 - s.lifeExp0) * (i < 10 ? 0.07 : 0.03)) * Math.exp((s.lifeExp0 - life) * 0.09)
}
function rawDeaths(s: NationSociety, life: number): number {
  let v = 0
  for (let i = 0; i < AGE_GROUPS; i++) v += (popOf(s, i) * mortalityAt(s, i, life)) / 1000
  return v
}

const pensioners = (s: NationSociety) => popBetween(s, s.retirementAge, 130)
const workersOf = (s: NationSociety) => popBetween(s, 18, s.retirementAge)
/** Pensioners per person of working age. */
export const oldAgeRatio = (s: NationSociety): number => pensioners(s) / Math.max(1, workersOf(s))

/** Reasons to leave: poverty, joblessness, unrest, war. */
function pushOf(state: WorldState, e: WorldEntity, n: NationSim): number {
  const war = Object.values(state.wars).some((w) => w.active && w.defenderIds.includes(e.id))
  return round(Math.exp(clamp(e.economy.unemploymentRatePct * 0.02 + e.population.unrest * 0.008 - e.government.stability * 0.005 + (war ? 0.5 : 0) + (n.politics.approval < 25 ? 0.1 : 0) - Math.log10(Math.max(300, e.economy.gdpPerCapitaUsd)) * 0.35, -4, 4)), 4)
}
/** Reasons to come: income, jobs, safety. Policy is applied separately. */
function pullOf(e: WorldEntity, n: NationSim): number {
  return round(Math.exp(clamp(Math.log10(Math.max(300, e.economy.gdpPerCapitaUsd)) * 1.4 - e.economy.unemploymentRatePct * 0.04 - e.population.unrest * 0.008 - (n.society ? (n.society.housePriceIndex - 1) * 0.3 : 0), -4, 8)), 4)
}
const policyFactor = (p: number, start: number) => (0.15 + (p / 100) * 1.7) / (0.15 + (start / 100) * 1.7)

// ------------------------------------------------------------------ monthly

export function advanceSociety(state: WorldState, turn: number, atWar: Set<string>): void {
  const sim = state.sim
  if (!sim) return
  const live = Object.values(state.entities).filter((e) => isAlive(e) && sim.nations[e.id]?.society && e.population.total > 0)

  // --- migration first: a balanced exchange between all countries.
  const net = migrate(state, live)

  for (const e of live) {
    const n = sim.nations[e.id]
    const s = n.society!
    const d = n.demo
    const b = n.bonuses
    const total = e.population.total

    // Life expectancy: wealth and medicine, plus the care people actually get.
    const hospitals = n.infra.hospitals / Math.max(0.01, total / 1e6)
    const lifeTarget = targetLifeExpectancy(e, hospitals, b.lifeExpectancy ?? 0) + s.lifeOffset + (s.healthAccess - s.health0) * 0.08 + (b.airLife ?? 0)
    d.lifeExpectancy = round(drift(d.lifeExpectancy, clamp(lifeTarget, 40, 94), 0.08 * MONTH), 3)
    s.infantMortality = round(clamp(s.infantMortality * (1 - (0.02 + (d.lifeExpectancy - s.lifeExp0) * 0.0005 + (s.healthAccess - s.health0) * 0.001) * MONTH), 1.2, 140))
    fertility(e, n, s)

    // Bring the pyramid to the current total, then age it by a month.
    const scale = total / Math.max(1, s.cohorts.reduce((a, x) => a + x, 0))
    const births = rawBirths(s) * s.birthCal * scale
    let deaths = 0
    const c = s.cohorts.map((x) => x * scale)
    const war = atWar.has(e.id) ? 1.5 : 0
    for (let i = 0; i < AGE_GROUPS; i++) {
      const m = (mortalityAt(s, i, d.lifeExpectancy) * s.deathCal) / 1000 + (i >= 3 && i < 13 ? war / 1000 : war / 2000)
      for (const k of [i, i + AGE_GROUPS]) {
        const dead = c[k] * m
        deaths += dead
        c[k] -= dead * MONTH
      }
    }
    for (const sex of [0, AGE_GROUPS]) {
      for (let i = AGE_GROUPS - 1; i > 0; i--) c[sex + i] += (c[sex + i - 1] * MONTH) / 5 - (i < AGE_GROUPS - 1 ? (c[sex + i] * MONTH) / 5 : 0)
      c[sex] += births * MONTH * (sex === 0 ? 0.512 : 0.488) - (c[sex] * MONTH) / 5
      for (let i = 0; i < AGE_GROUPS; i++) c[sex + i] = Math.max(0, c[sex + i] + (net.get(e.id) ?? 0) * MONTH * MIGRANT_AGES[i] * 0.5)
    }
    s.cohorts = c.map(Math.round)
    s.births = Math.round(births)
    s.deaths = Math.round(deaths)
    d.birthRate = round((births / total) * 1000, 4)
    d.deathRate = round((deaths / total) * 1000, 4)
    d.migrationRate = round(((net.get(e.id) ?? 0) / total) * 1000, 4)

    workforceAndAging(e, n, s)
    conditions(e, n, s)
    composeBonuses(n)
    milestones(state, e, n, s, turn)
  }
}

function fertility(e: WorldEntity, n: NationSim, s: NationSociety): void {
  const family = clamp(lineAdj(n, 'family') * 0.22, -0.2, 0.4)
  if (s.tfr > 2.1) {
    // The demographic transition, faster with schooling.
    s.tfr = round(s.tfr - (s.tfr - 1.75) * 0.036 * (0.6 + s.educationQuality / 100) * MONTH, 4)
    return
  }
  const own = ((n.bonuses.tfr0 ?? 1.6) < 2.1 ? (n.bonuses.tfr0 ?? 1.6) - 1.5 : 0.2) * 0.6
  const target = clamp(1.5 + own + family - (s.housePriceIndex - 1) * 0.25 - Math.max(0, e.economy.unemploymentRatePct - 8) * 0.01, 0.7, 2.3)
  s.tfr = round(drift(s.tfr, target, 0.06 * MONTH), 4)
}

/** Net migrants a year per country; sums to zero over the world. */
function migrate(state: WorldState, live: WorldEntity[]): Map<string, number> {
  const sim = state.sim!
  const net = new Map<string, number>()
  const out: number[] = []
  const pull: number[] = []
  let leaving = 0
  let pullSum = 0
  for (const e of live) {
    const s = sim.nations[e.id].society!
    const push = clamp(pushOf(state, e, sim.nations[e.id]) / s.push0, 0.4, 4)
    const o = (e.population.total * s.outBase * push) / 1000
    const p = (e.population.total * s.inBase * clamp(pullOf(e, sim.nations[e.id]) / s.pull0, 0.2, 4) * policyFactor(s.immigrationPolicy, IMMIGRATION_POLICY[e.id] ?? 50)) / 1000
    out.push(o)
    pull.push(p)
    leaving += o
    pullSum += p
  }
  live.forEach((e, i) => {
    const s = sim.nations[e.id].society!
    const arriving = pullSum > 0 ? (leaving * pull[i]) / pullSum : 0
    s.emigrants = Math.round(out[i])
    s.immigrants = Math.round(arriving)
    net.set(e.id, arriving - out[i])
  })

  // Refugees: from the invaded, to neighbours first; home again in peace.
  const byId = new Map(live.map((e) => [e.id, e]))
  const add = (id: string, v: number) => net.set(id, (net.get(id) ?? 0) + v)
  const fleeing = new Map<string, number>()
  for (const w of Object.values(state.wars)) {
    if (!w.active) continue
    const lost = new Map<string, number>()
    for (const rid of w.contestedRegionIds) {
      const r = state.regions[rid]
      if (r) lost.set(r.countryId, (lost.get(r.countryId) ?? 0) + 1)
    }
    for (const [id, regions] of lost) {
      const e = byId.get(id)
      if (!e) continue
      const abroad = live.reduce((a, x) => a + (sim.nations[x.id].society!.refugees[id] ?? 0), 0)
      const share = regions / Math.max(1, regions + e.territoryRegionIds.length)
      // Fewer are left to flee the longer a war lasts.
      fleeing.set(id, Math.max(fleeing.get(id) ?? 0, e.population.total * 0.12 * share * Math.max(0, 1 - abroad / (e.population.total * 0.25))))
    }
  }
  for (const [id, people] of fleeing) {
    const from = byId.get(id)! as WorldEntity & { subregion?: string; region?: string }
    const enemies = new Set(Object.values(state.wars).filter((w) => w.active).flatMap((w) => (w.defenderIds.includes(id) ? w.attackerIds : w.attackerIds.includes(id) ? w.defenderIds : [])))
    const hosts = live
      .filter((x) => x.id !== id && !fleeing.has(x.id) && !enemies.has(x.id))
      .map((x) => {
        const y = x as WorldEntity & { subregion?: string; region?: string }
        const near = y.subregion && y.subregion === from.subregion ? 6 : y.region && y.region === from.region ? 2.5 : 0.2
        return { x, w: near * Math.sqrt(x.population.total) * (0.1 + sim.nations[x.id].society!.immigrationPolicy / 100) }
      })
      .sort((a, b) => b.w - a.w)
      .slice(0, 6)
    const sum = hosts.reduce((a, h) => a + h.w, 0)
    if (sum <= 0) continue
    add(id, -people)
    for (const h of hosts) {
      const v = (people * h.w) / sum
      add(h.x.id, v)
      const r = sim.nations[h.x.id].society!.refugees
      r[id] = Math.round((r[id] ?? 0) + v * MONTH)
    }
  }
  for (const h of live) {
    const r = sim.nations[h.id].society!.refugees
    for (const id of Object.keys(r)) {
      if (fleeing.has(id)) continue
      const home = byId.get(id)
      // A quarter go home each year; after a while the rest have settled.
      const back = home ? r[id] * 0.25 : 0
      if (home) {
        add(h.id, -back)
        add(id, back)
      }
      r[id] = Math.round(r[id] - back * MONTH - r[id] * 0.1 * MONTH)
      if (r[id] < 500) delete r[id]
    }
  }
  return net
}

function workforceAndAging(e: WorldEntity, n: NationSim, s: NationSociety): void {
  const b = n.bonuses
  const d = n.demo
  d.workingAgeShare = round(popBetween(s, 15, 65) / Math.max(1, s.cohorts.reduce((a, x) => a + x, 0)), 4)
  // Later retirement keeps more people at work.
  const start = b.retire0 ?? s.retirementAge
  b.retire0 = start
  b.participation0 ??= d.participation
  d.participation = round(clamp(b.participation0 + (s.retirementAge - start) * 0.008 + clamp(lineAdj(n, 'family') * 0.008, -0.02, 0.03), 0.4, 0.92), 4)
  const force = workersOf(s) * d.participation
  if (b.force) {
    const g = (force / b.force - 1) / MONTH
    b.forceGrowth = round(b.forceGrowth == null ? g * 100 : drift(b.forceGrowth, g * 100, 0.08), 4)
    // The first year sets the pace already built into the growth rate.
    if ((b.forceMonths ?? 0) < 12) {
      b.forceMonths = (b.forceMonths ?? 0) + 1
      s.laborGrowth0 = b.forceGrowth
    }
    b.laborGrowth = round(clamp((b.forceGrowth - s.laborGrowth0) * 0.55, -1.6, 1.2), 3)
  }
  b.force = Math.round(force)
  s.agingPressure = round(oldAgeRatio(s) / Math.max(0.001, b.oldAge0 ?? oldAgeRatio(s)), 4)
  const shares = n.finance?.shares
  const base = civilianPct(e)
  b.agingCost = shares ? round(clamp((s.agingPressure - 1) * (base * shares[0] * 0.5 + base * shares[1] * 0.15), -4, 9), 3) : 0
}

function conditions(e: WorldEntity, n: NationSim, s: NationSociety): void {
  const b = n.bonuses
  const ec = e.economy
  const f = n.finance
  const pcRatio = f ? f.realGdpUsd / Math.max(1, e.population.total) / Math.max(1, b.pcReal0 ?? 1) : 1

  // Inequality and poverty.
  const giniTarget = s.gini0 - lineAdj(n, 'welfare') * 1.1 - lineAdj(n, 'pensions') * 0.3 + (ec.unemploymentRatePct - (b.unemployment0 ?? 6)) * 0.25 + clamp(ec.inflationPct - 5, 0, 30) * 0.08 + taxGini(e, n) + (b.minWageGini ?? 0) + clamp(25 - ec.taxRatePct, -10, 10) * 0.05
  s.gini = round(drift(s.gini, clamp(giniTarget, 20, 68), 0.1 * MONTH), 3)
  const povertyTarget = s.poverty0 * Math.pow(Math.max(0.1, pcRatio), -0.7) * Math.exp((s.gini - s.gini0) * 0.045) * (1 + Math.max(0, ec.unemploymentRatePct - (b.unemployment0 ?? 6)) * 0.03) * Math.exp(-lineAdj(n, 'welfare') * 0.08)
  s.povertyPct = round(drift(s.povertyPct, clamp(povertyTarget, 0.5, 85), 0.25 * MONTH), 3)

  // Schools and care: money works slowly.
  const richer = 4 * Math.log(Math.max(0.2, pcRatio))
  s.educationQuality = round(drift(s.educationQuality, clamp(s.education0 + richer + lineAdj(n, 'education') * 7, 5, 97), 0.08 * MONTH), 3)
  s.literacyPct = round(clamp(s.literacyPct + (99.5 - s.literacyPct) * 0.02 * (s.educationQuality / 60) * MONTH, 0, 99.5), 3)
  const crowd = (s.agingPressure - 1) * 4
  s.healthAccess = round(drift(s.healthAccess, clamp(s.health0 + richer + lineAdj(n, 'healthcare') * 5 - crowd, 5, 99), 0.12 * MONTH), 3)
  const care = 1 + (s.healthAccess - s.health0) * 0.006 * MONTH * 0.3
  s.physiciansPer1000 = round(clamp(s.physiciansPer1000 * care, 0.02, 9), 4)
  s.bedsPer1000 = round(clamp(s.bedsPer1000 * care, 0.1, 14), 4)
  b.skillsGrowth = round(clamp((s.educationQuality - s.education0) * 0.03, -0.6, 0.8), 3)

  // Housing: builders follow prices and public money; demand follows people.
  const demand = clamp(e.population.growthRatePct, -2, 4)
  const building = 0.6 + (s.housePriceIndex - 1) * 1.2 + lineAdj(n, 'housing') * 1.1 - (f ? clamp(f.bondYieldPct - f.yield0Pct, -3, 6) * 0.08 : 0)
  b.buildBase ??= round(demand + 0.6 - 0.6, 3)
  s.housingShortagePct = round(clamp(s.housingShortagePct + (demand - b.buildBase - (building - 0.6)) * MONTH, 0, 45), 3)
  const rate = f ? f.policyRatePct - ec.inflationPct : 1
  b.houseRate0 ??= round(rate, 3)
  const priceTarget = clamp(1 + (s.housingShortagePct - (b.shortage0 ?? 5)) * 0.035 - clamp(rate - b.houseRate0, -5, 8) * 0.025 + clamp(ec.growthRatePct - 4, -6, 4) * 0.01, 0.5, 2.6)
  const before = s.housePriceIndex
  s.housePriceIndex = round(drift(before, priceTarget, 0.25 * MONTH), 4)
  b.rentInflation = round(clamp(((s.housePriceIndex / before - 1) / MONTH) * 100 * 0.5, -6, 10), 2)
  b.houseHigh = round(Math.max((b.houseHigh ?? 1) * (1 - 0.05 * MONTH), s.housePriceIndex), 4)
  b.houseFall = round(clamp(1 - s.housePriceIndex / b.houseHigh, 0, 0.6), 3)

  // Crime.
  const crimeTarget = (b.crime0 ?? s.crime) + (s.gini - s.gini0) * 1 + (s.povertyPct - s.poverty0) * 0.35 + (ec.unemploymentRatePct - (b.unemployment0 ?? 6)) * 0.4 - lineAdj(n, 'administration') * 4
  s.crime = round(drift(s.crime, clamp(crimeTarget, 2, 98), 0.2 * MONTH), 2)
  // Welfare, and the lack of it, on the streets.
  e.population.unrest = clamp(e.population.unrest + clamp((s.povertyPct - s.poverty0) * 0.01 + (s.gini - s.gini0) * 0.02, -0.25, 0.3), 0, 100)
}

/** Approval points from living conditions, against where the country began. */
export function livingFactor(n: NationSim): number {
  const s = n.society
  if (!s) return 0
  return round(clamp(-(s.housePriceIndex - 1) * 6 - (s.gini - s.gini0) * 0.4 - (s.povertyPct - s.poverty0) * 0.2 - (s.crime - (n.bonuses.crime0 ?? s.crime)) * 0.15 + (s.healthAccess - s.health0) * 0.15 + (s.educationQuality - s.education0) * 0.12, -9, 7) + clamp(systemsMood(n), -14, 8), 1)
}

/** Turning points worth remembering, each reported once. */
function milestones(state: WorldState, e: WorldEntity, n: NationSim, s: NationSociety, turn: number): void {
  const b = n.bonuses
  const big = e.population.total > 30e6 || e.isPlayerControlled
  if (!b.declineSeen && e.population.growthRatePct < -0.05 && turn > 40) {
    b.declineSeen = 1
    if (big && (SOCIETY_SEED[e.id]?.birth ?? 0) >= (SOCIETY_SEED[e.id]?.death ?? 99)) pushNews(state, turn, `${e.name}'s Population Begins to Shrink`, `Deaths and departures now outnumber births and arrivals in ${e.name}, a country of ${(e.population.total / 1e6).toFixed(0)} million. Women have ${s.tfr.toFixed(1)} children on average, and the median age is ${medianAge(s).toFixed(0)}.`, [e.id], { category: 'politics', importance: 'medium', historyCategory: 'government', causes: [`Fertility of ${s.tfr.toFixed(2)} children per woman`], consequences: ['A shrinking workforce', 'Rising pension costs'] })
  }
  if (!b.housingSeen && s.housePriceIndex > 1.35) {
    b.housingSeen = 1
    if (big) pushNews(state, turn, `Housing Costs Spiral in ${e.name}`, `Homes in ${e.name} cost ${Math.round((s.housePriceIndex - 1) * 100)}% more in real terms than at the start of 2027, and the country is short of homes for about ${s.housingShortagePct.toFixed(0)}% of its households.`, [e.id], { category: 'economy', importance: 'medium', historyCategory: 'economic_crisis', causes: ['Too few homes built'], consequences: ['Lower approval', 'Fewer births'] })
  } else if (b.housingSeen && s.housePriceIndex < 1.15) b.housingSeen = 0
}
