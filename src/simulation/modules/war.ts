import type { WorldState, War, NewsCategory, NewsImportance, StoryStatus } from '@/domain/schemas'
import { setRelationStatus, adjustOpinion } from './diplomacy'
import { transferRegion } from './territory'
import { pushNews } from './news'
import { createStory, appendStoryStage } from './story'
import { buildWarNarrative } from './storyTemplates'
import { WEEK_FRACTION } from '../gameDate'
import { armyLeft, capitalHeldBy, ensureFront, heldPopShare, scoreWar, stepFront } from './front'

/** How long an offensive lasts unless renewed. */
const OFFENSIVE_TICKS = 20 // 60 days

/** Share of the contested regions held by the attackers. */
export function attackerHeldShare(state: WorldState, war: War): number {
  if (war.contestedRegionIds.length === 0) return 0
  const held = war.contestedRegionIds.filter((id) => war.attackerIds.includes(state.regions[id]?.controllerId ?? '')).length
  return held / war.contestedRegionIds.length
}

/** Launches (or reinforces) an offensive by `byId` in `war`. */
export function applyLaunchOffensive(state: WorldState, war: War, byId: string, commitmentPct: number, objectiveRegionIds: string[], turn: number): void {
  const e = state.entities[byId]
  const pct = Math.max(10, Math.min(100, commitmentPct))
  war.offensive = { byId, sinceTurn: turn, untilTurn: turn + OFFENSIVE_TICKS, commitmentPct: pct, objectiveRegionIds }
  if (e) {
    e.military.mobilizationLevel = Math.max(e.military.mobilizationLevel, Math.min(100, 50 + pct / 2))
    e.military.morale = Math.min(100, e.military.morale + 2)
  }
}

/** Declares war and links it to a persistent story -- either upgrading an
 *  already-developing story (e.g. a diplomatic_crisis that escalated all the
 *  way to war) if `existingStoryId` is given, or starting a fresh one. */
export function applyDeclareWar(state: WorldState, actorId: string, targetId: string, turn: number, existingStoryId?: string | null): string | null {
  const actor = state.entities[actorId]
  const target = state.entities[targetId]
  if (!actor || !target) return null
  const warId = `WAR-${actorId}-${targetId}-${turn}`

  // Attacking a treaty ally breaks the alliance: the aggressor leaves it.
  for (const tid of [...actor.allianceIds]) {
    const t = state.treaties[tid]
    if (!t?.active || !t.memberIds.includes(targetId)) continue
    t.memberIds = t.memberIds.filter((m) => m !== actorId)
    actor.allianceIds = actor.allianceIds.filter((x) => x !== tid)
    if (t.memberIds.length < 2) {
      t.active = false
      for (const m of t.memberIds) {
        const e = state.entities[m]
        if (e) e.allianceIds = e.allianceIds.filter((x) => x !== tid)
      }
    }
    pushNews(state, turn, `${actor.name} Leaves Its Alliance After Attacking ${target.name}`, `By declaring war on ${target.name}, a treaty ally, ${actor.name} has broken its alliance commitments and is no longer part of the pact; the remaining members stand with ${target.name}.`, [actorId, targetId], { category: 'diplomacy', importance: 'major', locationEntityId: actorId })
  }

  setRelationStatus(state, actorId, targetId, 'war')
  const relOpinion = actor.relations.find((r) => r.otherEntityId === targetId)?.opinion ?? null
  const narrative = buildWarNarrative(actor, target, relOpinion)
  const title = `${actor.name.toUpperCase()} AND ${target.name.toUpperCase()} DESCEND INTO WAR`
  const body = `${actor.name} has formally declared war on ${target.name}.`

  const existing = existingStoryId ? state.storyEvents[existingStoryId] : null
  let storyId: string
  if (existing) {
    existing.type = 'war'
    existing.title = title
    appendStoryStage(state, existing.id, turn, {
      headline: title,
      body,
      category: 'war',
      importance: 'critical',
      locationEntityId: targetId,
      situation: narrative.situation,
      consequences: narrative.consequences,
      addCountryIds: [actorId, targetId],
    })
    storyId = existing.id
  } else {
    storyId = createStory(state, turn, {
      type: 'war',
      title,
      importance: 'critical',
      category: 'war',
      countryIds: [actorId, targetId],
      regionIds: target.territoryRegionIds.slice(0, 3),
      headline: title,
      body,
      locationEntityId: targetId,
      ...narrative,
    })
  }

  state.wars[warId] = {
    id: warId,
    attackerIds: [actorId],
    defenderIds: [targetId],
    startTurn: turn,
    endTurn: null,
    warGoal: 'conquest',
    contestedRegionIds: target.territoryRegionIds.slice(0, 10),
    warScore: 0,
    active: true,
    level: 4,
    isCivilWar: false,
    storyEventId: storyId,
  }
  return warId
}

