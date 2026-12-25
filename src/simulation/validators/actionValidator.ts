import { produce } from 'immer'
import type { ExecutedAction, StructuredAction, StructuredPlan, WorldState } from '@/domain/schemas'
import { recordExecutedAction } from '../executedAction'
import { applySetMilitarySpending, applySetTaxRate, applyResearchTech, applySendAid } from '../modules/economy'
import { applyBuildUnits, applyMobilize, applyDemobilize, applySetReadiness } from '../modules/military'
import {
  applyFormAlliance,
  applyBreakAlliance,
  applySignTreaty,
  applySanction,
  applyLiftSanction,
  applyRecognize,
  applyWithdrawRecognition,
  applyImproveRelations,
} from '../modules/diplomacy'
import { applyDeclareWar, applyLaunchOffensive, applyProposePeace, attackerHeldShare, phaseTicks, pushFront, sideBalance } from '../modules/war'
import { applyAnnex, applyCedeTerritory, applyGrantIndependence } from '../modules/territory'
import { applyDissolveOrganization, applyCallElection } from '../modules/government'
import {
  applyDeclareEmergency,
  applyMartialLaw,
  applyReshuffleCabinet,
  applyReformProgram,
  applyMilitaryExercise,
  applyDowngradeRelations,
  applyTransferEquipment,
  applyInvestAbroad,
  applyProvideLoan,
  applyRequestLoan,
  applyNationalize,
  applyRevokeEmergency,
  applyPrivatize,
  evaluateProposal,
  evaluateLoanRequest,
  type EquipmentUnit,
  type ProposalKind,
  type ProposalOutcome,
} from '../modules/nationalActions'
import { POLICIES, applyEnactPolicy, applyRepealPolicy } from '../modules/policies'
import { PROJECTS, applyCancelProject, applyStartProject, completionEffects, projectLabel, projectProblem } from '../modules/projects'
import { ProjectType } from '@/domain/schemas'
import { daysToTicks, formatGameDate } from '../gameDate'
import { PolicyId } from '@/domain/schemas'
import { validateSimAction, reshuffleSim } from './simActions'
import { validateTechAction } from './techActions'
import { validateDiplomacyAction } from './diplomacyActions'
import { validateIntelAction } from './intelActions'
import { TECH_BY_ID } from '../sim/techTree'
import { decisionMood } from './decisionMood'
import { nudgeMood } from '../sim/politics'

export interface ValidationResult {
  ok: boolean
  state?: WorldState
  message: string
}

export interface PlanResult {
  ok: boolean
  state: WorldState
  message: string
  stepResults: ValidationResult[]
  executed: ExecutedAction[]
}

/**
 * Runs every step of a plan in order against the SAME evolving state -- a
 * later step sees the effects of earlier ones, and one step failing doesn't
 * undo the ones that already succeeded (see spec: compound commands like
 * "mobilize, then raise spending, then sign a treaty" should get as far as
 * they validly can, not all-or-nothing).
 */
export function validateAndApplyPlan(state: WorldState, plan: StructuredPlan, turn: number): PlanResult {
  let current = state
  const stepResults: ValidationResult[] = []
  const executed: ExecutedAction[] = []
  for (const step of plan.steps) {
    const result = validateAndApply(current, step, turn)
    stepResults.push(result)
    const after = result.ok && result.state ? result.state : current
    executed.push(recordExecutedAction(current, after, step, result, turn))
    current = after
  }
  const message = stepResults.map((r) => r.message).join(' ')
  const ok = stepResults.some((r) => r.ok)
  return { ok, state: current, message, stepResults, executed }
}

/**
 * The sole gate through which a StructuredAction -- produced by either the
 * local AI parser or the deterministic fallback parser -- is allowed to touch
 * world state. Neither parser is trusted; every check below runs against the
 * live worldState regardless of where the action came from.
 */
export function validateAndApply(state: WorldState, action: StructuredAction, turn: number): ValidationResult {
  const actor = state.entities[action.actor]
  if (!actor) return { ok: false, message: `Unknown actor: ${action.actor}` }
  const result = dispatch(state, actor.id, action, turn)
  // How the public takes the decision (sim/politics.ts approval factors).
  const mood = result.ok && result.state ? decisionMood(state, actor.id, action) : 0
  if (mood !== 0 && result.state) return { ...result, state: produce(result.state, (d) => nudgeMood(d, actor.id, mood)) }
  return result
}

