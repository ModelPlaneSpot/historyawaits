import type { Organization, Region, WorldEntity, WorldState } from '@/domain/schemas'
import entitiesData from '@/data/generated/entities.json'
import regionsData from '@/data/generated/regions.json'
import organizationsData from '@/data/generated/organizations.json'
import { nationOf } from './sim/core'

const ENTITIES = entitiesData as unknown as Record<string, WorldEntity>
const REGIONS = regionsData as unknown as Record<string, Region>
const ORGS = organizationsData as unknown as Record<string, Organization>
const OLD_REGION = 'PSE-GAZA'

/**
 * Saves from before Gaza became its own territory (Dec 2026) still hold the
 * old model: the Strip as one region ("PSE-GAZA") of the Palestinian
 * Authority, controlled by Hamas as a non-state organization -- so it showed
 * as part of the PA, and "attack Hamas" was refused as a non-state target.
 * Some later saves already have the Gaza Strip entity but with that single
 * region instead of the five governorates.
 *
 * Both are brought to the current model: the Gaza Strip (governed by Hamas)
 * as its own territory with its five governorates, separate from the PA,
 * which keeps the West Bank. Whoever holds the Strip now keeps holding it
 * (an Israeli occupation stays an occupation). The PA's population and
 * economy are split in the starting proportions.
 */
export function migrateGaza(state: WorldState): boolean {
  const old = state.regions[OLD_REGION]
  const hasGaz = !!state.entities.GAZ
  if (!old && hasGaz) return false
  if (!old && !hasGaz) return false // a world without the Palestinian territories (tests)
  const govIds = Object.keys(REGIONS).filter((id) => REGIONS[id].countryId === 'GAZ')
  if (!govIds.length || !ENTITIES.GAZ) return false

  // Who holds the Strip now: Hamas / the PA / Gaza itself -> Gaza; anyone
  // else (an occupier) keeps it.
  const holder = old.controllerId
  const holderIsState = !!state.entities[holder] && holder !== 'PSE' && holder !== 'GAZ'
  const controllerId = holderIsState ? holder : 'GAZ'

  if (!hasGaz) {
    const gaz = structuredClone(ENTITIES.GAZ)
    gaz.isPlayerControlled = state.playerEntityId === 'GAZ'
    gaz.territoryRegionIds = []
    gaz.allianceIds = gaz.allianceIds.filter((t) => state.treaties[t]?.active && state.treaties[t].memberIds.includes('GAZ'))
    gaz.relations = gaz.relations.filter((r) => state.entities[r.otherEntityId]).map((r) => ({ ...r, treatyIds: [] }))
    // The PA's figures drifted in play: split them in the starting proportion.
    const pa = state.entities.PSE
    if (pa) {
      const share = ENTITIES.GAZ.population.total / Math.max(1, ENTITIES.GAZ.population.total + ENTITIES.PSE.population.total)
      gaz.population.total = Math.round(pa.population.total * share)
      pa.population.total = Math.round(pa.population.total * (1 - share))
      const gdpShare = ENTITIES.GAZ.economy.gdpUsd / Math.max(1, ENTITIES.GAZ.economy.gdpUsd + ENTITIES.PSE.economy.gdpUsd)
      gaz.economy.gdpUsd = pa.economy.gdpUsd * gdpShare
      pa.economy.gdpUsd = pa.economy.gdpUsd * (1 - gdpShare)
      gaz.economy.gdpPerCapitaUsd = gaz.economy.gdpUsd / Math.max(1, gaz.population.total)
      pa.economy.gdpPerCapitaUsd = pa.economy.gdpUsd / Math.max(1, pa.population.total)
    }
    state.entities.GAZ = gaz
    // Everyone else gets their starting relation with Gaza.
    for (const e of Object.values(state.entities)) {
      if (e.id === 'GAZ' || e.relations.some((r) => r.otherEntityId === 'GAZ')) continue
      const base = ENTITIES[e.id]?.relations.find((r) => r.otherEntityId === 'GAZ')
      e.relations.push(base ? { ...base, treatyIds: [] } : { otherEntityId: 'GAZ', opinion: 0, status: 'neutral', treatyIds: [] })
    }
  }

  // The single region becomes the five governorates.
  for (const id of govIds) {
    const r = structuredClone(REGIONS[id])
    r.controllerId = controllerId
    r.occupyingOrganizationId = null
    state.regions[id] = r
    const c = state.entities[controllerId]
    if (c && !c.territoryRegionIds.includes(id)) c.territoryRegionIds.push(id)
  }
  delete state.regions[OLD_REGION]
  for (const e of Object.values(state.entities)) e.territoryRegionIds = e.territoryRegionIds.filter((id) => id !== OLD_REGION)
  for (const w of Object.values(state.wars)) {
    if (!w.contestedRegionIds.includes(OLD_REGION)) continue
    w.contestedRegionIds = [...w.contestedRegionIds.filter((id) => id !== OLD_REGION), ...govIds]
    // A war on the PA over Gaza is a war on Gaza now.
    for (const side of [w.attackerIds, w.defenderIds]) {
      const i = side.indexOf('PSE')
      if (i >= 0 && !w.contestedRegionIds.includes('PSE-WBK')) side[i] = 'GAZ'
    }
  }

  // Hamas is the governing movement of Gaza, not an organization holding PA land.
  const hamas = state.organizations['ORG-HAMAS']
  if (hamas && ORGS['ORG-HAMAS']) {
    hamas.hostEntityId = 'GAZ'
    hamas.controlsRegionIds = []
  }
  for (const r of Object.values(state.regions)) if (r.occupyingOrganizationId === 'ORG-HAMAS') r.occupyingOrganizationId = null

  if (state.sim) {
    delete state.sim.nations.GAZ
    nationOf(state, 'GAZ')
  }
  return true
}
