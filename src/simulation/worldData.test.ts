import { describe, it, expect } from 'vitest'
import { createNewGame } from './newGame'

describe('generated world data: disputed territory', () => {
  it("assigns Western Sahara's own provinces to ESH, not Morocco", () => {
    const state = createNewGame('USA')
    expect(state.entities.ESH.territoryRegionIds.length).toBeGreaterThan(0)
    for (const regionId of state.entities.ESH.territoryRegionIds) {
      const region = state.regions[regionId]
      expect(region.controllerId).toBe('ESH')
      expect(region.countryId).toBe('ESH')
    }
    // The two Western Sahara provinces must not still be counted as Morocco's.
    expect(state.entities.MAR.territoryRegionIds).not.toContain('MAR-3456')
    expect(state.entities.MAR.territoryRegionIds).not.toContain('MAR-3469')
  })

  it('marks every disputed entity\'s regions as disputed, contested by its claimants', () => {
    const state = createNewGame('USA')
    for (const entity of Object.values(state.entities)) {
      if (entity.kind !== 'disputed_entity') continue
      for (const regionId of entity.territoryRegionIds) {
        const region = state.regions[regionId]
        expect(region.disputed, `${entity.id} region ${regionId} should be disputed`).toBe(true)
        expect(region.contestedByIds.length, `${entity.id} region ${regionId} should have a contesting claimant`).toBeGreaterThan(0)
      }
    }
  })

  it('plays the Palestinian Authority (West Bank) and Gaza (governed by Hamas) as separate territories', () => {
    const state = createNewGame('USA')
    const pa = state.entities.PSE
    expect(pa.kind).toBe('country')
    expect(pa.name).toBe('Palestinian Authority')
    expect(pa.territoryRegionIds).toEqual(['PSE-WBK'])
    expect(state.regions['PSE-WBK'].controllerId).toBe('PSE')
    const gaza = state.entities.GAZ
    expect(gaza.name).toBe('Gaza Strip')
    // Five governorates, Gaza City the capital.
    expect(gaza.territoryRegionIds.map((id) => state.regions[id].name).sort()).toEqual(['Deir al-Balah', 'Gaza City', 'Khan Yunis', 'North Gaza', 'Rafah'])
    for (const id of gaza.territoryRegionIds) expect(state.regions[id]).toMatchObject({ countryId: 'GAZ', controllerId: 'GAZ', occupyingOrganizationId: null })
    expect(state.regions['GAZ-CITY'].isCapitalRegion).toBe(true)
    expect(state.regions['PSE-GAZA']).toBeUndefined()
    expect(state.organizations['ORG-HAMAS'].hostEntityId).toBe('GAZ')
    expect(gaza.government.headOfState).toMatch(/Hamas/)
    expect(state.organizations['ORG-PA']).toBeUndefined()
    for (const id of pa.territoryRegionIds) expect(state.regions[id].contestedByIds).toContain('ISR')
  })

  it('plays Western Sahara as a country, including the Free Zone, still claimed by Morocco', () => {
    const state = createNewGame('USA')
    const esh = state.entities.ESH
    expect(esh.kind).toBe('country')
    expect(esh.territoryRegionIds).toContain('SAH+00?')
    for (const id of esh.territoryRegionIds) {
      expect(state.regions[id].disputed).toBe(true)
      expect(state.regions[id].contestedByIds).toContain('MAR')
    }
  })
})

describe('generated world data: real leaders (scripts/data/leaders.json)', () => {
  it('gives every country a real, titled head of state', () => {
    const state = createNewGame('USA')
    for (const e of Object.values(state.entities)) {
      expect(e.government.headOfStateTitle, `${e.id} title`).toBeTruthy()
    }
  })

  it('has current officeholders (the owner-reviewed list)', () => {
    const state = createNewGame('USA')
    const g = (id: string) => state.entities[id].government
    expect(g('USA').headOfState).toBe('Donald Trump')
    expect(g('DEU').headOfGovernment).toBe('Friedrich Merz')
    expect(g('GBR').headOfGovernment).toBe('Andy Burnham')
    expect(g('ISR').headOfGovernment).toBe('Gadi Eisenkot')
    expect(g('UKR').headOfState).toBe('Volodymyr Zelenskyy')
    expect(g('PSE').headOfState).toBe('Mahmoud Abbas')
    expect(g('ESH').headOfState).toBe('Brahim Ghali')
    expect(g('HUN').headOfGovernment).toBe('Péter Magyar')
    expect(g('CHL').headOfState).toBe('José Antonio Kast')
  })
})

describe('generated world data: who holds power', () => {
  it('labels every leader, with ceremonial and executive roles where expected', () => {
    const state = createNewGame('USA')
    const g = (id: string) => state.entities[id].government
    for (const e of Object.values(state.entities)) expect(e.government.headOfStateRole, e.id).toBeTruthy()
    expect(g('GBR').headOfStateRole).toBe('ceremonial')
    expect(g('GBR').headOfGovernmentRole).toBe('power')
    expect(g('ISR').headOfStateRole).toBe('ceremonial')
    expect(g('DEU').headOfStateRole).toBe('mostly_ceremonial')
    expect(g('USA').headOfStateRole).toBe('power')
    expect(g('FRA').headOfStateRole).toBe('power')
    expect(g('FRA').headOfGovernmentRole).toBe('shared')
    expect(g('CHN').powerNote).toMatch(/Communist Party/)
  })
})

describe('generated world data: real parties (scripts/data/parties.json)', () => {
  it('gives every country a real party system with at most one ruling party', () => {
    const state = createNewGame('USA')
    for (const e of Object.values(state.entities)) {
      expect(e.government.partySystem, e.id).toBeTruthy()
      expect(e.parties.filter((p) => p.ruling).length, e.id).toBeLessThanOrEqual(1)
      if (e.government.rulingPartyId) expect(e.parties.find((p) => p.id === e.government.rulingPartyId)?.ruling, e.id).toBe(true)
    }
  })

  it('has real parties and governing parties', () => {
    const state = createNewGame('USA')
    const ruling = (id: string) => state.entities[id].parties.find((p) => p.ruling)?.name
    expect(ruling('DEU')).toMatch(/Christian Democratic Union/)
    expect(ruling('ISR')).toMatch(/Yashar/)
    expect(ruling('FRA')).toMatch(/Ensemble/)
    expect(ruling('IND')).toMatch(/Bharatiya Janata/)
    expect(state.entities.CHN.government.partySystem).toBe('summary')
    expect(state.entities.SAU.government.partySystem).toBe('none')
    expect(state.entities.SAU.parties).toHaveLength(0)
  })
})
