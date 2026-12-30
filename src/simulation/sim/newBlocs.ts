import type { IntlOrgKind, WorldEntity, WorldState } from '@/domain/schemas'
import { isAlive } from '@/igpt/context'
import { militaryStrength } from '../modules/military'
import { opinionOf } from './negotiation'
import { foundOrganization } from './organizations'
import { atWarTogether, conductOf, threatOf } from './relations'

/**
 * New blocs, from the situation, not from a script:
 *
 * - A security partnership: when several governments fear the same
 *   aggressive power, trust each other, and have no alliance in common
 *   that already answers it, the strongest of them calls the others
 *   together. Against a very great danger it is a mutual defence treaty.
 * - The power it is aimed at answers with a bloc of its own friends.
 * - An economic community: neighbours on very good terms, with no union or
 *   free-trade area between them yet, set one up.
 *
 * Each invited government still decides for itself (negotiation.ts). The
 * player's country is never signed up without the player: it is left out
 * and hears of it in the news.
 */
const geo = (e: WorldEntity | undefined) => (e ?? {}) as { subregion?: string; region?: string }
const ADJ: Record<string, string> = {
  'Southern Asia': 'South Asian', 'Western Asia': 'West Asian', 'Eastern Asia': 'East Asian', 'South-Eastern Asia': 'Southeast Asian', 'Central Asia': 'Central Asian',
  'Eastern Europe': 'East European', 'Northern Europe': 'Nordic-Baltic', 'Southern Europe': 'South European', 'Western Europe': 'West European',
  'Northern Africa': 'North African', 'Western Africa': 'West African', 'Eastern Africa': 'East African', 'Middle Africa': 'Central African', 'Southern Africa': 'Southern African',
  'South America': 'South American', 'Central America': 'Central American', Caribbean: 'Caribbean', 'Northern America': 'North American',
  'Australia and New Zealand': 'Pacific', Melanesia: 'Pacific', Polynesia: 'Pacific', Micronesia: 'Pacific',
}
const adjOf = (e: WorldEntity) => ADJ[geo(e).subregion ?? ''] ?? geo(e).subregion ?? e.name

const living = (s: WorldState) => Object.values(s.entities).filter((e) => e.kind === 'country' && isAlive(e))
const trusts = (s: WorldState, a: string, b: string, min: number) => opinionOf(s, a, b) >= min && opinionOf(s, b, a) >= min && !atWarTogether(s, a, b)

/** Members of a common alliance or security organization (not the UN). */
function shareBloc(s: WorldState, ids: string[], kinds: IntlOrgKind[]): boolean {
  return Object.values(s.sim?.orgs ?? {}).some((o) => o.active && o.id !== 'UN' && kinds.includes(o.kind) && ids.filter((x) => o.memberIds.includes(x)).length >= Math.max(2, Math.ceil(ids.length * 0.6)))
}

/** Greedy: the largest group in which everyone trusts everyone. */
function circle(s: WorldState, pool: string[], min: number): string[] {
  const out: string[] = []
  for (const id of pool) if (out.every((x) => trusts(s, x, id, min))) out.push(id)
  return out
}

const nameTaken = (s: WorldState, name: string) => Object.values(s.sim?.orgs ?? {}).some((o) => o.name === name)
const uniqueName = (s: WorldState, base: string, alt: string) => (!nameTaken(s, base) ? base : !nameTaken(s, alt) ? alt : `${alt} ${Object.keys(s.sim?.orgs ?? {}).length}`)

const YEAR = 121.75

export function advanceNewBlocs(s: WorldState, turn: number, rng: () => number): void {
  const sim = s.sim
  if (!sim) return
  const made = Object.values(sim.orgs).filter((o) => o.against !== undefined || o.community)
  const last = Math.max(-1e9, ...made.map((o) => o.foundedTurn ?? -1e9))
  if (turn - last < 2 * YEAR) return
  if (securityPartnership(s, turn, rng)) return
  if (turn - Math.max(-1e9, ...made.filter((o) => o.community).map((o) => o.foundedTurn ?? -1e9)) >= 3 * YEAR) economicCommunity(s, turn, rng)
}