function dispatch(state: WorldState, actorId: string, action: StructuredAction, turn: number): ValidationResult {
  switch (action.action) {
    case 'declare_war':
      if (isAtWar(state, actorId, action.target ?? '')) return validateOffensive(state, actorId, action.target, action.percent, turn)
      return action.note === 'invade' ? validateInvasion(state, actorId, action.target, action.percent, turn) : validateDeclareWar(state, actorId, action.target, turn)
    case 'launch_offensive':
      return validateOffensive(state, actorId, action.target, action.percent, turn)
    case 'propose_peace':
      return validateProposePeace(state, actorId, action.target, turn)
    case 'mobilize':
      return validateMobilize(state, actorId, action.quantity)
    case 'demobilize':
      return validateDemobilize(state, actorId, action.quantity)
    case 'set_readiness':
      return validateSetReadiness(state, actorId, action.percent)
    case 'set_military_spending':
      return validateSetMilitarySpending(state, actorId, action.percent)
    case 'set_tax_rate':
      return validateSetTaxRate(state, actorId, action.percent)
    case 'research_tech':
      return validateResearchTech(state, actorId, action.quantity)
    case 'sign_treaty':
      return validateSignTreaty(state, actorId, action.target, action.treatyType, turn)
    case 'form_alliance':
      return validateFormAlliance(state, actorId, action.target, turn)
    case 'break_alliance':
      return validateBreakAlliance(state, actorId, action.target)
    case 'build_units':
      return validateBuildUnits(state, actorId, action.unit, action.quantity)
    case 'annex':
      return validateAnnex(state, actorId, action.target, turn)
    case 'cede_territory':
      return validateCedeTerritory(state, actorId, action.target, action.organization, turn)
    case 'grant_independence':
      return validateGrantIndependence(state, actorId, action.target, turn)
    case 'dissolve_organization':
      return validateDissolve(state, actorId, action.organization, turn)
    case 'call_election':
      return validateCallElection(state, actorId, turn)
    case 'sanction':
      return validateSanction(state, actorId, action.target)
    case 'lift_sanction':
      return validateLiftSanction(state, actorId, action.target)
    case 'recognize':
      return validateRecognize(state, actorId, action.target)
    case 'withdraw_recognition':
      return validateWithdrawRecognition(state, actorId, action.target)
    case 'improve_relations':
      return validateImproveRelations(state, actorId, action.target)
    case 'send_aid':
      return validateSendAid(state, actorId, action.target, action.quantity)
    case 'transfer_equipment':
      return validateTransferEquipment(state, actorId, action.target, action.unit, action.quantity)
    case 'request_assistance':
      return validateRequestAssistance(state, actorId, action.target, action.unit, action.quantity)
    case 'downgrade_relations':
      return validateDowngradeRelations(state, actorId, action.target, action.percent)
    case 'declare_emergency':
      return validateEmergency(state, actorId, 'emergency', action.quantity, turn)
    case 'martial_law':
      return validateEmergency(state, actorId, 'martial_law', action.quantity, turn)
    case 'revoke_emergency':
      return validateRevokeEmergency(state, actorId)
    case 'start_project':
      return validateStartProject(state, actorId, action.note, action.quantity, turn)
    case 'cancel_project':
      return validateCancelProject(state, actorId, action.note)
    case 'enact_policy':
      return validateEnactPolicy(state, actorId, action.note, turn)
    case 'repeal_policy':
      return validateRepealPolicy(state, actorId, action.note)
    case 'reshuffle_cabinet':
      return validateOncePerDay(
        state,
        actorId,
        action,
        turn,
        'A cabinet change',
        (draft) => {
          applyReshuffleCabinet(draft.entities[actorId], action.percent ?? 2)
          reshuffleSim(draft, actorId, action.percent ?? 2, turn)
        },
        (action.percent ?? 2) <= 1 ? 'A new minister has been appointed.' : 'The cabinet has been reshuffled.',
      )
    case 'reform_program':
      return validateReformProgram(state, actorId, action.quantity, action.note)
    case 'military_exercise':
      return validateMilitaryExercise(state, actorId, action, turn)
    case 'invest_abroad':
      return validateInvestAbroad(state, actorId, action.target, action.quantity)
    case 'provide_loan':
      return validateProvideLoan(state, actorId, action.target, action.quantity)
    case 'request_loan':
      return validateRequestLoan(state, actorId, action.quantity)
    case 'nationalize':
      return validateOncePerDay(state, actorId, action, turn, 'Nationalization', (draft) => applyNationalize(draft, draft.entities[actorId]), 'Strategic industries have been nationalized.')
    case 'privatize':
      return validateOncePerDay(state, actorId, action, turn, 'Privatization', (draft) => applyPrivatize(draft.entities[actorId]), 'State-owned industries have been put up for sale.')
    case 'end_turn':
      return { ok: true, state, message: 'Turn ended.' }
    case 'unsupported':
      return { ok: false, message: action.note ?? "I understood what you're asking, but this simulation doesn't model that yet." }
    default:
      return validateSimAction(state, actorId, action, turn) ?? validateTechAction(state, { ...action, actor: actorId }, turn) ?? validateDiplomacyAction(state, { ...action, actor: actorId }, turn) ?? validateIntelAction(state, { ...action, actor: actorId }, turn) ?? { ok: false, message: "I couldn't understand what you wanted to do." }
  }
}

function isAtWar(state: WorldState, a: string, b: string): boolean {
  return Object.values(state.wars).some(
    (w) => w.active && ((w.attackerIds.includes(a) && w.defenderIds.includes(b)) || (w.attackerIds.includes(b) && w.defenderIds.includes(a))),
  )
}

function validateDeclareWar(state: WorldState, actorId: string, targetId: string | null, turn: number): ValidationResult {
  if (!targetId) return { ok: false, message: 'Declare war on whom? I could not identify that country.' }
  if (!state.entities[targetId]) {
    const org = state.organizations[targetId]
    if (org) {
      const region = state.regions[org.controlsRegionIds[0]]
      return {
        ok: false,
        message: region
          ? `${org.name} is a non-state organization, not a country -- you can't declare war on it directly. Try "annex ${region.name}" to take the territory it controls by force instead.`
          : `${org.name} is a non-state organization, not a country -- you can't declare war on it directly.`,
      }
    }
    const region = state.regions[targetId]
    if (region) {
      const controllerOrg = state.organizations[region.controllerId]
      return {
        ok: false,
        message: controllerOrg
          ? `${region.name} is controlled by ${controllerOrg.name}, a non-state organization, not a country -- try "annex ${region.name}" instead of declaring war.`
          : `${region.name} is a region, not a country -- you can't declare war on a single region. Try annexing it, or declaring war on whichever country controls it.`,
      }
    }
    return { ok: false, message: 'Declare war on whom? I could not identify that country.' }
  }
  if (targetId === actorId) return { ok: false, message: 'You cannot declare war on yourself.' }
  if (state.entities[targetId].territoryRegionIds.length === 0) return { ok: false, message: `${state.entities[targetId].name} no longer controls any territory -- there is nothing left to attack.` }
  if (isAtWar(state, actorId, targetId)) return validateOffensive(state, actorId, targetId, null, turn)
  if (state.entities[actorId].military.personnelActive < 1000) {
    return { ok: false, message: 'Your military is too small to credibly declare war.' }
  }
  const next = produce(state, (draft) => {
    applyDeclareWar(draft, actorId, targetId, turn)
  })
  return { ok: true, state: next, message: `War declared on ${state.entities[targetId].name}.` }
}

function validateProposePeace(state: WorldState, actorId: string, targetId: string | null, turn: number): ValidationResult {
  const war = Object.values(state.wars).find(
    (w) => w.active && (w.attackerIds.includes(actorId) || w.defenderIds.includes(actorId)) &&
      (!targetId || w.attackerIds.includes(targetId) || w.defenderIds.includes(targetId)),
  )
  if (!war) return { ok: false, message: 'You are not currently at war with them.' }
  const opponent = war.attackerIds.includes(actorId) ? war.defenderIds[0] : war.attackerIds[0]
  const warScoreForActor = war.attackerIds.includes(actorId) ? war.warScore : -war.warScore
  const refusal = proposalRefused(state, actorId, opponent, 'peace', 'peace proposal', warScoreForActor)
  if (refusal) return refusal
  const next = produce(state, (draft) => {
    applyProposePeace(draft, actorId, opponent, turn)
  })
  return { ok: true, state: next, message: `${state.entities[opponent]?.name ?? opponent} accepted peace -- the war is over.` }
}

