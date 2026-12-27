import type { WorldState } from '@/domain/schemas'
import { registerUpgrade } from '../core'
import { newRound } from '../order/base'
import { advanceEmbassies, advanceScholarships, advanceVisas, planVisits, runVisits, seedEmbassies, seedScholarships } from './abroad'
import { advanceDays, advanceMourning, advanceReshuffles, advanceWorks, takeMarks } from './home'
import { advanceAid, advanceNotes, advanceStatements } from './words'
import { lifeOf } from './store'

/** Public and diplomatic life: small things that make the world feel lived
 *  in, each tied to real figures (engine/turnEngine.ts, stage 'life'). */
registerUpgrade(22, (state) => {
  const life = lifeOf(state)
  if (!Object.keys(life.posts).length) seedEmbassies(state)
  if (!life.scholarships.length) seedScholarships(state)
})

export function advanceLife(state: WorldState, turn: number, monthEnd: boolean, rng: () => number): void {
  const r = newRound(state, turn, rng)
  // A country born this very round has no records yet; it joins next month.
  r.alive = r.alive.filter((e) => state.sim!.nations[e.id])
  r.news = monthEnd ? 3 : 1
  runVisits(r)
  advanceDays(r)
  advanceMourning(r)
  if (!monthEnd) return
  advanceEmbassies(r)
  advanceVisas(r)
  advanceScholarships(r)
  planVisits(r)
  advanceNotes(r)
  advanceStatements(r)
  advanceAid(r)
  advanceWorks(r)
  advanceReshuffles(r)
  takeMarks(r)
}

export * from './store'
export * from './days'
export * from './abroad'
export * from './words'
export * from './home'
