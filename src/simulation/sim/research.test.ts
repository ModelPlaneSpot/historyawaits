import { describe, expect, it } from 'vitest'
import type { WorldState } from '@/domain/schemas'
import { createNewGame } from '../newGame'
import { validateAndApply } from '../validators/actionValidator'
import { fallbackParser } from '@/command/fallbackParser'
import { advanceResearch, knownShares, techCostB } from './research'
import { advanceSpace } from './space'
import { advanceInfra } from './infra'
import { TECHS, TECH_BY_ID, findTech } from './techTree'
import { GOOD_INDEX } from './goods'

const fresh = (p = 'ISR'): WorldState => structuredClone(createNewGame(p))
const act = (s: WorldState, actor: string, action: string, fields: Record<string, unknown> = {}) =>
  validateAndApply(s, { actor, action, target: null, organization: null, treatyType: null, quantity: null, unit: null, percent: null, note: null, ...fields } as never, s.turn)
const parse = async (s: WorldState, text: string) => {
  const r = await fallbackParser.parse(text, { worldState: s, playerEntityId: s.playerEntityId, selectedRegionId: null, lastTarget: null } as never)
  return 'plan' in r && r.plan ? r.plan.steps[0] : null
}

describe('technology', () => {
  it('the tree is consistent and starts at the 2027 frontier', () => {
    expect(TECHS.length).toBeGreaterThanOrEqual(60)
    for (const t of TECHS) for (const p of t.prereqs) expect(TECH_BY_ID[p], `${t.id} needs ${p}`).toBeTruthy()
    const s = fresh()
    expect(s.sim!.nations.USA.tech.done).toContain('gen_ai')
    expect(s.sim!.nations.ISR.tech.done).toContain('directed_energy')
    expect(s.sim!.nations.NGA.tech.done).not.toContain('chips_2nm')
    expect(s.sim!.nations.ISR.tech.budgetPctGdp).toBe(6)
    expect(findTech('quantum computing')?.id).toBe('quantum_1')
    expect(findTech('fusion power')?.id).toBe('fusion_power')
  })

  it('knowledge spreads: a widely held technology is cheaper to adopt', () => {
    const s = fresh()
    const shares = knownShares(s)
    expect(techCostB(TECH_BY_ID.gen_ai, shares)).toBeLessThan(techCostB(TECH_BY_ID.net_6g, shares) * 0.6)
  })

  it('research completes with real effects', () => {
    const s = fresh()
    const n = s.sim!.nations.ISR
    const e = s.entities.ISR
    n.tech.current = { id: 'hypersonics', progress: 1e6, startTurn: 0 }
    e.military.techLevel = 60
    const before = e.military.techLevel
    advanceResearch(s, 10)
    expect(n.tech.done).toContain('hypersonics')
    expect(n.tech.doneTurns?.hypersonics).toBe(10)
    expect(e.military.techLevel).toBeGreaterThan(before)
    // A growth technology gives a five-year growth lift.
    n.tech.current = { id: 'ai_agents', progress: 1e6, startTurn: 10 }
    advanceResearch(s, 20)
    expect(n.bonuses.techGrowth).toBeGreaterThan(0)
    // Food technology raises farm output.
    const grain = n.trade.prod[GOOD_INDEX.grain]
    n.tech.current = { id: 'gene_therapy_lite', progress: 1e6, startTurn: 20 }
    advanceResearch(s, 30)
    if (grain > 0) expect(n.trade.prod[GOOD_INDEX.grain]).toBeGreaterThan(grain)
  })

  it('research orders: prerequisites, switching and budget', async () => {
    let s = fresh()
    expect((await parse(s, 'research quantum computing'))?.action).toBe('start_research')
    const r = act(s, 'ISR', 'start_research', { note: 'quantum_1' })
    expect(r.ok, r.message).toBe(true)
    s = r.state!
    expect(s.sim!.nations.ISR.tech.current?.id).toBe('quantum_1')
    const fusion = act(s, 'ISR', 'start_research', { note: 'fusion_power' })
    expect(fusion.ok).toBe(false)
    expect(fusion.message).toMatch(/builds on/)
    expect((await parse(s, 'raise research spending to 7% of GDP'))?.percent).toBe(7)
    const b = act(s, 'ISR', 'set_research_budget', { percent: 7 })
    expect(b.state!.sim!.nations.ISR.tech.budgetPctGdp).toBe(7)
  })

  it('gated projects need their technology', () => {
    const s = fresh()
    expect(act(s, 'ISR', 'start_project', { note: 'smr_plant', quantity: 2 }).ok).toBe(false)
    expect(act(s, 'RUS', 'start_project', { note: 'smr_plant', quantity: 2 }).ok).toBe(true)
  })
})

describe('space', () => {
  it('founding an agency and launching missions', async () => {
    let s = fresh('NGA')
    expect((await parse(s, 'found a national space agency'))?.action).toBe('found_space_agency')
    const f = act(s, 'NGA', 'found_space_agency')
    s = f.state ?? s
    expect(s.sim!.nations.NGA.space.agency).toBeTruthy()
    expect((await parse(s, 'launch a communications satellite'))?.note).toBe('comm_satellite')
    expect((await parse(s, 'send astronauts to the moon'))?.note).toBe('lunar_landing')
    s.entities.NGA.economy.treasuryUsd += 5e9
    const l = act(s, 'NGA', 'launch_space_mission', { note: 'comm_satellite' })
    expect(l.ok, l.message).toBe(true)
    // No launch site: bought abroad.
    expect(l.message).toMatch(/launch bought from/)
    expect(act(s, 'NGA', 'launch_space_mission', { note: 'lunar_landing' }).ok).toBe(false)
  })

  it('missions finish with effects and can fail', () => {
    const s = fresh()
    const n = s.sim!.nations.USA
    const comm = n.space.satellites.comm
    n.space.programs.push({ id: 'x', kind: 'comm_satellite', startTurn: 0, completeTurn: 5, costUsd: 3e8, partnerIds: [], status: 'in_progress' })
    advanceSpace(s, 10, () => 0)
    expect(n.space.programs.find((p) => p.id === 'x')!.status).toBe('success')
    expect(n.space.satellites.comm).toBe(comm + 1)
    n.space.programs.push({ id: 'y', kind: 'crewed_flight', startTurn: 0, completeTurn: 15, costUsd: 4e9, partnerIds: [], status: 'in_progress' })
    advanceSpace(s, 20, () => 0.999)
    expect(n.space.programs.find((p) => p.id === 'y')!.status).toBe('failure')
  })
})

describe('infrastructure', () => {
  it('starts neutral, and building beyond routine works lifts growth', () => {
    const s = fresh()
    advanceInfra(s)
    expect(Math.abs(s.sim!.nations.KEN.bonuses.infraGrowth ?? 0)).toBeLessThan(0.01)
    s.sim!.nations.KEN.infra.railKm += 3000
    advanceInfra(s)
    expect(s.sim!.nations.KEN.bonuses.infraGrowth).toBeGreaterThan(0.05)
  })
})
