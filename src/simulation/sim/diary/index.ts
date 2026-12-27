import type { WorldState } from '@/domain/schemas'
import { registerUpgrade } from '../core'
import { newRound } from '../order/base'
import { round } from '../ids'
import { yearOf, publish, type Day } from './base'
import { diaryOf } from './store'
import { ambassadors, anniversaries, condolences, congratulations, delegations, disagreements, ministersMeet, phoneCalls, positions, pressConferences } from './diplomacy'
import { defenceBudgets, defenceMinisters, deliveries, inspections, patrols, recruitment, retirements, techTests } from './forces'
import { budgets, delays, factories, headquarters, sites, tourismDrives } from './economy'
import { censuses, cups, feastsAbroad, festivals } from './society'

/** The world diary: thirty small kinds of news, each drawn from the state of
 *  the world and each with a small, real effect (engine/turnEngine.ts, stage
 *  'diary', once a month). */
registerUpgrade(23, (state) => {
  const d = diaryOf(state)
  d.seen = Math.max(d.seen, state.turn)
  if (!d.budgetYear) d.budgetYear = yearOf(state.turn) - (state.turn ? 0 : 1)
  for (const e of Object.values(state.entities)) d.defencePct[e.id] ??= round(e.economy.militarySpendingPctOfGdp, 2)
})

const KINDS_IN_ORDER = [
  deliveries, sites, delays, recruitment, budgets, defenceBudgets, defenceMinisters, congratulations, condolences, positions, anniversaries, censuses, cups, feastsAbroad,
  ministersMeet, ambassadors, disagreements, pressConferences, phoneCalls, delegations, inspections, retirements, patrols, techTests, factories, headquarters, tourismDrives, festivals,
]
export function advanceDiary(state: WorldState, turn: number, rng: () => number): void {
  const d = diaryOf(state)
  const r: Day = { ...newRound(state, turn, rng), from: Math.min(d.seen, turn - 1), picks: [] }
  // A country born this very round has no records yet; it joins next month.
  r.alive = r.alive.filter((e) => state.sim!.nations[e.id])
  for (const f of KINDS_IN_ORDER) f(r)
  publish(r, 3)
  d.seen = turn
  for (const id of Object.keys(d.defencePct)) if (!state.entities[id]) delete d.defencePct[id]
}

export * from './store'
export * from './data'
export { basesOf, countOf, recruitingNow } from './forces'
export { anniversariesIn, wonRecently } from './diplomacy'
export { freeLinks, budgetView } from './economy'
export { nextCensus } from './society'
export { yearOf } from './base'
