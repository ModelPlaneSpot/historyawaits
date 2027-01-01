import type { Formation, WorldEntity, WorldState } from '@/domain/schemas'
import { clamp } from '../ids'

/** What formations and supply mean in battle. Kept apart from the rest of
 *  sim/mil, because the front (modules/front.ts) reads it all the time. */
export const formationsOf = (s: WorldState, id: string): Formation[] => s.sim?.mil?.formations[id] ?? []
export const isStaff = (f: Formation): boolean => f.branch === 'staff'
export const isLand = (f: Formation): boolean => f.kind !== 'air_wing' && !isStaff(f)
export const arrived = (f: Formation): boolean => !f.move
export const menOf = (e: WorldEntity | undefined, f: Formation): number => (e && f.kind !== 'air_wing' ? Math.round(e.military.personnelActive * f.share) : 0)

/** Soldiers of `id` that stand in a region. */
export function guardMen(s: WorldState, id: string, regionId: string): number {
  let n = 0
  for (const f of formationsOf(s, id)) if (f.regionId === regionId && arrived(f) && isLand(f)) n += menOf(s.entities[id], f) * (0.5 + f.supply / 150)
  return n
}
/** Soldiers of `id` gathered in any of these regions. */
export function massedMen(s: WorldState, id: string, regionIds: string[]): number {
  let n = 0
  for (const f of formationsOf(s, id)) if (arrived(f) && isLand(f) && regionIds.includes(f.regionId)) n += menOf(s.entities[id], f) * (0.5 + f.supply / 150)
  return n
}
/** Troops without fuel, shells and food fight worse: 1 at the usual supply
 *  of 75, down to 0.82 when nothing gets through. */
export const supplyFactor = (e: WorldEntity): number => clamp(0.82 + (e.military.supplied ?? 75) * 0.0024, 0.82, 1.05)
/** Whether an army can keep an offensive going at all. */
export const canCampaign = (e: WorldEntity): boolean => (e.military.supplied ?? 75) >= 35 && (e.military.forces?.munitions ?? 60) >= 12 && (e.military.ready?.overall ?? 60) >= 25
