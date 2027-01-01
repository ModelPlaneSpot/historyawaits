import { LEGACY_START_YEAR } from './gameDate'
import { produce } from 'immer'
import { emptyIgptState, type WorldEntity, type WorldState } from '@/domain/schemas'
import entitiesData from '@/data/generated/entities.json'
import regionsData from '@/data/generated/regions.json'
import { ensureSim } from './sim'
import { setupMil } from './sim/mil'
import { migrateGaza } from './migrateGaza'

const BASELINE = entitiesData as unknown as Record<string, WorldEntity>
const BASE_REGIONS = regionsData as unknown as Record<string, { isCapitalRegion: boolean; countryId: string }>

/** Names the old generator gave parties; a save whose parties are all from
 *  this list predates real party data. */
const GENERATED_PARTY_NAMES = new Set(['National Unity', 'Progressive Front', "People's Alliance", 'Reform Bloc', 'Homeland Party', 'Democratic Union', 'Liberty Coalition'])

/** Leaders the game itself installed (a coup's junta); never overwritten. */
function changedInGame(e: WorldEntity): boolean {
  return e.government.headOfStateTitle === 'Military junta'
}

/**
 * Brings a save made by an older version of the game up to date, so loading
 * it doesn't bring back data the game has since replaced.
 * - Sanctions / IGPT state didn't exist in early saves.
 * - Real-world leaders (names, titles, who holds power) are re-synced from
 *   the current data on every load, so corrections reach existing games --
 *   older saves carried randomly generated names. Leadership the game itself
 *   changed (a coup's military council), and countries that didn't exist at
 *   the start (rebel or newly independent states), are left as they are.
 */
export function migrateSave(saved: WorldState): WorldState {
  const base: WorldState = {
    ...saved,
    sanctions: saved.sanctions ?? {},
    // Campaigns from before the rolling calendar began on January 1, 2026.
    calendarStartYear: saved.calendarStartYear ?? LEGACY_START_YEAR,
    igpt: { ...emptyIgptState(), ...saved.igpt },
  }
  return produce(base, (draft) => {
    // The living-world layer: built from the country data for saves from
    // before it, upgraded for saves from before its latest systems.
    ensureSim(draft)
    setupMil(draft)
    // Gaza as its own territory, separate from the Palestinian Authority.
    migrateGaza(draft)
    // Which region holds the capital is a fact of geography, corrected in
    // the data (Dec 2026: Vienna in Wien, London in Lambeth...).
    // Countries that gained or lost land in play keep the capital they have.
    const changed = new Set<string>()
    for (const r of Object.values(draft.regions)) {
      const was = BASE_REGIONS[r.id]?.countryId
      if (was && was !== r.countryId) changed.add(was).add(r.countryId)
    }
    for (const r of Object.values(draft.regions)) {
      const base = changed.has(r.countryId) ? undefined : BASE_REGIONS[r.id]
      if (base && r.isCapitalRegion !== base.isCapitalRegion) r.isCapitalRegion = base.isCapitalRegion
    }
    for (const entity of Object.values(draft.entities)) {
      // Map colors are fixed per country, so palette changes reach old saves.
      const mapColor = BASELINE[entity.id]?.mapColor
      if (mapColor) entity.mapColor = mapColor
      const real = BASELINE[entity.id]?.government
      if (!real?.headOfStateTitle || changedInGame(entity)) continue
      const g = entity.government
      g.headOfState = real.headOfState
      g.headOfStateTitle = real.headOfStateTitle
      g.headOfGovernment = real.headOfGovernment ?? null
      g.headOfGovernmentTitle = real.headOfGovernmentTitle ?? null
      g.headOfStateRole = real.headOfStateRole
      g.headOfGovernmentRole = real.headOfGovernmentRole ?? null
      g.powerNote = real.powerNote ?? null

      // Parties change in play (support drifts, elections), so only saves
      // still holding the old generated parties get the real ones.
      const baseline = BASELINE[entity.id]
      if (entity.parties.length > 0 && entity.parties.every((p) => GENERATED_PARTY_NAMES.has(p.name)) && baseline.government.partySystem) {
        entity.parties = structuredClone(baseline.parties)
        g.rulingPartyId = baseline.government.rulingPartyId
        g.partySystem = baseline.government.partySystem
        g.partyNote = baseline.government.partyNote ?? null
        g.partySource = baseline.government.partySource ?? null
      }
    }
  })
}