function validateMobilize(state: WorldState, actorId: string, quantity: number | null): ValidationResult {
  if (!quantity || quantity <= 0) return { ok: false, message: 'Mobilize how many troops?' }
  const actor = state.entities[actorId]
  const cap = actor.population.total * 0.08
  if (quantity > cap) return { ok: false, message: `Your population cannot sustain mobilizing ${quantity.toLocaleString()} troops.` }
  const next = produce(state, (draft) => {
    applyMobilize(draft.entities[actorId], quantity)
  })
  return { ok: true, state: next, message: `Mobilized ${quantity.toLocaleString()} additional troops.` }
}

function validateDemobilize(state: WorldState, actorId: string, quantity: number | null): ValidationResult {
  if (!quantity || quantity <= 0) return { ok: false, message: 'Demobilize how many troops?' }
  const next = produce(state, (draft) => {
    applyDemobilize(draft.entities[actorId], quantity)
  })
  return { ok: true, state: next, message: `Demobilized ${quantity.toLocaleString()} troops back to reserve.` }
}

function validateSetReadiness(state: WorldState, actorId: string, percent: number | null): ValidationResult {
  if (percent === null || Number.isNaN(percent)) return { ok: false, message: 'Set readiness to what level?' }
  const next = produce(state, (draft) => {
    applySetReadiness(draft.entities[actorId], percent)
  })
  return { ok: true, state: next, message: `Military readiness set to ${Math.round(percent)}%.` }
}

function validateSetMilitarySpending(state: WorldState, actorId: string, percent: number | null): ValidationResult {
  if (percent === null || Number.isNaN(percent)) return { ok: false, message: 'Set military spending to what percentage?' }
  if (percent < 0 || percent > 60) return { ok: false, message: 'Military spending must be between 0% and 60% of GDP.' }
  const next = produce(state, (draft) => {
    applySetMilitarySpending(draft.entities[actorId], percent)
  })
  return { ok: true, state: next, message: `Military spending set to ${percent}% of GDP.` }
}

function validateSetTaxRate(state: WorldState, actorId: string, percent: number | null): ValidationResult {
  if (percent === null || Number.isNaN(percent)) return { ok: false, message: 'Set the tax rate to what percentage?' }
  if (percent < 0 || percent > 80) return { ok: false, message: 'Tax rate must be between 0% and 80%.' }
  const next = produce(state, (draft) => {
    applySetTaxRate(draft.entities[actorId], percent)
  })
  return { ok: true, state: next, message: `Tax rate set to ${percent}%.` }
}

function validateResearchTech(state: WorldState, actorId: string, budgetUsd: number | null): ValidationResult {
  const budget = budgetUsd && budgetUsd > 0 ? budgetUsd : state.entities[actorId].economy.gdpUsd * 0.01
  let ok = false
  const next = produce(state, (draft) => {
    ok = applyResearchTech(draft.entities[actorId], budget)
  })
  if (!ok) return { ok: false, message: 'Insufficient treasury to fund a research program.' }
  return { ok: true, state: next, message: `Research funded -- military technology is advancing.` }
}

function validateSignTreaty(
  state: WorldState,
  actorId: string,
  targetId: string | null,
  treatyType: StructuredAction['treatyType'],
  turn: number,
): ValidationResult {
  if (!targetId || !state.entities[targetId]) return { ok: false, message: 'Sign a treaty with whom? I could not identify that country.' }
  if (targetId === actorId) return { ok: false, message: 'You cannot sign a treaty with yourself.' }
  if (treatyType !== 'peace_treaty' && isAtWar(state, actorId, targetId)) {
    return { ok: false, message: 'You are at war with them -- propose peace first.' }
  }
  const kind = treatyType ?? 'non_aggression'
  const existing = Object.values(state.treaties).some((t) => t.active && t.type === kind && t.memberIds.includes(actorId) && t.memberIds.includes(targetId))
  if (existing) return { ok: false, message: `You already have an active ${TREATY_LABELS[kind]} with ${state.entities[targetId].name}.` }
  if (kind !== 'peace_treaty') {
    const refusal = proposalRefused(state, actorId, targetId, kind, TREATY_LABELS[kind])
    if (refusal) return refusal
  }
  const next = produce(state, (draft) => {
    applySignTreaty(draft, actorId, targetId, treatyType ?? 'non_aggression', turn)
  })
  return { ok: true, state: next, message: `${TREATY_LABELS[kind][0].toUpperCase()}${TREATY_LABELS[kind].slice(1)} signed with ${state.entities[targetId].name}.` }
}

function validateFormAlliance(state: WorldState, actorId: string, targetId: string | null, turn: number): ValidationResult {
  if (!targetId || !state.entities[targetId]) return { ok: false, message: 'Form an alliance with whom? I could not identify that country.' }
  if (targetId === actorId) return { ok: false, message: 'You cannot ally with yourself.' }
  if (isAtWar(state, actorId, targetId)) return { ok: false, message: 'You are at war with them.' }
  const actor = state.entities[actorId]
  if (actor.allianceIds.some((tid) => state.treaties[tid]?.active && state.treaties[tid].memberIds.includes(targetId))) {
    return { ok: false, message: `You are already allied with ${state.entities[targetId].name}.` }
  }
  const refusal = proposalRefused(state, actorId, targetId, 'alliance', 'alliance proposal')
  if (refusal) return refusal
  const next = produce(state, (draft) => {
    applyFormAlliance(draft, actorId, targetId, turn)
  })
  return { ok: true, state: next, message: `Alliance formed with ${state.entities[targetId].name}.` }
}

function validateBreakAlliance(state: WorldState, actorId: string, targetId: string | null): ValidationResult {
  if (!targetId || !state.entities[targetId]) return { ok: false, message: 'Break the alliance with whom?' }
  const actor = state.entities[actorId]
  const allied = actor.allianceIds.some((tid) => state.treaties[tid]?.memberIds.includes(targetId))
  if (!allied) return { ok: false, message: 'You are not allied with them.' }
  const next = produce(state, (draft) => {
    applyBreakAlliance(draft, actorId, targetId)
  })
  return { ok: true, state: next, message: `Alliance with ${state.entities[targetId].name} broken.` }
}

function validateBuildUnits(state: WorldState, actorId: string, unit: StructuredAction['unit'], quantity: number | null): ValidationResult {
  if (!unit) return { ok: false, message: 'Build what -- troops, tanks, aircraft, ships, or artillery?' }
  if (!quantity || quantity <= 0) return { ok: false, message: 'Build how many?' }
  let built = false
  const next = produce(state, (draft) => {
    built = applyBuildUnits(draft.entities[actorId], unit, quantity)
  })
  if (!built) return { ok: false, message: `Insufficient treasury to build ${quantity.toLocaleString()} ${unit}.` }
  return { ok: true, state: next, message: `Built ${quantity.toLocaleString()} ${unit}.` }
}

