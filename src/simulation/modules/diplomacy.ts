import type { WorldState, WorldEntity, RelationStatus, TreatyType } from '@/domain/schemas'
import { naturalEquilibrium } from '@/domain/geopolitics'
import { noteRecognition } from '../sim/affairs/store'
import { WEEK_FRACTION } from '../gameDate'

export function getOrCreateRelation(entity: WorldEntity, otherId: string) {
  let rel = entity.relations.find((r) => r.otherEntityId === otherId)
  if (!rel) {
    rel = { otherEntityId: otherId, opinion: 0, status: 'neutral' as RelationStatus, treatyIds: [] }
    entity.relations.push(rel)
  }
  return rel
}

/** Relations drift slowly each turn toward a natural equilibrium -- not
 *  always neutral -- so historical rivals stay tense and ideologically
 *  aligned/opposed governments settle into loose blocs on their own, without
 *  the player or any AI decision needing to do anything. Event-driven changes
 *  (war entry, treaties, explicit diplomacy actions) still happen instantly
 *  via the apply* functions below; this only governs passive drift, and
 *  passive drift can also nudge status across the same thresholds
 *  applyImproveRelations uses, so a bloc can cool into (or freeze out of)
 *  friendliness/hostility purely from ideology and history. */
export function advanceDiplomacy(state: WorldState, entity: WorldEntity): void {
  let prunable = false
  for (const rel of entity.relations) {
    if (rel.status === 'war') continue
    const other = state.entities[rel.otherEntityId]
    const equilibrium = other ? restingOpinion(state, entity, other) : 0
    const drift = (equilibrium - rel.opinion) * 0.01 * WEEK_FRACTION
    // Skip negligible writes: every write makes immer copy the relation.
    if (Math.abs(drift) > 0.001) rel.opinion += drift
    if (isForgettable(rel, other, equilibrium)) prunable = true

    if (rel.status === 'allied') continue
    if (rel.status === 'hostile' && rel.opinion > -20) rel.status = 'neutral'
    else if (rel.status === 'neutral' && rel.opinion > 40) rel.status = 'friendly'
    else if (rel.status === 'friendly' && rel.opinion < 15) rel.status = 'neutral'
    else if (rel.status !== 'friendly' && rel.opinion < -50) rel.status = 'hostile'
  }

  // A relation that has drifted back to plain neutral (or whose other side
  // no longer exists) carries no information a fresh one wouldn't, so drop
  // it -- otherwise relations accumulate over a century and every tick slows.
  if (prunable) {
    entity.relations = entity.relations.filter((rel) => {
      const other = state.entities[rel.otherEntityId]
      const equilibrium = other ? restingOpinion(state, entity, other) : 0
      return !isForgettable(rel, other, equilibrium)
    })
  }
}

/** Where a relation settles by itself: ideology and old rivalries, plus
 *  what the country remembers of the other (sim/relations.ts). */
function restingOpinion(state: WorldState, entity: WorldEntity, other: WorldEntity): number {
  const base = naturalEquilibrium(entity.id, entity.government.type, other.id, other.government.type)
  const g = state.sim?.grudges?.[`${entity.id}|${other.id}`]
  return g ? Math.max(-100, Math.min(100, base + g)) : base
}

function isForgettable(rel: WorldEntity['relations'][number], other: WorldEntity | undefined, equilibrium: number): boolean {
  if (!other || other.territoryRegionIds.length === 0) return rel.status !== 'war'
  return rel.status === 'neutral' && rel.treatyIds.length === 0 && equilibrium === 0 && Math.abs(rel.opinion) < 2
}

export function setRelationStatus(state: WorldState, aId: string, bId: string, status: RelationStatus): void {
  const a = state.entities[aId]
  const b = state.entities[bId]
  if (!a || !b) return
  getOrCreateRelation(a, bId).status = status
  getOrCreateRelation(b, aId).status = status
}

