import type { NationSim, Person, Portfolio, WorldEntity, WorldState } from '@/domain/schemas'
import { pushNews } from '../modules/news'
import { createStory } from '../modules/story'
import { yearsToTicks, formatGameDate } from '../gameDate'
import { budgetBalancePct } from '../modules/economy'
import { clamp, drift, hash01, round } from './ids'
import { ideologyDistance } from './parties'
import { livingFactor } from './society'
import { offerCoalitions } from './order/coalition'
import { ENERGY_GOODS } from './goods'
import { importDependence } from './markets'
import { addPerson, ageOf, appointMinister, careerNote, leaderOffice, minister, peopleOf, politicalSystem, succeedHeadOfGovernment } from './people'
import { newGovernment } from './geopolitics'
import { recordElection } from './electorate'

/**
 * Domestic politics, monthly:
 *
 * - Approval of the government from named factors (economy, jobs, prices,
 *   public services, security, corruption, stability, recent decisions) --
 *   each one computed from the simulation and shown to the player.
 * - What ministers do: a competent finance minister adds growth, a capable
 *   interior minister calms unrest, a justice minister fights corruption...
 * - Scandals hit fictional (generated) officials only, more often where
 *   corruption is high; a minister caught out may resign.
 * - Low approval brings strikes and protests; very low approval in a
 *   parliamentary system can bring the government down.
 * - Elections: vote shares from party support, seats with a bonus for the
 *   largest party, coalitions of ideologically close parties, term limits,
 *   and a change of leader when the government changes.
 */

const atWar = (state: WorldState, id: string) => Object.values(state.wars).some((w) => w.active && (w.attackerIds.includes(id) || w.defenderIds.includes(id)))

function comp(state: WorldState, id: string, pf: Portfolio): number {
  return minister(state, id, pf)?.competence ?? 55
}

export function approvalFactors(state: WorldState, e: WorldEntity, n: NationSim): NationSim['politics']['factors'] {
  const ec = e.economy
  const energy = importDependence(n, ENERGY_GOODS)
  const shortages = n.trade.shortage.reduce((a, v, i) => a + (n.trade.cons[i] > 0 ? v / n.trade.cons[i] : 0), 0)
  const war = atWar(state, e.id)
  return {
    economy: round(clamp((ec.growthRatePct - 2) * 2.5 - shortages * 6 - (n.politics.expectations - 50) * 0.08, -15, 12), 1),
    employment: round(clamp(-(ec.unemploymentRatePct - 5) * 1.1, -14, 5), 1),
    inflation: round(clamp(-(Math.max(0, ec.inflationPct - 3)) * 1.3 - energy * 0, -16, 2), 1),
    services: round(clamp(-(ec.debtToGdpPct - 90) * 0.04 + budgetBalancePct(e) * 0.4 + (comp(state, e.id, 'health') - 55) * 0.06 + (comp(state, e.id, 'education') - 55) * 0.04, -8, 6), 1),
    security: round(clamp(-(e.population.unrest - 20) * 0.18 + (war ? (e.military.morale - 55) * 0.12 : 0), -12, 6), 1),
    corruption: round(clamp(-(n.politics.corruption - 40) * 0.15, -9, 5), 1),
    stability: round(clamp((e.government.stability - 50) * 0.12, -7, 6), 1),
    decisions: round(clamp(n.politics.decisionMood, -15, 15), 1),
    living: livingFactor(n),
  }
}

