import type { NationPower, WorldState } from '@/domain/schemas'
import { registerNationUpgrade, registerUpgrade } from '../core'
import { newRound, orderOf, type Round } from './base'
import { advancePowers, regionalLeaders, seedAlignment, seedRivalries } from './blocs'
import { advanceCoalition } from './coalition'
import { advanceForcesOrder, seedForces } from './forces'
import { advanceLeaders } from './leaders'
import { advanceNations, livingIndex, pickAmbition, startingAxis } from './nation'
import { advancePacts } from './pacts'
import { advanceSupply } from './supply'
import { advanceUn, electSeats, unOf } from './un'
import './assembly'
import { hash01 } from '../ids'

/**
 * The world order (sim/order): leaders with a character, power blocs,
 * influence, rivalries, doctrines and readiness, arms deals, straits and
 * supply chains, the United Nations, secret pacts, ultimatums, national
 * ambitions and political course. One monthly round, right before the AI
 * decides (engine/turnEngine.ts).
 */
const blank = (): NationPower => ({ ties: {}, roots: {}, bloc: null, blocSince: 0, axis: { liberty: 50, market: 50, nation: 50 }, ambition: null, past: [], arms: { home: 0, from: {}, plan: null }, talent: { index: 100, net: 0, programme: false }, living: 50, living0: 50, leaderId: null })

registerNationUpgrade(21, (state, e, n) => {
  if (n.power) return
  const p = blank()
  p.axis = startingAxis(e)
  p.blocSince = state.turn
  p.living = p.living0 = livingIndex(state, e)
  n.power = p
  // A country born later starts with a leader and an army of its own.
  if ((state.sim?.version ?? 0) >= 21) seedForces({ ...newRound(state, state.turn, () => 0.5), alive: [e] })
})
registerUpgrade(21, (state) => {
  const r: Round = newRound(state, state.turn, () => 0.5)
  orderOf(state)
  seedAlignment(r)
  seedRivalries(r)
  seedForces(r)
  regionalLeaders(r)
  advanceLeaders(r)
  if (unOf(state)?.active) electSeats(state, state.turn)
  let k = 0
  const luck = () => hash01(`ambition|${k++}`)
  for (const e of r.alive) { const pw = state.sim!.nations[e.id]?.power; if (pw && !e.isPlayerControlled) pw.ambition ??= pickAmbition(state, e, state.turn, luck) }
})

export function advanceOrder(state: WorldState, turn: number, rng: () => number): void {
  const r = newRound(state, turn, rng)
  advanceLeaders(r)
  advancePowers(r)
  advanceForcesOrder(r)
  advanceSupply(r)
  advancePacts(r)
  advanceUn(r)
  advanceNations(r)
  advanceCoalition(state, turn)
}

export * from './base'
export * from './blocs'
export * from './leaders'
export * from './forces'
export * from './supply'
export * from './un'
export * from './assembly'

export * from './votingRecord'
export * from './pacts'
export * from './nation'
export * from './coalition'
export * from './desk'
export { orderBias } from './bias'
