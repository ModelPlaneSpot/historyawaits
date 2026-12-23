import type { PolicyId, WorldEntity } from '@/domain/schemas'

/** National social and fiscal policies. An enacted policy stays on the
 *  country (WorldEntity.policies) and its annual cost -- a share of GDP -- is
 *  charged through the budget every tick (economy.ts budgetBalancePct), so a
 *  generous welfare state really does run a bigger deficit. Enacting or
 *  repealing one also moves public opinion once, when it happens. */
export interface PolicyDef {
  id: PolicyId
  name: string
  /** Annual cost in % of GDP (negative = saves money). */
  costPctOfGdp: number
  approval: number
  unrest: number
  stability: number
  /** One-off growth change in percentage points (fades back over a few years). */
  growth: number
  description: string
}

export const POLICIES: Record<PolicyId, PolicyDef> = {
  universal_healthcare: {
    id: 'universal_healthcare',
    name: 'Universal healthcare',
    costPctOfGdp: 2,
    approval: 4,
    unrest: -4,
    stability: 1,
    growth: 0.1,
    description: 'Publicly funded healthcare for every resident.',
  },
  free_education: {
    id: 'free_education',
    name: 'Free higher education',
    costPctOfGdp: 1.2,
    approval: 2,
    unrest: -2,
    stability: 0,
    growth: 0.2,
    description: 'Tuition-free universities and vocational training.',
  },
  welfare_expansion: {
    id: 'welfare_expansion',
    name: 'Expanded welfare system',
    costPctOfGdp: 1.5,
    approval: 3,
    unrest: -5,
    stability: 1,
    growth: 0,
    description: 'Higher unemployment, housing and family benefits.',
  },
  pension_increase: {
    id: 'pension_increase',
    name: 'Higher state pensions',
    costPctOfGdp: 1,
    approval: 3,
    unrest: -2,
    stability: 0,
    growth: -0.05,
    description: 'Raised state pensions for retirees.',
  },
  universal_basic_income: {
    id: 'universal_basic_income',
    name: 'Universal basic income',
    costPctOfGdp: 3,
    approval: 5,
    unrest: -7,
    stability: 1,
    growth: -0.1,
    description: 'A regular unconditional payment to every adult.',
  },
  austerity: {
    id: 'austerity',
    name: 'Austerity program',
    costPctOfGdp: -2,
    approval: -6,
    unrest: 6,
    stability: -2,
    growth: -0.4,
    description: 'Deep cuts to public spending to reduce the deficit.',
  },
}

export function policyCostPctOfGdp(entity: WorldEntity): number {
  let total = 0
  for (const p of entity.policies ?? []) total += POLICIES[p.id]?.costPctOfGdp ?? 0
  return total
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

function shiftMood(entity: WorldEntity, def: PolicyDef, sign: 1 | -1): void {
  const ruling = entity.parties.find((p) => p.ruling)
  if (ruling) ruling.approval = clamp(ruling.approval + def.approval * sign, 0, 100)
  entity.population.unrest = clamp(entity.population.unrest + def.unrest * sign, 0, 100)
  entity.government.stability = clamp(entity.government.stability + def.stability * sign, 0, 100)
}

export function applyEnactPolicy(entity: WorldEntity, id: PolicyId, turn: number): void {
  const def = POLICIES[id]
  ;(entity.policies ??= []).push({ id, enactedTurn: turn })
  shiftMood(entity, def, 1)
  entity.economy.growthRatePct += def.growth
}

/** Repealing reverses the mood shift (people dislike losing benefits more
 *  than they liked gaining them: half again on top) and stops the cost. */
export function applyRepealPolicy(entity: WorldEntity, id: PolicyId): void {
  const def = POLICIES[id]
  entity.policies = (entity.policies ?? []).filter((p) => p.id !== id)
  const ruling = entity.parties.find((p) => p.ruling)
  if (ruling) ruling.approval = clamp(ruling.approval - def.approval * 1.5, 0, 100)
  entity.population.unrest = clamp(entity.population.unrest - def.unrest * 1.5, 0, 100)
  entity.government.stability = clamp(entity.government.stability - def.stability, 0, 100)
}
