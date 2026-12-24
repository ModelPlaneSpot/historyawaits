import type { WorldState, WorldEntity } from '@/domain/schemas'
import { pushNews } from './news'
import { createStory } from './story'
import { buildCoupNarrative, buildElectionNarrative } from './storyTemplates'
import { WEEK_FRACTION, yearsToTicks } from '../gameDate'
import { holdElection } from '../sim/politics'

export function advanceGovernment(state: WorldState, entity: WorldEntity, turn: number, rng: () => number): void {
  const gov = entity.government
  const unrest = entity.population.unrest
  const economyHealth = clamp(entity.economy.growthRatePct * 5 - entity.economy.unemploymentRatePct, -30, 30)

  gov.stability = clamp(gov.stability + ((60 - unrest) * 0.01 + economyHealth * 0.01) * WEEK_FRACTION, 0, 100)
  entity.population.unrest = clamp(
    entity.population.unrest + ((entity.economy.unemploymentRatePct - 8) * 0.05 - (gov.stability - 50) * 0.01) * WEEK_FRACTION,
    0,
    100,
  )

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
