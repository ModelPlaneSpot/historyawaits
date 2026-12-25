import { describe, expect, it } from 'vitest'
import { advanceTurns } from '../engine/turnEngine'
import { edit, game, me, nat, say, seeded } from './testkit'
import { companiesOf } from './companies'

const start = game()

describe('wealth funds, development banks and zones', () => {
  it('starts with the real large funds', () => {
    expect(start.sim!.nations.NOR.fund!.usd).toBeGreaterThan(1e12)
    expect(start.sim!.nations.FRA.fund ?? null).toBeNull()
  })
  it('moves money between treasury and fund without losing any', async () => {
    const s = (await say('put $2 billion in the wealth fund', start)).r.state
    const total = (x: typeof s) => x.entities.ISR.economy.treasuryUsd + nat(x).fund!.usd
    expect(total(s)).toBeCloseTo(total(start), -3)
    const w = (await say('withdraw $1 billion from the wealth fund', s)).r.state
    expect(me(w).economy.treasuryUsd - me(s).economy.treasuryUsd).toBeCloseTo(1e9, -3)
    const grown = advanceTurns(edit(s, (d) => { nat(d).fund!.usd += 3e10 }), 60, seeded())
    expect(nat(grown).bonuses.fundCost).toBeLessThan(0)
  })
  it('directs a development bank to an industry', async () => {
    const s = (await say('create a development bank with $3 billion for semiconductors', start)).r.state
    expect(nat(s).devBank).toMatchObject({ sector: 'semiconductors', capitalUsd: 3e9 })
    expect(nat(advanceTurns(s, 60, seeded())).devBank!.loansUsd).toBeGreaterThan(1e9)
  })
  it('opens a zone in a region, which fills with investment', async () => {
    const s = (await say('create a special economic zone in Haifa for technology', start)).r
    expect(s.message).toMatch(/Haifa/)
    const z = nat(advanceTurns(s.state, 122, seeded())).zones![0]
    expect(z.investedUsd).toBeGreaterThan(0)
    expect(z.jobs).toBeGreaterThan(0)
    expect((await say('create a special economic zone in Atlantis', start)).r.ok).toBe(false)
  })
})

describe('lobbying, scandals and clusters', () => {
  const firm = companiesOf(start, 'ISR')[0]
  it('grants or refuses a company\'s request', async () => {
    const s = edit(start, (d) => { nat(d).lobby = [{ id: 'L', companyId: firm.id, ask: 'subsidy', turn: 0, untilTurn: 99 }] })
    const yes = (await say(`accept the request of ${firm.name}`, s)).r.state
    expect(nat(yes).subsidies?.[firm.sector]).toBeGreaterThan(nat(s).subsidies?.[firm.sector] ?? 0)
    expect(nat(yes).politics.corruption).toBeGreaterThan(nat(s).politics.corruption)
    const no = (await say(`reject the request of ${firm.name}`, s)).r.state
    expect(nat(no).lobby).toHaveLength(0)
    expect(nat(no).politics.decisionMood).toBeGreaterThan(nat(yes).politics.decisionMood)
  })
  it('punishes or hushes up a scandal', async () => {
    const s = edit(start, (d) => { nat(d).scandals = [{ id: 'S', companyId: firm.id, what: 'paid bribes', severity: 0.9, turn: 0, untilTurn: 99 }] })
    const fined = (await say(`investigate ${firm.name}`, s)).r.state
    expect(me(fined).economy.treasuryUsd).toBeGreaterThan(me(s).economy.treasuryUsd)
    const hush = (await say(`cover up the scandal at ${firm.name}`, s)).r.state
    expect(nat(hush).politics.corruption).toBeGreaterThan(nat(fined).politics.corruption)
  })
  it('finds clusters where strong firms of one industry gather', () => {
    const s = advanceTurns(start, 10, seeded())
    const c = s.sim!.nations.USA.clusters!
    expect(c.length).toBeGreaterThan(0)
    expect(s.regions[c[0].regionId].controllerId).toBe('USA')
  })
})
