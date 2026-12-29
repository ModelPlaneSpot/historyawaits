import type { WorldState } from '@/domain/schemas'
import { living, nameOf } from './base'
import { blocName } from './blocs'

/**
 * Voting records: every vote a government has cast, at the United Nations
 * (Security Council and General Assembly) and at international
 * conferences, and what they show about who stands with whom.
 */
export type Ballot = 'yes' | 'no' | 'abstain'
export interface CastVote {
  id: string
  turn: number
  title: string
  /** 'Security Council', 'General Assembly' or the conference's name. */
  body: string
  kind: 'council' | 'assembly' | 'conference'
  subjectIds: string[]
  proposerId: string | null
  votes: Record<string, Ballot>
  passed: boolean | null
  vetoedBy: string[]
}

/** Every vote held so far, newest first. */
export function allVotes(state: WorldState): CastVote[] {
  const out: CastVote[] = []
  for (const x of state.sim?.order?.un.resolutions ?? []) {
    if (x.passed === null || !Object.keys(x.votes).length) continue
    out.push({ id: x.id, turn: x.voteTurn, title: x.title, body: x.council ? 'Security Council' : 'General Assembly', kind: x.council ? 'council' : 'assembly', subjectIds: x.subjectIds, proposerId: x.proposerId, votes: x.votes, passed: x.passed, vetoedBy: x.vetoedBy })
  }
  for (const c of Object.values(state.sim?.conferences ?? {})) {
    if (c.status !== 'concluded') continue
    for (const r of c.resolutions) {
      if (r.passed === null || !Object.keys(r.votes).length) continue
      out.push({ id: `${c.id}:${r.id}`, turn: c.sessionTurn, title: r.text, body: c.title, kind: 'conference', subjectIds: r.subjectIds, proposerId: c.hostId, votes: r.votes, passed: r.passed, vetoedBy: [] })
    }
  }
  return out.sort((a, b) => b.turn - a.turn || (b.id > a.id ? 1 : -1))
}

/** The votes one government has cast, newest first. */
export const recordOf = (state: WorldState, id: string, votes = allVotes(state)): CastVote[] => votes.filter((v) => v.votes[id])

export interface Tally { yes: number; no: number; abstain: number; total: number; withMajority: number; onWinningSide: number }
export function tallyOf(state: WorldState, id: string, votes = allVotes(state)): Tally {
  const t: Tally = { yes: 0, no: 0, abstain: 0, total: 0, withMajority: 0, onWinningSide: 0 }
  for (const v of recordOf(state, id, votes)) {
    const b = v.votes[id]
    t[b]++
    t.total++
    const l = Object.values(v.votes)
    const most = (['yes', 'no', 'abstain'] as const).map((k) => [k, l.filter((x) => x === k).length] as const).sort((a, b) => b[1] - a[1])[0][0]
    if (b === most) t.withMajority++
    if ((v.passed && b === 'yes') || (!v.passed && b !== 'yes')) t.onWinningSide++
  }
  return t
}

/** How often two governments voted the same way, with the number of
 *  votes they both took part in. Null until they share two votes. */
export function agreement(a: string, b: string, votes: CastVote[]): { pct: number; n: number } | null {
  let n = 0
  let same = 0
  for (const v of votes) {
    const x = v.votes[a]
    const y = v.votes[b]
    if (!x || !y) continue
    n++
    // The same ballot counts fully; an abstention next to a vote counts half.
    same += x === y ? 1 : x === 'abstain' || y === 'abstain' ? 0.5 : 0
  }
  return n >= 2 ? { pct: Math.round((same / n) * 100), n } : null
}

export interface Partner { id: string; pct: number; n: number }
/** Everyone ranked by how closely they vote with a government. */
export function partnersOf(state: WorldState, id: string, votes = allVotes(state)): Partner[] {
  const mine = recordOf(state, id, votes)
  const ids = new Set(mine.flatMap((v) => Object.keys(v.votes)))
  ids.delete(id)
  const out: Partner[] = []
  for (const o of ids) {
    if (!living(state, o)) continue
    const g = agreement(id, o, mine)
    if (g) out.push({ id: o, ...g })
  }
  return out.sort((a, b) => b.pct - a.pct || b.n - a.n)
}

export interface VotingBloc { leaderId: string | null; name: string; memberIds: string[]; /** Members of another power bloc who vote with this one. */ crossIds: string[] }
/**
 * Who votes with whom: each government joins the great power it agrees
 * with most, if it agrees with it at least 65% of the time. The rest are
 * swing votes, courted by every side.
 */
export function votingBlocs(state: WorldState, votes = allVotes(state)): VotingBloc[] {
  const poles = (state.sim?.order?.poles ?? []).map((p) => p.id).filter((p) => living(state, p))
  const voters = new Set(votes.flatMap((v) => Object.keys(v.votes)))
  const blocs = new Map<string | null, VotingBloc>(poles.map((p) => [p, { leaderId: p, name: `Votes with ${nameOf(state, p)}`, memberIds: [p], crossIds: [] }]))
  const swing: VotingBloc = { leaderId: null, name: 'Swing votes', memberIds: [], crossIds: [] }
  for (const id of voters) {
    if (!living(state, id) || poles.includes(id)) continue
    let best: { p: string; pct: number } | null = null
    for (const p of poles) {
      const g = agreement(id, p, votes)
      if (g && g.pct >= 65 && (!best || g.pct > best.pct)) best = { p, pct: g.pct }
    }
    const into = best ? blocs.get(best.p)! : swing
    into.memberIds.push(id)
    const own = state.sim?.nations[id]?.power?.bloc ?? null
    if (best && own && own !== best.p) into.crossIds.push(id)
  }
  const gdp = (id: string) => state.entities[id]?.economy.gdpUsd ?? 0
  const list = [...blocs.values(), swing].filter((b) => b.memberIds.length > (b.leaderId ? 1 : 0))
  for (const b of list) b.memberIds.sort((x, y) => Number(y === b.leaderId) - Number(x === b.leaderId) || gdp(y) - gdp(x))
  return list.sort((a, b) => Number(!a.leaderId) - Number(!b.leaderId) || b.memberIds.length - a.memberIds.length)
}

/** The power bloc a government belongs to, in words. */
export const powerBlocOf = (state: WorldState, id: string): string => blocName(state, state.sim?.nations[id]?.power?.bloc ?? null)
