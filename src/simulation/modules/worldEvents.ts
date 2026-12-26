import { boundByPact, deterred } from '../sim/relations'
import type { WorldState, WorldEntity } from '@/domain/schemas'
import { pushNews } from './news'
import { adjustOpinion, getOrCreateRelation } from './diplomacy'
import { createStory, appendStoryStage, findOpenStory } from './story'
import { buildEconomicCrisisNarrative, buildDiplomaticCrisisNarrative } from './storyTemplates'
import { applyDeclareWar } from './war'
import { changeProduction } from '../sim/markets'
import { RESOURCE_TO_GOOD } from '../sim/goods'

/** Emergent, condition-driven world events -- everything here is gated on
 *  actual simulation state (unemployment, stability, opinion, debt, etc.)
 *  rather than a flat random roll, and every event that fires does a real
 *  state mutation before its news is pushed (see spec: "news is a reporter
 *  of the simulation, not a separate fake system"). Entities are processed
 *  in a bounded round-robin slice per turn, same pattern as aiDecisions.ts,
 *  so cost stays flat as the roster grows. */
const EVENT_SLICE = 24

export function generateWorldEvents(state: WorldState, turn: number, rng: () => number): void {
  const allIds = Object.keys(state.entities)
  const start = (turn * EVENT_SLICE) % Math.max(1, allIds.length)
  for (let i = 0; i < Math.min(EVENT_SLICE, allIds.length); i++) {
    const entity = state.entities[allIds[(start + i) % allIds.length]]
    if (!entity) continue
    considerProtest(state, entity, turn, rng)
    considerEconomicShift(state, entity, turn, rng)
    considerNaturalDisaster(state, entity, turn, rng)
    considerResourceEvent(state, entity, turn, rng)
    considerTerroristAttack(state, entity, turn, rng)
  }

  considerDiplomaticEscalation(state, turn, rng)
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

export function considerProtest(state: WorldState, entity: WorldEntity, turn: number, rng: () => number): void {
  const unemployment = entity.economy.unemploymentRatePct
  const stability = entity.government.stability
  const risk = Math.max(0, (unemployment - 12) * 0.004) + Math.max(0, (35 - stability) * 0.003)
  if (risk <= 0 || rng() >= risk) return

  entity.population.unrest = clamp(entity.population.unrest + 8, 0, 100)
  entity.government.stability = clamp(entity.government.stability - 4, 0, 100)
  pushNews(
    state,
    turn,
    `Protests erupt in ${entity.name}`,
    `Demonstrations over economic conditions and government performance have spread across ${entity.name}.`,
    [entity.id],
    { category: 'politics', importance: 'medium', locationEntityId: entity.id },
  )
}

export function considerEconomicShift(state: WorldState, entity: WorldEntity, turn: number, rng: () => number): void {
  const econ = entity.economy

  // About one recession in eight years, one in five for heavily indebted
  // countries. (The chance used to rise so fast with debt that Japan had
  // several a year, which kept its growth down and its debt climbing.)
  if (econ.growthRatePct > -1 && rng() < 0.001 + clamp((econ.debtToGdpPct - 80) * 0.000006, 0, 0.0007)) {
    econ.growthRatePct -= 2 + rng() * 2
    econ.unemploymentRatePct = clamp(econ.unemploymentRatePct + 2, 0, 60)
    const narrative = buildEconomicCrisisNarrative(entity)
    const title = `${entity.name.toUpperCase()} ENTERS DEEP RECESSION`
    createStory(state, turn, {
      type: 'economic_crisis',
      title,
      importance: 'major',
      category: 'economy',
      countryIds: [entity.id],
      regionIds: [],
      headline: `${entity.name} Enters a Recession`,
      body: `${entity.name}'s economic output has declined for a second consecutive quarter.`,
      locationEntityId: entity.id,
      ...narrative,
    })
    return
  }

  if (econ.growthRatePct < 6 && rng() < 0.0012) {
    econ.growthRatePct += 1.5 + rng() * 1.5
    pushNews(state, turn, `Economic boom in ${entity.name}`, `${entity.name} is experiencing rapid economic expansion.`, [entity.id], {
      category: 'economy',
      importance: 'medium',
      locationEntityId: entity.id,
    })
    return
  }

  if (rng() < 0.003) {
    econ.inflationPct += 3 + rng() * 5
    pushNews(state, turn, `Inflation surges in ${entity.name}`, `Consumer prices in ${entity.name} have risen sharply, straining household budgets.`, [entity.id], {
      category: 'economy',
      importance: 'medium',
      locationEntityId: entity.id,
    })
  }
}

const DISASTER_KINDS = ['an earthquake', 'severe flooding', 'a major hurricane', 'a drought', 'wildfires', 'a heat wave']

export function considerNaturalDisaster(state: WorldState, entity: WorldEntity, turn: number, rng: () => number): void {
  if (entity.territoryRegionIds.length === 0 || rng() >= 0.0015) return
  const regionId = entity.territoryRegionIds[Math.floor(rng() * entity.territoryRegionIds.length)]
  const region = state.regions[regionId]
  if (!region) return

  const kind = DISASTER_KINDS[Math.floor(rng() * DISASTER_KINDS.length)]
  region.infrastructureLevel = clamp(region.infrastructureLevel - (10 + rng() * 15), 0, 100)
  region.unrest = clamp(region.unrest + 6, 0, 100)
  entity.economy.gdpUsd = Math.max(0, entity.economy.gdpUsd * (1 - 0.002 - rng() * 0.003))

  const headline = `${kind[0].toUpperCase()}${kind.slice(1)} strikes ${region.name}`
  pushNews(state, turn, headline, `${headline[0].toUpperCase()}${headline.slice(1)}, in ${entity.name}, damaging local infrastructure.`, [entity.id], {
    category: 'disaster',
    importance: 'major',
    locationRegionId: regionId,
    locationEntityId: entity.id,
  })
}

const RESOURCE_LABELS: Record<string, string> = {
  oil: 'Oil',
  naturalGas: 'Natural gas',
  coal: 'Coal',
  freshWater: 'Fresh water',
  arableLand: 'Arable land',
  rareMinerals: 'Rare mineral',
  timber: 'Timber',
}

export function considerResourceEvent(state: WorldState, entity: WorldEntity, turn: number, rng: () => number): void {
  const resources = Object.keys(entity.economy.resources)
  if (resources.length === 0 || rng() >= 0.002) return

  const resource = resources[Math.floor(rng() * resources.length)]
  const label = RESOURCE_LABELS[resource] ?? resource
  const current = entity.economy.resources[resource as keyof typeof entity.economy.resources] ?? 0
  const isDiscovery = rng() < 0.6

  if (isDiscovery) {
    const factor = 1.2 + rng() * 0.3
    entity.economy.resources[resource as keyof typeof entity.economy.resources] = current * factor
    entity.economy.gdpUsd *= 1 + 0.002 + rng() * 0.003
    // The new fields come on stream: more output for the world market.
    const good = RESOURCE_TO_GOOD[resource]
    if (good) changeProduction(state, entity.id, good, factor)
    pushNews(state, turn, `${label} discovery in ${entity.name}`, `New ${label.toLowerCase()} reserves have been discovered in ${entity.name}, boosting economic prospects${good ? ` and raising its ${label.toLowerCase()} output by about ${Math.round((factor - 1) * 100)}%` : ''}.`, [entity.id], {
      category: 'resources',
      importance: 'medium',
      locationEntityId: entity.id,
      historyCategory: 'economic_achievement',
      causes: ['Exploration and surveying'],
      consequences: good ? [`Higher ${label.toLowerCase()} production and exports`] : ['Improved economic prospects'],
    })
  } else {
    const factor = 0.6 - rng() * 0.2
    entity.economy.resources[resource as keyof typeof entity.economy.resources] = Math.max(0, current * factor)
    // Depleting fields and failed harvests cut output (less sharply than the
    // reserve estimate).
    const good = RESOURCE_TO_GOOD[resource]
    if (good) changeProduction(state, entity.id, good, 0.5 + factor / 2)
    pushNews(state, turn, `${label} shortage in ${entity.name}`, `A shortage of ${label.toLowerCase()} is affecting ${entity.name}'s economy${good ? `, cutting its output by about ${Math.round((0.5 - factor / 2) * 100)}%` : ''}.`, [entity.id], {
      category: 'resources',
      importance: 'medium',
      locationEntityId: entity.id,
      historyCategory: 'trade',
      causes: ['Depleting reserves and falling yields'],
      consequences: good ? [`Lower ${label.toLowerCase()} production`, 'More imports needed'] : ['Economic strain'],
    })
  }
}

export function considerTerroristAttack(state: WorldState, entity: WorldEntity, turn: number, rng: () => number): void {
  if (entity.government.stability >= 40 || entity.territoryRegionIds.length === 0) return
  const risk = (40 - entity.government.stability) * 0.0006
  if (rng() >= risk) return

  const regionId = entity.territoryRegionIds[Math.floor(rng() * entity.territoryRegionIds.length)]
  const region = state.regions[regionId]
  if (!region) return

  region.unrest = clamp(region.unrest + 10, 0, 100)
  entity.government.stability = clamp(entity.government.stability - 3, 0, 100)
  pushNews(state, turn, `Terrorist attack in ${region.name}`, `A terrorist attack has struck ${region.name} in ${entity.name}, raising security concerns nationwide.`, [entity.id], {
    category: 'terrorism',
    importance: 'major',
    locationRegionId: regionId,
    locationEntityId: entity.id,
  })
}

/** A real escalation ladder between neighboring countries -- approximated via
 *  shared UN subregion, since the simulation doesn't model a precise land-
 *  border graph. Each hostile pair develops through named stages on a single
 *  persistent diplomatic_crisis story (tension -> mobilization -> border
 *  clash), and if it deteriorates far enough, actually escalates into a real
 *  declared war (applyDeclareWar), at which point the story is upgraded to
 *  type "war" rather than left behind as an abandoned thread. This is what
 *  lets something like a Thailand-Cambodia border dispute develop into an
 *  actual war over many turns, fully visible in the news even if the player
 *  is on the other side of the world. */
export function considerDiplomaticEscalation(state: WorldState, turn: number, rng: () => number): void {
  const bySubregion = new Map<string, string[]>()
  for (const e of Object.values(state.entities)) {
    if (e.kind !== 'country') continue
    const list = bySubregion.get(e.subregion) ?? []
    list.push(e.id)
    bySubregion.set(e.subregion, list)
  }

  for (const ids of bySubregion.values()) {
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = state.entities[ids[i]]
        const b = state.entities[ids[j]]
        if (!a || !b) continue
        // Only pairs that already have a soured relation can escalate -- a
        // missing relation is neutral (opinion 0), so creating one here would
        // never pass the threshold and only bloat state. Border incidents
        // (forceBorderIncident) and rivalries are what seed these.
        const rel = a.relations.find((r) => r.otherEntityId === b.id)
        if (!rel || rel.status === 'war' || rel.status === 'allied' || rel.opinion >= -30) continue
        if (rng() >= 0.012) continue

        adjustOpinion(state, a.id, b.id, -6)
        const existing = findOpenStory(state, 'diplomatic_crisis', [a.id, b.id])
        const stageCount = existing?.stages.length ?? 0

        if (!existing) {
          const title = `Tensions Rise Along the ${a.name}-${b.name} Border`
          createStory(state, turn, {
            type: 'diplomatic_crisis',
            title,
            importance: 'medium',
            category: 'diplomacy',
            countryIds: [a.id, b.id],
            regionIds: [],
            headline: title,
            body: `Diplomatic relations between ${a.name} and ${b.name} have deteriorated sharply following a series of border incidents.`,
            locationEntityId: a.id,
            ...buildDiplomaticCrisisNarrative(a, b, rel.opinion),
          })
        } else if (rel.opinion < -55 && stageCount === 1) {
          appendStoryStage(state, existing.id, turn, {
            headline: `${a.name} and ${b.name} Forces Mobilize`,
            body: `Both ${a.name} and ${b.name} have moved additional forces toward their shared border amid rising tension.`,
            category: 'military',
            importance: 'medium',
            locationEntityId: a.id,
            situation: `${a.name}-${b.name} relations: ${rel.opinion.toFixed(0)}\nStatus: Military mobilization along the border`,
          })
        } else if (rel.opinion < -75 && stageCount === 2) {
          appendStoryStage(state, existing.id, turn, {
            headline: `Border Clash Leaves Casualties Near the ${a.name}-${b.name} Frontier`,
            body: `A clash between ${a.name} and ${b.name} forces along their shared border has resulted in casualties on both sides.`,
            category: 'military',
            importance: 'major',
            locationEntityId: a.id,
            situation: `${a.name}-${b.name} relations: ${rel.opinion.toFixed(0)}\nStatus: Active border clashes, no formal war declared`,
          })
        } else if (rel.opinion <= -85 && stageCount >= 3 && !boundByPact(state, a.id, b.id) && !deterred(state, a.id, b.id) && rng() < 0.25) {
          applyDeclareWar(state, a.id, b.id, turn, existing.id)
        }
      }
    }
  }
}