/** Reports a development in an ongoing war -- appends to the linked story
 *  when one exists (the normal case), or falls back to a plain news item for
 *  wars with no story attached (hand-built in tests, or from an older save). */
function reportWarEvent(
  state: WorldState,
  war: War,
  turn: number,
  opts: {
    headline: string
    body: string
    category: NewsCategory
    importance: NewsImportance
    locationEntityId?: string | null
    locationRegionId?: string | null
    situation?: string
    consequences?: string
    status?: StoryStatus
    addCountryIds?: string[]
  },
): void {
  if (war.storyEventId) {
    appendStoryStage(state, war.storyEventId, turn, opts)
  } else {
    pushNews(state, turn, opts.headline, opts.body, [...war.attackerIds, ...war.defenderIds], {
      category: opts.category,
      importance: opts.importance,
      locationEntityId: opts.locationEntityId,
      locationRegionId: opts.locationRegionId,
    })
  }
}

export function applyProposePeace(state: WorldState, actorId: string, targetId: string, turn: number): boolean {
  const war = Object.values(state.wars).find(
    (w) => w.active && (
      (w.attackerIds.includes(actorId) && w.defenderIds.includes(targetId)) ||
      (w.attackerIds.includes(targetId) && w.defenderIds.includes(actorId))
    ),
  )
  if (!war) return false
  war.active = false
  war.endTurn = turn
  for (const a of war.attackerIds) for (const d of war.defenderIds) setRelationStatus(state, a, d, 'hostile')
  const actor = state.entities[actorId]
  const target = state.entities[targetId]
  reportWarEvent(state, war, turn, {
    headline: `Ceasefire Ends Fighting Between ${actor?.name ?? actorId} and ${target?.name ?? targetId}`,
    body: `${actor?.name ?? actorId} and ${target?.name ?? targetId} have agreed to a ceasefire, bringing active hostilities to an end.`,
    category: 'war',
    importance: 'major',
    locationEntityId: actorId,
    consequences: 'Both sides are expected to begin reconstruction and reassess military posture following the end of hostilities.',
    status: 'resolved',
  })
  return true
}

/** Each turn: compare relative strength of each side, drift warScore, move
 *  the frontline by (at most) one region, pull in allies, and auto-resolve
 *  wars that reach a decisive outcome. */
