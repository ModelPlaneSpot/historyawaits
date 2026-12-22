import { produce } from 'immer'
import { emptyIgptState, type WorldEntity, type WorldState } from '@/domain/schemas'
import entitiesData from '@/data/generated/entities.json'

const BASELINE = entitiesData as unknown as Record<string, WorldEntity>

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
    igpt: { ...emptyIgptState(), ...saved.igpt },
  }
  return produce(base, (draft) => {
    for (const entity of Object.values(draft.entities)) {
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
    }
  })
}