/** Monthly politics for every country. */
export function advancePolitics(state: WorldState, turn: number, rng: () => number): void {
  const sim = state.sim
  if (!sim) return
  for (const e of Object.values(state.entities)) {
    if (e.territoryRegionIds.length === 0 && !e.isPlayerControlled) continue
    const n = sim.nations[e.id]
    if (!n) continue
    const pol = n.politics
    // What the ministers do.
    const fin = comp(state, e.id, 'finance')
    const eco = comp(state, e.id, 'economy')
    // A capable infrastructure minister gets projects built well and on time.
    n.bonuses.ministerGrowth = round((fin - 60) * 0.006 + (eco - 60) * 0.004 + (comp(state, e.id, 'infrastructure') - 60) * 0.002, 3)
    e.population.unrest = clamp(e.population.unrest - (comp(state, e.id, 'interior') - 60) * 0.01, 0, 100)
    pol.corruption = clamp(pol.corruption - (comp(state, e.id, 'justice') - 60) * 0.004, 2, 98)
    e.military.morale = clamp(e.military.morale + (comp(state, e.id, 'defense') - 60) * 0.004, 0, 100)
    n.bonuses.ministerResearch = round((comp(state, e.id, 'science') - 60) * 0.004, 3)
    n.bonuses.diplomacySkill = round((comp(state, e.id, 'foreign') - 60) * 0.01, 3)
    n.bonuses.energyEfficiency = round(clamp((comp(state, e.id, 'energy') - 60) * 0.0005, -0.01, 0.02) + (n.bonuses.techEfficiency ?? 0), 4)

    // Approval.
    const f = approvalFactors(state, e, n)
    pol.factors = f
    const sum = f.economy + f.employment + f.inflation + f.services + f.security + f.corruption + f.stability + f.decisions + (f.living ?? 0)
    const leader = leaderId(n) ? sim.people[leaderId(n)!] : null
    const charisma = leader ? (leader.popularity - 50) * 0.08 : 0
    const target = clamp(35 + sum + charisma, 3, 92)
    pol.approval = round(drift(pol.approval, target, 0.3), 1)
    pol.decisionMood = round(pol.decisionMood * 0.75, 2)
    pol.expectations = round(drift(pol.expectations, clamp(50 + (e.economy.growthRatePct - 2) * 4, 30, 75), 0.03), 1)
    // Support for the ruling party follows the government's approval.
    const ruling = e.parties.find((p) => p.id === e.government.rulingPartyId)
    if (ruling) ruling.approval = clamp(drift(ruling.approval, pol.approval * 0.7 - Math.max(0, pol.termsServed - 1) * 3, 0.1), 0, 100)
    // The opposition gains what the government loses (and from voters'
    // fatigue with a long-serving government).
    if (e.government.type === 'democracy') {
      const opp = e.parties.filter((p) => p.id !== e.government.rulingPartyId).sort((a, b) => b.approval - a.approval)[0]
      if (opp) opp.approval = clamp(drift(opp.approval, (100 - pol.approval) * 0.6 + Math.max(0, pol.termsServed - 1) * 2, 0.1), 0, 100)
    }
    // Unpopular governments face strikes and protests.
    pol.strikes = round(clamp(drift(pol.strikes, pol.approval < 30 ? (30 - pol.approval) * 2 + e.economy.unemploymentRatePct : 0, 0.25), 0, 100), 1)
    n.bonuses.politicsGrowth = round(-pol.strikes * 0.01 + (n.bonuses.ministerGrowth ?? 0), 3)
    if (pol.approval < 25) e.population.unrest = clamp(e.population.unrest + (25 - pol.approval) * 0.04, 0, 100)
    if (pol.approval > 60) e.government.stability = clamp(e.government.stability + 0.2, 0, 100)
    if (pol.strikes > 30 && rng() < 0.08) {
      pushNews(state, turn, `Strikes and Protests Spread Across ${e.name}`, `Unions and protesters have taken to the streets of ${e.name}, with approval of the government at ${Math.round(pol.approval)}%. ${topComplaint(f)}`, [e.id], { category: 'politics', importance: e.isPlayerControlled ? 'major' : 'medium', historyCategory: 'protest', causes: [topComplaint(f)], consequences: ['Lost output from strikes', 'Pressure on the government'] })
    }
    // A parliamentary government that loses all support can fall.
    if (pol.approval < 14 && politicalSystem(e) === 'parliamentary' && e.government.type === 'democracy' && rng() < 0.06) {
      const out = pol.hogId ? sim.people[pol.hogId] : null
      const next = succeedHeadOfGovernment(state, e, n, out ?? null, turn, 'no_confidence')
      pol.decisionMood += 6
      pushNews(state, turn, `${e.name}'s Government Falls in No-Confidence Vote`, `With approval at ${Math.round(pol.approval)}%, parliament has voted no confidence in ${out?.name ?? 'the government'}. ${next.name} has been chosen to form a new government.`, [e.id], { category: 'politics', importance: 'major', historyCategory: 'government', causes: [topComplaint(f), `Approval at ${Math.round(pol.approval)}%`], consequences: [`${next.name} becomes ${e.government.headOfGovernmentTitle ?? 'Prime Minister'}`] })
    }
    // Scandals: only fictional officials, more often where corruption is high.
    if (rng() < 0.012 * (pol.corruption / 50) && (pol.lastScandalTurn == null || turn - pol.lastScandalTurn > 60)) scandal(state, e, n, turn, rng)
  }
}

