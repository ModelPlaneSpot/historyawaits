import type { WorldState } from '@/domain/schemas'
import { registerUpgrade } from '../core'
import { buildWorldIndex, isAlive } from '@/igpt/context'
import { assess } from './assess'
import { geoOf, recordWars, seedRecords, watchedOpinions } from './record'

export * from './record'
export * from './assess'
export * from './month'
export * from './world'

/** Opens the files: records, wars under way and the line of every government. */
export function openFiles(state: WorldState): void {
  const g = geoOf(state)
  seedRecords(state)
  recordWars(state)
  g.seen = state.turn
  g.trend = [{ turn: state.turn, op: watchedOpinions(state) }]
  const index = buildWorldIndex(state, state.turn)
  for (const e of Object.values(state.entities)) if (isAlive(e)) g.postures[e.id] = { kind: assess(state, index, e.id).posture, since: state.turn }
}
registerUpgrade(31, openFiles)
