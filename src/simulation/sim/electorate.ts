import type { ElectionRecord, PoliticalParty, WorldEntity, WorldState } from '@/domain/schemas'
import { poll, worries } from './affairs/home'
import { clamp, hash01, round } from './ids'
import { popBetween } from './society'

/**
 * Who voted for whom. Every election is broken down by age, by town and
 * countryside and by income, from where each party stands (parties.ts):
 * young and city voters lean socially liberal, older and rural voters more
 * conservative and national, poorer voters to the economic left. The
 * groups add up to the national result. Turnout follows how close the race
 * was, corruption, unrest and war; compulsory voting keeps it high. The
 * final poll is kept, so a result the polls did not see is called an upset.
 */
const COMPULSORY = new Set(['AUS', 'BEL', 'BRA', 'ARG', 'LUX', 'SGP', 'URY', 'PER', 'BOL', 'ECU', 'NRU'])

type Lean = (p: PoliticalParty, gov: boolean) => number
const d = (x: number) => (x - 50) / 50
const GROUPS: { id: string; label: string; set: 'age' | 'place' | 'income'; lean: Lean }[] = [
  { id: 'young', label: 'Under 35', set: 'age', lean: (p, g) => 1 + d(p.ideology.socialLiberal) * 0.45 - d(p.ideology.nationalism) * 0.15 + (g ? -0.08 : 0.04) },
  { id: 'middle', label: '35 to 64', set: 'age', lean: () => 1 },
  { id: 'old', label: '65 and over', set: 'age', lean: (p, g) => 1 - d(p.ideology.socialLiberal) * 0.35 + d(p.ideology.nationalism) * 0.2 + (g ? 0.06 : 0) },
  { id: 'cities', label: 'Cities', set: 'place', lean: (p) => 1 + d(p.ideology.socialLiberal) * 0.4 - d(p.ideology.nationalism) * 0.25 },
  { id: 'country', label: 'Towns and countryside', set: 'place', lean: (p) => 1 - d(p.ideology.socialLiberal) * 0.3 + d(p.ideology.nationalism) * 0.25 },
  { id: 'poorer', label: 'Lower incomes', set: 'income', lean: (p) => 1 + d(p.ideology.economicLeft) * 0.4 + d(p.ideology.nationalism) * 0.3 },
  { id: 'richer', label: 'Higher incomes', set: 'income', lean: (p) => 1 - d(p.ideology.economicLeft) * 0.4 - d(p.ideology.nationalism) * 0.2 },
]

/** The share of the electorate in each group, 0-1. */
export function electorateShares(state: WorldState, e: WorldEntity): Record<string, number> {
  const soc = state.sim?.nations[e.id]?.society
  let young = 0.3
  let old = 0.22
  if (soc) {
    const adults = Math.max(1, popBetween(soc, 18, 120))
    young = popBetween(soc, 18, 35) / adults
    old = popBetween(soc, 65, 120) / adults
  }
  const urban = clamp((e.population.urbanizationPct ?? 60) / 100, 0.1, 0.98)
  return { young, middle: Math.max(0.05, 1 - young - old), old, cities: urban, country: 1 - urban, poorer: 0.5, richer: 0.5 }
}

/** Splits national vote shares into the groups, so they add up again. */
export function groupVotes(state: WorldState, e: WorldEntity, shares: Record<string, number>, governing: string[]): ElectionRecord['groups'] {
  const w = electorateShares(state, e)
  const parties = e.parties.filter((p) => shares[p.id] != null)
  const out: ElectionRecord['groups'] = []
  for (const set of ['age', 'place', 'income'] as const) {
    const groups = GROUPS.filter((g) => g.set === set)
    // Start from the national result times each group's lean, then fit (a
    // few rounds of proportional fitting) so that the groups, weighted by
    // their size, give the national shares and each group adds up to 100.
    const v: Record<string, Record<string, number>> = {}
    for (const g of groups) v[g.id] = Object.fromEntries(parties.map((p) => [p.id, Math.max(0.01, shares[p.id] * Math.max(0.2, g.lean(p, governing.includes(p.id))))]))
    for (let k = 0; k < 6; k++) {
      for (const p of parties) {
        const now = groups.reduce((a, g) => a + w[g.id] * v[g.id][p.id], 0) / groups.reduce((a, g) => a + w[g.id], 0)
        const f = shares[p.id] / Math.max(1e-6, now)
        for (const g of groups) v[g.id][p.id] *= f
      }
      for (const g of groups) {
        const t = parties.reduce((a, p) => a + v[g.id][p.id], 0)
        for (const p of parties) v[g.id][p.id] = (v[g.id][p.id] / Math.max(1e-6, t)) * 100
      }
    }
    for (const g of groups) out.push({ id: g.id, label: g.label, sharePct: round(w[g.id] * 100, 0), votes: Object.fromEntries(parties.map((p) => [p.id, round(v[g.id][p.id], 1)])) })
  }
  return out
}

