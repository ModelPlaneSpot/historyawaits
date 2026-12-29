import type { Fleet, WorldState } from '@/domain/schemas'
import { SEA } from '@/simulation/sim/navy'

/** What a fleet is doing, in one line. */
const MISSION: Record<Fleet['mission'], string> = { home: 'in home waters', patrol: 'on patrol', deterrence: 'deterring', escort: 'escorting merchant ships', blockade: 'blockading', exercise: 'on exercises' }

export function fleetText(state: WorldState, f: Fleet): string {
  const owner = state.entities[f.ownerId]?.name ?? f.ownerId
  const target = f.targetId ? ` ${state.entities[f.targetId]?.name ?? ''}` : ''
  const where = f.route.length ? `sailing for ${SEA[f.route[f.route.length - 1].seaId].name}` : `${MISSION[f.mission]}${f.mission === 'deterrence' || f.mission === 'blockade' ? target : ''} in ${SEA[f.seaId].name}`
  return `${f.name} (${owner}) · ${f.ships} warships · ${where}`
}
