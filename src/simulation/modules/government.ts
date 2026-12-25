import type { NationSim, WorldState, WorldEntity } from '@/domain/schemas'
import { pushNews } from './news'
import { createStory } from './story'
import { buildCoupNarrative, buildElectionNarrative } from './storyTemplates'
import { WEEK_FRACTION, yearsToTicks } from '../gameDate'
import { holdElection } from '../sim/politics'

export function advanceGovernment(state: WorldState, entity: WorldEntity, turn: number, rng: () => number): void {
  const gov = entity.government
  const unrest = entity.population.unrest
  const economyHealth = clamp(entity.economy.growthRatePct * 5 - entity.economy.unemploymentRatePct, -30, 30)

  const n = state.sim?.nations[entity.id]
  if (n) settle(entity, n)
  else {
    gov.stability = clamp(gov.stability + ((60 - unrest) * 0.01 + economyHealth * 0.01) * WEEK_FRACTION, 0, 100)
    entity.population.unrest = clamp(
      entity.population.unrest + ((entity.economy.unemploymentRatePct - 8) * 0.05 - (gov.stability - 50) * 0.01) * WEEK_FRACTION,
      0,
      100,
    )
  }

  for (const party of entity.parties) {
    const isRuling = party.id === gov.rulingPartyId
    // With the living world active, sim/politics.ts sets support for the
    // ruling party from the approval factors each month.
    const perf = isRuling && !state.sim ? economyHealth - unrest * 0.2 : 0
    party.approval = clamp(party.approval + (perf * 0.05 + (rng() - 0.5) * 0.4) * WEEK_FRACTION, 0, 100)
  }

  if (gov.type === 'democracy' && gov.electionDueTurn !== null && turn >= gov.electionDueTurn) {
    resolveElection(state, entity, turn)
  }

  if (gov.type === 'military_junta' || gov.type === 'authoritarian' || gov.type === 'failed_state') {
    if (gov.stability < 20 && rng() < (gov.coupRisk / 1000) * WEEK_FRACTION) {
      triggerCoup(state, entity, turn)
    }
  }
}

/** Stability and unrest circle around what is normal for the country. Shocks
 *  (a scandal, a riot, a won war) fade within a year or so; a government that
 *  stays unpopular, or lasting joblessness, moves the level itself. What is
 *  normal shifts slowly with the years, so countries can truly change. */
function settle(e: WorldEntity, n: NationSim): void {
  const b = n.bonuses
  const gov = e.government
  const pop = e.population
  b.stab0 ??= gov.stability
  b.unrest0 ??= pop.unrest
  b.jobless0 ??= e.economy.unemploymentRatePct
  b.moodUsual ??= Math.min(45, n.politics.approval)
  b.stabOrigin ??= gov.stability
  b.unrestOrigin ??= pop.unrest
  // People are used to a bad government; it is a change for the worse that
  // brings them out, and less so its usual level.
  const mood = (n.politics.approval - b.moodUsual) * 0.8 + (n.politics.approval - 43) * 0.2
  b.moodUsual += (n.politics.approval - b.moodUsual) * USUAL
  const jobs = clamp(e.economy.unemploymentRatePct - b.jobless0, -8, 15)
  const growth = clamp(n.finance?.realGrowthPct ?? e.economy.growthRatePct, -8, 8) - 2
  const calm = clamp(b.stab0 + mood * 0.4 + growth * 0.8 - (pop.unrest - b.unrest0) * 0.35, 0, 97)
  const anger = clamp(b.unrest0 - mood * 0.35 + jobs * 1.1 - (gov.stability - b.stab0) * 0.25, 1, 95)
  gov.stability = clamp(gov.stability + (calm - gov.stability) * PULL, 0, 100)
  pop.unrest = clamp(pop.unrest + (anger - pop.unrest) * PULL, 0, 100)
  b.stab0 += (gov.stability - b.stab0 + (b.stabOrigin - b.stab0) * 0.7) * SHIFT
  b.unrest0 += (pop.unrest - b.unrest0 + (b.unrestOrigin - b.unrest0) * 0.7) * SHIFT
}
/** Per tick: half of a shock is gone after about ten months; what is normal
 *  follows with a half-life of about twenty years. */
const PULL = 0.007
const SHIFT = 0.00028
/** What people are used to: about three years. */
const USUAL = 0.0027

export function applyCallElection(state: WorldState, entity: WorldEntity, turn: number): boolean {
  if (entity.government.type !== 'democracy') return false
  resolveElection(state, entity, turn)
  return true
}

function resolveElection(state: WorldState, entity: WorldEntity, turn: number): void {
  if (state.sim?.nations[entity.id] && holdElection(state, entity, turn)) return
  const gov = entity.government
  const winner = [...entity.parties].sort((a, b) => b.approval - a.approval)[0]
  if (!winner) {
    gov.electionDueTurn = turn + yearsToTicks(4)
    return
  }
  const changed = winner.id !== gov.rulingPartyId
  for (const party of entity.parties) party.ruling = party.id === winner.id
  gov.rulingPartyId = winner.id
  gov.electionDueTurn = turn + yearsToTicks(4)
  if (changed) {
    gov.stability = clamp(gov.stability + 10, 0, 100)
    const title = `${winner.name.toUpperCase()} WINS ELECTION IN ${entity.name.toUpperCase()}`
    createStory(state, turn, {
      type: 'election',
      title,
      importance: 'medium',
      category: 'politics',
      countryIds: [entity.id],
      regionIds: [],
      headline: title,
      body: `${winner.name} has won the general election in ${entity.name}, forming a new government.`,
      locationEntityId: entity.id,
      ...buildElectionNarrative(entity, winner.name),
    })
  }
}

function triggerCoup(state: WorldState, entity: WorldEntity, turn: number): void {
  const narrative = buildCoupNarrative(entity)
  entity.government.type = 'military_junta'
  entity.government.stability = 40
  entity.government.coupRisk = 5
  entity.government.electionDueTurn = null
  // The deposed leaders are gone; the coup plotters rule as a council.
  entity.government.headOfState = `${entity.name} Military Council`
  entity.government.headOfStateTitle = "Military junta"
  entity.government.headOfGovernment = null
  entity.government.headOfGovernmentTitle = null
  entity.government.headOfStateRole = 'power'
  entity.government.headOfGovernmentRole = null
  entity.government.powerNote = 'The military seized power in a coup.'
  const title = `MILITARY COUP OUSTS GOVERNMENT IN ${entity.name.toUpperCase()}`
  createStory(state, turn, {
    type: 'coup',
    title,
    importance: 'critical',
    category: 'politics',
    countryIds: [entity.id],
    regionIds: [],
    headline: title,
    body: `The military has seized power in ${entity.name}.`,
    locationEntityId: entity.id,
    ...narrative,
  })
}

export function applyDissolveOrganization(state: WorldState, organizationId: string, turn: number): boolean {
  const org = state.organizations[organizationId]
  if (!org || !org.active) return false
  org.active = false
  org.dissolvedTurn = turn
  for (const region of Object.values(state.regions)) {
    if (region.occupyingOrganizationId === organizationId) region.occupyingOrganizationId = null
  }
  pushNews(state, turn, `${org.name} dissolved`, `${org.name} has been dissolved.`, [org.hostEntityId], {
    category: 'military',
    importance: 'major',
  })
  return true
}

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v))
}
