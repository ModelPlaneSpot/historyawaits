import { describe, it, expect } from 'vitest'
import { produce } from 'immer'
import { createNewGame } from './newGame'
import { migrateSave } from './migrateSave'
import type { WorldState } from '@/domain/schemas'

/** A save as the game wrote it before real leaders existed. */
function oldSave(): WorldState {
  return produce(createNewGame('USA'), (d) => {
    for (const e of Object.values(d.entities)) {
      e.government.headOfState = 'Farid Rahman'
      delete e.government.headOfStateTitle
      delete e.government.headOfGovernment
      delete e.government.headOfGovernmentTitle
    }
    const legacy = d as unknown as { sanctions?: unknown; igpt?: unknown }
    delete legacy.sanctions
    delete legacy.igpt
  })
}

describe('migrateSave', () => {
  it('replaces the old generated leader names with the real ones', () => {
    const migrated = migrateSave(oldSave())
    expect(migrated.entities.DEU.government.headOfState).toBe('Frank-Walter Steinmeier')
    expect(migrated.entities.DEU.government.headOfGovernment).toBe('Friedrich Merz')
    expect(migrated.entities.USA.government.headOfStateTitle).toBe('President of the United States')
    expect(migrated.sanctions).toEqual({})
    expect(migrated.igpt.autopilot).toBe(false)
  })

  it('leaves a save that already has real leaders untouched', () => {
    const current = produce(createNewGame('USA'), (d) => {
      d.entities.FRA.government.headOfState = 'France Military Council'
      d.entities.FRA.government.headOfStateTitle = 'Military junta'
    })
    expect(migrateSave(current).entities.FRA.government.headOfState).toBe('France Military Council')
  })
})

describe('migrateSave: map colors', () => {
  it('brings the current country colors to an existing save', () => {
    const save = produce(createNewGame('USA'), (d) => {
      d.entities.DEU.mapColor = '#151515'
    })
    expect(migrateSave(save).entities.DEU.mapColor).toBe('#858585')
  })
})

describe('migrateSave: parties', () => {
  it('replaces the old generated parties with the real ones', () => {
    const save = produce(createNewGame('USA'), (d) => {
      d.entities.DEU.parties = [
        { id: 'party-0', name: 'Progressive Front', ideology: { economicLeft: 50, socialLiberal: 50, nationalism: 50 }, approval: 55, ruling: true },
        { id: 'party-1', name: 'National Unity', ideology: { economicLeft: 50, socialLiberal: 50, nationalism: 50 }, approval: 16, ruling: false },
      ]
    })
    const migrated = migrateSave(save)
    expect(migrated.entities.DEU.parties[0].name).toMatch(/Christian Democratic Union/)
  })
})