/** Passes the first roll (the "does this event fire at all" gate in the
 *  consider* functions above) and defers to the real rng after that, so a
 *  forced event still gets a random location, kind, and magnitude. */
function forcedRng(rng: () => number): () => number {
  let first = true
  return () => {
    if (first) {
      first = false
      return 0
    }
    return rng()
  }
}

function pickEntity(state: WorldState, rng: () => number, filter: (e: WorldEntity) => boolean): WorldEntity | null {
  const candidates = Object.values(state.entities).filter(filter)
  if (candidates.length === 0) return null
  return candidates[Math.floor(rng() * candidates.length)]
}

const MILITARY_EXERCISE_KINDS = ['large-scale military exercises', 'joint naval drills', 'a snap readiness inspection', 'air force war games']
const TECH_BREAKTHROUGHS = ['a defense-research breakthrough', 'a new satellite launch', 'an advanced drone program', 'a cyber-defense initiative']

/** Every 3-day tick is one event round: if nothing in the world was newsworthy
 *  on its own this tick, one of these smaller (but still state-changing)
 *  events fires somewhere, so there is always at least one event per tick. */
export function forceWorldEvent(state: WorldState, turn: number, rng: () => number): void {
  const roll = rng()

  if (roll < 0.2) {
    const entity = pickEntity(state, rng, (e) => e.territoryRegionIds.length > 0)
    if (entity) return considerNaturalDisaster(state, entity, turn, forcedRng(rng))
  }

  if (roll < 0.4) {
    const entity = pickEntity(state, rng, (e) => Object.keys(e.economy.resources).length > 0)
    if (entity) return considerResourceEvent(state, entity, turn, forcedRng(rng))
  }

  if (roll < 0.6 && forceBorderIncident(state, turn, rng)) return

  if (roll < 0.75) {
    const entity = pickEntity(state, rng, () => true)
    if (!entity) return
    if (rng() < 0.6) {
      entity.economy.growthRatePct += 0.3 + rng() * 0.7
      pushNews(state, turn, `Investment surge in ${entity.name}`, `Foreign and domestic investment is flowing into ${entity.name}, lifting its growth outlook.`, [entity.id], {
        category: 'economy',
        importance: 'minor',
        locationEntityId: entity.id,
      })
    } else {
      entity.economy.inflationPct += 0.5 + rng() * 1.5
      pushNews(state, turn, `Prices climb in ${entity.name}`, `Rising fuel and food costs are pushing up inflation in ${entity.name}.`, [entity.id], {
        category: 'economy',
        importance: 'minor',
        locationEntityId: entity.id,
      })
    }
    return
  }

  const entity = pickEntity(state, rng, (e) => e.military.personnelActive > 0)
  if (!entity) return
  if (roll < 0.9) {
    const kind = MILITARY_EXERCISE_KINDS[Math.floor(rng() * MILITARY_EXERCISE_KINDS.length)]
    entity.military.morale = clamp(entity.military.morale + 2, 0, 100)
    pushNews(state, turn, `${entity.name} holds ${kind}`, `${entity.name}'s armed forces have conducted ${kind}, drawing attention from neighboring governments.`, [entity.id], {
      category: 'military',
      importance: 'minor',
      locationEntityId: entity.id,
    })
  } else {
    const kind = TECH_BREAKTHROUGHS[Math.floor(rng() * TECH_BREAKTHROUGHS.length)]
    entity.military.techLevel = clamp(entity.military.techLevel + 1, 0, 100)
    pushNews(state, turn, `${entity.name} announces ${kind}`, `${entity.name} has unveiled ${kind}, modestly advancing its military technology.`, [entity.id], {
      category: 'technology',
      importance: 'minor',
      locationEntityId: entity.id,
    })
  }
}

/** A border incident between two countries in the same subregion (the same
 *  neighbor approximation considerDiplomaticEscalation uses). Repeated
 *  incidents are what can push a pair below the escalation threshold. */
function forceBorderIncident(state: WorldState, turn: number, rng: () => number): boolean {
  const a = pickEntity(state, rng, (e) => e.kind === 'country')
  if (!a || a.kind !== 'country') return false
  const b = pickEntity(state, rng, (e) => e.kind === 'country' && e.id !== a.id && e.subregion === a.subregion)
  if (!b) return false
  const rel = getOrCreateRelation(a, b.id)
  if (rel.status === 'war' || rel.status === 'allied') return false

  adjustOpinion(state, a.id, b.id, -(3 + rng() * 5))
  pushNews(state, turn, `Border incident between ${a.name} and ${b.name}`, `${a.name} and ${b.name} have traded accusations after an incident along their shared frontier.`, [a.id, b.id], {
    category: 'diplomacy',
    importance: 'minor',
    locationEntityId: a.id,
  })
  return true
}