function validateAnnex(state: WorldState, actorId: string, targetId: string | null, turn: number): ValidationResult {
  if (!targetId) return { ok: false, message: 'Annex what? I could not identify that region or country.' }
  const actor = state.entities[actorId]
  if (actor.military.personnelActive < 1000) return { ok: false, message: 'Your military is too small to annex territory.' }

  const region = state.regions[targetId]
  if (region) {
    if (region.controllerId === actorId) return { ok: false, message: 'You already control that region.' }
    const controllerEntity = state.entities[region.controllerId]
    // A region held by a non-state organization is still, legally, part of
    // that organization's host country -- taking it by force still requires
    // being at war with that host, same as annexing any other region (you
    // can't declare war on the organization itself; see validateDeclareWar).
    const controllerOrg = state.organizations[region.controllerId]
    const warTarget = controllerEntity?.id ?? controllerOrg?.hostEntityId
    const winningWar = warTarget ? isAtWar(state, actorId, warTarget) : false
    if (warTarget && !winningWar) {
      const controllerName = controllerEntity?.name ?? controllerOrg?.name ?? region.controllerId
      const hostName = controllerOrg ? (state.entities[controllerOrg.hostEntityId]?.name ?? controllerOrg.hostEntityId) : null
      return {
        ok: false,
        message: hostName
          ? `${controllerName} controls that region, as part of ${hostName} -- you must be at war with ${hostName} to annex it.`
          : `${controllerName} controls that region -- you must be at war with them to annex it.`,
      }
    }
    if (warTarget) return validateTakeRegion(state, actorId, warTarget, targetId, turn)
    const next = produce(state, (draft) => {
      applyAnnex(draft, actorId, targetId, turn)
    })
    return { ok: true, state: next, message: `${region.name} annexed.` }
  }

  const targetEntity = state.entities[targetId]
  if (targetEntity) {
    if (targetEntity.id === actorId) return { ok: false, message: 'You cannot annex yourself.' }
    const war = Object.values(state.wars).find(
      (w) => w.active && w.attackerIds.includes(actorId) && w.defenderIds.includes(targetEntity.id),
    )
    if (!war) return { ok: false, message: `You must be at war with ${targetEntity.name} -- and hold most of it -- to annex it outright.` }
    const share = attackerHeldShare(state, war)
    if (share < 0.6) {
      const n = war.contestedRegionIds.length
      const held = Math.round(share * n)
      return {
        ok: false,
        message: `Wars are won region by region: you hold ${held} of ${targetEntity.name}'s ${n} contested regions. Take at least ${Math.ceil(n * 0.6)} before annexing the whole country -- order an offensive ("attack ${targetEntity.name}") to push the front forward.`,
      }
    }
    const next = produce(state, (draft) => {
      applyAnnex(draft, actorId, targetEntity.id, turn)
    })
    return { ok: true, state: next, message: `${targetEntity.name} annexed.` }
  }

  return { ok: false, message: 'That is not a region, organization, or country I recognize.' }
}

function validateCedeTerritory(state: WorldState, actorId: string, targetId: string | null, toId: string | null, turn: number): ValidationResult {
  if (!targetId || !state.regions[targetId]) return { ok: false, message: 'Cede which region? I could not identify it.' }
  const recipientId = toId && state.entities[toId] ? toId : null
  if (!recipientId) return { ok: false, message: 'Cede that region to whom?' }
  const region = state.regions[targetId]
  if (region.controllerId !== actorId) return { ok: false, message: 'You do not control that region.' }
  let ok = false
  const next = produce(state, (draft) => {
    ok = applyCedeTerritory(draft, actorId, targetId, recipientId, turn)
  })
  if (!ok) return { ok: false, message: 'That territory transfer could not be completed.' }
  return { ok: true, state: next, message: `${region.name} ceded to ${state.entities[recipientId].name}.` }
}

function validateGrantIndependence(state: WorldState, actorId: string, targetId: string | null, turn: number): ValidationResult {
  if (!targetId || !state.regions[targetId]) return { ok: false, message: 'Grant independence to which region? I could not identify it.' }
  const region = state.regions[targetId]
  if (region.controllerId !== actorId) return { ok: false, message: 'You do not control that region.' }
  let newId: string | null = null
  const next = produce(state, (draft) => {
    newId = applyGrantIndependence(draft, actorId, targetId, turn)
  })
  if (!newId) return { ok: false, message: 'Independence could not be granted for that region.' }
  return { ok: true, state: next, message: `${region.name} is now independent as the Republic of ${region.name}.` }
}

function validateDissolve(state: WorldState, actorId: string, organizationId: string | null, turn: number): ValidationResult {
  if (!organizationId || !state.organizations[organizationId]) {
    return { ok: false, message: 'Dissolve which organization? I could not identify that group.' }
  }
  const org = state.organizations[organizationId]
  if (!org.active) return { ok: false, message: `${org.name} has already been dissolved.` }
  const controlsHostTerritory = org.hostEntityId === actorId
  const controlsOccupiedRegion =
    org.controlsRegionIds.some((rid) => state.regions[rid]?.controllerId === actorId) ||
    // e.g. Israel holding Gaza can dissolve Hamas, Gaza's governing movement.
    Object.values(state.regions).some((r) => r.countryId === org.hostEntityId && r.controllerId === actorId)
  if (!controlsHostTerritory && !controlsOccupiedRegion) {
    return { ok: false, message: `You have no forces in position to dissolve ${org.name}.` }
  }
  const next = produce(state, (draft) => {
    applyDissolveOrganization(draft, organizationId, turn)
  })
  return { ok: true, state: next, message: `${org.name} dissolved.` }
}

function validateCallElection(state: WorldState, actorId: string, turn: number): ValidationResult {
  let ok = false
  const next = produce(state, (draft) => {
    ok = applyCallElection(draft, draft.entities[actorId], turn)
  })
  if (!ok) return { ok: false, message: 'Elections can only be called in a democracy.' }
  return { ok: true, state: next, message: 'A snap election has been held.' }
}

function validateSanction(state: WorldState, actorId: string, targetId: string | null): ValidationResult {
  if (!targetId || !state.entities[targetId]) return { ok: false, message: 'Sanction whom?' }
  if (targetId === actorId) return { ok: false, message: 'You cannot sanction yourself.' }
  if (state.sanctions[`SANC-${actorId}-${targetId}`]) return { ok: false, message: `You are already sanctioning ${state.entities[targetId].name}.` }
  const next = produce(state, (draft) => {
    applySanction(draft, actorId, targetId)
  })
  return { ok: true, state: next, message: `Sanctions imposed on ${state.entities[targetId].name}.` }
}

