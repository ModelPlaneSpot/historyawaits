import type { WorldState } from '@/domain/schemas'
import { fallbackParser } from '@/command/fallbackParser'
import { createNewGame } from '../newGame'
import { executePlayerOrder } from '../playerOrders'

/** Helpers shared by the tests of the newer systems. */
export const seeded = (seed = 11) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
export const game = (id = 'ISR'): WorldState => createNewGame(id, 2027)
export const parse = async (text: string, s: WorldState) => {
  const r = await fallbackParser.parse(text, { worldState: s, playerEntityId: s.playerEntityId, selectedRegionId: null, lastEntityId: null, lastRegionId: null } as never)
  return r.plan?.steps[0]
}
/** Runs a typed order the way the game does. */
export const say = async (text: string, s: WorldState) => {
  const a = await parse(text, s)
  if (!a) throw new Error(`not understood: ${text}`)
  return { a, r: executePlayerOrder(s, { steps: [a] }) }
}
export const edit = (s: WorldState, fn: (d: WorldState) => void): WorldState => { const d = structuredClone(s); fn(d); return d }
export const nat = (s: WorldState) => s.sim!.nations[s.playerEntityId]
export const me = (s: WorldState) => s.entities[s.playerEntityId]
/** No elected parliament: orders take effect at once. */
export const direct = (s: WorldState) => edit(s, (d) => { nat(d).politics.seats = {} })