export function advanceWars(state: WorldState, turn: number, rng: () => number): void {
  let partners: Map<string, Set<string>> | null = null
  for (const war of Object.values(state.wars)) {
    if (!war.active) continue
    if (!war.attackerIds.some((id) => state.entities[id]) || !war.defenderIds.some((id) => state.entities[id])) continue
    // The ground war (front.ts): assaults, captures, losses, weariness.
    const tick = stepFront(state, war, turn, rng)
    for (const c of tick.captures) reportCapture(state, war, c.regionId, c.byId, turn)
    if (tick.offensiveStarted) {
      const by = state.entities[tick.offensiveStarted]
      const foe = state.entities[(war.attackerIds.includes(tick.offensiveStarted) ? war.defenderIds : war.attackerIds)[0]]
      reportWarEvent(state, war, turn, {
        headline: `${by?.name} Launches an Offensive Against ${foe?.name}`,
        body: `${by?.name} has gone on the attack against ${foe?.name}, committing ${war.offensive?.commitmentPct ?? 50}% of its armed forces.`,
        category: war.isCivilWar ? 'civil_conflict' : 'war',
        importance: 'medium',
        locationEntityId: foe?.id ?? null,
      })
    }
    // The score follows the ground held, the capital and the losses.
    war.warScore = clamp(war.warScore + (scoreWar(state, war) - war.warScore) * 0.25, -100, 100)

    for (const a of war.attackerIds) for (const d of war.defenderIds) adjustOpinion(state, a, d, -1)

    partners ??= buildAlliancePartners(state)
    considerAllyDrawIn(state, war, partners, turn, rng)
    updateWarLevel(war)

    if (war.offensive && war.offensive.untilTurn < turn) {
      const by = state.entities[war.offensive.byId]
      reportWarEvent(state, war, turn, {
        headline: `${by?.name ?? war.offensive.byId}'s Offensive Winds Down`,
        body: `The offensive launched by ${by?.name ?? war.offensive.byId} has run its course; the front settles into a slower phase.`,
        category: 'war',
        importance: 'minor',
      })
      war.offensive = null
    }

    // How wars end: the defender gives up when its capital has fallen and
    // half its people are under occupation, when most of the country is
    // held, or when its army is broken; the same in reverse for the
    // attacker. A worn-out AI attacker getting nowhere settles for peace.
    const f = ensureFront(state, war)
    const defLead = war.defenderIds.find((id) => state.entities[id]) ?? war.defenderIds[0]
    const attLead = war.attackerIds.find((id) => state.entities[id]) ?? war.attackerIds[0]
    const occupied = heldPopShare(state, [defLead], war.attackerIds)
    const invaded = heldPopShare(state, [attLead], war.defenderIds)
    const defenderBroken = (capitalHeldBy(state, defLead, war.attackerIds) && occupied >= 0.5) || occupied >= 0.85 || armyLeft(state, war, war.defenderIds) < 0.15 || attackerControlsAllContested(state, war)
    const attackerBroken = (capitalHeldBy(state, attLead, war.defenderIds) && invaded >= 0.5) || invaded >= 0.85 || armyLeft(state, war, war.attackerIds) < 0.15 || war.warScore <= -90
    if (defenderBroken && !attackerBroken) {
      resolveWar(state, war, attLead, turn, occupied >= 0.85)
    } else if (attackerBroken) {
      resolveWar(state, war, defLead, turn, invaded >= 0.85)
    } else if (!state.entities[attLead]?.isPlayerControlled && (f.weariness[attLead] ?? 0) >= 85 && war.warScore < 15 && turn - war.startTurn > 60) {
      whitePeace(state, war, turn)
    }
  }
}

function attackerControlsAllContested(state: WorldState, war: War): boolean {
  if (war.contestedRegionIds.length === 0) return false
  return war.contestedRegionIds.every((id) => {
    const controller = state.regions[id]?.controllerId
    return controller && war.attackerIds.includes(controller)
  })
}

/** News of a region changing hands. */
export function reportCapture(state: WorldState, war: War, regionId: string, byId: string, turn: number): void {
  const region = state.regions[regionId]
  const winner = state.entities[byId]
  if (!region) return
  war.lastCaptureTurn = turn
  const recaptured = region.countryId === byId
  reportWarEvent(state, war, turn, {
    headline: `${winner?.name ?? byId} ${recaptured ? 'Recaptures' : 'Captures'} ${region.name}`,
    body: `${winner?.name ?? byId}'s forces have ${recaptured ? 'recaptured' : 'taken'} ${region.name}${region.isCapitalRegion && !recaptured ? ', the capital region' : ''} after days of fighting.`,
    category: war.isCivilWar ? 'civil_conflict' : 'war',
    importance: region.isCapitalRegion ? 'major' : 'medium',
    locationRegionId: regionId,
  })
}

/** Both sides stop where they are and give back occupied ground. */
export function whitePeace(state: WorldState, war: War, turn: number): void {
  war.active = false
  war.endTurn = turn
  const sides = [...war.attackerIds, ...war.defenderIds]
  for (const r of Object.values(state.regions)) if (sides.includes(r.countryId) && sides.includes(r.controllerId) && r.controllerId !== r.countryId) transferRegion(state, r.id, r.countryId)
  for (const a of war.attackerIds) for (const d of war.defenderIds) setRelationStatus(state, a, d, 'hostile')
  const A = state.entities[war.attackerIds[0]]?.name ?? war.attackerIds[0]
  const D = state.entities[war.defenderIds[0]]?.name ?? war.defenderIds[0]
  reportWarEvent(state, war, turn, {
    headline: `${A} and ${D} Agree to End the War`,
    body: `Exhausted by the fighting, ${A} has agreed to peace with ${D}; occupied ground is to be returned on both sides.`,
    category: 'war',
    importance: 'major',
    locationEntityId: war.defenderIds[0],
    status: 'resolved',
  })
}

