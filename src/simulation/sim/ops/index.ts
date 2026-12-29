import type { WorldState } from '@/domain/schemas'
import { registerUpgrade } from '../core'
import { monthOps, opsRng } from './month'
import { seedOps, syncOps } from './sync'
import './orders'

/** Military operations (sim/ops): one list of every deployment, zone and
 *  mission in the world, the orders that start them, and what the map
 *  shows of them. */
registerUpgrade(28, (state) => { seedOps(state); syncOps(state, state.turn) })

export function advanceOps(state: WorldState, turn: number, monthEnd: boolean): void {
  syncOps(state, turn)
  if (monthEnd) monthOps(state, turn, opsRng(turn))
}
export { along, placeOf } from './geo'
export * from './core'
export * from './kinds'
export { strikeOp, upkeepOf } from './month'
export { seedOps, syncOps } from './sync'
export * from './markers'
export * from './visibility'