function leaderId(n: NationSim): string | null | undefined {
  return n.politics.hogId && n.politics.hogId !== n.politics.hosId ? (n.politics.hogId ?? n.politics.hosId) : n.politics.hosId
}

function topComplaint(f: NationSim['politics']['factors']): string {
  const entries: [string, number][] = [
    ['a weak economy', f.economy],
    ['unemployment', f.employment],
    ['rising prices', f.inflation],
    ['strained public services', f.services],
    ['insecurity and unrest', f.security],
    ['corruption', f.corruption],
    ['political instability', f.stability],
    ['unpopular government decisions', f.decisions],
    ['housing costs, inequality and crime', f.living ?? 0],
  ]
  const worst = entries.sort((a, b) => a[1] - b[1])[0]
  return `The main grievance is ${worst[0]}.`
}

const SCANDALS = [
  { what: 'accused of awarding public contracts to a relative\'s company', severity: 0.7 },
  { what: 'found to have failed to declare foreign bank accounts', severity: 0.6 },
  { what: 'recorded making disparaging remarks about voters', severity: 0.4 },
  { what: 'linked to a bribery investigation by prosecutors', severity: 0.9 },
  { what: 'accused of misusing a ministry budget for personal travel', severity: 0.5 },
  { what: 'caught in a plagiarism row over a doctoral thesis', severity: 0.3 },
  { what: 'implicated in leaking classified documents to the press', severity: 0.8 },
]

function scandal(state: WorldState, e: WorldEntity, n: NationSim, turn: number, rng: () => number): void {
  const pol = n.politics
  const cands = peopleOf(state, e.id).filter((p) => p.role === 'minister' && !p.real)
  if (cands.length === 0) return
  const p = cands[Math.floor(rng() * cands.length)]
  const s = SCANDALS[Math.floor(rng() * SCANDALS.length)]
  pol.lastScandalTurn = turn
  p.popularity = clamp(p.popularity - 25 * s.severity, 0, 100)
  pol.decisionMood -= 4 * s.severity
  pol.corruption = clamp(pol.corruption + 1, 0, 100)
  careerNote(p, turn, `Scandal: ${s.what}`, 'Scandal-hit')
  const resigns = s.severity >= 0.6 && (p.loyalty < 70 || rng() < 0.5)
  let tail = `${p.name} denies wrongdoing and remains in office.`
  let consequences = ['Damage to the government\'s reputation']
  if (resigns && p.portfolio) {
    const next = appointMinister(state, e, p.portfolio, turn, { reason: 'scandal', outgoingStatus: 'resigned' })
    tail = `${p.name} has resigned. ${next.name} has been appointed ${next.title}.`
    consequences = [`${p.name} resigns`, `${next.name} appointed ${next.title}`]
  }
  const big = e.isPlayerControlled || e.economy.gdpUsd > 800e9
  if (big || resigns)
    pushNews(state, turn, `${e.name}: ${p.title} ${p.name} in ${s.severity >= 0.7 ? 'Corruption' : 'Political'} Scandal`, `${p.name}, ${p.title} of ${e.name}, has been ${s.what}. ${tail}`, [e.id], { category: 'politics', importance: big ? 'medium' : 'minor', historyCategory: 'scandal', causes: [s.what.charAt(0).toUpperCase() + s.what.slice(1)], consequences })
}