function validateLiftSanction(state: WorldState, actorId: string, targetId: string | null): ValidationResult {
  if (!targetId || !state.entities[targetId]) return { ok: false, message: 'Lift sanctions on whom?' }
  const next = produce(state, (draft) => {
    applyLiftSanction(draft, actorId, targetId)
  })
  return { ok: true, state: next, message: `Sanctions lifted on ${state.entities[targetId].name}.` }
}

function validateRecognize(state: WorldState, actorId: string, targetId: string | null): ValidationResult {
  if (!targetId || !state.entities[targetId]) return { ok: false, message: 'Recognize whom?' }
  const next = produce(state, (draft) => {
    applyRecognize(draft, actorId, targetId)
  })
  return { ok: true, state: next, message: `${state.entities[targetId].name} formally recognized.` }
}

function validateWithdrawRecognition(state: WorldState, actorId: string, targetId: string | null): ValidationResult {
  if (!targetId || !state.entities[targetId]) return { ok: false, message: 'Withdraw recognition from whom?' }
  const next = produce(state, (draft) => {
    applyWithdrawRecognition(draft, actorId, targetId)
  })
  return { ok: true, state: next, message: `Recognition of ${state.entities[targetId].name} withdrawn.` }
}

function validateImproveRelations(state: WorldState, actorId: string, targetId: string | null): ValidationResult {
  if (!targetId || !state.entities[targetId]) return { ok: false, message: 'Improve relations with whom?' }
  if (targetId === actorId) return { ok: false, message: 'You cannot improve relations with yourself.' }
  if (isAtWar(state, actorId, targetId)) return { ok: false, message: 'You are at war with them -- propose peace first.' }
  const next = produce(state, (draft) => {
    applyImproveRelations(draft, actorId, targetId)
  })
  return { ok: true, state: next, message: `Diplomatic relations with ${state.entities[targetId].name} have improved.` }
}

function validateSendAid(state: WorldState, actorId: string, targetId: string | null, amount: number | null): ValidationResult {
  if (!targetId || !state.entities[targetId]) return { ok: false, message: 'Send aid to whom?' }
  const amountUsd = amount && amount > 0 ? amount : state.entities[actorId].economy.gdpUsd * 0.001
  let ok = false
  const next = produce(state, (draft) => {
    ok = applySendAid(draft.entities[actorId], draft.entities[targetId], amountUsd)
  })
  if (!ok) return { ok: false, message: 'Insufficient treasury to send that aid.' }
  return { ok: true, state: next, message: `Aid sent to ${state.entities[targetId].name}.` }
}

// --- Proposals other governments can refuse --------------------------------

const TREATY_LABELS: Record<NonNullable<StructuredAction['treatyType']>, string> = {
  defense_pact: 'defence pact',
  trade_agreement: 'trade agreement',
  non_aggression: 'non-aggression pact',
  peace_treaty: 'peace treaty',
}

const pct = (n: number) => `${Math.round(n * 100)}%`

function refusalMessage(state: WorldState, targetId: string, label: string, o: ProposalOutcome): string {
  const why = o.reasons.length ? ` (${o.reasons.join(', ')})` : ''
  return `${state.entities[targetId]?.name ?? targetId} rejected your ${label} -- estimated chance of acceptance was ${pct(o.chance)}${why}. Improving relations first makes acceptance more likely.`
}

/** Only the player's proposals are put to the other government: AI countries
 *  already pick partners by their own preferences (igpt/brain.ts). Returns a
 *  failed result when refused, else null. */
function proposalRefused(state: WorldState, actorId: string, targetId: string, kind: ProposalKind | 'defense_pact' | 'trade_agreement' | 'non_aggression', label: string, warScoreForActor = 0): ValidationResult | null {
  if (actorId !== state.playerEntityId || targetId === state.playerEntityId) return null
  const outcome = evaluateProposal(state, actorId, targetId, kind as ProposalKind, warScoreForActor)
  if (outcome.accepted) return null
  return { ok: false, message: refusalMessage(state, targetId, label, outcome) }
}

// --- National actions (action library) ------------------------------------

/** One-shot domestic decisions that make no sense twice on the same day. */
function validateOncePerDay(
  state: WorldState,
  actorId: string,
  action: StructuredAction,
  turn: number,
  label: string,
  apply: (draft: WorldState) => void,
  message: string,
): ValidationResult {
  const already = (state.actionHistory ?? []).some((h) => h.turn === turn && h.ok && h.actorId === actorId && h.actions.includes(action.action))
  if (already) return { ok: false, message: `${label} was already ordered today -- wait for the next turn.` }
  const next = produce(state, apply)
  return { ok: true, state: next, message }
}

const EQUIPMENT: EquipmentUnit[] = ['tanks', 'aircraft', 'ships', 'artillery']

function validateTransferEquipment(state: WorldState, actorId: string, targetId: string | null, unit: StructuredAction['unit'], quantity: number | null): ValidationResult {
  if (!targetId || !state.entities[targetId]) return { ok: false, message: 'Send military equipment to whom?' }
  if (targetId === actorId) return { ok: false, message: 'You cannot send equipment to yourself.' }
  if (!unit || !EQUIPMENT.includes(unit as EquipmentUnit)) return { ok: false, message: 'Send which equipment -- tanks, aircraft, ships, or artillery?' }
  if (!quantity || quantity <= 0) return { ok: false, message: `Send how many ${unit}?` }
  if (isAtWar(state, actorId, targetId)) return { ok: false, message: 'You are at war with them.' }
  const available = state.entities[actorId].military.equipment[unit as EquipmentUnit]
  if (available < quantity) return { ok: false, message: `You only have ${available.toLocaleString()} ${unit} -- you cannot send ${quantity.toLocaleString()}.` }
  let moved = 0
  const next = produce(state, (draft) => {
    moved = applyTransferEquipment(draft, actorId, targetId, unit as EquipmentUnit, quantity)
  })
  return { ok: true, state: next, message: `Military aid delivered: ${moved.toLocaleString()} ${unit} transferred to ${state.entities[targetId].name}.` }
}

