import { describe, expect, it } from 'vitest'
import { produce } from 'immer'
import type { WorldState } from '@/domain/schemas'
import { createNewGame } from '../newGame'
import { validateAndApply } from '../validators/actionValidator'
import { fallbackParser } from '@/command/fallbackParser'
import { applyDeclareWar } from '../modules/war'
import { programLines } from './budget'
import { holdConference, organizeConference } from './conferences'
import { stanceOn, tallyPasses } from './negotiation'
import { advanceOrganizations, findOrg, voteOnAdmission } from './organizations'

let base: WorldState | null = null
const fresh = (player = 'DEU') => {
  base ??= createNewGame('DEU')
  return player === 'DEU' ? base : produce(base, (d) => {
    d.entities.DEU.isPlayerControlled = false
    d.entities[player].isPlayerControlled = true
    d.playerEntityId = player
  })
}
const act = (s: WorldState, actor: string, action: string, fields: Record<string, unknown> = {}) =>
  validateAndApply(s, { actor, action, target: null, organization: null, treatyType: null, quantity: null, unit: null, percent: null, note: null, ...fields } as never, s.turn)
const parse = async (s: WorldState, text: string) => {
  const r = await fallbackParser.parse(text, { worldState: s, playerEntityId: s.playerEntityId, selectedRegionId: null, lastEntityId: null, lastRegionId: null })
  return 'plan' in r && r.plan ? r.plan.steps : null
}
let seed = 7
const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)

describe('international organizations', () => {
  it('starts with the real organizations and their members', () => {
    const s = fresh()
    const o = s.sim!.orgs
    expect(Object.keys(o)).toEqual(expect.arrayContaining(['UN', 'EU', 'NATO', 'AU', 'ASEAN', 'ARAB', 'OAS', 'BRICS', 'SCO', 'GCC', 'MERCOSUR', 'CSTO', 'OPEC', 'WTO']))
    expect(o.EU.memberIds).toHaveLength(27)
    expect(o.NATO.memberIds.sort()).toEqual([...s.treaties['TREATY-NATO'].memberIds].sort())
    expect(o.UN.vetoIds.sort()).toEqual(['CHN', 'FRA', 'GBR', 'RUS', 'USA'])
    expect(o.OPEC.memberIds).toContain('SAU')
    expect(o.WTO.memberIds).not.toContain('PRK')
    expect(findOrg(s, 'apply to the european union')?.id).toBe('EU')
    // Dues are part of the starting budget, not new spending.
    expect(Math.abs(s.entities.DEU.programSpendingPctGdp ?? 0)).toBeLessThan(0.01)
    expect(programLines(s, s.entities.DEU, s.sim!.nations.DEU).organizations).toBeGreaterThan(0.1)
  })

  it('members vote on applications by their own interests', () => {
    const s = fresh()
    const r = voteOnAdmission(s, s.sim!.orgs.NATO, 'RUS', rng)
    expect(r.passed).toBe(false)
    expect(r.vetoedBy.length).toBeGreaterThan(0)
    expect(stanceOn(s, 'POL', { kind: 'admit', applicantId: 'RUS', orgId: 'NATO' }).vote).toBe('no')
    expect(tallyPasses('majority', { A: 'yes', B: 'yes', C: 'no' })).toBe(true)
    expect(tallyPasses('unanimity', { A: 'yes', B: 'no' })).toBe(false)
    expect(tallyPasses('two_thirds', { A: 'yes', B: 'yes', C: 'no', D: 'no' })).toBe(false)
    expect(tallyPasses('majority', { A: 'yes', B: 'yes', C: 'no' }, {}, ['C'])).toBe(false)
  })

  it('a player order to join is decided by the members, and leaving NATO leaves the alliance', () => {
    const nor = fresh('NOR')
    const j = act(nor, 'NOR', 'join_organization', { note: 'EU' })
    expect(j.ok).toBe(true)
    if (!j.ok || !j.state) return
    const admitted = j.state.sim!.orgs.EU.memberIds.includes('NOR')
    expect(j.message).toMatch(admitted ? /admitted/ : /rejected/)
    if (admitted) expect(programLines(j.state, j.state.entities.NOR, j.state.sim!.nations.NOR).organizations).toBeGreaterThan(programLines(nor, nor.entities.NOR, nor.sim!.nations.NOR).organizations)

    const s = fresh()
    const l = act(s, 'DEU', 'leave_organization', { note: 'NATO' })
    expect(l.ok).toBe(true)
    if (!l.ok || !l.state) return
    expect(l.state.sim!.orgs.NATO.memberIds).not.toContain('DEU')
    expect(l.state.treaties['TREATY-NATO'].memberIds).not.toContain('DEU')
    expect(l.state.entities.DEU.allianceIds).not.toContain('TREATY-NATO')
    expect(act(s, 'DEU', 'join_organization', { note: 'ASEAN' }).ok).toBe(false)
  })

  it('applies policies: single-market duties go, OPEC cuts output when oil is cheap', () => {
    const s = produce(fresh(), (d) => {
      d.sim!.nations.DEU.trade.tariffsOn.FRA = 20
      d.sim!.markets.oil.price = 0.8
      advanceOrganizations(d, d.turn, rng)
    })
    expect(s.sim!.nations.DEU.trade.tariffsOn.FRA).toBeUndefined()
    expect(s.sim!.disruptions.some((x) => x.cause === 'OPEC production cut' && x.sourceId === 'SAU')).toBe(true)
    expect(s.sim!.nations.FRA.bonuses.orgGrowth).toBeGreaterThan(0)
  })

  it('founding an organization needs other countries to agree', () => {
    const s = fresh()
    const r = act(s, 'DEU', 'found_organization', { note: 'a trade bloc called Central Market with Austria, Poland and Czechia' })
    if (r.ok && r.state) {
      const org = Object.values(r.state.sim!.orgs).find((o) => o.name === 'Central Market')!
      expect(org.memberIds[0]).toBe('DEU')
      expect(org.memberIds.length).toBeGreaterThan(1)
      expect(org.policies).toContain('free_trade')
    } else expect(r.message).toMatch(/No one agreed/)
  })
})

