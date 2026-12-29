import type { WorldState } from '@/domain/schemas'
import { registerUpgrade } from '../core'
import { newRound } from '../order/base'
import { round } from '../ids'
import { conductOf } from '../relations'
import { publish, type Day } from '../diary/base'
import { allianceRows, charges, invitations, mediations, policyChanges, recognition, seedRecognition, trustNews } from './abroad'
import { alerts, doctrines, exportReport, fleets, personnelReport, renewals, seedFleets } from './forces'
import { cabinetMarks, inquiries, ministers, partyPacts, polls, promises, regionalVotes, successions } from './home'
import { bankruptcyRisk, currencies, currencyNews, debtMilestones, forecasts, industryReport, investmentNews, labour, moves, riskNews } from './economy'
import { censusCalls, flags, growCapitals, museumLoans, seedCapitals, seedUniversities, sympathy, universities } from './world'
import { affairsOf } from './store'

/** Public affairs: forty further things that happen between and inside
 *  countries. Each reads the state of the world and has a small, real effect
 *  (engine/turnEngine.ts, stage 'affairs', once a month). */
registerUpgrade(25, (state) => {
  const a = affairsOf(state)
  a.seen = Math.max(a.seen, state.turn)
  seedRecognition(state)
  seedFleets(state)
  seedCapitals(state)
  seedUniversities(state)
  for (const e of Object.values(state.entities)) {
    if (!state.sim!.nations[e.id]) continue
    a.regimes[e.id] ??= e.government.type
    if (e.military.doctrine) a.doctrines[e.id] ??= e.military.doctrine
    a.trust[e.id] ??= round(conductOf(state, e.id).credibility, 1)
    a.risk[e.id] ??= bankruptcyRisk(state, e.id).score
  }
  for (const c of currencies(state)) a.currencySeen[c.code] ??= c.perUsd
})

const IN_ORDER = [
  trustNews, policyChanges, mediations, allianceRows, charges, invitations,
  alerts, renewals, doctrines, exportReport, personnelReport, fleets,
  ministers, cabinetMarks, regionalVotes, partyPacts, promises, polls, inquiries, successions,
  debtMilestones, investmentNews, riskNews, industryReport, moves, labour, forecasts, currencyNews,
  growCapitals, universities, museumLoans, censusCalls, sympathy,
]
export function advanceAffairs(state: WorldState, turn: number, rng: () => number): void {
  const a = affairsOf(state)
  const r: Day = { ...newRound(state, turn, rng), from: Math.min(a.seen, turn - 1), picks: [] }
  // A country born this very round has no records yet; it joins next month.
  r.alive = r.alive.filter((e) => state.sim!.nations[e.id])
  const before = { ...a.regimes }
  recognition(r)
  flags(r, before)
  for (const f of IN_ORDER) f(r)
  publish(r, 3)
  a.seen = turn
  for (const l of [a.trust, a.policies, a.regimes, a.doctrines, a.risk, a.recognized] as Record<string, unknown>[]) for (const id of Object.keys(l)) if (!state.entities[id]) delete l[id]
}

export * from './store'
export * from './data'
export * from './abroad'
export * from './forces'
export * from './home'
export * from './economy'
export * from './world'
export { affairsOrder, AFFAIRS_ORDERS, designIn } from './orders'