function validateRequestAssistance(state: WorldState, actorId: string, targetId: string | null, unit: StructuredAction['unit'], quantity: number | null): ValidationResult {
  if (!targetId || !state.entities[targetId]) return { ok: false, message: 'Request military assistance from whom?' }
  if (targetId === actorId) return { ok: false, message: 'You cannot request assistance from yourself.' }
  if (isAtWar(state, actorId, targetId)) return { ok: false, message: 'You are at war with them.' }
  const target = state.entities[targetId]
  const u = (unit && EQUIPMENT.includes(unit as EquipmentUnit) ? unit : 'artillery') as EquipmentUnit
  // A donor gives at most a tenth of its own stock.
  const wanted = Math.min(quantity && quantity > 0 ? quantity : Math.round(target.military.equipment[u] * 0.05), Math.floor(target.military.equipment[u] * 0.1))
  if (wanted <= 0) return { ok: false, message: `${target.name} has no ${u} to spare.` }
  const outcome = evaluateProposal(state, actorId, targetId, 'assistance')
  if (!outcome.accepted) return { ok: false, message: refusalMessage(state, targetId, 'request for military assistance', outcome) }
  let moved = 0
  const next = produce(state, (draft) => {
    moved = applyTransferEquipment(draft, targetId, actorId, u, wanted)
  })
  return { ok: true, state: next, message: `${target.name} agreed to help: ${moved.toLocaleString()} ${u} are on their way to you.` }
}

function validateDowngradeRelations(state: WorldState, actorId: string, targetId: string | null, severity: number | null): ValidationResult {
  if (!targetId || !state.entities[targetId]) return { ok: false, message: 'Downgrade relations with whom?' }
  if (targetId === actorId) return { ok: false, message: 'You cannot do that to yourself.' }
  const sev = severity ?? 15
  const next = produce(state, (draft) => applyDowngradeRelations(draft, actorId, targetId, sev))
  return {
    ok: true,
    state: next,
    message: sev >= 25 ? `${state.entities[targetId].name}'s diplomats have been expelled.` : `Your ambassador to ${state.entities[targetId].name} has been recalled.`,
  }
}

function validateReformProgram(state: WorldState, actorId: string, budgetUsd: number | null, focus: string | null): ValidationResult {
  const actor = state.entities[actorId]
  const budget = budgetUsd && budgetUsd > 0 ? budgetUsd : actor.economy.gdpUsd * 0.005
  if (budget > actor.economy.gdpUsd * 0.1) return { ok: false, message: 'A program that large (over 10% of GDP) is beyond what your government can run at once.' }
  let ok = false
  const next = produce(state, (draft) => {
    ok = applyReformProgram(draft.entities[actorId], budget)
  })
  if (!ok) return { ok: false, message: `Your treasury cannot fund a $${(budget / 1e9).toFixed(1)}B program.` }
  return { ok: true, state: next, message: `${focus ? focus.charAt(0).toUpperCase() + focus.slice(1) : 'Reform program'} launched with $${(budget / 1e9).toFixed(1)}B: growth should pick up over the coming years.` }
}

function validateMilitaryExercise(state: WorldState, actorId: string, action: StructuredAction, turn: number): ValidationResult {
  const already = (state.actionHistory ?? []).some((h) => h.turn === turn && h.ok && h.actorId === actorId && h.actions.includes('military_exercise'))
  if (already) return { ok: false, message: 'An exercise is already under way today.' }
  let ok = false
  const next = produce(state, (draft) => {
    ok = applyMilitaryExercise(draft, draft.entities[actorId])
  })
  if (!ok) return { ok: false, message: 'Your treasury cannot fund a national exercise.' }
  return { ok: true, state: next, message: `National military exercise${action.note ? ` "${action.note}"` : ''} completed: morale and readiness are up; rivals are watching.` }
}

function validateInvestAbroad(state: WorldState, actorId: string, targetId: string | null, amountUsd: number | null): ValidationResult {
  if (!targetId || !state.entities[targetId]) return { ok: false, message: 'Invest in which country?' }
  if (targetId === actorId) return { ok: false, message: 'Investing at home is a reform program, not foreign investment.' }
  if (!amountUsd || amountUsd <= 0) return { ok: false, message: 'Invest how much?' }
  if (isAtWar(state, actorId, targetId)) return { ok: false, message: 'You are at war with them.' }
  if (state.sanctions[`SANC-${actorId}-${targetId}`]) return { ok: false, message: `You are sanctioning ${state.entities[targetId].name} -- lift the sanctions before investing there.` }
  let ok = false
  const next = produce(state, (draft) => {
    ok = applyInvestAbroad(draft, actorId, targetId, amountUsd)
  })
  if (!ok) return { ok: false, message: `Your treasury cannot cover a $${(amountUsd / 1e9).toFixed(1)}B investment.` }
  return { ok: true, state: next, message: `$${(amountUsd / 1e9).toFixed(1)}B invested in ${state.entities[targetId].name}: their economy gets a boost and relations improve.` }
}

function validateProvideLoan(state: WorldState, actorId: string, targetId: string | null, amountUsd: number | null): ValidationResult {
  if (!targetId || !state.entities[targetId]) return { ok: false, message: 'Lend to which country?' }
  if (targetId === actorId) return { ok: false, message: 'You cannot lend to yourself.' }
  if (!amountUsd || amountUsd <= 0) return { ok: false, message: 'Lend how much?' }
  if (isAtWar(state, actorId, targetId)) return { ok: false, message: 'You are at war with them.' }
  if (state.entities[actorId].economy.treasuryUsd < amountUsd) return { ok: false, message: `Your treasury cannot cover a $${(amountUsd / 1e9).toFixed(1)}B loan.` }
  const outcome = evaluateProposal(state, actorId, targetId, 'loan_offer')
  if (!outcome.accepted) return { ok: false, message: refusalMessage(state, targetId, 'loan offer', outcome) }
  const next = produce(state, (draft) => {
    applyProvideLoan(draft, actorId, targetId, amountUsd)
  })
  return { ok: true, state: next, message: `${state.entities[targetId].name} accepted a $${(amountUsd / 1e9).toFixed(1)}B loan. (Repayment is not simulated yet: the money is gone, the goodwill is real.)` }
}

function validateRequestLoan(state: WorldState, actorId: string, amountUsd: number | null): ValidationResult {
  const actor = state.entities[actorId]
  if (!amountUsd || amountUsd <= 0) return { ok: false, message: 'Borrow how much?' }
  if (amountUsd > actor.economy.gdpUsd * 0.15) return { ok: false, message: 'Lenders will not consider a loan above 15% of your GDP.' }
  const outcome = evaluateLoanRequest(state, actor, amountUsd)
  if (!outcome.accepted) {
    return { ok: false, message: `International lenders turned down the loan -- estimated chance was ${pct(outcome.chance)} (${outcome.reasons.join(', ')}).` }
  }
  const next = produce(state, (draft) => applyRequestLoan(draft.entities[actorId], amountUsd))
  return { ok: true, state: next, message: `Loan approved: $${(amountUsd / 1e9).toFixed(1)}B added to your treasury -- and to your national debt.` }
}