/** Countries allied with a side already in the war have a small per-turn
 *  chance of being drawn in alongside their ally -- this is what escalates a
 *  bilateral war into a regional/international one (see War.level). */
/** entity id -> ids it shares an active alliance treaty with. Built once
 *  per tick so ally checks don't rescan every treaty for every war. */
function buildAlliancePartners(state: WorldState): Map<string, Set<string>> {
  const partners = new Map<string, Set<string>>()
  for (const entity of Object.values(state.entities)) {
    for (const tid of entity.allianceIds) {
      const treaty = state.treaties[tid]
      if (!treaty?.active) continue
      for (const m of treaty.memberIds) {
        if (m === entity.id) continue
        let set = partners.get(entity.id)
        if (!set) partners.set(entity.id, (set = new Set()))
        set.add(m)
      }
    }
  }
  return partners
}

function considerAllyDrawIn(state: WorldState, war: War, partners: Map<string, Set<string>>, turn: number, rng: () => number): void {
  const inWar = new Set([...war.attackerIds, ...war.defenderIds])
  for (const [entityId, allies] of partners) {
    if (inWar.has(entityId)) continue
    const entity = state.entities[entityId]
    if (!entity) continue
    // Alliances are defensive: allies come to the aid of the side that was
    // attacked, never join an aggressor's war -- and stay out if they are
    // allied with both sides.
    const alliedWithAttacker = war.attackerIds.some((m) => allies.has(m))
    const alliedWithDefender = war.defenderIds.some((m) => allies.has(m))
    if (!alliedWithDefender || alliedWithAttacker) continue
    if (rng() >= 0.04 * WEEK_FRACTION) continue

    war.defenderIds.push(entity.id)
    reportWarEvent(state, war, turn, {
      headline: `${entity.name} Joins the War`,
      body: `${entity.name} has entered the conflict in support of its ally.`,
      category: 'war',
      importance: 'major',
      locationEntityId: entity.id,
      addCountryIds: [entity.id],
    })
  }
}

function updateWarLevel(war: War): void {
  const participants = war.attackerIds.length + war.defenderIds.length
  if (participants >= 7) war.level = 7
  else if (participants >= 5) war.level = 6
  else if (participants >= 3) war.level = 5
  else war.level = 4
}

function resolveWar(state: WorldState, war: War, winnerId: string, turn: number, conquest = false): void {
  war.active = false
  war.endTurn = turn
  const winners = war.attackerIds.includes(winnerId) ? war.attackerIds : war.defenderIds
  const losers = war.attackerIds.includes(winnerId) ? war.defenderIds : war.attackerIds
  if (war.isCivilWar) {
    for (const regionId of war.contestedRegionIds) transferRegion(state, regionId, winnerId)
  } else {
    // The winner keeps the ground it holds and gets its own back; a
    // country almost wholly overrun is annexed outright.
    for (const r of Object.values(state.regions)) {
      if (losers.includes(r.controllerId) && winners.includes(r.countryId)) transferRegion(state, r.id, r.countryId)
      if (conquest && losers.includes(r.countryId) && !winners.includes(r.controllerId) && losers.includes(r.controllerId)) transferRegion(state, r.id, winnerId)
    }
  }
  for (const a of war.attackerIds) for (const d of war.defenderIds) setRelationStatus(state, a, d, 'hostile')
  const winner = state.entities[winnerId]
  reportWarEvent(state, war, turn, {
    headline: war.isCivilWar ? `Civil War in ${winner?.name ?? winnerId} Ends` : `${winner?.name ?? winnerId} Wins the War`,
    body: war.isCivilWar
      ? `The civil war has ended with ${winner?.name ?? winnerId} in control.`
      : conquest
        ? `${winner?.name ?? winnerId} has prevailed: ${losers.map((id) => state.entities[id]?.name ?? id).join(' and ')} has been overrun and annexed.`
        : `${winner?.name ?? winnerId} has prevailed: ${losers.map((id) => state.entities[id]?.name ?? id).join(' and ')} has accepted defeat, and the ground ${winner?.name ?? winnerId} holds is now its territory.`,
    category: war.isCivilWar ? 'civil_conflict' : 'war',
    importance: 'critical',
    locationEntityId: winnerId,
    consequences: `Reconstruction and reintegration of contested territory are expected to dominate ${winner?.name ?? winnerId}'s agenda in the coming turns.`,
    status: 'resolved',
  })
}

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v))
}
