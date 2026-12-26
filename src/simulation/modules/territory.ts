import type { WorldState, WorldEntity, DisputedEntity } from '@/domain/schemas'
import { pushNews } from './news'
import { generateDistinguishableColor } from './colorGen'
import { yearsToTicks } from '../gameDate'
import { recordTransfer } from './sovereignty'

/** Each country's home regions (by countryId) and capital region, built once
 *  per regions table: wars look these up many times a tick, and scanning
 *  every region in the world each time made war years slow. Only a secession
 *  changes countryId mid-turn, and it clears the index. */
const homeIndex = new WeakMap<object, { home: Map<string, string[]>; capital: Map<string, string> }>()
export function homeRegions(state: WorldState) {
  let idx = homeIndex.get(state.regions)
  if (!idx) {
    idx = { home: new Map(), capital: new Map() }
    for (const r of Object.values(state.regions)) {
      const list = idx.home.get(r.countryId)
      if (list) list.push(r.id)
      else idx.home.set(r.countryId, [r.id])
      if (r.isCapitalRegion && !idx.capital.has(r.countryId)) idx.capital.set(r.countryId, r.id)
    }
    homeIndex.set(state.regions, idx)
  }
  return idx
}

/** Call after changing any region's countryId or capital flag. */
export function forgetHomeRegions(state: WorldState): void {
  homeIndex.delete(state.regions)
}

/** Changes who holds a region -- an occupation, or its end. Who it belongs
 *  to (countryId) only changes in sovereignty.ts. */
export function transferRegion(state: WorldState, regionId: string, newControllerId: string, turn = state.turn, log = true): void {
  const region = state.regions[regionId]
  if (!region) return
  const oldControllerId = region.controllerId
  if (oldControllerId === newControllerId) return

  const oldController = state.entities[oldControllerId]
  if (oldController) {
    oldController.territoryRegionIds = oldController.territoryRegionIds.filter((id) => id !== regionId)
  }
  // Note: an organization's own controlsRegionIds is deliberately NOT
  // updated here -- validateDissolve (actionValidator.ts) uses it to check
  // "do you now hold territory this group used to operate from" as grounds
  // to dissolve it, which must still work immediately after annexing that
  // same territory in the same turn/plan.
  const newController = state.entities[newControllerId]
  if (newController && !newController.territoryRegionIds.includes(regionId)) {
    newController.territoryRegionIds.push(regionId)
  }
  region.controllerId = newControllerId
  region.occupyingOrganizationId = null
  // Back with its own country, only a standing claim keeps it contested.
  region.disputed = newControllerId !== region.countryId || region.contestedByIds.length > 0
  if (log) recordTransfer(state, newControllerId === region.countryId ? 'liberation' : 'occupation', [regionId], oldControllerId, newControllerId, turn)
}

function slugId(name: string, existing: Record<string, unknown>): string {
  const base = name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'NEWSTATE'
  let id = base
  let n = 1
  while (existing[id]) {
    id = `${base}${n}`
    n += 1
  }
  return id
}

/** Creates a brand-new self-governing entity out of one region the actor
 *  currently controls -- "grant independence" / "release" / "partition". Its
 *  stats are proportionally split from the parent by that region's
 *  population/GDP share, and it gets a fresh, permanent, collision-free map
 *  color (same policy as every other entity: generated once, never reassigned). */
export function applyGrantIndependence(state: WorldState, actorId: string, regionId: string, turn: number): string | null {
  const region = state.regions[regionId]
  const parent = state.entities[actorId]
  if (!region || !parent || region.controllerId !== actorId) return null

  const newId = slugId(region.name, state.entities)
  const usedColors = Object.values(state.entities).map((e) => e.mapColor)

  const newEntity: DisputedEntity = {
    kind: 'disputed_entity',
    id: newId,
    name: region.name,
    officialName: `Republic of ${region.name}`,
    capital: region.name,
    flagCode: parent.flagCode,
    mapColor: generateDistinguishableColor(newId, usedColors),
    latlng: parent.latlng,
    government: {
      type: 'democracy',
      headOfState: 'Interim President',
      rulingPartyId: 'party-0',
      stability: 40,
      coupRisk: 15,
      electionDueTurn: turn + yearsToTicks(1),
    },
    parties: [
      { id: 'party-0', name: 'National Unity', ideology: { economicLeft: 50, socialLiberal: 50, nationalism: 60 }, approval: 50, seatShare: 100, ruling: true },
    ],
    economy: {
      gdpUsd: parent.economy.gdpUsd * region.gdpShare,
      gdpPerCapitaUsd: parent.economy.gdpPerCapitaUsd,
      growthRatePct: parent.economy.growthRatePct,
      treasuryUsd: parent.economy.gdpUsd * region.gdpShare * 0.02,
      debtToGdpPct: 40,
      militarySpendingPctOfGdp: parent.economy.militarySpendingPctOfGdp,
      taxRatePct: parent.economy.taxRatePct,
      unemploymentRatePct: parent.economy.unemploymentRatePct,
      inflationPct: parent.economy.inflationPct,
      tradeBalanceUsd: 0,
      resources: { ...parent.economy.resources },
    },
    military: {
      personnelActive: Math.round(parent.military.personnelActive * region.populationShare * 0.4),
      personnelReserve: Math.round(parent.military.personnelReserve * region.populationShare * 0.4),
      equipment: {
        tanks: Math.round(parent.military.equipment.tanks * region.populationShare * 0.3),
        aircraft: Math.round(parent.military.equipment.aircraft * region.populationShare * 0.2),
        ships: Math.round(parent.military.equipment.ships * region.populationShare * 0.2),
        artillery: Math.round(parent.military.equipment.artillery * region.populationShare * 0.3),
      },
      techLevel: parent.military.techLevel,
      morale: 55,
      mobilizationLevel: 10,
    },
    population: {
      total: Math.round(parent.population.total * region.populationShare),
      growthRatePct: parent.population.growthRatePct,
      urbanizationPct: parent.population.urbanizationPct,
      unrest: Math.min(100, parent.population.unrest + 15),
    },
    relations: [{ otherEntityId: actorId, opinion: -20, status: 'hostile', treatyIds: [] }],
    allianceIds: [],
    territoryRegionIds: [regionId],
    isPlayerControlled: false,
    dataConfidence: 'estimated',
    claimantIds: [actorId],
    controllerId: newId,
    recognitionCount: 0,
    status: 'self_governing',
  }

  state.entities[newId] = newEntity as WorldEntity
  parent.territoryRegionIds = parent.territoryRegionIds.filter((id) => id !== regionId)
  parent.relations.push({ otherEntityId: newId, opinion: -20, status: 'hostile', treatyIds: [] })
  region.originCountryId ??= region.countryId
  region.acquired = { kind: 'independence', turn, fromId: actorId }
  region.countryId = newId
  region.controllerId = newId
  recordTransfer(state, 'independence', [regionId], actorId, newId, turn, { people: newEntity.population.total, gdpUsd: newEntity.economy.gdpUsd })
  region.isCapitalRegion = true
  homeIndex.delete(state.regions)
  region.disputed = false
  region.contestedByIds = []

  pushNews(state, turn, `${region.name} declares independence from ${parent.name}`, `${parent.name} has granted independence to ${region.name}, which is now the Republic of ${region.name}.`, [actorId, newId], {
    category: 'territorial',
    importance: 'critical',
    locationRegionId: regionId,
  })
  return newId
}
