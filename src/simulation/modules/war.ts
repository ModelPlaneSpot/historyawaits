import type { WorldState, War, NewsCategory, NewsImportance, StoryStatus } from '@/domain/schemas'
import { militaryStrength } from './military'
import { setRelationStatus, adjustOpinion } from './diplomacy'
import { transferRegion } from './territory'
import { pushNews } from './news'
import { createStory, appendStoryStage } from './story'
import { buildWarNarrative } from './storyTemplates'
import { WEEK_FRACTION } from '../gameDate'

export const DEFENDER_ADVANTAGE = 1.5

/** Wars move in phases: at most one region changes hands per phase, so even
 *  an overwhelming attacker takes a country a few regions at a time. */
export const CAPTURE_PHASE_TICKS = 5 // 15 days
/** An offensive tightens the phases (more pressure, more often). */
export const OFFENSIVE_PHASE_TICKS = 3 // 9 days
export const OFFENSIVE_TICKS = 20 // 60 days
/** Capitulation: the defender gives up once the attacker holds this share of
 *  the contested regions and clearly has the upper hand. */
const CAPITULATION_SHARE = 0.6
const CAPITULATION_SCORE = 70

/** Balance of the war from `sideOf`'s side: -1 (hopeless) .. +1 (overwhelming). */
export function sideBalance(state: WorldState, war: War, sideOf: string, turn: number): number {
  const att = sumStrength(state, war.attackerIds) * offensiveBoost(war, war.attackerIds, turn)
  const def = sumStrength(state, war.defenderIds) * DEFENDER_ADVANTAGE * offensiveBoost(war, war.defenderIds, turn)
  const total = att + def
  if (total <= 0) return 0
  const b = (att - def) / total
  return war.attackerIds.includes(sideOf) ? b : -b
}

/** Phase length for the war right now: an offensive tightens it, and an
 *  overwhelming advantage tightens it further -- but there are always phases. */
export function phaseTicks(war: War, balance: number, turn: number): number {
  const offensiveOn = !!war.offensive && war.offensive.untilTurn >= turn
  const base = offensiveOn ? OFFENSIVE_PHASE_TICKS : CAPTURE_PHASE_TICKS
  return Math.abs(balance) >= 0.5 ? Math.max(2, base - 2) : base
}

/** An immediate push by `byId`'s side: takes up to `count` contested
 *  regions (objectives first), records the phase, and reports each capture.
 *  Returns the names of the regions taken. */
export function pushFront(state: WorldState, war: War, byId: string, count: number, turn: number): string[] {
  const mySide = war.attackerIds.includes(byId) ? war.attackerIds : war.defenderIds
  const objectives = war.offensive?.byId === byId ? war.offensive.objectiveRegionIds : []
  const open = war.contestedRegionIds.filter((id) => {
    const c = state.regions[id]?.controllerId
    return c && !mySide.includes(c)
  })
  const ordered = [...open.filter((id) => objectives.includes(id)), ...open.filter((id) => !objectives.includes(id))]
  const taken: string[] = []
  const winner = state.entities[byId]
  for (const regionId of ordered.slice(0, count)) {
    const region = state.regions[regionId]
    transferRegion(state, regionId, byId)
    taken.push(region.name)
    if (war.offensive) war.offensive.objectiveRegionIds = war.offensive.objectiveRegionIds.filter((x) => x !== regionId)
    reportWarEvent(state, war, turn, {
      headline: `${winner?.name ?? byId} Captures ${region.name}`,
      body: `${winner?.name ?? byId}'s advancing forces have taken ${region.name}.`,
      category: 'war',
      importance: 'medium',
      locationRegionId: regionId,
    })
  }
  if (taken.length) {
    war.lastCaptureTurn = turn
    // The push costs men and machines.
    if (winner) {
      winner.military.personnelActive = Math.max(0, Math.round(winner.military.personnelActive * (1 - 0.003 * taken.length)))
      winner.military.equipment.tanks = Math.max(0, Math.round(winner.military.equipment.tanks * (1 - 0.008 * taken.length)))
    }
  }
  return taken
}

