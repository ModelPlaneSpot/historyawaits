import type { Vote, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { clamp } from './ids'

/**
 * The negotiation engine (spec part 4): every country weighs a proposal
 * against its own interests -- its opinion of the proposer, its doctrine,
 * its rivals and protégés, its wars, its trade -- and answers yes, no or
 * abstain, with a reason. Nothing is accepted automatically: the player's
 * proposals go through the same scoring as the AI's.
 */

export type Proposal =
  | { kind: 'admit'; applicantId: string; orgId: string }
  | { kind: 'attend'; hostId: string; conference: string }
  | { kind: 'found'; founderId: string; orgKind: string }
  | { kind: 'ceasefire'; proposerId: string; sideA: string[]; sideB: string[] }
  | { kind: 'sanctions'; proposerId: string; targetId: string }
  | { kind: 'tariff_cut'; proposerId: string }
  | { kind: 'climate'; proposerId: string }
  | { kind: 'arms_control'; proposerId: string }
  | { kind: 'security'; proposerId: string }
  | { kind: 'aid'; proposerId: string }
  | { kind: 'border'; proposerId: string; partyIds: string[] }

export interface Stance {
  score: number
  vote: Vote
  reason: string
}

/** Opinion of a toward b, -100..100. */
export function opinionOf(state: WorldState, a: string, b: string): number {
  return state.entities[a]?.relations.find((r) => r.otherEntityId === b)?.opinion ?? 0
}

function atWarWith(state: WorldState, a: string, b: string): boolean {
  for (const w of Object.values(state.wars)) {
    if (!w.active) continue
    if ((w.attackerIds.includes(a) && w.defenderIds.includes(b)) || (w.attackerIds.includes(b) && w.defenderIds.includes(a))) return true
  }
  return false
}

function warScoreFor(state: WorldState, id: string): number | null {
  for (const w of Object.values(state.wars)) {
    if (!w.active) continue
    if (w.attackerIds.includes(id)) return w.warScore
    if (w.defenderIds.includes(id)) return -w.warScore
  }
  return null
}

const toVote = (s: number): Vote => (s > 0.12 ? 'yes' : s < -0.12 ? 'no' : 'abstain')

/** How `voterId` regards a proposal. `noise` (0..1, from the turn rng) keeps
 *  the same question from always getting the same answer. */
export function stanceOn(state: WorldState, voterId: string, p: Proposal, noise = 0.5): Stance {
  const voter = state.entities[voterId]
  if (!voter) return { score: -1, vote: 'no', reason: 'not a country' }
  const d = doctrineFor(voter)
  const rivals = new Set(d.rivals ?? [])
  const protects = new Set(d.protects ?? [])
  const jitter = (noise - 0.5) * 0.16
  const lean = (id: string) => opinionOf(state, voterId, id) / 100 + (rivals.has(id) ? -0.45 : 0) + (protects.has(id) ? 0.35 : 0) + (atWarWith(state, voterId, id) ? -1.2 : 0)
  let score = 0
  let reason = ''

  switch (p.kind) {
    case 'admit': {
      if (p.applicantId === voterId) return { score: 1, vote: 'yes', reason: 'applicant' }
      const l = lean(p.applicantId)
      score = 0.18 + l * 0.9 + (d.diplomacy - 0.5) * 0.3
      reason = l < -0.25 ? `distrusts ${state.entities[p.applicantId]?.name ?? p.applicantId}` : l > 0.25 ? 'close partner' : 'no objection'
      break
    }
    case 'attend': {
      const l = lean(p.hostId)
      score = 0.15 + l * 0.8 + (d.diplomacy - 0.5) * 0.6
      reason = l < -0.3 ? `will not attend a summit hosted by ${state.entities[p.hostId]?.name ?? p.hostId}` : 'accepts the invitation'
      break
    }
    case 'found': {
      const l = lean(p.founderId)
      score = l * 0.9 + (d.diplomacy - 0.5) * 0.5 - 0.05
      reason = l > 0.2 ? 'shares the founding aims' : 'sees little in it'
      break
    }
    case 'ceasefire': {
      const inA = p.sideA.includes(voterId)
      const inB = p.sideB.includes(voterId)
      if (inA || inB) {
        // A belligerent wants peace when losing and resists it when winning.
        const ws = warScoreFor(state, voterId) ?? 0
        score = 0.15 - ws / 60 - (d.aggression - 0.5) * 0.4 + (1 - d.riskTolerance) * 0.2
        reason = ws > 25 ? 'is winning and wants better terms' : ws < -15 ? 'needs an end to the fighting' : 'wants a way out'
      } else {
        const lA = Math.max(...p.sideA.map(lean))
        const lB = Math.max(...p.sideB.map(lean))
        score = 0.3 + (d.diplomacy - 0.5) * 0.5 - Math.max(0, Math.abs(lA - lB) - 0.4) * 0.5
        reason = 'supports an end to the fighting'
      }
      break
    }
    case 'sanctions': {
      if (p.targetId === voterId) return { score: -1, vote: 'no', reason: 'the target' }
      const l = lean(p.targetId)
      const trade = state.sim?.nations[voterId]?.trade.importPartners.includes(p.targetId) ? 0.2 : 0
      score = -l * 0.9 + (d.sanctionsUse - 0.5) * 0.6 - trade - 0.05
      reason = l < -0.2 ? `supports pressure on ${state.entities[p.targetId]?.name ?? p.targetId}` : trade ? 'depends on its trade' : 'opposes the sanctions'
      break
    }
    case 'tariff_cut': {
      const tariff = state.sim?.nations[voterId]?.trade.tariffPct ?? 5
      score = 0.1 + (d.economicFocus - 0.5) * 0.7 - (tariff - 5) / 40 + lean(p.proposerId) * 0.3
      reason = score > 0 ? 'wants freer trade' : 'protects its industries'
      break
    }
    case 'climate': {
      const n = state.sim?.nations[voterId]
      const fossil = n ? (n.trade.prod[0] + n.trade.prod[1] + n.trade.prod[2]) / Math.max(1, n.trade.prod.reduce((a, x) => a + x, 0)) : 0.1
      const rich = clamp(voter.economy.gdpPerCapitaUsd / 50000, 0, 1)
      score = 0.15 + rich * 0.3 - fossil * 2.2 + (d.diplomacy - 0.5) * 0.3
      reason = fossil > 0.15 ? 'its economy runs on fossil-fuel exports' : rich > 0.5 ? 'backs the clean-energy pledge' : 'can accept the pledge'
      break
    }
    case 'arms_control': {
      score = 0.1 - (d.militaryFocus - 0.5) * 0.9 - (d.aggression - 0.5) * 0.5 + (warScoreFor(state, voterId) != null ? -0.4 : 0)
      reason = score > 0 ? 'welcomes lower military spending' : 'will not limit its forces'
      break
    }
    case 'security': {
      score = 0.15 + lean(p.proposerId) * 0.7 + (d.diplomacy - 0.5) * 0.4
      reason = score > 0 ? 'wants closer security ties' : 'keeps its distance'
      break
    }
    case 'aid': {
      const rich = voter.economy.gdpPerCapitaUsd > 30000
      score = rich ? 0.05 + (d.diplomacy - 0.5) * 0.6 - voter.economy.debtToGdpPct / 300 : 0.6
      reason = rich ? (score > 0 ? 'agrees to contribute' : 'cannot afford to contribute') : 'would receive aid'
      break
    }
    case 'border': {
      const others = p.partyIds.filter((x) => x !== voterId)
      const l = others.length ? Math.min(...others.map(lean)) : 0
      score = 0.1 + l * 0.6 - ((d.expansionism ?? 0.3) - 0.4) * 0.6
      reason = score > 0 ? 'accepts a border commission' : 'will not compromise on territory'
      break
    }
  }
  score = clamp(score + jitter, -1.5, 1.5)
  return { score, vote: toVote(score), reason }
}

/** Does a vote pass under an organization's rule? */
export function tallyPasses(rule: 'majority' | 'two_thirds' | 'unanimity' | 'weighted', votes: Record<string, Vote>, weights?: Record<string, number>, vetoIds: string[] = []): boolean {
  if (vetoIds.some((v) => votes[v] === 'no')) return false
  const ids = Object.keys(votes)
  if (rule === 'unanimity') return ids.every((id) => votes[id] !== 'no') && ids.some((id) => votes[id] === 'yes')
  const w = (id: string) => (rule === 'weighted' ? (weights?.[id] ?? 1) : 1)
  const yes = ids.filter((id) => votes[id] === 'yes').reduce((a, id) => a + w(id), 0)
  const no = ids.filter((id) => votes[id] === 'no').reduce((a, id) => a + w(id), 0)
  if (yes + no <= 0) return false
  return rule === 'two_thirds' ? yes / (yes + no) >= 2 / 3 : yes > no
}