describe('conferences', () => {
  it('a summit meets a month later, votes, and binds only those who vote yes', () => {
    const s = fresh()
    const r = act(s, 'DEU', 'organize_conference', { note: 'climate|FRA,ESP,ITA,NLD,POL' })
    expect(r.ok).toBe(true)
    if (!r.ok || !r.state) return
    const conf = Object.values(r.state.sim!.conferences).find((c) => c.hostId === 'DEU')!
    expect(conf.status).toBe('scheduled')
    expect(conf.sessionTurn).toBe(s.turn + 10)
    expect(act(r.state, 'DEU', 'organize_conference', { note: 'economic|' }).ok).toBe(false)
    const after = produce(r.state, (d) => holdConference(d, d.sim!.conferences[conf.id], d.turn + 10, rng))
    const held = after.sim!.conferences[conf.id]
    expect(['concluded', 'failed']).toContain(held.status)
    const res = held.resolutions.find((x) => x.effect === 'climate')!
    expect(Object.keys(res.votes).sort()).toEqual([...held.participantIds].sort())
    for (const [id, v] of Object.entries(res.votes)) {
      const pledged = (after.sim!.nations[id].bonuses.pledgeRenewable ?? 0) > 0
      expect(pledged).toBe(res.passed === true && v === 'yes')
    }
    expect(after.sim!.history.some((h) => h.category === 'conference' && h.title.includes(held.title))).toBe(true)
  })

  it('a peace conference ends a war only if both warring sides agree', () => {
    const s = produce(fresh(), (d) => {
      applyDeclareWar(d, 'ARM', 'AZE', d.turn)
      const conf = organizeConference(d, 'CHE', 'peace', ['ARM', 'AZE', 'FRA', 'USA'], d.turn, rng)
      conf.participantIds = ['CHE', 'ARM', 'AZE', 'FRA', 'USA']
      holdConference(d, conf, d.turn + 10, rng)
    })
    const conf = Object.values(s.sim!.conferences).find((c) => c.hostId === 'CHE')!
    const cf = conf.resolutions.find((x) => x.effect === 'ceasefire')!
    expect(cf).toBeTruthy()
    const war = Object.values(s.wars).find((w) => w.attackerIds.includes('ARM') && w.defenderIds.includes('AZE'))!
    expect(war.active).toBe(!cf.passed)
    if (cf.passed) expect(cf.votes.ARM === 'yes' && cf.votes.AZE === 'yes').toBe(true)
  })

  it('parses organization and conference orders', async () => {
    const s = fresh()
    expect((await parse(s, 'join NATO'))?.[0]).toMatchObject({ action: 'join_organization', note: 'NATO' })
    expect((await parse(s, 'withdraw from the WTO'))?.[0]).toMatchObject({ action: 'leave_organization', note: 'WTO' })
    expect((await parse(s, 'host peace talks between Russia and Ukraine'))?.[0]).toMatchObject({ action: 'organize_conference', note: 'peace|RUS,UKR' })
    expect((await parse(s, 'invite Poland and Czechia to a security conference'))?.[0]).toMatchObject({ action: 'organize_conference', note: 'security|POL,CZE' })
    expect((await parse(s, 'found a free trade area with Austria and Poland'))?.[0]).toMatchObject({ action: 'found_organization' })
    expect((await parse(s, 'form an alliance with Poland and Estonia'))?.map((x) => x.action)).toEqual(['form_alliance', 'form_alliance'])
  })
})