export function turnoutOf(state: WorldState, e: WorldEntity, shares: Record<string, number>, turn: number): number {
  const n = state.sim?.nations[e.id]
  const top = Object.values(shares).sort((a, b) => b - a)
  const gap = (top[0] ?? 0) - (top[1] ?? 0)
  const atWar = Object.values(state.wars).some((w) => w.active && (w.attackerIds.includes(e.id) || w.defenderIds.includes(e.id)))
  const noise = (hash01(`${e.id}|${turn}|turnout`) - 0.5) * 6
  if (COMPULSORY.has(e.id)) return round(clamp(88 + noise / 2, 80, 95), 1)
  const v = 64 + (gap < 4 ? 5 : gap < 10 ? 2 : -2) - (n?.politics.corruption ?? 30) * 0.12 + (atWar ? 3 : 0) - Math.max(0, e.population.unrest - 50) * 0.15 + noise
  return round(clamp(v, 32, 86), 1)
}

/** Why the result came out as it did, in plain words. */
function reasonsFor(state: WorldState, e: WorldEntity, approval: number, turn: number, changed: boolean, upset: boolean): string[] {
  const pol = state.sim!.nations[e.id].politics
  const r: string[] = [`The government went into the vote with ${Math.round(approval)}% approval`]
  const top = worries(state, e.id)[0]
  if (top) r.push(`What worried voters most: ${top.label.toLowerCase()} (${top.pct}%)`)
  if (pol.termsServed >= 2) r.push(`It had been in power for ${pol.termsServed} terms`)
  if (pol.lastScandalTurn != null && turn - pol.lastScandalTurn < 122) r.push('A scandal in the last year')
  if (Object.values(state.wars).some((w) => w.active && (w.attackerIds.includes(e.id) || w.defenderIds.includes(e.id)))) r.push('The country is at war')
  if (upset) r.push('The campaign moved votes the polls did not catch')
  else if (!changed && approval >= 50) r.push('A popular government kept its voters')
  return r
}

/** The record of an election: called by holdElection before it changes the government. */
export function recordElection(state: WorldState, e: WorldEntity, shares: Record<string, number>, seats: Record<string, number>, governing: string[], winnerId: string, changed: boolean, turn: number): ElectionRecord {
  const pol = state.sim!.nations[e.id].politics
  const prev = pol.lastElection
  // The last poll before the vote: as the polls stood a fortnight earlier.
  const finalPoll = poll(state, e.id, turn - 5)
  const pollLeader = Object.entries(finalPoll).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
  const voteLeader = Object.entries(shares).sort((a, b) => b[1] - a[1])[0]?.[0] ?? winnerId
  const upset = (pollLeader != null && pollLeader !== voteLeader) || Math.abs((shares[voteLeader] ?? 0) - (finalPoll[voteLeader] ?? 0)) >= 5
  const swing: Record<string, number> = {}
  if (prev) for (const id of Object.keys(shares)) swing[id] = round(shares[id] - (prev.shares[id] ?? 0), 1)
  return {
    turn, turnoutPct: turnoutOf(state, e, shares, turn), shares, seats, poll: finalPoll, upset, winnerId, swing,
    groups: groupVotes(state, e, shares, governing),
    reasons: reasonsFor(state, e, pol.approval, turn, changed, upset),
  }
}