// ------------------------------------------------------------------ elections

const TERM_YEARS: Record<string, number> = { USA: 4, GBR: 5, FRA: 5, DEU: 4, ITA: 5, ESP: 4, CAN: 4, AUS: 3, JPN: 4, IND: 5, BRA: 4, MEX: 6, ISR: 4, KOR: 5, TWN: 4, PHL: 6, IDN: 5, ARG: 4, CHL: 4, POL: 4, ZAF: 5, NGA: 4, KEN: 5, TUR: 5, UKR: 5, NZL: 3, IRL: 5, NLD: 4, SWE: 4, NOR: 4 }

export const termYears = (id: string) => TERM_YEARS[id] ?? 4


export interface ElectionResult {
  shares: Record<string, number>
  seats: Record<string, number>
  coalition: string[]
  winnerId: string
  changed: boolean
  leaderName: string
}

/** Holds a national election. Returns null where there are no parties. */
export function holdElection(state: WorldState, e: WorldEntity, turn: number): ElectionResult | null {
  const sim = state.sim
  const n = sim?.nations[e.id]
  const parties = e.parties.filter((p) => p.approval > 0)
  if (!sim || !n || parties.length === 0) return null
  const gov = e.government
  const pol = n.politics
  const prevRuling = gov.rulingPartyId
  // Vote shares from party support, with a campaign swing.
  // The government is judged on its record (approval) and on how long it has
  // ruled; the opposition gains in proportion. Then a campaign swing.
  const record = Math.pow(Math.max(5, pol.approval) / 45, 1.0) * Math.pow(0.9, Math.max(0, pol.termsServed - 1))
  const w = parties.map((p) => {
    const isGov = p.id === prevRuling || pol.coalition.includes(p.id)
    const swing = 0.82 + hash01(`${e.id}|${turn}|${p.id}|vote`) * 0.36
    const judged = isGov ? record : Math.pow(Math.max(5, 100 - pol.approval) / 55, 0.9)
    return { p, v: Math.max(0.5, p.approval) * judged * swing }
  })
  const total = w.reduce((a, x) => a + x.v, 0)
  const shares: Record<string, number> = {}
  for (const x of w) shares[x.p.id] = round((x.v / total) * 100, 1)
  // Seats: the electoral system rewards the largest parties a little.
  // Parties that run together (sim/affairs) count as one large party.
  const list: Record<string, string> = {}
  for (const p of sim.affairs?.pacts ?? []) if (p.countryId === e.id && !p.over && p.kind === 'list' && w.some((x) => x.p.id === p.aId) && w.some((x) => x.p.id === p.bId)) list[p.aId] = list[p.bId] = p.id
  const joint = (x: (typeof w)[number]) => (list[x.p.id] ? w.filter((y) => list[y.p.id] === list[x.p.id]).reduce((a, y) => a + y.v, 0) : x.v)
  const sw = w.map((x) => ({ id: x.p.id, s: (x.v / total) * Math.pow(joint(x) / total, 0.15) }))
  const sTotal = sw.reduce((a, x) => a + x.s, 0)
  const seats: Record<string, number> = {}
  for (const x of sw) seats[x.id] = round((x.s / sTotal) * 100, 1)
  // The largest party or joint list forms a government, with partners if it
  // lacks a majority. Parties of one list govern together.
  const block = (id: string) => (list[id] ? Object.keys(list).filter((x) => list[x] === list[id]) : [id]).reduce((a, x) => a + (seats[x] ?? 0), 0)
  const ranked = [...parties].sort((a, b) => block(b.id) - block(a.id) || seats[b.id] - seats[a.id])
  const winner = ranked[0]
  const coalition = [winner.id]
  let held = seats[winner.id]
  const others = ranked.slice(1).sort((a, b) => Number(!!list[b.id] && list[b.id] === list[winner.id]) - Number(!!list[a.id] && list[a.id] === list[winner.id]) || ideologyDistance(winner, a) - ideologyDistance(winner, b))
  for (const o of others) {
    if (held > 50) break
    coalition.push(o.id)
    held += seats[o.id]
  }
  // Who voted for whom, turnout and the final poll -- before the government changes.
  const vote = recordElection(state, e, shares, seats, [...new Set([prevRuling, ...pol.coalition].filter((x): x is string => !!x))], winner.id, winner.id !== prevRuling, turn)
  pol.lastElection = vote
  for (const p of e.parties) {
    p.ruling = p.id === winner.id
    p.seatShare = seats[p.id] ?? 0
  }
  gov.rulingPartyId = winner.id
  pol.seats = seats
  pol.coalition = coalition
  pol.lastElectionTurn = turn
  gov.electionDueTurn = turn + yearsToTicks(termYears(e.id))
  const changed = winner.id !== prevRuling

  // Who leads? The office that runs the country goes to the winner's leader.
  const office = leaderOffice(e)
  const sys = politicalSystem(e)
  const officeId = office === 'hos' ? pol.hosId : pol.hogId
  const incumbent = officeId ? sim.people[officeId] : null
  const termLimited = pol.termLimit != null && pol.termLimitsAbolishedTurn == null && pol.termsServed >= pol.termLimit
  let leaderName = incumbent?.name ?? (office === 'hos' ? gov.headOfState : (gov.headOfGovernment ?? gov.headOfState))
  if (changed || termLimited) {
    const title = office === 'hos' ? (gov.headOfStateTitle ?? 'President') : (gov.headOfGovernmentTitle ?? 'Prime Minister')
    let next: Person | null = changed ? (peopleOf(state, e.id).find((p) => p.role === 'opposition_leader' && p.partyId === winner.id) ?? null) : null
    if (!next) {
      // Term-limited: the party picks a successor from the cabinet.
      next = peopleOf(state, e.id).filter((p) => p.role === 'minister' && p.partyId === winner.id).sort((a, b) => b.popularity + b.competence - (a.popularity + a.competence))[0] ?? null
      if (next?.portfolio) {
        const pf = next.portfolio
        n.cabinet[pf] = null
        appointMinister(state, e, pf, turn, { reason: 'promoted' })
      }
    }
    next ??= addPerson(state, e, { role: office === 'hos' ? 'head_of_state' : 'head_of_government', title, partyId: winner.id }, turn)
    if (incumbent && incumbent.alive) {
      incumbent.status = changed ? 'defeated' : 'retired'
      incumbent.endTurn = turn
      careerNote(incumbent, turn, changed ? `Lost the ${formatGameDate(turn)} election` : `Stepped down at the end of the constitutional term limit`)
      // A defeated leader usually leads their party in opposition.
      if (changed && ageOf(incumbent, turn) < 72) {
        incumbent.role = 'opposition_leader'
        incumbent.status = 'active'
        incumbent.title = `Leader of ${e.parties.find((p) => p.id === incumbent.partyId)?.name ?? 'the opposition'}`
      }
    }
    next.role = office === 'hos' ? 'head_of_state' : 'head_of_government'
    next.title = title
    next.portfolio = null
    next.status = 'active'
    next.partyId = winner.id
    careerNote(next, turn, `Won the election and became ${title}`, changed ? 'Election winner' : undefined)
    if (office === 'hos') {
      pol.hosId = next.id
      gov.headOfState = next.name
    } else {
      pol.hogId = next.id
      gov.headOfGovernment = next.name
    }
    pol.termsServed = 1
    leaderName = next.name
    // A new government brings its own ministers, and a fresh look abroad.
    if (changed) {
      newGovernment(state, e.id, turn)
      for (const pf of Object.keys(n.cabinet) as Portfolio[]) {
        if (!n.cabinet[pf]) continue
        appointMinister(state, e, pf, turn, { reason: 'change of government', outgoingStatus: 'retired' })
        const m = minister(state, e.id, pf)
        if (m && coalition.length > 1 && hash01(`${m.id}|coal`) < 0.35) m.partyId = coalition[1 + Math.floor(hash01(`${m.id}|cp`) * (coalition.length - 1))]
      }
      // The new opposition: the largest party outside the government.
      const opp = ranked.find((p) => !coalition.includes(p.id))
      if (opp && !peopleOf(state, e.id).some((p) => p.role === 'opposition_leader' && p.partyId === opp.id)) addPerson(state, e, { role: 'opposition_leader', title: `Leader of ${opp.name}`, partyId: opp.id }, turn)
    }
  } else {
    pol.termsServed += 1
    if (incumbent) careerNote(incumbent, turn, `Re-elected in ${formatGameDate(turn)}`)
  }
  void sys
  if (e.isPlayerControlled) offerCoalitions(state, e, winner, turn)
  pol.decisionMood = 0
  pol.approval = clamp(pol.approval + (changed ? 12 : 5), 0, 100)
  gov.stability = clamp(gov.stability + (changed ? 6 : 3), 0, 100)

  // The story.
  const name = (id: string) => e.parties.find((p) => p.id === id)?.name ?? id
  const line = ranked.slice(0, 4).map((p) => `${p.name} ${shares[p.id]}% (${seats[p.id]}% of seats)`).join('; ')
  const govLine = coalition.length > 1 ? `${name(winner.id)} will govern in coalition with ${coalition.slice(1).map(name).join(' and ')}.` : seats[winner.id] > 50 ? `${name(winner.id)} has an outright majority.` : `${name(winner.id)} will lead a minority government.`
  const title = vote.upset && changed ? `Upset in ${e.name}: ${winner.name} Wins Against the Polls` : changed ? `${winner.name} Wins Election in ${e.name}` : `${winner.name} Holds On in ${e.name} Election`
  const young = vote.groups.find((g) => g.id === 'young')
  const youngTop = young ? Object.entries(young.votes).sort((a, b) => b[1] - a[1])[0] : null
  const extra = ` Turnout was ${vote.turnoutPct}%.${vote.upset ? ` The result surprised the pollsters: the final poll had ${name(Object.entries(vote.poll).sort((a, b) => b[1] - a[1])[0]?.[0] ?? winner.id)} on ${(Object.entries(vote.poll).sort((a, b) => b[1] - a[1])[0]?.[1] ?? 0).toFixed(1)}%.` : ''}${youngTop ? ` Voters under 35 backed ${name(youngTop[0])} (${youngTop[1].toFixed(0)}%).` : ''}`
  const body = `${e.name} has voted. ${line}.${extra} ${govLine} ${changed ? `${leaderName} will lead the new government.` : termLimited ? `${leaderName} succeeds a leader who had reached the term limit.` : `${leaderName} stays in office.`}`
  createStory(state, turn, {
    type: 'election',
    title: title.toUpperCase(),
    importance: changed ? 'major' : 'medium',
    category: 'politics',
    countryIds: [e.id],
    regionIds: [],
    headline: title,
    body,
    locationEntityId: e.id,
    background: `${e.name} held its scheduled general election${prevRuling ? ` after a term of government by ${name(prevRuling)}` : ''}.`,
    trigger: `Voters weighed the government's record: approval stood at ${Math.round(pol.approval - (changed ? 12 : 5))}% going into the vote.`,
    situation: `Result: ${line}\nGovernment: ${coalition.map(name).join(' + ')}\nLeader: ${leaderName}`,
    internationalReaction: changed ? 'Foreign governments have congratulated the winner and are watching for changes in policy.' : 'Partners expect continuity in foreign and economic policy.',
    consequences: changed ? 'A new government with new ministers takes office.' : 'The government continues with a renewed mandate.',
  })
  return { shares, seats, coalition, winnerId: winner.id, changed, leaderName }
}

// ------------------------------------------------------------------ decisions

/** Players' and AI decisions move the public mood (taxes, spending, wars...). */
export function nudgeMood(state: WorldState, id: string, delta: number): void {
  const n = state.sim?.nations[id]
  if (n) n.politics.decisionMood = clamp(n.politics.decisionMood + delta, -20, 20)
}
