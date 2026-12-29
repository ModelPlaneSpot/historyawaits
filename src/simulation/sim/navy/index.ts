import { registerUpgrade } from '../core'
import { seedFleets } from './fleets'
import './orders'

/** Fleets at sea (sim/navy): seas and sea lanes, the world's fleets, what
 *  they do, and the player's orders for them. */
registerUpgrade(25, (state) => seedFleets(state))

/** The navy draws its own dice, so adding fleets leaves the rest of the
 *  world's chances as they were. */
export function navyRng(turn: number): () => number {
  let s = (Math.imul(turn + 1, 2654435761) ^ 0x5bd1e995) >>> 0
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32)
}

export * from './seas'
export * from './fleets'
