import type { Inquiry, NationSim, PartyPact, Person, Pledge, PoliticalParty, Portfolio, WorldEntity, WorldState } from '@/domain/schemas'
import { budgetBalancePct } from '../../modules/economy'
import { transportIndex } from '../infra'
import { formatGameDate } from '../../gameDate'
import { clamp, hash01, round } from '../ids'
import { ideologyDistance } from '../parties'
import { ageOf, appointMinister, careerNote, leaderOffice, peopleOf, politicalSystem, portfolioTitle, yearOf } from '../people'
import { nudgeMood, termYears } from '../politics'
import { regionalGovernment } from '../regions'
import { RATING } from '../ministers'
import { adjectiveless as of, listed } from '../order/base'
import { add, monthOf, recently, someone, weighted, type Day } from '../diary/base'
import { byGdp } from './abroad'
import { affairsOf, newId, put } from './store'

/** Items 17-24: ministers and cabinets, regional votes, party alliances,
 *  promises, polls, investigations and who comes next. */
/** Countries whose domestic politics are followed closely. */
export const followed = (state: WorldState, l: WorldEntity[]): WorldEntity[] => { const top = byGdp(l).slice(0, 40); const me = state.entities[state.playerEntityId]; return me && !top.includes(me) && l.includes(me) ? [me, ...top] : top }