export function adjustOpinion(state: WorldState, aId: string, bId: string, delta: number): void {
  const a = state.entities[aId]
  const b = state.entities[bId]
  if (!a || !b) return
  const relA = getOrCreateRelation(a, bId)
  const relB = getOrCreateRelation(b, aId)
  relA.opinion = Math.min(100, Math.max(-100, relA.opinion + delta))
  relB.opinion = Math.min(100, Math.max(-100, relB.opinion + delta))
}

export function applyFormAlliance(state: WorldState, actorId: string, targetId: string, turn: number): string | null {
  const actor = state.entities[actorId]
  const target = state.entities[targetId]
  if (!actor || !target) return null
  const id = `TREATY-${actorId}-${targetId}-${turn}`
  state.treaties[id] = {
    id,
    type: 'defense_pact',
    memberIds: [actorId, targetId],
    signedTurn: turn,
    active: true,
  }
  actor.allianceIds.push(id)
  target.allianceIds.push(id)
  setRelationStatus(state, actorId, targetId, 'allied')
  return id
}

export function applyBreakAlliance(state: WorldState, actorId: string, targetId: string): void {
  const actor = state.entities[actorId]
  const target = state.entities[targetId]
  if (!actor || !target) return
  for (const treatyId of [...actor.allianceIds]) {
    const treaty = state.treaties[treatyId]
    if (treaty && treaty.memberIds.includes(targetId)) {
      treaty.active = false
      actor.allianceIds = actor.allianceIds.filter((id) => id !== treatyId)
      target.allianceIds = target.allianceIds.filter((id) => id !== treatyId)
    }
  }
  setRelationStatus(state, actorId, targetId, 'neutral')
}

export function applySignTreaty(
  state: WorldState,
  actorId: string,
  targetId: string,
  type: TreatyType,
  turn: number,
): string | null {
  const actor = state.entities[actorId]
  const target = state.entities[targetId]
  if (!actor || !target) return null
  const id = `TREATY-${type}-${actorId}-${targetId}-${turn}`
  state.treaties[id] = { id, type, memberIds: [actorId, targetId], signedTurn: turn, active: true }
  if (type === 'defense_pact') {
    actor.allianceIds.push(id)
    target.allianceIds.push(id)
  }
  adjustOpinion(state, actorId, targetId, 15)
  return id
}

export function sanctionId(actorId: string, targetId: string): string {
  return `SANC-${actorId}-${targetId}`
}

export function isSanctioning(state: WorldState, actorId: string, targetId: string): boolean {
  return !!state.sanctions[sanctionId(actorId, targetId)]
}

export function applySanction(state: WorldState, actorId: string, targetId: string): void {
  const id = sanctionId(actorId, targetId)
  state.sanctions[id] ??= { id, actorId, targetId, startTurn: state.turn }
  setRelationStatus(state, actorId, targetId, 'hostile')
  adjustOpinion(state, actorId, targetId, -20)
}

export function applyLiftSanction(state: WorldState, actorId: string, targetId: string): void {
  delete state.sanctions[sanctionId(actorId, targetId)]
  setRelationStatus(state, actorId, targetId, 'neutral')
}

export function applyRecognize(state: WorldState, actorId: string, targetId: string): void {
  const target = state.entities[targetId]
  if (noteRecognition(state, actorId, targetId, true) && target?.kind === 'disputed_entity') target.recognitionCount += 1
  adjustOpinion(state, actorId, targetId, 25)
}

export function applyWithdrawRecognition(state: WorldState, actorId: string, targetId: string): void {
  const target = state.entities[targetId]
  if (noteRecognition(state, actorId, targetId, false) && target?.kind === 'disputed_entity') target.recognitionCount = Math.max(0, target.recognitionCount - 1)
  adjustOpinion(state, actorId, targetId, -25)
}

export function applyImproveRelations(state: WorldState, actorId: string, targetId: string, points = 20): void {
  adjustOpinion(state, actorId, targetId, points)
  const rel = state.entities[actorId]?.relations.find((r) => r.otherEntityId === targetId)
  if (!rel) return
  if (rel.status === 'hostile' && rel.opinion > -20) setRelationStatus(state, actorId, targetId, 'neutral')
  else if (rel.status === 'neutral' && rel.opinion > 40) setRelationStatus(state, actorId, targetId, 'friendly')
}
