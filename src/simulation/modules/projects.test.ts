import { describe, expect, it } from 'vitest'
import { produce } from 'immer'
import type { StructuredAction, WorldState } from '@/domain/schemas'
import { createNewGame } from '../newGame'
import { advanceTurns } from '../engine/turnEngine'
import { validateAndApply } from '../validators/actionValidator'
import { migrateSave } from '../migrateSave'
import { PROJECTS, advanceProjects, ticksForMonths } from './projects'

const order = (state: WorldState, actor: string, type: string, quantity: number | null): ReturnType<typeof validateAndApply> =>
  validateAndApply(state, { actor, action: 'start_project', target: null, organization: null, treatyType: null, quantity, unit: null, percent: null, note: type } as StructuredAction, state.turn)

/** Runs only the project step for one country at `turn`. */
const settle = (state: WorldState, id: string, turn: number) => produce(state, (d) => advanceProjects(d, d.entities[id], turn))

describe('construction projects', () => {
  it('10 factories: $4B paid now, no effect until completion, then GDP and jobs rise', () => {
    const s0 = createNewGame('DEU', 2027)
    const r = order(s0, 'DEU', 'factory', 10)
    expect(r.ok).toBe(true)
    const s1 = r.state!
    expect(s1.entities.DEU.economy.treasuryUsd).toBeCloseTo(s0.entities.DEU.economy.treasuryUsd - 4e9, -3)
    const due = s1.entities.DEU.projects![0].completeTurn
    expect(due).toBe(ticksForMonths(18))

    const early = settle(s1, 'DEU', due - 1)
    expect(early.entities.DEU.projects![0].status).toBe('in_progress')
    expect(early.entities.DEU.economy.gdpUsd).toBe(s1.entities.DEU.economy.gdpUsd)

    const done = settle(s1, 'DEU', due)
    expect(done.entities.DEU.projects![0].status).toBe('completed')
    expect(done.entities.DEU.built?.factory).toBe(10)
    expect(done.entities.DEU.economy.gdpUsd - s1.entities.DEU.economy.gdpUsd).toBeCloseTo(PROJECTS.factory.gdpUsd * 10, -3)
    expect(done.entities.DEU.economy.unemploymentRatePct).toBeLessThan(s1.entities.DEU.economy.unemploymentRatePct)
    expect(done.news.some((n) => /Germany Completes 10 factories/i.test(n.headline))).toBe(true)
  })

  it('the turn engine completes projects as time passes', () => {
    const s1 = order(createNewGame('USA', 2027), 'USA', 'submarine', 2).state!
    // Pull the due date forward so one tick is enough.
    const due = produce(s1, (d) => {
      d.entities.USA.projects![0].completeTurn = 1
    })
    const ships = due.entities.USA.military.equipment.ships
    const after = advanceTurns(due, 1, () => 0.5)
    expect(after.entities.USA.projects![0].status).toBe('completed')
    expect(after.entities.USA.built?.submarine).toBe(2)
    expect(after.entities.USA.military.equipment.ships).toBeGreaterThanOrEqual(ships + 2 - 1) // +2 new, at most 1 lost to wear in a tick
  })

  it('geography and industrial limits are enforced', () => {
    const s0 = createNewGame('USA', 2027)
    expect(order(s0, 'CHE', 'naval_base', 1).message).toMatch(/no coastline/)
    expect(order(s0, 'FJI', 'aircraft_carrier', 1).message).toMatch(/lacks the shipyards/)
    expect(order(s0, 'NRU', 'factory', 100).message).toMatch(/treasury holds/)
    expect(order(s0, 'USA', 'factory', 100000).message).toMatch(/at most/)
  })

  it('cancelling refunds half the cost', () => {
    const s0 = createNewGame('USA', 2027)
    const s1 = order(s0, 'USA', 'aircraft_carrier', 1).state!
    const r = validateAndApply(s1, { actor: 'USA', action: 'cancel_project', target: null, organization: null, treatyType: null, quantity: null, unit: null, percent: null, note: 'aircraft_carrier' }, 0)
    expect(r.ok).toBe(true)
    expect(r.state!.entities.USA.economy.treasuryUsd).toBeCloseTo(s0.entities.USA.economy.treasuryUsd - 6.5e9, -3)
    expect(r.state!.entities.USA.projects![0].status).toBe('cancelled')
  })

  it('projects survive save/load', () => {
    const s1 = order(createNewGame('USA', 2027), 'USA', 'railway', 300).state!
    const reloaded = migrateSave(structuredClone(s1))
    expect(reloaded.entities.USA.projects).toEqual(s1.entities.USA.projects)
  })
})
