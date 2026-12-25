import type { StructuredPlan, WorldState } from '@/domain/schemas'
import { advanceTurns } from './engine/turnEngine'
import { setActiveCalendarStartYear, LEGACY_START_YEAR, TICKS_PER_YEAR } from './gameDate'
import { migrateSave } from './migrateSave'
import { budgetBalancePct } from './modules/economy'
import { validateAndApply } from './validators/actionValidator'

/**
 * Looks ahead by running copies of the whole world forward -- the same
 * simulation as the game, never a separate formula. A comparison runs the
 * same chance events with and without an order, so the difference between
 * the two lines comes from the order.
 */
export const PROJECTED = [
  { id: 'gdp', label: 'GDP', unit: 'usd', up: true },
  { id: 'growth', label: 'Real growth', unit: 'pct', up: true },
  { id: 'inflation', label: 'Inflation', unit: 'pct', up: false },
  { id: 'unemployment', label: 'Unemployment', unit: 'pct', up: false },
  { id: 'debt', label: 'Public debt (% of GDP)', unit: 'pct', up: false },
  { id: 'balance', label: 'Budget balance (% of GDP)', unit: 'pct', up: true },
  { id: 'approval', label: 'Government approval', unit: 'pct', up: true },
  { id: 'stability', label: 'Stability', unit: 'score', up: true },
] as const
export type ProjectedId = (typeof PROJECTED)[number]['id']

function read(s: WorldState, id: string): number[] {
  const e = s.entities[id]
  const n = s.sim?.nations[id]
  return [e.economy.gdpUsd, n?.finance?.realGrowthPct ?? e.economy.growthRatePct, e.economy.inflationPct, e.economy.unemploymentRatePct, e.economy.debtToGdpPct, budgetBalancePct(e), n?.politics.approval ?? 50, e.government.stability]
}

/** A repeatable stream of chance for one run. */
const chance = (seed: number) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32)

export interface RunRequest {
  state: WorldState
  /** Applied to the second line; null = only look ahead. */
  plan: StructuredPlan | null
  years: number
  seed: number
}
export interface RunResult {
  turns: number[]
  /** [time][metric] */
  base: number[][]
  changed: number[][] | null
  /** Why the order could not be tried, if it couldn't. */
  refused: string | null
}

/** One paired run. `onStep` reports progress from 0 to 1. */
export function projectRun(req: RunRequest, onStep: (done: number) => void = () => {}): RunResult {
  setActiveCalendarStartYear(req.state.calendarStartYear ?? LEGACY_START_YEAR)
  const start = migrateSave(req.state)
  const id = start.playerEntityId
  let other: WorldState | null = null
  if (req.plan) {
    // As if parliament had agreed: the question is what the law would do.
    other = start
    for (const step of req.plan.steps) {
      const r = validateAndApply(other, step, start.turn)
      if (!r.ok || !r.state) return { turns: [], base: [], changed: null, refused: r.message }
      other = r.state
    }
  }
  const steps = Math.max(1, Math.round((req.years * TICKS_PER_YEAR) / 10))
  const lines = other ? 2 : 1
  const follow = (from: WorldState, line: number, turns: number[]): number[][] => {
    const rng = chance(req.seed)
    let s = from
    const out = [read(s, id)]
    if (!line) turns.push(s.turn)
    for (let i = 0; i < steps; i++) {
      const before = s.turn
      s = advanceTurns(s, 10, rng)
      if (s.turn === before) break
      out.push(read(s, id))
      if (!line) turns.push(s.turn)
      onStep((line * steps + i + 1) / (steps * lines))
    }
    return out
  }
  const turns: number[] = []
  const base = follow(start, 0, turns)
  return { turns, base, changed: other ? follow(other, 1, turns) : null, refused: null }
}

export interface Band { turn: number; mid: number; low: number; high: number }
/** Joins runs into one line per metric: the middle, lowest and highest. */
export function bandOf(runs: RunResult[], line: 'base' | 'changed', metric: ProjectedId): Band[] {
  const k = PROJECTED.findIndex((m) => m.id === metric)
  return (runs[0]?.turns ?? []).map((turn, i) => {
    const v = runs.map((r) => r[line]?.[i]?.[k]).filter((x): x is number => x != null && Number.isFinite(x)).sort((a, b) => a - b)
    const mid = v.length ? (v[Math.floor((v.length - 1) / 2)] + v[Math.ceil((v.length - 1) / 2)]) / 2 : 0
    return { turn, mid, low: v[0] ?? 0, high: v[v.length - 1] ?? 0 }
  })
}
/** What the order changes at the end, run by run: the middle difference and
 *  whether every run agrees on its direction. */
export function effectOf(runs: RunResult[], metric: ProjectedId): { mid: number; sure: boolean } | null {
  const k = PROJECTED.findIndex((m) => m.id === metric)
  const d = runs.filter((r) => r.changed?.length).map((r) => r.changed!.at(-1)![k] - r.base.at(-1)![k]).sort((a, b) => a - b)
  if (!d.length) return null
  return { mid: d[Math.floor((d.length - 1) / 2)], sure: d[0] > 0 || d[d.length - 1] < 0 }
}
