import type { UnitType, WorldEntity, WorldState } from '@/domain/schemas'
import { adjustOpinion, getOrCreateRelation } from './diplomacy'

/** National actions from the player's action library (/starter) that the
 *  older modules didn't cover: domestic emergency powers, cabinet changes,
 *  reform programs, exercises, equipment transfers, foreign investment and
 *  loans, and (de)nationalization. Every effect is a direct, one-time change
 *  to the world state; ongoing dynamics (growth reverting to potential,
 *  unrest drift, relations drift) then carry it forward. */

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v))
}

const isDemocracy = (e: WorldEntity) => e.government.type === 'democracy'

/** The governing party's approval moves by `delta` (no-op without parties). */
function shiftRulingApproval(entity: WorldEntity, delta: number): void {
  const ruling = entity.parties.find((p) => p.ruling)
  if (ruling) ruling.approval = clamp(ruling.approval + delta, 0, 100)
}

/** Democracies that already have relations with `entity` think less of it. */
function democraciesDisapprove(state: WorldState, entity: WorldEntity, delta: number): void {
  for (const rel of entity.relations) {
    const other = state.entities[rel.otherEntityId]
    if (other && isDemocracy(other)) adjustOpinion(state, entity.id, other.id, delta)
  }
}

/** A state of emergency: the government gains latitude to act, the public
 *  rallies a little, but civil liberties suffer. */
export function applyDeclareEmergency(state: WorldState, entity: WorldEntity, untilTurn: number | null = null): void {
  entity.emergency = { kind: 'emergency', sinceTurn: state.turn, untilTurn }
  entity.economy.treasuryUsd -= entity.economy.gdpUsd * 0.001
  entity.government.stability = clamp(entity.government.stability + 4, 0, 100)
  entity.population.unrest = clamp(entity.population.unrest - 6, 0, 100)
  shiftRulingApproval(entity, isDemocracy(entity) ? -3 : -1)
  entity.military.mobilizationLevel = clamp(entity.military.mobilizationLevel + 5, 0, 100)
  if (isDemocracy(entity)) democraciesDisapprove(state, entity, -2)
}

/** Martial law: unrest is suppressed hard and the army takes to the streets,
 *  at a real political and diplomatic cost. */
export function applyMartialLaw(state: WorldState, entity: WorldEntity, untilTurn: number | null = null): void {
  entity.emergency = { kind: 'martial_law', sinceTurn: state.turn, untilTurn }
  entity.government.stability = clamp(entity.government.stability + 6, 0, 100)
  entity.population.unrest = clamp(entity.population.unrest - 15, 0, 100)
  entity.military.mobilizationLevel = clamp(entity.military.mobilizationLevel + 10, 0, 100)
  shiftRulingApproval(entity, isDemocracy(entity) ? -8 : -3)
  democraciesDisapprove(state, entity, isDemocracy(entity) ? -8 : -4)
}

/** A cabinet reshuffle (scale 1 = one minister, 3 = the whole cabinet). */
export function applyReshuffleCabinet(entity: WorldEntity, scale: number): void {
  const s = clamp(scale, 1, 3)
  entity.government.stability = clamp(entity.government.stability + s, 0, 100)
  shiftRulingApproval(entity, s)
}

/** A funded reform / development program: costs treasury now, lifts growth
 *  (which then fades back toward potential over a few years), and briefly
 *  unsettles the public. Returns false if the treasury can't cover it. */
export function applyReformProgram(entity: WorldEntity, budgetUsd: number): boolean {
  if (budgetUsd <= 0 || entity.economy.treasuryUsd < budgetUsd) return false
  entity.economy.treasuryUsd -= budgetUsd
  const shareOfGdp = (budgetUsd / entity.economy.gdpUsd) * 100
  entity.economy.growthRatePct += clamp(shareOfGdp * 0.6, 0.05, 1.5)
  entity.government.stability = clamp(entity.government.stability - 1.5, 0, 100)
  entity.population.unrest = clamp(entity.population.unrest + 1.5, 0, 100)
  return true
}

/** A national military exercise: morale and readiness up, rivals uneasy. */
export function applyMilitaryExercise(state: WorldState, entity: WorldEntity): boolean {
  const cost = entity.economy.gdpUsd * 0.0005
  if (entity.economy.treasuryUsd < cost) return false
  entity.economy.treasuryUsd -= cost
  entity.military.morale = clamp(entity.military.morale + 4, 0, 100)
  entity.military.mobilizationLevel = clamp(entity.military.mobilizationLevel + 3, 0, 100)
  for (const rel of entity.relations) {
    if (rel.status === 'hostile' || rel.status === 'war') adjustOpinion(state, entity.id, rel.otherEntityId, -3)
  }
  return true
}