function securityPartnership(s: WorldState, turn: number, rng: () => number): boolean {
  const all = living(s)
  const sim = s.sim!
  const aggressors = all.filter((t) => conductOf(s, t.id).aggression >= 25 || Object.values(s.wars).some((w) => w.active && !w.isCivilWar && w.attackerIds.includes(t.id)))
  for (const t of aggressors) {
    if (Object.values(sim.orgs).some((o) => o.active && o.against === t.id)) continue
    const afraid = all
      .filter((x) => x.id !== t.id && !x.isPlayerControlled && threatOf(s, x.id, t.id).value >= 50 && opinionOf(s, x.id, t.id) <= -20)
      .sort((a, b) => militaryStrength(b) - militaryStrength(a))
      .map((x) => x.id)
    const group = circle(s, afraid, 15)
    if (group.length < 3 || shareBloc(s, group, ['defense', 'security'])) continue
    const founder = s.entities[group[0]]
    const danger = group.reduce((a, x) => a + threatOf(s, x, t.id).value, 0) / group.length
    const kind: IntlOrgKind = danger >= 70 ? 'defense' : 'security'
    // Named for the region if all of it is in one, else for the founder's capital.
    const oneRegion = group.every((x) => geo(s.entities[x]).subregion === geo(founder).subregion)
    const name = oneRegion ? uniqueName(s, `${adjOf(founder)} Security Partnership`, `${founder.capital} Security Pact`) : uniqueName(s, `${founder.capital} Security Pact`, `${adjOf(founder)} Security Partnership`)
    const r = foundOrganization(s, founder.id, name, kind, group.slice(1, 9), turn, rng)
    if (!r.org) continue
    r.org.against = t.id
    // The power it is aimed at gathers its own friends.
    const friends = all
      .filter((x) => x.id !== t.id && !x.isPlayerControlled && !r.joined.includes(x.id) && trusts(s, t.id, x.id, 40))
      .sort((a, b) => opinionOf(s, t.id, b.id) - opinionOf(s, t.id, a.id))
      .map((x) => x.id)
    const theirs = circle(s, friends, 20).slice(0, 6)
    if (!s.entities[t.id].isPlayerControlled && theirs.length >= 2 && !shareBloc(s, [t.id, ...theirs], ['defense', 'security'])) {
      const counter = foundOrganization(s, t.id, uniqueName(s, `${s.entities[t.id].capital} Cooperation Treaty`, `${adjOf(s.entities[t.id])} Cooperation Treaty`), 'security', theirs, turn, rng)
      if (counter.org) counter.org.against = founder.id
    }
    return true
  }
  return false
}

function economicCommunity(s: WorldState, turn: number, rng: () => number): boolean {
  const bySub = new Map<string, WorldEntity[]>()
  for (const e of living(s)) {
    const k = geo(e).subregion
    if (!k || e.isPlayerControlled) continue
    bySub.set(k, [...(bySub.get(k) ?? []), e])
  }
  const subs = [...bySub.keys()].sort(() => rng() - 0.5)
  for (const sub of subs) {
    const pool = bySub.get(sub)!.sort((a, b) => b.economy.gdpUsd - a.economy.gdpUsd).map((e) => e.id)
    const group = circle(s, pool, 40)
    if (group.length < 3 || shareBloc(s, group, ['economic_union', 'trade', 'regional'])) continue
    const founder = s.entities[group[0]]
    const r = foundOrganization(s, founder.id, uniqueName(s, `${adjOf(founder)} Economic Community`, `${founder.capital} Economic Community`), 'trade', group.slice(1, 8), turn, rng)
    if (!r.org) continue
    r.org.community = true
    return true
  }
  return false
}
