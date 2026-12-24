import type { WorldState } from '@/domain/schemas'

/** Ids that stay unique across save/load (the counter is part of the save). */
export function nextSimId(state: WorldState, prefix: string): string {
  const sim = state.sim!
  sim.nextId += 1
  return `${prefix}${sim.nextId.toString(36)}`
}

/** Stable 0..1 hash of a string: deterministic per-country variation
 *  (doctrine, traits, starting values) that doesn't depend on load order. */
export function hash01(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 100000) / 100000
}

export const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))
export const drift = (current: number, target: number, rate: number): number => current + (target - current) * rate
export const round = (v: number, digits = 2): number => {
  const f = 10 ** digits
  return Math.round(v * f) / f
}
