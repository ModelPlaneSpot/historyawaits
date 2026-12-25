import { describe, expect, it } from 'vitest'
import { produce } from 'immer'
import { createNewGame } from './newGame'
import { migrateSave } from './migrateSave'
import { fallbackParser } from '@/command/fallbackParser'
import { executePlayerOrder } from './playerOrders'
import { WorldState } from '@/domain/schemas'
import type { Region, WorldState as WS } from '@/domain/schemas'

/** A save in the pre-split model: Gaza is region PSE-GAZA of the PA, held by Hamas. */
function oldSave(player: string, holder = 'ORG-HAMAS', keepGazEntity = false): WS {
  return produce(createNewGame(player, 2027), (d) => {
    const govs = Object.keys(d.regions).filter((id) => d.regions[id].countryId === 'GAZ')
    const sample = d.regions[govs[0]]
    for (const id of govs) delete d.regions[id]
    const owner = keepGazEntity ? 'GAZ' : 'PSE'
    d.regions['PSE-GAZA'] = { ...(sample as Region), id: 'PSE-GAZA', name: 'Gaza Strip', countryId: owner, controllerId: holder === 'ORG-HAMAS' ? owner : holder, occupyingOrganizationId: holder === 'ORG-HAMAS' && !keepGazEntity ? 'ORG-HAMAS' : null }
    if (keepGazEntity) {
      d.entities.GAZ.territoryRegionIds = ['PSE-GAZA']
    } else {
      delete d.entities.GAZ
      delete d.sim!.nations.GAZ
      for (const e of Object.values(d.entities)) e.relations = e.relations.filter((r) => r.otherEntityId !== 'GAZ')
      d.entities.PSE.territoryRegionIds.push('PSE-GAZA')
      d.entities.PSE.population.total += 2_100_000
      d.organizations['ORG-HAMAS'].hostEntityId = 'PSE'
      d.organizations['ORG-HAMAS'].controlsRegionIds = ['PSE-GAZA']
    }
    if (holder !== 'ORG-HAMAS') d.entities[holder].territoryRegionIds.push('PSE-GAZA')
  })
}

const govs = (s: WS) => Object.keys(s.regions).filter((id) => s.regions[id].countryId === 'GAZ')

describe('old saves: Gaza as its own territory', () => {
  it('turns the PA region held by Hamas into the Gaza Strip with five governorates', () => {
    const s = migrateSave(oldSave('ISR'))
    expect(s.regions['PSE-GAZA']).toBeUndefined()
    expect(s.entities.GAZ.name).toBe('Gaza Strip')
    expect(s.entities.GAZ.government.headOfState).toMatch(/Hamas/)
    expect(govs(s)).toHaveLength(5)
    for (const id of govs(s)) expect(s.regions[id].controllerId).toBe('GAZ')
    expect([...s.entities.GAZ.territoryRegionIds].sort()).toEqual([...govs(s)].sort())
    expect(s.entities.PSE.territoryRegionIds).toEqual(['PSE-WBK'])
    expect(s.organizations['ORG-HAMAS'].hostEntityId).toBe('GAZ')
    expect(s.organizations['ORG-HAMAS'].controlsRegionIds).toEqual([])
    expect(s.entities.ISR.relations.some((r) => r.otherEntityId === 'GAZ')).toBe(true)
    expect(s.sim!.nations.GAZ).toBeTruthy()
    expect(s.entities.PSE.population.total).toBeLessThan(4_000_000)
    expect(() => WorldState.parse(s)).not.toThrow()
  })

  it('keeps an occupation: Gaza held by Israel stays held by Israel', () => {
    const s = migrateSave(oldSave('ISR', 'ISR'))
    for (const id of govs(s)) expect(s.regions[id].controllerId).toBe('ISR')
    expect(s.entities.ISR.territoryRegionIds).toEqual(expect.arrayContaining(govs(s)))
  })

  it('splits the single-region Gaza of later saves into governorates', () => {
    const s = migrateSave(oldSave('ISR', 'ORG-HAMAS', true))
    expect(govs(s)).toHaveLength(5)
    expect(s.entities.GAZ.territoryRegionIds).toHaveLength(5)
    expect(s.regions['PSE-GAZA']).toBeUndefined()
  })

  it('after conversion, "attack Hamas" is a war on Gaza, not refused as non-state', async () => {
    const s = migrateSave(oldSave('ISR'))
    const r = await fallbackParser.parse('attack hamas', { worldState: s, playerEntityId: 'ISR', lastEntityId: null, lastRegionId: null } as never)
    const x = executePlayerOrder(s, r.plan!, 'attack hamas')
    expect(x.ok).toBe(true)
    expect(Object.values(x.state!.wars).some((w) => w.active && w.defenderIds.includes('GAZ'))).toBe(true)
  })

  it('leaves current saves alone', () => {
    const s = createNewGame('ISR', 2027)
    const m = migrateSave(s)
    expect(govs(m)).toEqual(govs(s))
    expect(m.entities.GAZ.population.total).toBe(s.entities.GAZ.population.total)
  })
})