// ------------------------------------------------------ 17 minister ratings
/** One figure per ministry, higher is better, and how it reads. */
const FIELD: Record<Portfolio, { k: number; name: string; value: (e: WorldEntity, n: NationSim) => number; text: (v: number) => string }> = {
  finance: { k: 5, name: 'budget balance', value: (e) => budgetBalancePct(e), text: (v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}% of GDP` },
  foreign: { k: 2, name: 'average opinion of us abroad', value: (e) => e.relations.reduce((a, x) => a + x.opinion, 0) / Math.max(1, e.relations.length), text: (v) => v.toFixed(1) },
  defense: { k: 1.2, name: 'readiness of the forces', value: (e) => e.military.ready?.overall ?? 65, text: (v) => `${Math.round(v)}/100` },
  interior: { k: 1.2, name: 'calm in the country', value: (e) => 100 - e.population.unrest, text: (v) => `${Math.round(v)}/100` },
  economy: { k: 7, name: 'growth less unemployment', value: (e, n) => (n.finance?.realGrowthPct ?? e.economy.growthRatePct) - e.economy.unemploymentRatePct * 0.6, text: (v) => v.toFixed(1) },
  health: { k: 3, name: 'access to healthcare', value: (_e, n) => n.society?.healthAccess ?? 60, text: (v) => `${v.toFixed(0)}/100` },
  education: { k: 3, name: 'quality of schools', value: (_e, n) => n.society?.educationQuality ?? 60, text: (v) => `${v.toFixed(0)}/100` },
  energy: { k: 60, name: 'energy supply', value: (_e, n) => -[0, 1, 3].reduce((a, i) => a + (n.trade.cons[i] > 0 ? n.trade.shortage[i] / n.trade.cons[i] : 0), 0), text: (v) => (v > -0.02 ? 'no shortage' : `${Math.round(-v * 33)}% short`) },
  infrastructure: { k: 0.8, name: 'transport network per million people', value: (e, n) => transportIndex(n.infra) / Math.max(0.05, e.population.total / 1e6) / 10, text: (v) => `${v.toFixed(0)} points` },
  justice: { k: 2, name: 'clean government', value: (_e, n) => 100 - n.politics.corruption, text: (v) => `${Math.round(v)}/100` },
  science: { k: 4, name: 'technologies mastered', value: (_e, n) => n.tech.done.length, text: (v) => String(Math.round(v)) },
}
export interface Rating { person: Person; portfolio: Portfolio; title: string; score: number; word: string; field: string; now: string; then: string; since: number }
export const ratingWord = (v: number): string => (v >= 72 ? 'Excellent' : v >= 58 ? 'Good' : v >= 44 ? 'Fair' : v >= 30 ? 'Weak' : 'Failing')
export function ratings(state: WorldState, id: string): Rating[] {
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  if (!e || !n) return []
  return (Object.keys(n.cabinet) as Portfolio[]).flatMap((pf) => {
    const p = n.cabinet[pf] ? state.sim!.people[n.cabinet[pf]!] : null
    if (!p?.alive) return []
    const f = FIELD[pf]
    const m = state.sim!.affairs?.ministers[p.id] ?? [50 + (p.competence - 60) * 0.5, f.value(e, n), state.turn]
    // The monthly review (sim/ministers.ts) is the rating once it has begun.
    const score = Math.round(p.perf?.months ? p.perf.score : m[0])
    return [{ person: p, portfolio: pf, title: portfolioTitle(id, pf), score, word: p.perf?.months ? RATING(score) : ratingWord(score), field: f.name, now: f.text(f.value(e, n)), then: f.text(m[1]), since: m[2] }]
  }).sort((a, b) => b.score - a.score)
}
/** Results move the rating; the rating moves careers. */
export function ministers(r: Day): void {
  const a = affairsOf(r.state)
  const seen = new Set<string>()
  const news: { e: WorldEntity; p: Person; v: number; pf: Portfolio }[] = []
  for (const e of r.alive) {
    const n = r.state.sim!.nations[e.id]
    for (const pf of Object.keys(n.cabinet) as Portfolio[]) {
      const id = n.cabinet[pf]
      const p = id ? r.state.sim!.people[id] : null
      if (!p) continue
      seen.add(p.id)
      const now = FIELD[pf].value(e, n)
      const m = (a.ministers[p.id] ??= [round(50 + (p.competence - 60) * 0.5, 1), round(now, 2), r.turn])
      // Once the monthly review has a record, it rates the minister, makes the news and decides dismissals.
      if (p.perf?.months) { m[0] = round(p.perf.score, 1); continue }
      const goal = clamp(50 + (p.competence - 60) * 0.55 + (now - m[1]) * FIELD[pf].k + (hash01(`${p.id}|${Math.floor(r.turn / 60)}`) - 0.5) * 12, 2, 98)
      const was = m[0]
      m[0] = round(was + (goal - was) * 0.15, 1)
      p.popularity = round(clamp(p.popularity + (m[0] - p.popularity) * 0.04, 0, 100), 1)
      if (m[0] > 70) p.competence = round(Math.min(95, p.competence + 0.05), 2)
      if (was < 74 && m[0] >= 74 && r.turn - m[2] > 60) news.push({ e, p, v: m[0], pf })
      if (m[0] < 27 && r.turn - m[2] > 60) news.push({ e, p, v: m[0], pf })
    }
  }
  for (const id of Object.keys(a.ministers)) if (!seen.has(id)) delete a.ministers[id]
  for (const x of news.sort((p, q) => q.e.economy.gdpUsd - p.e.economy.gdpUsd).filter((y) => !recently(r.state, 'minister_rating', [y.e.id], 90)).slice(0, 2)) {
    const title = portfolioTitle(x.e.id, x.pf)
    if (x.v >= 74) { careerNote(x.p, r.turn, `Praised for results as ${title}`, 'Successful minister'); nudgeMood(r.state, x.e.id, 0.8); add(r, 'minister_rating', [x.e.id], `${x.p.name} Is ${of(x.e.name)} Most Successful Minister`, `The ${title} is rated ${Math.round(x.v)} out of 100, as things in the ministry’s field have gone well.`, 1.5); continue }
    if (x.e.isPlayerControlled) { nudgeMood(r.state, x.e.id, -0.8); add(r, 'minister_rating', [x.e.id], `Criticism of ${x.p.name} Grows`, `The ${title} is rated only ${Math.round(x.v)} out of 100. Many ask for a new face in the ministry.`, 2); continue }
    if (r.rng() > 0.4) continue
    const next = appointMinister(r.state, x.e, x.pf, r.turn, { reason: 'poor results', outgoingStatus: 'dismissed' })
    nudgeMood(r.state, x.e.id, 0.6)
    add(r, 'minister_rating', [x.e.id], `${x.e.name} Dismisses ${x.p.name} for Poor Results`, `The ${title} was rated ${Math.round(x.v)} out of 100. ${next.name} takes over.`, 2)
  }
}

// ------------------------------------------------------ 18 cabinet approval
export function cabinetApproval(state: WorldState, id: string): number | null {
  const l = ratings(state, id)
  const n = state.sim?.nations[id]
  if (!n) return null
  if (!l.length) return Math.round(n.politics.approval)
  return Math.round(clamp(n.politics.approval * 0.5 + (l.reduce((a, x) => a + x.score * 0.6 + x.person.popularity * 0.4, 0) / l.length) * 0.5, 0, 100))
}
export function cabinetMarks(r: Day): void {
  const c = affairsOf(r.state).cabinet
  const keep = followed(r.state, r.alive)
  const ids = new Set(keep.map((e) => e.id))
  for (const id of Object.keys(c)) if (!ids.has(id)) delete c[id]
  for (const e of keep) {
    const v = cabinetApproval(r.state, e.id)
    if (v == null) continue
    const l = (c[e.id] ??= [])
    l.push(v)
    if (l.length > 13) l.shift()
    const d = l.length > 6 ? v - l[l.length - 7] : 0
    if (Math.abs(d) >= 9 && !recently(r.state, 'cabinet', [e.id], 120)) add(r, 'cabinet', [e.id], d < 0 ? `Support for ${of(e.name)} Cabinet Collapses` : `${of(e.name)} Cabinet Wins Back Support`, `${v}% approve of the ministers as a team, ${Math.abs(d)} points ${d < 0 ? 'fewer' : 'more'} than half a year ago.`, 2)
  }
}

// ------------------------------------------------------ 19 regional elections
const VOTE_MONTHS = [2, 3, 5, 6, 9, 10, 11]
/** Month and share of the regions that vote in a year. */
export const regionalMonth = (id: string, year: number): number => VOTE_MONTHS[Math.floor(hash01(`${id}|${year}|reg`) * VOTE_MONTHS.length)]
export function holdRegional(state: WorldState, id: string, turn: number): { results: { regionId: string; partyId: string; before: string | null }[]; gains: number } | null {
  const e = state.entities[id]
  const n = state.sim!.nations[id]
  const a = affairsOf(state)
  const y = yearOf(turn)
  const own = e.territoryRegionIds.map((x) => state.regions[x]).filter((x) => x && x.controllerId === id)
  const l = own.filter((x) => Math.floor(hash01(`${x.id}|cycle`) * 4) === y % 4)
  const parties = e.parties.filter((p) => (n.politics.seats[p.id] ?? p.seatShare ?? 0) >= 4)
  if (own.length < 4 || !l.length || parties.length < 2) return null
  const gov = new Set(n.politics.coalition.length ? n.politics.coalition : [e.government.rulingPartyId])
  let gains = 0
  const results = l.map((x) => {
    const old = regionalGovernment(state, x)
    const before = a.regionParty[x.id] ?? e.parties.find((p) => p.name === old?.party)?.id ?? null
    const anger = (x.unrest - 25) / 60 + (45 - n.politics.approval) / 60
    const w = parties.map((p) => ({ p, v: Math.max(1, p.approval) * (0.5 + hash01(`${x.id}|${p.id}|region`) * 1.2) * (0.85 + hash01(`${x.id}|${p.id}|${turn}`) * 0.3) * (gov.has(p.id) ? clamp(1 - anger, 0.4, 1.4) : 1) * (p.id === before ? 1.15 : 1) }))
    const win = w.sort((p, q) => q.v - p.v)[0].p
    a.regionParty[x.id] = win.id
    if (before && before !== win.id) gains += gov.has(win.id) && !gov.has(before) ? 1 : gov.has(before) && !gov.has(win.id) ? -1 : 0
    return { regionId: x.id, partyId: win.id, before }
  })
  put(a.regional, { id: newId(state, 'REG'), turn, countryId: id, results, gains }, 80)
  nudgeMood(state, id, clamp(gains, -3, 3) * 0.7)
  return { results, gains }
}
export function regionalVotes(r: Day): void {
  const m = monthOf(r.turn)
  const before = monthOf(Math.max(0, r.from))
  if (m === before) return
  for (const e of r.alive) {
    if (e.government.type !== 'democracy' || r.atWar.has(e.id) || regionalMonth(e.id, yearOf(r.turn)) !== m || e.economy.gdpUsd < 1.5e11 && !e.isPlayerControlled || affairsOf(r.state).regional.some((x) => x.countryId === e.id && r.turn - x.turn < 60)) continue
    const x = holdRegional(r.state, e.id, r.turn)
    if (!x) continue
    const name = (id: string | null) => e.parties.find((p) => p.id === id)?.name ?? 'another party'
    const inGov = (id: string) => id === e.government.rulingPartyId || r.state.sim!.nations[e.id].politics.coalition.includes(id)
    const won = new Map<string, number>()
    for (const z of x.results) won.set(z.partyId, (won.get(z.partyId) ?? 0) + 1)
    const top = [...won].sort((p, q) => q[1] - p[1])
    const flip = x.results.filter((z) => z.before && z.before !== z.partyId)
    const n = x.results.length
    add(r, 'regional_vote', [e.id], `${name(top[0][0])} ${top[0][1] > n / 2 ? 'Wins' : 'Leads in'} ${of(e.name)} Regional Elections`, `${n} ${n === 1 ? 'region' : 'regions'} voted: ${listed(top.slice(0, 4).map(([id, k]) => `${name(id)} ${k}`))}.${flip.length ? ` ${listed(flip.slice(0, 3).map((z) => r.state.regions[z.regionId].name))} changed hands.` : ' No region changed hands.'} ${x.gains < 0 ? (inGov(top[0][0]) ? 'Even so, the governing parties lost ground.' : 'It is a warning to the national government.') : x.gains > 0 && inGov(top[0][0]) ? 'The national government can celebrate.' : ''}`, e.economy.gdpUsd > 1e12 ? 2 : 1)
  }
}

// ---------------------------------------------------- 20 alliances of parties
export const livePacts = (state: WorldState, id: string): PartyPact[] => (state.sim?.affairs?.pacts ?? []).filter((p) => p.countryId === id && !p.over && p.kind === 'list')
/** A joint list keeps both parties; a merger leaves one, with both voters. */
export function joinParties(state: WorldState, e: WorldEntity, a: PoliticalParty, b: PoliticalParty, kind: PartyPact['kind'], turn: number): void {
  put(affairsOf(state).pacts, { id: newId(state, 'PAC'), turn, countryId: e.id, aId: a.id, bId: b.id, a: a.name, b: b.name, kind, over: kind === 'merger' }, 80)
  if (kind === 'list') return
  const pol = state.sim!.nations[e.id].politics
  a.approval = clamp(a.approval + b.approval * 0.9, 0, 100)
  a.seatShare = (a.seatShare ?? 0) + (b.seatShare ?? 0)
  if (pol.seats[a.id] != null || pol.seats[b.id] != null) pol.seats[a.id] = round((pol.seats[a.id] ?? 0) + (pol.seats[b.id] ?? 0), 1)
  delete pol.seats[b.id]
  pol.coalition = [...new Set(pol.coalition.map((x) => (x === b.id ? a.id : x)))]
  for (const p of peopleOf(state, e.id, false)) if (p.partyId === b.id) p.partyId = a.id
  const rp = affairsOf(state).regionParty
  for (const x of e.territoryRegionIds) if (rp[x] === b.id) rp[x] = a.id
  e.parties = e.parties.filter((p) => p.id !== b.id)
}
export function partyPacts(r: Day): void {
  const a = affairsOf(r.state)
  for (const p of a.pacts) if (!p.over) { const pol = r.state.sim!.nations[p.countryId]?.politics; const e = r.state.entities[p.countryId]; if (!pol || !e || (pol.lastElectionTurn ?? -1) >= p.turn || !e.parties.some((x) => x.id === p.aId) || !e.parties.some((x) => x.id === p.bId)) p.over = true }
  const l = r.alive.filter((e) => !e.isPlayerControlled && e.government.type === 'democracy' && e.parties.length >= 3 && e.government.electionDueTurn != null && e.government.electionDueTurn - r.turn > 10 && e.government.electionDueTurn - r.turn < 75 && !livePacts(r.state, e.id).length && !recently(r.state, 'party_pact', [e.id], 300))
  const e = weighted(r, l, (x) => Math.sqrt(x.economy.gdpUsd))
  if (!e || r.rng() > 0.5) return
  const gov = new Set(r.state.sim!.nations[e.id].politics.coalition)
  const pairs = e.parties.flatMap((x, i) => e.parties.slice(i + 1).map((y) => ({ a: x.approval >= y.approval ? x : y, b: x.approval >= y.approval ? y : x, v: 3 - ideologyDistance(x, y) * 1.2 + (gov.has(x.id) === gov.has(y.id) ? 1 : -2) + (hash01(`${x.id}|${y.id}|${r.turn}`) - 0.5) }))).filter((x) => x.b.approval >= 1).sort((x, y) => y.v - x.v)
  const x = pairs[0]
  if (!x || x.v < 1.5) return
  const merge = x.b.approval < 7 && x.b.id !== e.government.rulingPartyId && e.parties.length > 3 && r.rng() < 0.35
  joinParties(r.state, e, x.a, x.b, merge ? 'merger' : 'list', r.turn)
  add(r, 'party_pact', [e.id], merge ? `${x.b.name} Merges Into ${x.a.name} in ${e.name}` : `${x.a.name} and ${x.b.name} Join Forces in ${e.name}`, `${merge ? 'The two become one party' : 'The two parties run together'} in the election due around ${formatGameDate(e.government.electionDueTurn!)}. Together they stand at about ${Math.round(((x.a.approval + (merge ? 0 : x.b.approval)) / Math.max(1, e.parties.reduce((s, p) => s + p.approval, 0))) * 100)}% in the polls.`, 2)
}

// -------------------------------------------------------------- 21 promises
type Goal = Pledge['goal']
export const GOALS: Record<Goal, { label: string; re: RegExp; up: boolean; step: number; value: (e: WorldEntity, n: NationSim) => number; text: (v: number) => string }> = {
  growth: { label: 'Economic growth', re: /\bgrowth|grow\b/i, up: true, step: 0.6, value: (e, n) => n.finance?.realGrowthPct ?? e.economy.growthRatePct, text: (v) => `${v.toFixed(1)}% a year` },
  jobs: { label: 'Unemployment', re: /\bunemploy\w*|jobs|jobless\w*\b/i, up: false, step: 0.8, value: (e) => e.economy.unemploymentRatePct, text: (v) => `${v.toFixed(1)}%` },
  prices: { label: 'Inflation', re: /\binflation|prices\b/i, up: false, step: 1, value: (e) => e.economy.inflationPct, text: (v) => `${v.toFixed(1)}%` },
  debt: { label: 'Public debt', re: /\bdebt\b/i, up: false, step: 4, value: (e) => e.economy.debtToGdpPct, text: (v) => `${v.toFixed(0)}% of GDP` },
  corruption: { label: 'Corruption', re: /\bcorruption\b/i, up: false, step: 4, value: (_e, n) => n.politics.corruption, text: (v) => `${v.toFixed(0)}/100` },
  health: { label: 'Access to healthcare', re: /\bhealth\w*|hospitals?|doctors?\b/i, up: true, step: 2, value: (_e, n) => n.society?.healthAccess ?? 60, text: (v) => `${v.toFixed(1)}/100` },
  education: { label: 'Quality of schools', re: /\bschools?|education\b/i, up: true, step: 1.5, value: (_e, n) => n.society?.educationQuality ?? 60, text: (v) => `${v.toFixed(1)}/100` },
  defence: { label: 'Defence spending', re: /\bdefen[cs]e|military|army\b/i, up: true, step: 0.3, value: (e) => e.economy.militarySpendingPctOfGdp, text: (v) => `${v.toFixed(1)}% of GDP` },
  calm: { label: 'Unrest', re: /\bunrest|protests?|order|safety\b/i, up: false, step: 6, value: (e) => e.population.unrest, text: (v) => `${v.toFixed(0)}/100` },
}
export const pledgesOf = (state: WorldState, id: string): Pledge[] => (state.sim?.affairs?.pledges ?? []).filter((p) => p.countryId === id)
export const pledgeNow = (state: WorldState, p: Pledge): number => p.end ?? GOALS[p.goal].value(state.entities[p.countryId], state.sim!.nations[p.countryId])
export const reached = (p: Pledge, v: number): boolean => (p.target >= p.start ? v >= p.target - 0.05 : v <= p.target + 0.05)
export const pledgeProgress = (state: WorldState, p: Pledge): number => Math.round(clamp((pledgeNow(state, p) - p.start) / (p.target - p.start || 1), 0, 1) * 100)
export function promise(state: WorldState, id: string, goal: Goal, target: number | null, turn: number, dueTurn?: number): Pledge {
  const e = state.entities[id]
  const g = GOALS[goal]
  const v = g.value(e, state.sim!.nations[id])
  const due = dueTurn ?? Math.max(turn + 120, Math.min(e.government.electionDueTurn ?? turn + 365, turn + 487))
  return put(affairsOf(state).pledges, { id: newId(state, 'PLG'), turn, countryId: id, goal, start: round(v, 2), target: round(target ?? Math.max(0, v + (g.up ? g.step : -g.step)), 2), dueTurn: due, status: 'open', end: null }, 260)
}
/** What a new government would promise: the worst problems first. */
function programme(state: WorldState, e: WorldEntity): Goal[] {
  const n = state.sim!.nations[e.id]
  const c = e.economy
  const w: [Goal, number][] = [['growth', 3 - c.growthRatePct], ['jobs', c.unemploymentRatePct - 6], ['prices', c.inflationPct - 3.5], ['debt', (c.debtToGdpPct - 80) / 15], ['corruption', (n.politics.corruption - 45) / 10], ['health', (70 - (n.society?.healthAccess ?? 70)) / 10], ['education', (68 - (n.society?.educationQuality ?? 68)) / 10], ['calm', (e.population.unrest - 35) / 10], ['defence', c.militarySpendingPctOfGdp < 1.8 ? 0.8 : -1]]
  return w.map(([g, v]) => ({ g, v: v + hash01(`${e.id}|${state.turn}|${g}`) * 1.5 })).sort((a, b) => b.v - a.v).slice(0, 3).map((x) => x.g)
}
export function promises(r: Day): void {
  const a = affairsOf(r.state)
  const ended = new Map<string, Pledge[]>()
  for (const p of a.pledges) {
    if (p.status !== 'open') continue
    const e = r.state.entities[p.countryId]
    const n = r.state.sim!.nations[p.countryId]
    if (!e || !n || !r.alive.includes(e)) { p.status = 'broken'; continue }
    if (p.dueTurn > r.turn) continue
    const v = GOALS[p.goal].value(e, n)
    p.end = round(v, 2)
    p.status = reached(p, v) ? 'kept' : 'broken'
    nudgeMood(r.state, e.id, p.status === 'kept' ? 2 : -2.5)
    ended.set(e.id, [...(ended.get(e.id) ?? []), p])
  }
  for (const [id, l] of ended) {
    const e = r.state.entities[id]
    const kept = l.filter((p) => p.status === 'kept').length
    const say = (p: Pledge) => { const g = GOALS[p.goal]; return `${g.label}: ${g.text(p.start)} at the start, ${g.text(p.end!)} now, goal ${g.text(p.target)} (${p.status})` }
    add(r, 'promise', [e.id], l.length === 1 ? `${of(e.name)} Government ${kept ? 'Keeps' : 'Breaks'} Its Promise on ${GOALS[l[0].goal].label}` : `${of(e.name)} Government Keeps ${kept} of ${l.length} Promises`, `${l.map(say).join('. ')}.`, e.isPlayerControlled ? 2 : 1)
  }
  const first = !a.pledges.length
  for (const e of followed(r.state, r.alive)) {
    if (e.isPlayerControlled) continue
    const open = pledgesOf(r.state, e.id).filter((p) => p.status === 'open')
    if (open.length || (!first && r.rng() > 0.3)) continue
    const l = programme(r.state, e).map((g) => promise(r.state, e.id, g, null, r.turn))
    if (!first) add(r, 'promise', [e.id], `${of(e.name)} Government Sets Itself New Goals`, `It promises: ${listed(l.map((p) => `${GOALS[p.goal].label.toLowerCase()} ${GOALS[p.goal].up ? 'up to' : 'down to'} ${GOALS[p.goal].text(p.target)}`))}.`, 1)
  }
}

// ----------------------------------------------------------------- 22 polls
/** How people would vote on Sunday, in %. */
export function poll(state: WorldState, id: string, turn: number): Record<string, number> {
  const e = state.entities[id]
  const pol = state.sim!.nations[id].politics
  const gov = new Set([e.government.rulingPartyId, ...pol.coalition])
  const w = e.parties.filter((p) => p.approval > 0).map((p) => ({ id: p.id, v: Math.max(0.5, p.approval) * (gov.has(p.id) ? Math.max(5, pol.approval) / 45 : Math.pow(Math.max(5, 100 - pol.approval) / 55, 0.9)) * (0.96 + hash01(`${p.id}|${turn}|poll`) * 0.08) }))
  const sum = w.reduce((a, x) => a + x.v, 0)
  return Object.fromEntries(w.map((x) => [x.id, round((x.v / Math.max(1e-9, sum)) * 100, 1)]))
}
/** What worries people most, from the parts of the approval rating. */
export function worries(state: WorldState, id: string): { label: string; pct: number }[] {
  const f = state.sim?.nations[id]?.politics.factors
  if (!f) return []
  const l: [string, number][] = [['The economy', f.economy], ['Jobs', f.employment], ['Prices', f.inflation], ['Health and schools', f.services], ['Security', f.security], ['Corruption', f.corruption], ['Political stability', f.stability], ['Housing and inequality', f.living ?? 0]]
  return l.map(([label, v]) => ({ label, pct: Math.round(clamp(28 - v * 3.2, 5, 80)) })).sort((a, b) => b.pct - a.pct).slice(0, 5)
}
export const leaderOf = (s: Record<string, number>): string | null => Object.entries(s).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
export function polls(r: Day): void {
  const a = affairsOf(r.state)
  const l = followed(r.state, r.alive.filter((e) => e.government.type === 'democracy' && e.parties.length > 1)).slice(0, 26)
  const ids = new Set(l.map((e) => e.id))
  for (const id of Object.keys(a.polls)) if (!ids.has(id)) delete a.polls[id]
  for (const e of l) {
    const h = (a.polls[e.id] ??= [])
    const shares = poll(r.state, e.id, r.turn)
    const [was, now] = [h.length ? leaderOf(h[h.length - 1].shares) : null, leaderOf(shares)]
    h.push({ turn: r.turn, shares })
    if (h.length > 13) h.shift()
    if (!was || !now || was === now || recently(r.state, 'poll', [e.id], 120)) continue
    const name = (id: string) => e.parties.find((p) => p.id === id)?.name ?? 'another party'
    add(r, 'poll', [e.id], `${name(now)} Takes the Lead in ${of(e.name)} Polls`, `It stands at ${shares[now].toFixed(1)}%, ahead of ${name(was)} with ${(shares[was] ?? 0).toFixed(1)}%. People are most worried about ${worries(r.state, e.id)[0]?.label.toLowerCase() ?? 'the economy'}.`, e.economy.gdpUsd > 1e12 ? 2 : 1)
  }
}

// -------------------------------------------------------- 23 investigations
const SUSPICIONS = ['orders given to a relative’s company', 'gifts from a contractor', 'missing money in the ministry’s budget', 'jobs given to friends', 'a contract signed without a tender']
export const openInquiry = (state: WorldState, id: string): Inquiry | undefined => (state.sim?.affairs?.inquiries ?? []).find((x) => x.countryId === id && x.status === 'open')
export function investigate(state: WorldState, p: Person, turn: number): Inquiry {
  careerNote(p, turn, 'Investigated by a parliamentary inquiry')
  p.popularity = clamp(p.popularity - 6, 0, 100)
  return put(affairsOf(state).inquiries, { id: newId(state, 'INQ'), turn, countryId: p.countryId, personId: p.id, name: p.name, portfolio: p.portfolio!, what: SUSPICIONS[Math.floor(hash01(`${p.id}|${turn}`) * SUSPICIONS.length)], dueTurn: turn + 25 + Math.floor(hash01(`${p.id}|due`) * 30), status: 'open' }, 80)
}
export function inquiries(r: Day): void {
  const a = affairsOf(r.state)
  for (const x of a.inquiries) {
    if (x.status !== 'open') continue
    const e = r.state.entities[x.countryId]
    const n = r.state.sim!.nations[x.countryId]
    const p = r.state.sim!.people[x.personId]
    if (!e || !n || !p || n.cabinet[x.portfolio] !== p.id) { x.status = 'cleared'; continue }
    if (x.dueTurn > r.turn) continue
    const title = portfolioTitle(e.id, x.portfolio)
    // Clean governments rarely have anything to find.
    const guilty = r.rng() < clamp(0.15 + n.politics.corruption * 0.007 - (p.loyalty - 60) * 0.002, 0.1, 0.8)
    x.status = guilty ? 'guilty' : 'cleared'
    if (guilty) {
      const next = appointMinister(r.state, e, x.portfolio, r.turn, { reason: 'the result of an investigation', outgoingStatus: 'dismissed' })
      careerNote(p, r.turn, `Found guilty of ${x.what}`, 'Scandal-hit')
      n.politics.corruption = round(clamp(n.politics.corruption - 1, 2, 98), 2)
      nudgeMood(r.state, e.id, -1)
      add(r, 'inquiry', [e.id], `${e.name}: Inquiry Finds Against ${p.name}`, `Investigators confirmed the suspicion of ${x.what}. The ${title} has to go; ${next.name} takes over.`, 2.5)
    } else {
      p.popularity = clamp(p.popularity + 9, 0, 100)
      add(r, 'inquiry', [e.id], `${e.name}: ${p.name} Cleared of All Suspicion`, `The inquiry into ${x.what} found no evidence. The ${title} stays in office.`, 1.5)
    }
  }
  if (r.rng() > 0.3) return
  const e = someone(r, (x) => !x.isPlayerControlled && !openInquiry(r.state, x.id) && !recently(r.state, 'inquiry', [x.id], 200) && (r.state.sim!.nations[x.id].politics.corruption > 30))
  if (!e) return
  // Only invented officials are ever suspected of anything.
  const p = weighted(r, peopleOf(r.state, e.id).filter((x) => x.role === 'minister' && !x.real && x.portfolio && r.state.sim!.nations[e.id].cabinet[x.portfolio] === x.id), () => 1)
  if (!p) return
  const x = investigate(r.state, p, r.turn)
  add(r, 'inquiry', [e.id], `${e.name} Investigates Its ${portfolioTitle(e.id, x.portfolio)}`, `${p.name} is suspected of ${x.what}. A result is expected by ${formatGameDate(x.dueTurn)}.`, 1.5)
}

// ------------------------------------------------------------ 24 succession
export interface Succession { leader: Person | null; age: number; how: string; next: Person | null; named: boolean }
export function succession(state: WorldState, id: string): Succession | null {
  const e = state.entities[id]
  const n = state.sim?.nations[id]
  if (!e || !n) return null
  const pol = n.politics
  const p = (leaderOffice(e) === 'hos' ? pol.hosId : pol.hogId) ?? pol.hosId
  const leader = p ? (state.sim!.people[p] ?? null) : null
  const sys = politicalSystem(e)
  const crown = sys.includes('monarchy') && leader?.id === pol.hosId
  const plan = state.sim!.affairs?.successors[id]
  const named = plan ? state.sim!.people[plan.personId] : null
  const ok = !!named?.alive && named.status === 'active'
  const heir = crown && pol.heirId ? state.sim!.people[pol.heirId] : null
  return { leader, age: leader ? ageOf(leader, state.turn) : 0, how: crown ? 'The heir to the throne follows.' : e.government.type === 'democracy' ? 'The voters decide at elections; between them a deputy steps in.' : 'The inner circle decides. A named successor makes the change calmer.', next: heir ?? (ok ? named : null), named: !!heir || ok }
}
export const candidates = (state: WorldState, id: string): Person[] => peopleOf(state, id).filter((p) => p.role === 'minister' || p.role === 'military_commander').sort((a, b) => b.competence + b.loyalty * 0.5 + b.popularity * 0.4 - (a.competence + a.loyalty * 0.5 + a.popularity * 0.4))
export function nameSuccessor(state: WorldState, id: string, p: Person, turn: number): void {
  affairsOf(state).successors[id] = { personId: p.id, turn }
  careerNote(p, turn, 'Chosen as successor to the leader', 'Heir apparent')
  const g = state.entities[id].government
  g.coupRisk = clamp(g.coupRisk - 3, 0, 100)
  g.stability = clamp(g.stability + 1, 0, 100)
}
export function successions(r: Day): void {
  const a = affairsOf(r.state)
  for (const [id, x] of Object.entries(a.successors)) { const p = r.state.sim!.people[x.personId]; if (!p?.alive || p.status !== 'active' || p.role === 'head_of_state' || p.role === 'head_of_government') delete a.successors[id] }
  if (r.rng() > 0.25) return
  const l = r.alive.filter((e) => { if (e.isPlayerControlled || e.government.type === 'democracy' || a.successors[e.id] || politicalSystem(e).includes('monarchy')) return false; const s = succession(r.state, e.id); return !!s?.leader && s.age >= 66 })
  const e = weighted(r, l, (x) => Math.sqrt(x.economy.gdpUsd) * (succession(r.state, x.id)!.age - 60))
  if (!e) return
  const s = succession(r.state, e.id)!
  // Real officials are not turned into heirs.
  const p = candidates(r.state, e.id).filter((x) => !x.real)[0]
  if (!p) return
  nameSuccessor(r.state, e.id, p, r.turn)
  add(r, 'succession', [e.id], `${e.name} Prepares the Succession`, `${s.leader!.name} is ${s.age} years old. ${p.name}, ${p.title}, is now seen as the chosen successor.`, 2.5)
}
export { termYears }
