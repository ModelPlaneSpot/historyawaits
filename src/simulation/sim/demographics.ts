import type { NationDemography, NationSim, WorldEntity } from '@/domain/schemas'
import { TICKS_PER_YEAR } from '../gameDate'
import { clamp, drift } from './ids'

/**
 * Births, deaths, migration and life expectancy. Starting rates are
 * estimated from each country's real population growth and income
 * (the country data carries growth, not separate birth and death rates);
 * from then on the population actually changes every tick, and the rates
 * respond to wealth, healthcare, war and disasters.
 */
const HIGH_LONGEVITY = new Set(['Eastern Asia', 'Northern Europe', 'Western Europe', 'Southern Europe', 'Australia and New Zealand'])

function regionOf(entity: WorldEntity): string {
  return 'subregion' in entity ? String((entity as { subregion?: string }).subregion ?? '') : ''
}

export function targetLifeExpectancy(entity: WorldEntity, hospitalsPerM: number, healthBonus: number): number {
  const pc = Math.max(300, entity.economy.gdpPerCapitaUsd)
  const base = 55 + 12.5 * Math.log10(pc / 1000)
  const longevity = HIGH_LONGEVITY.has(regionOf(entity)) ? 3 : 0
  const care = clamp((hospitalsPerM - 10) * 0.08, -2, 2)
  return clamp(base + longevity + care + healthBonus, 45, 92)
}

export function initDemography(entity: WorldEntity): NationDemography {
  const pc = entity.economy.gdpPerCapitaUsd
  const growth = entity.population.growthRatePct
  const rich = pc > 25000
  const migration = rich ? 2.5 : pc < 3000 ? -0.8 : 0
  const lifeExpectancy = targetLifeExpectancy(entity, 20, 0)
  // Older (longer-lived) populations have higher crude death rates.
  const deathRate = clamp(lifeExpectancy > 76 ? 9.5 + (lifeExpectancy - 76) * 0.25 : 7 + (76 - lifeExpectancy) * 0.12, 4, 16)
  const birthRate = clamp(growth * 10 + deathRate - migration, 6, 46)
  const workingAgeShare = clamp(0.66 - (birthRate - 10) * 0.0045 - (lifeExpectancy > 80 ? 0.04 : 0), 0.5, 0.72)
  return {
    birthRate: Math.round(birthRate * 10) / 10,
    deathRate: Math.round(deathRate * 10) / 10,
    migrationRate: migration,
    lifeExpectancy: Math.round(lifeExpectancy * 10) / 10,
    workingAgeShare: Math.round(workingAgeShare * 1000) / 1000,
    participation: rich ? 0.76 : 0.68,
  }
}

/** Fertility a country trends toward at its income (demographic transition). */
function targetBirthRate(entity: WorldEntity): number {
  const pc = Math.max(300, entity.economy.gdpPerCapitaUsd)
  return clamp(46 - 11.5 * Math.log10(pc / 300), 7, 46)
}

/** One tick of demographic change. `atWar` raises mortality and emigration. */
export function advanceDemography(entity: WorldEntity, n: NationSim, atWar: boolean): void {
  const d = n.demo
  const pop = entity.population
  const perTick = 1 / TICKS_PER_YEAR
  // With an age model (sim/society.ts) the rates come from the cohorts each
  // month; without one they drift with income.
  if (!n.society) {
    const healthBonus = n.bonuses.lifeExpectancy ?? 0
    const hospitalsPerM = pop.total > 0 ? n.infra.hospitals / (pop.total / 1e6) : 0

    d.birthRate = drift(d.birthRate, targetBirthRate(entity), 0.02 * perTick)
    d.lifeExpectancy = drift(d.lifeExpectancy, targetLifeExpectancy(entity, hospitalsPerM, healthBonus), 0.08 * perTick)
    const deathTarget = d.lifeExpectancy > 76 ? 9.5 + (d.lifeExpectancy - 76) * 0.25 : 7 + (76 - d.lifeExpectancy) * 0.12
    d.deathRate = drift(d.deathRate, deathTarget + (atWar ? 1.5 : 0), (atWar ? 0.5 : 0.05) * perTick)
    const migrationTarget = atWar ? -4 : entity.economy.gdpPerCapitaUsd > 25000 ? 2.5 : entity.population.unrest > 60 ? -2 : 0
    d.migrationRate = drift(d.migrationRate, migrationTarget, 0.3 * perTick)
    d.workingAgeShare = clamp(drift(d.workingAgeShare, 0.66 - (d.birthRate - 10) * 0.0045 - (d.lifeExpectancy > 80 ? 0.04 : 0), 0.02 * perTick), 0.45, 0.75)
  }

  const annualPct = (d.birthRate - d.deathRate + d.migrationRate) / 10
  pop.growthRatePct = Math.round(annualPct * 100) / 100
  pop.total = Math.max(0, Math.round(pop.total * (1 + annualPct / 100 / TICKS_PER_YEAR)))
  entity.economy.gdpPerCapitaUsd = pop.total > 0 ? entity.economy.gdpUsd / pop.total : 0
  // Cities keep growing slowly toward a wealth-linked ceiling.
  const urbanTarget = clamp(25 + 15 * Math.log10(Math.max(300, entity.economy.gdpPerCapitaUsd) / 300), 15, 98)
  pop.urbanizationPct = clamp(drift(pop.urbanizationPct, urbanTarget, 0.01 * perTick), 0, 100)
}

/** People of working age in the labour force. */
export function workforce(entity: WorldEntity, n: NationSim | undefined): number {
  const share = n?.demo.workingAgeShare ?? 0.62
  const part = n?.demo.participation ?? 0.7
  return entity.population.total * share * part
}