/** Recall an ambassador (smaller) or expel diplomats (larger). */
export function applyDowngradeRelations(state: WorldState, actorId: string, targetId: string, severity: number): void {
  adjustOpinion(state, actorId, targetId, -clamp(severity, 5, 40))
  const life = state.sim?.life
  if (life?.posts[actorId]?.includes(targetId)) life.recalled[`${actorId}|${targetId}`] = state.turn + 60
}

export type EquipmentUnit = Exclude<UnitType, 'troops'>

/** Hands equipment from one military to another (military aid, or an ally
 *  answering a request for assistance). Returns how many actually moved. */
export function applyTransferEquipment(state: WorldState, fromId: string, toId: string, unit: EquipmentUnit, quantity: number): number {
  const from = state.entities[fromId]
  const to = state.entities[toId]
  if (!from || !to) return 0
  const moved = Math.min(Math.floor(quantity), from.military.equipment[unit])
  if (moved <= 0) return 0
  from.military.equipment[unit] -= moved
  to.military.equipment[unit] += moved
  // The recipient is grateful; the donor's view barely moves.
  const rel = getOrCreateRelation(to, fromId)
  rel.opinion = clamp(rel.opinion + 8, -100, 100)
  return moved
}

/** Investing in another economy: the money leaves your treasury and lifts
 *  the recipient's growth (fading over a few years); both sides warm up. */
export function applyInvestAbroad(state: WorldState, actorId: string, targetId: string, amountUsd: number): boolean {
  const actor = state.entities[actorId]
  const target = state.entities[targetId]
  if (!actor || !target || amountUsd <= 0 || actor.economy.treasuryUsd < amountUsd) return false
  actor.economy.treasuryUsd -= amountUsd
  const shareOfGdp = (amountUsd / Math.max(1, target.economy.gdpUsd)) * 100
  target.economy.growthRatePct += clamp(shareOfGdp * 0.5, 0.02, 2)
  adjustOpinion(state, actorId, targetId, clamp(shareOfGdp * 4, 2, 15))
  return true
}

/** Lending to another government: cash moves to them and is added to their
 *  national debt. Repayment schedules aren't simulated, so to the lender this
 *  is money out now in exchange for goodwill. */
export function applyProvideLoan(state: WorldState, actorId: string, targetId: string, amountUsd: number): boolean {
  const actor = state.entities[actorId]
  const target = state.entities[targetId]
  if (!actor || !target || amountUsd <= 0 || actor.economy.treasuryUsd < amountUsd) return false
  actor.economy.treasuryUsd -= amountUsd
  addDebt(target, amountUsd)
  target.economy.treasuryUsd += amountUsd
  adjustOpinion(state, actorId, targetId, 8)
  return true
}

/** Borrowing from international lenders: cash in, debt up by the same amount. */
export function applyRequestLoan(entity: WorldEntity, amountUsd: number): void {
  entity.economy.treasuryUsd += amountUsd
  addDebt(entity, amountUsd)
}

function addDebt(entity: WorldEntity, amountUsd: number): void {
  const e = entity.economy
  if (e.gdpUsd <= 0) return
  const debtUsd = (e.debtToGdpPct / 100) * e.gdpUsd + amountUsd
  e.debtToGdpPct = clamp((debtUsd / e.gdpUsd) * 100, 0, 300)
}

/** Nationalizing strategic industries: the state captures their revenue,
 *  efficiency (growth) suffers, jobs are protected for now. */
export function applyNationalize(state: WorldState, entity: WorldEntity): void {
  entity.economy.treasuryUsd += entity.economy.gdpUsd * 0.003
  entity.economy.growthRatePct -= 0.6
  entity.economy.unemploymentRatePct = clamp(entity.economy.unemploymentRatePct - 0.5, 0, 100)
  const leftLeaning = entity.government.type === 'communist_state' || entity.government.type === 'authoritarian'
  entity.government.stability = clamp(entity.government.stability + (leftLeaning ? 1 : -2), 0, 100)
  democraciesDisapprove(state, entity, -3)
}

/** Privatizing state-owned industries: a one-time sale windfall and better
 *  efficiency, at the price of layoffs and protest. */
export function applyPrivatize(entity: WorldEntity): void {
  entity.economy.treasuryUsd += entity.economy.gdpUsd * 0.01
  entity.economy.growthRatePct += 0.4
  entity.economy.unemploymentRatePct = clamp(entity.economy.unemploymentRatePct + 0.6, 0, 100)
  entity.population.unrest = clamp(entity.population.unrest + 3, 0, 100)
  if (entity.government.type === 'communist_state') entity.government.stability = clamp(entity.government.stability - 4, 0, 100)
}