// --- Emergency rule and national policies ------------------------------------

function validateEmergency(state: WorldState, actorId: string, kind: 'emergency' | 'martial_law', durationDays: number | null, turn: number): ValidationResult {
  const actor = state.entities[actorId]
  const current = actor.emergency
  if (current && (current.kind === kind || current.kind === 'martial_law')) {
    const label = current.kind === 'martial_law' ? 'Martial law' : 'A state of emergency'
    return { ok: false, message: `${label} is already in force (since ${formatGameDate(current.sinceTurn)}${current.untilTurn !== null ? `, until ${formatGameDate(current.untilTurn)}` : ''}). Revoke it first or wait for it to expire.` }
  }
  const untilTurn = durationDays && durationDays > 0 ? turn + daysToTicks(durationDays) : null
  const next = produce(state, (draft) => {
    if (kind === 'emergency') applyDeclareEmergency(draft, draft.entities[actorId], untilTurn)
    else applyMartialLaw(draft, draft.entities[actorId], untilTurn)
  })
  const until = untilTurn !== null ? ` until ${formatGameDate(untilTurn)}` : ' until revoked'
  return {
    ok: true,
    state: next,
    message: kind === 'emergency' ? `A state of national emergency has been declared${until}.` : `Martial law is in force${until}: the army is on the streets.`,
  }
}

function validateRevokeEmergency(state: WorldState, actorId: string): ValidationResult {
  const current = state.entities[actorId].emergency
  if (!current) return { ok: false, message: 'There is no state of emergency or martial law to revoke.' }
  const next = produce(state, (draft) => applyRevokeEmergency(draft, draft.entities[actorId]))
  return { ok: true, state: next, message: current.kind === 'martial_law' ? 'Martial law has been lifted.' : 'The state of emergency has been lifted.' }
}

function policyFrom(note: string | null): PolicyId | null {
  const parsed = PolicyId.safeParse(note)
  return parsed.success ? parsed.data : null
}

function validateEnactPolicy(state: WorldState, actorId: string, note: string | null, turn: number): ValidationResult {
  const id = policyFrom(note)
  if (!id) return { ok: false, message: 'Which policy? I could not identify it.' }
  const actor = state.entities[actorId]
  const def = POLICIES[id]
  if (actor.policies?.some((p) => p.id === id)) return { ok: false, message: `${def.name} is already in place.` }
  const next = produce(state, (draft) => applyEnactPolicy(draft.entities[actorId], id, turn))
  const cost = (Math.abs(def.costPctOfGdp) / 100) * actor.economy.gdpUsd
  return {
    ok: true,
    state: next,
    message: def.costPctOfGdp >= 0
      ? `${def.name} enacted: about $${(cost / 1e9).toFixed(1)}B a year (${def.costPctOfGdp}% of GDP) is now part of the budget.`
      : `${def.name} enacted: public spending falls by about $${(cost / 1e9).toFixed(1)}B a year (${-def.costPctOfGdp}% of GDP).`,
  }
}

function validateRepealPolicy(state: WorldState, actorId: string, note: string | null): ValidationResult {
  const id = policyFrom(note)
  if (!id) return { ok: false, message: 'Repeal which policy? I could not identify it.' }
  const def = POLICIES[id]
  if (!state.entities[actorId].policies?.some((p) => p.id === id)) return { ok: false, message: `${def.name} is not in place, so there is nothing to repeal.` }
  const next = produce(state, (draft) => applyRepealPolicy(draft.entities[actorId], id))
  return { ok: true, state: next, message: `${def.name} repealed: its ${Math.abs(def.costPctOfGdp)}% of GDP ${def.costPctOfGdp >= 0 ? 'cost leaves' : 'saving leaves'} the budget.` }
}

// --- Construction projects --------------------------------------------------

function validateStartProject(state: WorldState, actorId: string, note: string | null, quantity: number | null, turn: number): ValidationResult {
  const parsed = ProjectType.safeParse(note)
  if (!parsed.success) return { ok: false, message: 'Build what? I could not identify the project.' }
  const def = PROJECTS[parsed.data]
  const qty = Math.round(quantity ?? 1)
  const actor = state.entities[actorId]
  const problem = projectProblem(actor, def, qty)
  if (problem) return { ok: false, message: problem }
  if (def.requiresTech && state.sim && !state.sim.nations[actorId]?.tech.done.includes(def.requiresTech)) {
    const tech = (TECH_BY_ID[def.requiresTech]?.name ?? def.requiresTech).toLowerCase()
    return { ok: false, message: `${actor.name} cannot build ${def.plural} yet: it needs ${tech} technology first (Research tab, or "research ${tech}").` }
  }
  let completeTurn = 0
  const next = produce(state, (draft) => {
    completeTurn = applyStartProject(draft.entities[actorId], parsed.data, qty, turn).completeTurn
  })
  const fx = completionEffects(def, qty)
  const gains = [
    fx.gdpUsd > 0 && `about $${(fx.gdpUsd / 1e9).toFixed(1)}B a year of extra economic output`,
    fx.jobs > 0 && `${fx.jobs.toLocaleString()} permanent jobs`,
    fx.ships > 0 && `${fx.ships} more ${fx.ships === 1 ? 'ship' : 'ships'} in the navy`,
    fx.readiness > 0 && 'higher military readiness',
    fx.unrest < 0 && 'less public unrest',
    def.adds,
  ].filter(Boolean)
  return {
    ok: true,
    state: next,
    message: `Construction ordered: ${projectLabel(def, qty)} for $${((def.costUsd * qty) / 1e9).toFixed(1)}B, paid from the treasury. Expected completion: ${formatGameDate(completeTurn)} (${def.buildMonths} months).${gains.length ? ` When finished: ${gains.join(', ')}.` : ''}`,
  }
}

function validateCancelProject(state: WorldState, actorId: string, projectId: string | null): ValidationResult {
  const actor = state.entities[actorId]
  const open = (actor.projects ?? []).filter((p) => p.status === 'in_progress')
  const target = projectId ? open.find((p) => p.id === projectId || p.type === projectId) : open.at(-1)
  if (!target) return { ok: false, message: 'There is no construction project in progress to cancel.' }
  const next = produce(state, (draft) => {
    applyCancelProject(draft.entities[actorId], target.id)
  })
  return { ok: true, state: next, message: `Cancelled: ${projectLabel(PROJECTS[target.type], target.quantity)}. Half of the $${(target.costUsd / 1e9).toFixed(1)}B ($${(target.costUsd / 2e9).toFixed(1)}B) was recovered; the rest was already spent.` }
}

