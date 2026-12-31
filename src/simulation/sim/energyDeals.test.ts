import { describe, expect, it } from 'vitest'
import { adjustOpinion } from '../modules/diplomacy'
import { advanceMarkets } from './markets'
import { edit, game, seeded } from './testkit'
import { activeEnergyDeals, advanceEnergyDeals, signEnergyDeal, supplyRefusal } from './energyDeals'
import { GOOD_INDEX } from './goods'

describe('energy supply agreements', () => {
  const s = game('DEU')
  it('an exporter on good terms agrees; a rival or a non-exporter does not', () => {
    expect(supplyRefusal(s, 'NOR', 'DEU', 'gas')).toBeNull()
    expect(supplyRefusal(s, 'FRA', 'DEU', 'gas')).toMatch(/does not export/)
    expect(supplyRefusal(s, 'IRN', 'ISR', 'oil')).toBeTruthy()
  })
  it('the promised gas arrives when the world is short, until relations break', () => {
    const g = GOOD_INDEX.gas
    const deal = edit(s, (d) => { signEnergyDeal(d, 'NOR', 'DEU', 'gas', d.turn) })
    expect(activeEnergyDeals(deal, 'DEU')).toHaveLength(1)
    // A world shortage: the big exporters cut production by half.
    const short = (x: typeof s) => edit(x, (d) => { for (const id of ['RUS', 'QAT', 'USA', 'IRN', 'DZA', 'AUS']) d.sim!.nations[id].trade.prod[g] *= 0.3; advanceMarkets(d, d.turn + 1, new Set()) })
    const without = short(s).sim!.nations.DEU.trade
    const withDeal = short(deal).sim!.nations.DEU.trade
    expect(withDeal.imports[g]).toBeGreaterThan(without.imports[g])
    // Relations collapse: deliveries stop, and the news says so.
    const cut = edit(deal, (d) => { adjustOpinion(d, 'NOR', 'DEU', -200); advanceEnergyDeals(d, d.turn + 10, seeded(1)) })
    expect(activeEnergyDeals(cut, 'DEU')).toHaveLength(0)
    expect(cut.news.some((n) => /Cuts Off Gas to Germany/.test(n.headline))).toBe(true)
  })
  it('importers that depend on others look for suppliers among friends', () => {
    const later = edit(s, (d) => { const rng = seeded(5); for (let m = 0; m < 24; m++) advanceEnergyDeals(d, d.turn + m * 10, rng) })
    const deals = activeEnergyDeals(later)
    expect(deals.length).toBeGreaterThan(2)
    for (const x of deals) expect(supplyRefusal(later, x.supplierId, x.buyerId, x.good)).toMatch(/already/)
  })
})

describe('financial contagion', () => {
  it('a default hits its trading partners and look-alike neighbours, and fades', async () => {
    const { contagion } = await import('./finance')
    const s = game('FRA')
    const after = edit(s, (d) => { contagion(d, d.entities.ITA, d.turn) })
    const hit = Object.keys(after.sim!.nations).filter((id) => (after.sim!.nations[id].bonuses.contagion ?? 0) > 0)
    expect(hit).toContain('GRC')
    expect(hit).toContain('DEU')
    expect(hit).not.toContain('JPN')
    expect(after.entities.GRC.economy.growthRatePct).toBeLessThan(s.entities.GRC.economy.growthRatePct)
    // Greece (high debt, same region) is hit harder than the Netherlands.
    expect(after.sim!.nations.GRC.bonuses.contagion!).toBeGreaterThan(after.sim!.nations.NLD.bonuses.contagion ?? 0)
    expect(after.news.some((n) => /Markets Fall After Italy's Default/.test(n.headline))).toBe(true)
  })
})