// --- Acceptance: other governments decide for themselves -------------------

export type ProposalKind = 'alliance' | 'defense_pact' | 'trade_agreement' | 'non_aggression' | 'peace' | 'assistance' | 'loan_offer'

const BASE_CHANCE: Record<ProposalKind, number> = {
  alliance: 0.25,
  defense_pact: 0.3,
  trade_agreement: 0.6,
  non_aggression: 0.6,
  peace: 0.45,
  assistance: 0.25,
  loan_offer: 0.75,
}

export interface ProposalOutcome {
  accepted: boolean
  chance: number
  reasons: string[]
}

/** Stable pseudo-random draw in [0,1) for one proposal: the same proposal on
 *  the same day always gets the same answer, so re-sending it doesn't reroll. */
function proposalRoll(turn: number, actorId: string, targetId: string, kind: ProposalKind): number {
  let h = 2166136261
  for (const c of `${turn}|${actorId}|${targetId}|${kind}`) {
    h ^= c.charCodeAt(0)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 10000) / 10000
}

/** Would `targetId` accept `kind` from `actorId`? Depends on what the target
 *  thinks of the actor, the balance of power, and (for peace) how the war is
 *  going for the target. */
export function evaluateProposal(state: WorldState, actorId: string, targetId: string, kind: ProposalKind, warScoreForActor = 0): ProposalOutcome {
  const actor = state.entities[actorId]
  const target = state.entities[targetId]
  if (!actor || !target) return { accepted: false, chance: 0, reasons: ['unknown country'] }
  const opinion = target.relations.find((r) => r.otherEntityId === actorId)?.opinion ?? 0
  const reasons: string[] = []
  let chance = BASE_CHANCE[kind] + opinion / 150
  if (opinion >= 30) reasons.push('good relations')
  else if (opinion <= -30) reasons.push('poor relations')

  const powerRatio = actor.economy.gdpUsd / Math.max(1, target.economy.gdpUsd)
  if (kind === 'alliance' || kind === 'defense_pact') {
    // A big partner is attractive; a much smaller one is a liability.
    const bonus = clamp(Math.log10(powerRatio) * 0.12, -0.15, 0.2)
    chance += bonus
    if (bonus > 0.05) reasons.push('your strength makes you a valuable partner')
    if (bonus < -0.05) reasons.push('you bring little to the partnership')
  }
  if (kind === 'assistance') {
    if (target.allianceIds.some((t) => state.treaties[t]?.active && state.treaties[t].memberIds.includes(actorId))) {
      chance += 0.35
      reasons.push('you are allies')
    }
  }
  if (kind === 'peace') {
    // warScoreForActor > 0 = the actor is winning, which makes the target keener.
    chance += clamp(warScoreForActor / 150, -0.35, 0.4)
    if (warScoreForActor > 20) reasons.push('they are losing the war')
    if (warScoreForActor < -20) reasons.push('they believe they are winning')
  }
  if (state.sanctions[`SANC-${actorId}-${targetId}`]) {
    chance -= 0.25
    reasons.push('you are sanctioning them')
  }
  chance = clamp(chance, 0.03, 0.97)
  const accepted = proposalRoll(state.turn, actorId, targetId, kind) < chance
  return { accepted, chance, reasons }
}

/** International lenders' answer to a loan request: easy for low-debt
 *  countries, increasingly hard above ~100% of GDP. */
export function evaluateLoanRequest(state: WorldState, entity: WorldEntity, amountUsd: number): ProposalOutcome {
  const debt = entity.economy.debtToGdpPct
  const size = (amountUsd / Math.max(1, entity.economy.gdpUsd)) * 100
  const chance = clamp(0.95 - Math.max(0, debt - 60) / 120 - size / 40 - (entity.government.stability < 30 ? 0.2 : 0), 0.03, 0.97)
  const reasons = [`debt at ${debt.toFixed(0)}% of GDP`]
  if (size > 5) reasons.push('a large loan relative to your economy')
  if (entity.government.stability < 30) reasons.push('political instability')
  return { accepted: proposalRoll(state.turn, entity.id, 'IMF', 'loan_offer') < chance, chance, reasons }
}

/** Lifting emergency rule (by order, or when its term runs out). Martial law
 *  ending brings some relief from abroad. */
export function applyRevokeEmergency(state: WorldState, entity: WorldEntity): void {
  const was = entity.emergency
  entity.emergency = null
  if (was?.kind === 'martial_law') {
    democraciesDisapprove(state, entity, 3)
    entity.military.mobilizationLevel = clamp(entity.military.mobilizationLevel - 10, 0, 100)
  }
}