// --- Staged warfare -------------------------------------------------------------

function warBetween(state: WorldState, a: string, b: string) {
  return Object.values(state.wars).find((w) => w.active && ((w.attackerIds.includes(a) && w.defenderIds.includes(b)) || (w.attackerIds.includes(b) && w.defenderIds.includes(a))))
}

/** "Attack X" while already at war: commit a share of the armed forces to an
 *  offensive for 60 days. It strengthens your side and shortens the phases,
 *  but the front still moves one region per phase. */
function validateOffensive(state: WorldState, actorId: string, targetId: string | null, percent: number | null, turn: number): ValidationResult {
  if (!targetId || !state.entities[targetId]) return { ok: false, message: 'Launch an offensive against whom?' }
  const war = warBetween(state, actorId, targetId)
  if (!war) return { ok: false, message: `You are not at war with ${state.entities[targetId].name} -- declare war first.` }
  const pct = Math.round(percent ?? 50)
  if (pct < 10 || pct > 100) return { ok: false, message: 'Commit between 10% and 100% of your forces to an offensive.' }
  const actor = state.entities[actorId]
  const mySide = war.attackerIds.includes(actorId) ? war.attackerIds : war.defenderIds
  const objectives = war.contestedRegionIds.filter((id) => !mySide.includes(state.regions[id]?.controllerId ?? ''))
  if (objectives.length === 0) return { ok: false, message: `There is no contested ground left to take from ${state.entities[targetId].name}.` }
  const firstObjectives = objectives.slice(0, 3)
  const continuing = !!war.offensive && war.offensive.byId === actorId && war.offensive.untilTurn >= turn
  let taken: string[] = []
  let balance = 0
  let nextDue = turn
  const next = produce(state, (draft) => {
    const w = draft.wars[war.id]
    applyLaunchOffensive(draft, w, actorId, pct, firstObjectives, turn)
    balance = sideBalance(draft, w, actorId, turn)
    const phase = phaseTicks(w, balance, turn)
    const due = w.lastCaptureTurn === undefined || turn - w.lastCaptureTurn >= phase
    // The push goes in at once when a phase is due and the side has the
    // upper hand; an overwhelming advantage takes two regions in one push.
    if (due && balance > 0) taken = pushFront(draft, w, actorId, balance >= 0.5 ? 2 : 1, turn)
    nextDue = (w.lastCaptureTurn ?? turn) + phase
  })
  const troops = Math.round((actor.military.personnelActive * pct) / 100)
  const held = war.contestedRegionIds.length - objectives.length + taken.length
  const push = taken.length
    ? `The first push took ${taken.join(' and ')}.`
    : balance > 0
      ? `The front holds for now; the next phase can begin on ${formatGameDate(nextDue)}.`
      : `${state.entities[targetId].name}'s defences are holding: your side lacks the strength to break through yet.`
  return {
    ok: true,
    state: next,
    message: `${continuing ? `The offensive against ${state.entities[targetId].name} presses on with ${pct}% of the armed forces (about ${troops.toLocaleString()} troops), extended for 60 days.` : `Offensive launched against ${state.entities[targetId].name}: ${pct}% of the armed forces (about ${troops.toLocaleString()} troops) committed for 60 days.`} ${push} You hold ${held} of ${war.contestedRegionIds.length} contested regions; the front keeps moving in phases (at most one region every ${phaseTicks(next.wars[war.id], balance, turn) * 3} days) while the offensive lasts.`,
  }
}

/** "Invade X" / "advance into X": declare war and go straight on the offensive. */
function validateInvasion(state: WorldState, actorId: string, targetId: string | null, percent: number | null, turn: number): ValidationResult {
  const declared = validateDeclareWar(state, actorId, targetId, turn)
  if (!declared.ok || !declared.state) return declared
  const offensive = validateOffensive(declared.state, actorId, targetId, percent, turn)
  if (!offensive.ok || !offensive.state) return declared
  return { ok: true, state: offensive.state, message: `${declared.message} ${offensive.message}` }
}

/** "Annex <region>" during a war: taken in this phase if one is due and your
 *  side has the upper hand; otherwise it becomes the next objective. */
function validateTakeRegion(state: WorldState, actorId: string, enemyId: string, regionId: string, turn: number): ValidationResult {
  const war = warBetween(state, actorId, enemyId)
  const region = state.regions[regionId]
  if (!war || !region) return { ok: false, message: 'You must be at war to take that region.' }
  const mine = war.attackerIds.includes(actorId)
  const myScore = mine ? war.warScore : -war.warScore
  if (myScore < -20) return { ok: false, message: `Your forces are being pushed back -- ${region.name} cannot be taken now. Strengthen the army or launch an offensive first.` }
  const offensiveOn = !!war.offensive && war.offensive.untilTurn >= turn && war.offensive.byId === actorId
  const phase = phaseTicks(war, sideBalance(state, war, actorId, turn), turn)
  const dueTurn = war.lastCaptureTurn === undefined ? turn : war.lastCaptureTurn + phase
  if (dueTurn <= turn && myScore >= 0) {
    const next = produce(state, (draft) => {
      const w = draft.wars[war.id]
      if (!w.contestedRegionIds.includes(regionId)) w.contestedRegionIds.push(regionId)
      applyAnnex(draft, actorId, regionId, turn)
      w.lastCaptureTurn = turn
    })
    return { ok: true, state: next, message: `${region.name} has been taken in this phase of the war. The next region can fall from ${formatGameDate(turn + phase)}.` }
  }
  const next = produce(state, (draft) => {
    const w = draft.wars[war.id]
    if (!w.contestedRegionIds.includes(regionId)) w.contestedRegionIds.push(regionId)
    if (offensiveOn && w.offensive) w.offensive.objectiveRegionIds = [regionId, ...w.offensive.objectiveRegionIds.filter((id) => id !== regionId)]
    else applyLaunchOffensive(draft, w, actorId, 30, [regionId], turn)
  })
  return {
    ok: true,
    state: next,
    message: `${region.name} is now the objective of ${offensiveOn ? 'the offensive' : 'a new offensive (30% of the armed forces)'}. Wars move a region at a time: it can fall from ${formatGameDate(Math.max(dueTurn, turn + 1))} if your forces keep the upper hand.`,
  }
}
