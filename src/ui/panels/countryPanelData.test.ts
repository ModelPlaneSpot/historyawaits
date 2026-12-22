import { describe, it, expect } from 'vitest'
import { parseBranches, partySupport } from './countryPanelData'

const party = (name: string, approval: number, ruling = false) => ({ id: name, name, ideology: { economicLeft: 50, socialLiberal: 50, nationalism: 50 }, approval, ruling })

describe('partySupport', () => {
  it('accounts for the rest as other parties & independents', () => {
    const rows = partySupport([party('National Unity', 51, true), party('Progressive Front', 35)])
    expect(rows).toEqual([
      { name: 'National Unity', ruling: true, pct: 51 },
      { name: 'Progressive Front', ruling: false, pct: 35 },
      { name: 'Other parties & independents', ruling: false, pct: 14 },
    ])
  })

  it('scales ratings that overshoot 100% and always sums to exactly 100', () => {
    const rows = partySupport([party('A', 55.4), party('B', 50.3), party('C', 25.1)])
    expect(rows.reduce((s, r) => s + r.pct, 0)).toBe(100)
    expect(rows.map((r) => r.name)).toEqual(['A', 'B', 'C'])
  })
})

describe('parseBranches', () => {
  it('splits the Factbook forces line into branches, keeping parentheses intact', () => {
    expect(
      parseBranches('Federal Armed Forces (Bundeswehr): German Army (Deutsche Heer), German Navy (Deutsche Marine, includes naval air arm), German Air Force (Deutsche Luftwaffe) (2025)'),
    ).toEqual(['German Army (Deutsche Heer)', 'German Navy (Deutsche Marine, includes naval air arm)', 'German Air Force (Deutsche Luftwaffe)'])
  })

  it('returns null for text that is not a list', () => {
    expect(parseBranches('no regular military forces (2025)')).toBeNull()
  })
})