/** Strength multiplier for a side whose member is running an offensive. */
function offensiveBoost(war: War, sideIds: string[], turn: number): number {
  const o = war.offensive
  if (!o || o.untilTurn < turn || !sideIds.includes(o.byId)) return 1
  return 1 + 0.6 * (o.commitmentPct / 100)
}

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
    const attackerStrength = sumStrength(state, war.attackerIds) * offensiveBoost(war, war.attackerIds, turn)
    // Defenders fight from prepared positions on home ground.
    const defenderStrength = sumStrength(state, war.defenderIds) * DEFENDER_ADVANTAGE * offensiveBoost(war, war.defenderIds, turn)
    const total = attackerStrength + defenderStrength
    if (total <= 0) continue
    const balance = (attackerStrength - defenderStrength) / total // -1..1
    war.warScore = clamp(war.warScore + balance * 5 * WEEK_FRACTION, -100, 100)

    for (const a of war.attackerIds) for (const d of war.defenderIds) adjustOpinion(state, a, d, -1)

    advanceFrontline(state, war, balance, turn, rng)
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

    // No instant victories: the defender capitulates only once the attacker
    // actually holds most of the contested territory and has the upper hand.
    if (attackerControlsAllContested(state, war) || (war.warScore >= CAPITULATION_SCORE && attackerHeldShare(state, war) >= CAPITULATION_SHARE)) {
      resolveWar(state, war, war.attackerIds[0], turn)
    } else if (war.warScore <= -90) {
      resolveWar(state, war, war.defenderIds[0], turn)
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

/** Flips at most one contested region per turn toward whichever side is
 *  currently winning -- this is what makes the front visibly creep instead of
 *  the whole war resolving in one instant flip at a score threshold. */
function advanceFrontline(state: WorldState, war: War, balance: number, turn: number, rng: () => number): void {
  if (war.contestedRegionIds.length === 0) return
  const offensiveOn = !!war.offensive && war.offensive.untilTurn >= turn
  const phase = phaseTicks(war, balance, turn)
  if (war.lastCaptureTurn !== undefined && turn - war.lastCaptureTurn < phase) return
  const leadingSide = balance > 0 ? war.attackerIds : war.defenderIds
  const losingSide = balance > 0 ? war.defenderIds : war.attackerIds
  const flippable = war.contestedRegionIds.filter((id) => {
    const controller = state.regions[id]?.controllerId
    return controller && losingSide.includes(controller)
  })
  if (flippable.length === 0) return

  // Once a phase is due, the stronger side has a fair chance to take ground;
  // overwhelming strength makes it near certain -- but still one region.
  const flipChance = Math.min(0.85, 0.15 + Math.abs(balance) * 0.9)
  if (rng() >= flipChance) return

  // An offensive goes for its objectives first.
  const o = offensiveOn ? war.offensive : null
  const preferred = o && leadingSide.includes(o.byId) ? flippable.filter((id) => o.objectiveRegionIds.includes(id)) : []
  const pool = preferred.length ? preferred : flippable
  const regionId = pool[Math.floor(rng() * pool.length)]
  const region = state.regions[regionId]
  const winnerId = leadingSide[0]
  const winner = state.entities[winnerId]
  const recaptured = region.countryId === winnerId
  transferRegion(state, regionId, winnerId)
  war.lastCaptureTurn = turn
  if (o) {
    o.objectiveRegionIds = o.objectiveRegionIds.filter((id) => id !== regionId)
    // Taking ground costs the attacking side men and machines.
    const by = state.entities[o.byId]
    if (by && leadingSide.includes(o.byId)) {
      const loss = o.commitmentPct / 100
      by.military.personnelActive = Math.max(0, Math.round(by.military.personnelActive * (1 - 0.004 * loss)))
      by.military.equipment.tanks = Math.max(0, Math.round(by.military.equipment.tanks * (1 - 0.01 * loss)))
    }
  }
  reportWarEvent(state, war, turn, {
    headline: recaptured ? `${winner?.name ?? winnerId} Recaptures ${region.name}` : `${winner?.name ?? winnerId} Captures ${region.name}`,
    body: `${winner?.name ?? winnerId} has ${recaptured ? 'recaptured' : 'captured'} ${region.name} on the front line.`,
    category: war.isCivilWar ? 'civil_conflict' : 'war',
    importance: 'medium',
    locationRegionId: regionId,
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

function resolveWar(state: WorldState, war: War, winnerId: string, turn: number): void {
  war.active = false
  war.endTurn = turn
  for (const regionId of war.contestedRegionIds) {
    transferRegion(state, regionId, winnerId)
  }
  for (const a of war.attackerIds) for (const d of war.defenderIds) setRelationStatus(state, a, d, 'hostile')
  const winner = state.entities[winnerId]
  reportWarEvent(state, war, turn, {
    headline: war.isCivilWar ? `Civil War in ${winner?.name ?? winnerId} Ends` : `${winner?.name ?? winnerId} Wins the War`,
    body: war.isCivilWar
      ? `The civil war has ended with ${winner?.name ?? winnerId} in control.`
      : `${winner?.name ?? winnerId} has prevailed and annexed contested territory.`,
    category: war.isCivilWar ? 'civil_conflict' : 'war',
    importance: 'critical',
    locationEntityId: winnerId,
    consequences: `Reconstruction and reintegration of contested territory are expected to dominate ${winner?.name ?? winnerId}'s agenda in the coming turns.`,
    status: 'resolved',
  })
}

function sumStrength(state: WorldState, ids: string[]): number {
  return ids.reduce((sum, id) => {
    const e = state.entities[id]
    return sum + (e ? militaryStrength(e) : 0)
  }, 0)
}

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v))
}
