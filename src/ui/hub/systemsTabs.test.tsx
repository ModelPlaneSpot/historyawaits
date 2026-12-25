import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { WorldState } from '@/domain/schemas'
import { advanceTurns } from '@/simulation/engine/turnEngine'
import { executePlayerOrder } from '@/simulation/playerOrders'
import { startEpidemic } from '@/simulation/sim/epidemics'
import { direct, edit, game, nat, parse, seeded } from '@/simulation/sim/testkit'
import { ClimateTab, InvestmentTab, RegionsTab, WorkTab } from './SystemsTabs'
import { DocumentaryTab } from './DocumentaryTab'
import { PlanningTab } from './PlanningTab'

const TABS = { WorkTab, ClimateTab, InvestmentTab, RegionsTab, PlanningTab, DocumentaryTab }
const text = (h: string) => h.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&')
const html = (T: (p: never) => React.ReactNode, state: WorldState, entityId: string | null) => {
  const C = T as React.FC<{ state: WorldState; entityId: string | null; setEntityId: () => void }>
  return text(renderToStaticMarkup(<C state={state} entityId={entityId} setEntityId={() => {}} />))
}

describe('the screens of the newer systems', () => {
  // A country with everything going on at once, so every button shows.
  const busy = edit(direct(advanceTurns(game('ESP'), 24, seeded())), (d) => {
    const n = nat(d)
    n.labor!.strike = { sector: 'general', startTurn: 1, endTurn: 60, demandPct: 5, workers: 1e6 }
    d.sim!.epidemics = []
    startEpidemic(d, 'ESP', 20, { name: 'influenza', r0: 2, ifr: 0.005 })
    n.epidemic!.measures = 1
    const firms = Object.values(d.sim!.companies!).filter((c) => c.countryId === 'ESP' && c.status === 'active')
    n.lobby = [{ id: 'L1', companyId: firms[0].id, ask: 'subsidy', turn: 20, untilTurn: 60 }]
    n.scandals = [{ id: 'S1', companyId: firms[1].id, what: 'bribery', severity: 50, turn: 20, untilTurn: 60 }]
    n.fund = { name: 'Fund', usd: 1e10, start: 1e10, stockPct: 60, returnPct: 3, history: [1e10, 1e10, 1e10] }
    n.culture!.secular = 60
  })
  it('shows no broken numbers for any kind of country', () => {
    for (const [name, T] of Object.entries(TABS)) for (const id of ['ESP', 'USA', 'CHN', 'TCD', 'VAT', 'PRK', 'TWN']) expect(html(T as never, busy, id), `${name} ${id}`).not.toMatch(/NaN|undefined|Infinity|\[object/)
  })
  it('has only buttons whose orders are understood and possible', async () => {
    const orders = new Set(Object.values(TABS).flatMap((T) => [...html(T as never, busy, 'ESP').matchAll(/title="Order: "(.+?)""/g)].map((m) => m[1])))
    expect(orders.size).toBeGreaterThan(35)
    const failed: string[] = []
    for (const o of orders) {
      const step = await parse(o, busy)
      const r = step ? executePlayerOrder(busy, { steps: [step] }) : null
      if (!r?.ok) failed.push(`${o} -> ${r?.message ?? 'not understood'}`)
    }
    expect(failed).toEqual([])
  }, 90000)
})
