import type { WorldEntity, WorldState } from '@/domain/schemas'
import { defenceBudgetUsd } from '../../modules/military'
import { alertCost, alertOf, setAlert } from '../affairs/forces'
import { affairsOf } from '../affairs/store'
import { enemiesOf } from '../geopolitics'
import { clamp, round } from '../ids'
import { opinionOf } from '../negotiation'
import { heatBetween } from '../order/blocs'
import { neighboursOf } from '../ops/geo'
import { areAllied } from '../relations'
import { arrived, formationsOf, isLand } from './field'

/**
 * How ready a country keeps its forces, in five steps. It is read from what
 * the game already keeps: the state of alert (sim/affairs), mobilization
 * and whether the country is at war; only the quiet peacetime routine is a
 * setting of its own.
 */
export const POSTURES = ['peaceful', 'normal', 'elevated', 'high', 'wartime'] as const
export type Posture = (typeof POSTURES)[number]
export const POSTURE: Record<Posture, { name: string; text: string; alert: number; floor: number }> = {
  peaceful: { name: 'Peaceful', text: 'Little training and few troops on duty. Saves about 4% of the defence budget, but equipment and skills slowly suffer.', alert: 0, floor: 10 },
  normal: { name: 'Normal readiness', text: 'The usual training and watch.', alert: 0, floor: 10 },
  elevated: { name: 'Elevated readiness', text: 'More units on call and more patrols. Costs 3% more; neighbours take note.', alert: 1, floor: 18 },
  high: { name: 'High alert', text: 'Leave is cancelled and units stand ready to move. Costs 6% more and worries the neighbours.', alert: 2, floor: 32 },
  wartime: { name: 'Wartime mobilization', text: 'Reservists are called up and the whole country prepares. Costs 9% more, weighs on the economy and alarms everyone nearby.', alert: 3, floor: 65 },
}
export const levelOf = (p: Posture): number => POSTURES.indexOf(p)
export function postureOf(s: WorldState, id: string): Posture {
  const e = s.entities[id]
  const a = alertOf(s, id)?.level ?? 0
  const war = enemiesOf(s, id).length > 0
  if (a >= 3 || (war && (e?.military.mobilizationLevel ?? 0) >= 45)) return 'wartime'
  if (a === 2 || war) return 'high'
  if (a === 1) return 'elevated'
  return e?.military.calm ? 'peaceful' : 'normal'
}
/** Changes the posture; returns the neighbours it worried. */
export function setPosture(s: WorldState, id: string, p: Posture, why: string, turn: number, ticks = 122): string[] {
  const m = s.entities[id].military
  m.calm = p === 'peaceful'
  const seen = setAlert(s, id, POSTURE[p].alert, why, turn, ticks)
  if (levelOf(p) <= 1) m.mobilizationLevel = enemiesOf(s, id).length ? m.mobilizationLevel : 10
  else m.mobilizationLevel = Math.max(m.mobilizationLevel, POSTURE[p].floor)
  return seen
}
export const postureCost = (e: WorldEntity, p: Posture): number => (p === 'peaceful' ? -Math.round((defenceBudgetUsd(e) * 0.04) / 12) : alertCost(e, POSTURE[p].alert))

/** What a neighbour is doing that a government has to answer, if anything. */
export interface Worry { id: string; level: 1 | 2; why: string }
export function worryOf(s: WorldState, id: string, around: string[]): Worry | null {
  let best: Worry | null = null
  const consider = (w: Worry) => { if (!best || w.level > best.level) best = w }
  for (const o of around) {
    if (areAllied(s, id, o)) continue
    const name = s.entities[o].name
    const op = opinionOf(s, id, o)
    const heat = heatBetween(s, id, o)
    const massed = formationsOf(s, o).filter((f) => isLand(f) && arrived(f) && ['border', 'exercise'].includes(f.task) && f.foeId === id).length
    if (massed >= 2 && op < 20) consider({ id: o, level: op < -35 || heat > 60 ? 2 : 1, why: `${name} is gathering troops near the border` })
    if (op > -20 && heat < 40) continue
    const p = levelOf(postureOf(s, o))
    const fighting = enemiesOf(s, o).length > 0 && !enemiesOf(s, id).length
    if (p >= 4 && !fighting) consider({ id: o, level: 2, why: `${name} is mobilizing` })
    else if (p >= 3 && op < -35) consider({ id: o, level: 1, why: fighting ? `${name} is at war close to the border` : `the forces of ${name} are on high alert` })
  }
  return best
}
/** Monthly, for every country: alert keeps people under arms; the quiet
 *  routine saves money and costs readiness. Governments answer what their
 *  neighbours do. Returns who raised its posture, for the news. */
export function postureMonth(s: WorldState, e: WorldEntity, turn: number, mayRaise: boolean): { worry: Worry | null; raised: Posture | null } {
  const m = e.military
  const p = postureOf(s, e.id)
  if (levelOf(p) >= 2 && alertOf(s, e.id)) m.mobilizationLevel = Math.max(m.mobilizationLevel, POSTURE[p].floor)
  if (p === 'peaceful') {
    e.economy.treasuryUsd -= postureCost(e, p)
    if (m.ready) m.ready.overall = round(clamp(m.ready.overall - (m.ready.overall > 50 ? 1.2 : 0), 0, 100), 1)
  } else if (p === 'wartime' && !enemiesOf(s, e.id).length) e.economy.gdpUsd *= 0.9995 // workers in uniform
  if (e.isPlayerControlled || m.personnelActive < 5000 || enemiesOf(s, e.id).length) return { worry: null, raised: null }
  const worry = worryOf(s, e.id, neighboursOf(s, e.id))
  if (!worry) return { worry, raised: null }
  if (m.calm) m.calm = false
  const n = s.sim!.nations[e.id]
  const now = alertOf(s, e.id)?.level ?? 0
  if (!mayRaise || !n || now >= worry.level || turn - (n.bonuses.turn_alert ?? -9999) < 90) return { worry, raised: null }
  n.bonuses.turn_alert = turn
  const to: Posture = worry.level === 2 ? 'high' : 'elevated'
  setPosture(s, e.id, to, worry.why, turn, 60)
  return { worry, raised: to }
}
/** Neutral countries with nobody to fear keep the quiet routine. */
export function startCalm(s: WorldState): void {
  for (const e of Object.values(s.entities)) if (e.military.calm === undefined) e.military.calm = e.id !== s.playerEntityId && e.military.personnelActive < 30000 && !affairsOf(s).alerts[e.id] && !enemiesOf(s, e.id).length && e.economy.militarySpendingPctOfGdp < 1
}
