import type { Ambition, AmbitionKind, NationPower, WorldEntity, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { formatGameDate, yearsToTicks } from '../../gameDate'
import { ENERGY_GOODS } from '../goods'
import { clamp, hash01, round } from '../ids'
import { importDependence } from '../markets'
import { addPerson, careerNote } from '../people'
import { changeConduct } from '../relations'
import { theOrg } from '../organizations'
import { campaign, influenceCost, regionOf, STRAIT_KEEPERS } from './blocs'
import { living, nameOf, powerOf, report, unit, type Round } from './base'
import { CHAINS, secureSupply, STRAIT } from './supply'

/** What a country strives for, where its politics are heading, and how well
 *  its people live. */

// -------------------------------------------------------------- ambitions
export const TERM_YEARS = 10
interface Goal {
  label: string
  /** Read now; null when it no longer applies. */
  read: (s: WorldState, e: WorldEntity, target: string | null) => number | null
  fmt: (v: number) => string
  /** Lower is better. */
  down?: boolean
}
const gdpRank = (s: WorldState, id: string, f: (e: WorldEntity) => number): number => { const mine = f(s.entities[id]); let n = 1; for (const e of Object.values(s.entities)) if (e.id !== id && e.territoryRegionIds.length && f(e) > mine) n++; return n }
/** How many countries just ahead could realistically be overtaken. */
const within = (s: WorldState, e: WorldEntity, f: (e: WorldEntity) => number): number => { const v = f(e); return Object.values(s.entities).filter((x) => x.id !== e.id && x.territoryRegionIds.length && f(x) > v && f(x) < v * 1.18).length }
const forceOf = (e: WorldEntity) => (e.economy.gdpUsd * e.economy.militarySpendingPctOfGdp) / 100
const nth = (v: number) => `#${Math.round(v)}`
const pct = (v: number) => `${Math.round(v)}%`
const points = (v: number) => `${Math.round(v)}/100`
export const GOAL: Record<AmbitionKind, Goal> = {
  regional_power: { label: 'Leading power of the region', read: (s, e) => { const l = Object.values(s.entities).filter((x) => x.territoryRegionIds.length && x.kind === 'country' && regionOf(x) === regionOf(e)); const w = (x: WorldEntity) => x.economy.gdpUsd * 0.5 + forceOf(x) * 15; const top = Math.max(...l.filter((x) => x.id !== e.id).map(w), 1); return Math.min(150, (w(e) / top) * 100) }, fmt: (v) => `${Math.round(v)}% of the strongest neighbour` },
  economy_rank: { label: 'A larger economy', read: (s, e) => gdpRank(s, e.id, (x) => x.economy.gdpUsd), fmt: (v) => `${nth(v)} in the world`, down: true },
  join_org: { label: 'Membership', read: (s, e, t) => { const o = s.sim?.orgs[t ?? '']; return !o?.active ? null : o.memberIds.includes(e.id) ? 1 : 0 }, fmt: (v) => (v >= 1 ? 'member' : 'not a member') },
  trade_route: { label: 'Influence over a trade route', read: (s, e, t) => { const k = STRAIT_KEEPERS[t ?? '']; return k ? (k.includes(e.id) ? 100 : Math.max(0, ...k.map((x) => s.sim?.order?.influence[x]?.[e.id] ?? 0))) : null }, fmt: (v) => `${Math.round(v)} influence` },
  reunify: { label: 'Reunification', read: (s, e, t) => { const l = Object.values(s.regions).filter((x) => x.countryId === t || (x.countryId === e.id && x.controllerId !== e.id)); return l.length ? (l.filter((x) => x.controllerId === e.id).length / l.length) * 100 : 100 }, fmt: pct },
  energy: { label: 'Energy independence', read: (s, e) => { const n = s.sim?.nations[e.id]; return n ? importDependence(n, ENERGY_GOODS) * 100 : null }, fmt: (v) => `${Math.round(v)}% imported`, down: true },
  prosperity: { label: 'Higher incomes', read: (_s, e) => e.economy.gdpPerCapitaUsd, fmt: (v) => `$${Math.round(v).toLocaleString('en-US')} per person` },
  debt: { label: 'Sound public finances', read: (_s, e) => e.economy.debtToGdpPct, fmt: (v) => `debt ${Math.round(v)}% of GDP`, down: true },
  culture: { label: 'Cultural influence', read: (s, e) => s.sim?.nations[e.id]?.culture?.softPower ?? null, fmt: points },
  technology: { label: 'Leading technology', read: (s, e) => s.sim?.nations[e.id]?.tech.done.length ?? null, fmt: (v) => `${Math.round(v)} technologies` },
  military: { label: 'Stronger armed forces', read: (s, e) => gdpRank(s, e.id, forceOf), fmt: (v) => `${nth(v)} in defence spending`, down: true },
  stability: { label: 'A stable state', read: (_s, e) => e.government.stability, fmt: points },
}
export const ambitionDone = (a: Ambition): number => (a.goal === a.start ? (a.now >= a.goal ? 1 : 0) : clamp((a.now - a.start) / (a.goal - a.start), 0, 1))

export function makeAmbition(state: WorldState, e: WorldEntity, kind: AmbitionKind, target: string | null, turn: number): Ambition | null {
  const now = GOAL[kind].read(state, e, target)
  if (now == null) return null
  const R = regionOf(e)
  const org = target ? state.sim?.orgs[target] : undefined
  const def: Record<AmbitionKind, [number, string, string]> = {
    regional_power: [Math.max(110, now * 1.15), `Become the leading power in ${R}`, 'Its weight makes it a natural contender for leadership of the region.'],
    economy_rank: [Math.max(1, now - Math.max(1, Math.min(3, within(state, e, (x) => x.economy.gdpUsd)))), 'Climb the ranks of the world\'s largest economies', 'Its economy is close behind the next in line.'],
    join_org: [1, `Join ${org ? theOrg(org) : 'an organization'}`, 'It wants to belong to the club its neighbours are in.'],
    trade_route: [30, `Gain influence over ${STRAIT[target ?? '']?.name ?? 'a trade route'}`, 'Its trade depends on that route.'],
    reunify: [100, target && living(state, target) ? `Unite with ${nameOf(state, target)}` : 'Recover all of its land', 'It regards that land as its own.'],
    energy: [Math.max(3, now * 0.6), 'Become less dependent on foreign energy', `${Math.round(now)}% of its energy comes from abroad.`],
    prosperity: [now * (now < 8000 ? 1.25 : now < 25000 ? 1.18 : 1.12), 'Raise living standards', 'Its people expect a better life.'],
    debt: [Math.max(40, now * 0.88), 'Bring the public debt under control', `Debt stands at ${Math.round(now)}% of GDP.`],
    culture: [Math.min(98, now + 2.5), 'Become a cultural power', 'Its language, films and universities can open doors that force cannot.'],
    technology: [now + 3, 'Lead in technology', 'It already invests heavily in research.'],
    military: [Math.max(1, now - Math.max(1, Math.min(3, within(state, e, forceOf)))), 'Build one of the strongest armed forces', 'It does not feel safe with what it has.'],
    stability: [Math.min(85, Math.max(50, now + 18)), 'Restore order and trust in the state', 'Without calm at home nothing else will work.'],
  }
  const [goal, title, why] = def[kind]
  return { kind, targetId: target, title, why, startTurn: turn, dueTurn: turn + yearsToTicks(TERM_YEARS), start: round(now, 2), goal: round(goal, 2), now: round(now, 2), status: 'active' }
}
/** What suits the country's real situation. */
export function pickAmbition(state: WorldState, e: WorldEntity, turn: number, rng: () => number): Ambition | null {
  const n = state.sim!.nations[e.id]
  if (!n) return null
  const d = doctrineFor(e)
  const l: [AmbitionKind, string | null, number][] = []
  const leads = state.sim!.order?.regional[regionOf(e)] === e.id
  const region = GOAL.regional_power.read(state, e, null) ?? 0
  if (e.government.stability < 38 || e.population.unrest > 60) l.push(['stability', null, 2.2])
  if (!leads && region > 40 && region < 110) l.push(['regional_power', null, 0.7 + d.aggression])
  const rank = gdpRank(state, e.id, (x) => x.economy.gdpUsd)
  if (rank > 1 && rank < 45 && within(state, e, (x) => x.economy.gdpUsd)) l.push(['economy_rank', null, 0.5 + d.economicFocus * 0.8])
  if (e.economy.debtToGdpPct > 95) l.push(['debt', null, e.economy.debtToGdpPct / 90])
  if (importDependence(n, ENERGY_GOODS) > 0.45) l.push(['energy', null, 0.9])
  if (e.economy.gdpPerCapitaUsd < 22000) l.push(['prosperity', null, 1.3])
  if ((n.culture?.softPower ?? 0) > 45) l.push(['culture', null, 0.7])
  if (n.tech.budgetPctGdp > 1.8) l.push(['technology', null, 0.9])
  if (d.militaryFocus > 0.6 && within(state, e, forceOf)) l.push(['military', null, 0.7])
  const claim = (d.claims ?? []).find((c) => living(state, c))
  if (claim && d.aggression > 0.4) l.push(['reunify', claim, 1.4])
  for (const [s, k] of Object.entries(STRAIT_KEEPERS)) if (e.economy.gdpUsd > 4e11 && !k.includes(e.id) && (STRAIT[s].exposed[regionOf(e)] ?? 0) >= 0.8) l.push(['trade_route', s, 0.45])
  if (e.kind === 'country' && !d.neutral) for (const o of Object.values(state.sim!.orgs)) if (o.active && ['economic_union', 'regional', 'defense'].includes(o.kind) && !o.memberIds.includes(e.id) && o.memberIds.length > 2) {
    const near = o.memberIds.filter((m) => state.entities[m] && regionOf(state.entities[m]) === regionOf(e)).length
    const like = o.memberIds.reduce((a, m) => a + (e.relations.find((r) => r.otherEntityId === m)?.opinion ?? 0), 0) / o.memberIds.length
    if (near >= 1 && like > 8) l.push(['join_org', o.id, 0.6 + like / 60])
  }
  if (!l.length) l.push(['prosperity', null, 1])
  const last = n.power?.past.slice(-1)[0]?.kind
  let x = rng() * l.reduce((a, [k, , w]) => a + (k === last ? w * 0.3 : w), 0)
  const [k, t] = l.find(([kind, , w]) => (x -= kind === last ? w * 0.3 : w) <= 0) ?? l[0]
  return makeAmbition(state, e, k, t, turn)
}
export function endAmbition(pw: NationPower, a: Ambition, status: Ambition['status']): void {
  a.status = status
  pw.past.push(a)
  if (pw.past.length > 6) pw.past.shift()
  pw.ambition = null
}
function advanceAmbitions(r: Round): void {
  const { state, turn } = r
  for (const e of r.alive) {
    const pw = powerOf(state, e.id)
    if (!pw) continue
    const a = pw.ambition
    if (!a) {
      if (!e.isPlayerControlled && (turn < 10 || r.rng() < 0.15)) pw.ambition = pickAmbition(state, e, turn, r.rng)
      continue
    }
    const v = GOAL[a.kind].read(state, e, a.targetId)
    if (v == null) { endAmbition(pw, a, 'dropped'); continue }
    a.now = round(v, 2)
    // Held for a while, not reached by a month's luck.
    const done = ambitionDone(a) >= 1 && turn - a.startTurn > 60
    if (!done && turn < a.dueTurn) { if (!e.isPlayerControlled) pursue(r, e, a); continue }
    const n = state.sim!.nations[e.id]
    endAmbition(pw, a, done ? 'achieved' : 'failed')
    changeConduct(state, e.id, { prestige: done ? 8 : -3 })
    n.politics.decisionMood = clamp(n.politics.decisionMood + (done ? 6 : -3), -20, 20)
    if (e.economy.gdpUsd < 2e11 && !e.isPlayerControlled) continue
    const g = GOAL[a.kind]
    report(r, done ? `${e.name} Reaches Its Goal: ${a.title}` : `${e.name} Falls Short of Its Goal: ${a.title}`, done ? `What ${e.name} set out to do in ${formatGameDate(a.startTurn)} is done: from ${g.fmt(a.start)} to ${g.fmt(a.now)}.` : `Ten years after ${e.name} set itself this goal it stands at ${g.fmt(a.now)}, well short of ${g.fmt(a.goal)}.`, [e.id], { category: 'politics', importance: 'medium', historyCategory: 'government', causes: [a.why], consequences: [done ? 'Pride at home and respect abroad' : 'Questions about the government\'s competence'] })
  }
}
/** Governments work on it, not only wait for it. */
function pursue(r: Round, e: WorldEntity, a: Ambition): void {
  if (r.rng() > 0.1 || e.economy.treasuryUsd < e.economy.gdpUsd * 0.006) return
  if (a.kind === 'trade_route') { const k = (STRAIT_KEEPERS[a.targetId ?? ''] ?? []).filter((x) => living(r.state, x) && x !== e.id && !r.state.entities[x].isPlayerControlled).sort((x, y) => r.state.entities[x].economy.gdpUsd - r.state.entities[y].economy.gdpUsd)[0]; if (k && influenceCost(r.state, k, 'investment') < e.economy.treasuryUsd * 0.5) campaign(r.state, e.id, k, 'investment', r.turn) }
  else if (a.kind === 'energy' && e.economy.debtToGdpPct < 130 && CHAINS.energy) secureSupply(r.state, e.id, 'energy', r.turn)
}

// -------------------------------------------------------- political course
const ANCHOR: Record<string, [number, number, number]> = { democracy: [72, 58, 48], monarchy: [32, 60, 55], authoritarian: [27, 45, 66], communist_state: [13, 30, 66], theocracy: [14, 38, 62], military_junta: [30, 45, 66], failed_state: [36, 48, 58] }
export function startingAxis(e: WorldEntity): NationPower['axis'] {
  const [l, m, n] = ANCHOR[e.government.type] ?? ANCHOR.democracy
  const p = e.parties.find((x) => x.id === e.government.rulingPartyId)
  const rich = Math.log10(Math.max(500, e.economy.gdpPerCapitaUsd) / 12000) * 14
  return { liberty: round(unit(l + (e.government.type === 'democracy' ? rich + (e.government.stability - 60) * 0.15 : 0)), 1), market: round(unit(m + (p ? (50 - p.ideology.economicLeft) * 0.4 : 0)), 1), nation: round(unit(n + (p ? (p.ideology.nationalism - 50) * 0.5 : 0)), 1) }
}
export function courseWords(e: WorldEntity, x: NationPower['axis']): string[] {
  return [x.liberty >= 72 ? 'liberal' : x.liberty >= 52 ? 'democratic' : x.liberty >= 36 ? 'half free' : 'authoritarian', x.market >= 62 ? 'free market' : x.market >= 40 ? 'mixed economy' : 'state-led economy', x.nation >= 68 ? 'nationalist' : x.nation >= 42 ? 'patriotic' : 'internationalist', ...(e.government.type === 'theocracy' ? ['religious rule'] : [])]
}
export function courseParts(state: WorldState, e: WorldEntity): [number, string][] {
  const n = state.sim!.nations[e.id]
  const [anchor] = ANCHOR[e.government.type] ?? [50]
  const pw = n.power
  const pole = pw?.bloc && pw.bloc !== e.id ? state.entities[pw.bloc] : null
  const lead = e.leaderBias
  const p = e.parties.find((x) => x.id === e.government.rulingPartyId)
  const out: [number, string][] = [
    [anchor - 50, `the habits of ${e.government.type === 'democracy' ? 'democracy' : 'the present system'}`],
    [clamp(Math.log10(Math.max(500, e.economy.gdpPerCapitaUsd) / 12000) * 16, -14, 12), e.economy.gdpPerCapitaUsd > 12000 ? 'an educated, prosperous public' : 'poverty'],
    [-Math.max(0, e.population.unrest - 45) * 0.3, 'unrest that invites a strong hand'],
    [-(n.politics.corruption - 45) * 0.15, n.politics.corruption > 45 ? 'corruption' : 'clean institutions'],
    [pole ? (pole.government.type === 'democracy' ? 6 : -6) : 0, pole ? `the example of ${pole.name}` : ''],
    [lead ? -lead.aggression * 40 + lead.diplomacy * 20 : 0, 'the character of its leader'],
    [p && e.government.type === 'democracy' ? -Math.max(0, p.ideology.nationalism - 72) * 0.6 : 0, 'a nationalist government'],
    [e.emergency ? -10 : 0, 'rule by emergency'],
    [e.government.type !== 'democracy' && n.politics.approval < 35 ? 9 : 0, 'a public that wants change'],
  ]
  return out.filter(([v, t]) => t && Math.abs(v) >= 1)
}
/** Somebody new holds the highest office without an election. */
function newRuler(state: WorldState, e: WorldEntity, turn: number, title: string, note: string, name?: string): void {
  const g = e.government
  const pol = state.sim!.nations[e.id].politics
  for (const id of [pol.hosId, pol.hogId]) {
    const p = id ? state.sim!.people[id] : null
    if (p?.alive && p.status === 'active') { p.status = 'retired'; p.endTurn = turn; careerNote(p, turn, 'Lost power') }
  }
  const p = addPerson(state, e, { role: 'head_of_state', title, name, partyId: null, note }, turn)
  pol.hosId = p.id
  pol.hogId = null
  pol.termsServed = 1
  g.headOfState = p.name
  g.headOfStateTitle = title
  g.headOfStateRole = 'power'
  g.headOfGovernment = g.headOfGovernmentTitle = g.headOfGovernmentRole = null
}
/** The end of military rule: elections, or a strongman in a suit. */
function handOver(r: Round, e: WorldEntity): void {
  const pw = powerOf(r.state, e.id)!
  const g = e.government
  const free = r.rng() * 60 < pw.axis.liberty + (g.stability - 40) * 0.3
  g.type = free ? 'democracy' : 'authoritarian'
  g.electionDueTurn = free ? r.turn + yearsToTicks(1) : null
  g.stability = clamp(g.stability + 6, 0, 100)
  g.coupRisk = clamp(g.coupRisk - 4, 0, 100)
  pw.axis.liberty = free ? 52 : 32
  g.powerNote = null
  newRuler(r.state, e, r.turn, 'President', free ? 'Leads the transition after military rule' : 'Installed by the military council')
  report(r, free ? `Military Rulers of ${e.name} Give Way to Elections` : `Military Rule in ${e.name} Ends Without Elections`, free ? `The generals who govern ${e.name} have agreed to return to their barracks. A civilian government will organize free elections within a year.` : `The military council of ${e.name} has dissolved itself and handed power to a civilian president of its own choosing. The opposition speaks of a change of clothes.`, [e.id], { category: 'politics', importance: 'medium', historyCategory: 'government', causes: ['Years of military rule', free ? 'Pressure from the public and from abroad' : 'The wish for recognition abroad'], consequences: [free ? 'Elections within a year' : 'The army keeps its influence'] })
}
function advanceCourse(r: Round): void {
  for (const e of r.alive) {
    const pw = powerOf(r.state, e.id)
    if (!pw) continue
    const x = pw.axis
    const p = e.parties.find((q) => q.id === e.government.rulingPartyId)
    // Nobody's future is written: every few years the wind turns.
    const wind = (hash01(`${e.id}|${Math.floor(r.turn / 400)}|wind`) - 0.5) * 34
    const goal = unit(50 + courseParts(r.state, e).reduce((a, [v]) => a + v, 0) + wind)
    x.liberty = round(x.liberty + (goal - x.liberty) * 0.012, 2)
    const [, m, na] = ANCHOR[e.government.type] ?? ANCHOR.democracy
    x.market = round(x.market + (unit(m + (p ? (50 - p.ideology.economicLeft) * 0.5 : 0)) - x.market) * 0.02, 2)
    x.nation = round(x.nation + (unit(na + (p ? (p.ideology.nationalism - 50) * 0.6 : 0) + (r.atWar.has(e.id) ? 10 : 0) + (e.leaderBias?.aggression ?? 0) * 30) - x.nation) * 0.02, 2)
    if (e.isPlayerControlled || r.atWar.has(e.id) || e.kind !== 'country') continue
    const g = e.government
    // Generals do not rule for ever: after some years they hand over.
    const b = r.state.sim!.nations[e.id].bonuses
    if (g.type !== 'military_junta') delete b.turn_junta
    else {
      if (b.turn_junta == null) {
        b.turn_junta = r.turn
        // The council that took over is now who rules, also in the records.
        const hos = r.state.sim!.people[r.state.sim!.nations[e.id].politics.hosId ?? '']
        if (g.headOfStateTitle === 'Military junta' && hos?.name !== g.headOfState) newRuler(r.state, e, r.turn, 'Military junta', 'Seized power in a coup', g.headOfState)
      }
      if (r.turn - b.turn_junta > yearsToTicks(3) && r.rng() < 0.014) { handOver(r, e); continue }
    }
    const free = g.type === 'democracy'
    if (free ? x.liberty < 41 && g.stability < 58 && r.rng() < 0.012 : (g.type === 'authoritarian' || g.type === 'military_junta' || g.type === 'failed_state') && x.liberty > 43 && r.rng() < 0.01) {
      const was = g.type
      g.type = free ? 'authoritarian' : 'democracy'
      g.electionDueTurn = free ? null : r.turn + yearsToTicks(1)
      g.stability = clamp(g.stability - (free ? 4 : 3), 5, 100)
      g.coupRisk = clamp(g.coupRisk + (free ? 6 : -6), 0, 100)
      x.liberty = free ? 34 : 54
      const why = courseParts(r.state, e).filter(([v, t]) => (free ? v < -3 : v > 3) && !t.startsWith('the habits')).map(([, t]) => t[0].toUpperCase() + t.slice(1))
      report(r, free ? `${e.name} Slides Into Authoritarian Rule` : `${e.name} Moves to Democracy`, free ? `Step by step the government of ${e.name} has taken control of the courts, the media and the election authority. Observers no longer regard the country as a democracy.` : `After years of slow opening, ${e.name} has adopted a new constitution with free elections, to be held within a year. ${was === 'military_junta' ? 'The generals are returning to their barracks.' : ''}`, [e.id], { category: 'politics', importance: e.economy.gdpUsd > 2e11 ? 'major' : 'medium', historyCategory: 'government', causes: why.length ? why : ['Years of gradual change'], consequences: [free ? 'Colder relations with democracies' : 'Closer relations with democracies'] })
    }
  }
}

// ------------------------------------------------------ living standards
export function livingParts(state: WorldState, e: WorldEntity): { label: string; value: number }[] {
  const n = state.sim!.nations[e.id]
  const s = n.society
  return [
    { label: 'Income', value: Math.round(unit(Math.log10(Math.max(300, e.economy.gdpPerCapitaUsd) / 300) * 43)) },
    { label: 'Health', value: Math.round(unit((n.demo.lifeExpectancy - 48) * 2.6)) },
    { label: 'Education', value: Math.round(unit(s?.education0 ?? 50)) },
    { label: 'Work', value: Math.round(unit(100 - e.economy.unemploymentRatePct * 4.5)) },
    { label: 'Prices', value: Math.round(unit(96 - Math.max(0, e.economy.inflationPct - 2) * 3)) },
    { label: 'Safety', value: Math.round(unit(100 - e.population.unrest * 0.7 - (100 - e.government.stability) * 0.25)) },
  ]
}
const WEIGHT = [0.32, 0.2, 0.16, 0.12, 0.06, 0.14]
export const livingIndex = (state: WorldState, e: WorldEntity): number => round(livingParts(state, e).reduce((a, p, i) => a + p.value * WEIGHT[i], 0), 1)

export function advanceNations(r: Round): void {
  advanceAmbitions(r)
  advanceCourse(r)
  for (const e of r.alive) { const pw = powerOf(r.state, e.id); if (pw) pw.living = round(pw.living + (livingIndex(r.state, e) - pw.living) * 0.3, 1) }
}
