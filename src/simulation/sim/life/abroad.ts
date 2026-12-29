import type { Scholarship, StateVisit, VisaRule, WorldEntity, WorldState } from '@/domain/schemas'
import { adjustOpinion, isSanctioning } from '../../modules/diplomacy'
import { clamp, hash01, nextSimId, round } from '../ids'
import { opinionOf } from '../negotiation'
import { areAllied, atWarTogether, changeConduct, nearness, remember } from '../relations'
import { adjectiveless as of, living, nameOf, op, report, tell, type Round } from '../order/base'
import { leaderOf, rapport } from '../order/leaders'
import { keep, lifeOf } from './store'

/** Embassies, visas, scholarships and state visits. */

// -------------------------------------------------------------- embassies
/** Pairs of countries without embassies in each other when the game starts. */
const NO_TIES: [string, string][] = [['USA', 'IRN'], ['USA', 'PRK'], ['ISR', 'IRN'], ['KOR', 'PRK'], ['JPN', 'PRK'], ['RUS', 'UKR'], ['ISR', 'SYR'], ['ISR', 'LBN'], ['ISR', 'SAU'], ['ISR', 'PAK'], ['ISR', 'DZA'], ['ISR', 'IRQ'], ['ISR', 'YEM'], ['ISR', 'IDN'], ['ISR', 'MYS'], ['ARM', 'AZE'], ['ARM', 'TUR'], ['DZA', 'MAR'], ['CYP', 'TUR'], ['PRK', 'UKR'], ['CAN', 'IRN'], ['FRA', 'PRK']]
const WITHOUT = new Set(NO_TIES.flatMap(([a, b]) => [`${a}|${b}`, `${b}|${a}`]))
/** Who has relations with states that much of the world does not recognize. */
const TAIWAN = ['BLZ', 'GTM', 'PRY', 'SWZ', 'HTI', 'KNA', 'LCA', 'VCT', 'MHL', 'PLW', 'TUV', 'VAT']
const FEW: Record<string, string[]> = { TWN: TAIWAN, CYN: ['TUR'], ESH: ['DZA', 'ZAF', 'CUB', 'VEN', 'NAM', 'ZWE'], SOL: ['TWN'], GAZ: [], XKX: ['USA', 'GBR', 'DEU', 'FRA', 'ITA', 'TUR', 'ALB', 'CHE', 'AUT', 'HRV', 'SVN', 'MKD', 'MNE', 'JPN', 'HUN', 'BGR', 'CZE', 'FIN', 'SWE', 'NOR', 'NLD', 'BEL', 'SAU'] }
const possible = (a: string, b: string): boolean => {
  if (WITHOUT.has(`${a}|${b}`)) return false
  if (FEW[a] && !FEW[a].includes(b)) return false
  if (FEW[b] && !FEW[b].includes(a)) return false
  return !(a === 'CHN' && TAIWAN.includes(b)) && !(b === 'CHN' && TAIWAN.includes(a))
}
/** About how many embassies an economy of this size keeps up. */
const NETWORK: [number, number][] = [[8, 5], [9.7, 16], [11, 55], [11.95, 95], [12.7, 145], [13.5, 170]]
function networkSize(e: WorldEntity): number {
  const x = Math.log10(Math.max(1e8, e.economy.gdpUsd))
  const i = NETWORK.findIndex(([g]) => x < g)
  if (i <= 0) return i === 0 ? 5 : 170
  const [[a, m], [b, n]] = [NETWORK[i - 1], NETWORK[i]]
  return Math.round(m + ((x - a) / (b - a)) * (n - m))
}
/** The network at the start, estimated from size, distance, trade and ties. */
export function seedEmbassies(state: WorldState): void {
  const posts = lifeOf(state).posts
  const all = Object.values(state.entities).filter((e) => living(state, e.id))
  for (const e of all) {
    const t = state.sim!.nations[e.id].trade
    const partners = new Set([...t.importPartners, ...t.exportPartners])
    posts[e.id] = all.filter((x) => x.id !== e.id && possible(e.id, x.id) && !atWarTogether(state, e.id, x.id))
      .map((x) => ({ id: x.id, v: Math.log10(Math.max(1e8, x.economy.gdpUsd)) + nearness(e, x) * 2.2 + (partners.has(x.id) ? 1.5 : 0) + (areAllied(state, e.id, x.id) ? 1 : 0) + opinionOf(state, e.id, x.id) / 50 }))
      .sort((a, b) => b.v - a.v).slice(0, networkSize(e)).map((x) => x.id)
  }
}
export const hasEmbassy = (state: WorldState, a: string, b: string): boolean => !!state.sim?.life?.posts[a]?.includes(b)
export const isRecalled = (state: WorldState, a: string, b: string): boolean => (state.sim?.life?.recalled[`${a}|${b}`] ?? -1) > state.turn
/** Every foreign embassy in a country. */
export const embassiesIn = (state: WorldState, id: string): string[] => Object.entries(state.sim?.life?.posts ?? {}).filter(([k, l]) => l.includes(id) && living(state, k)).map(([k]) => k)

export function openEmbassy(state: WorldState, a: string, b: string): boolean {
  const life = state.sim?.life
  if (!life || a === b) return false
  delete life.recalled[`${a}|${b}`]
  const l = (life.posts[a] ??= [])
  if (l.includes(b)) return false
  l.push(b)
  return true
}
export function closeEmbassy(state: WorldState, a: string, b: string): boolean {
  const life = state.sim?.life
  if (!life?.posts[a]?.includes(b)) return false
  life.posts[a] = life.posts[a].filter((x) => x !== b)
  delete life.recalled[`${a}|${b}`]
  return true
}
/** The ambassador is called home for a while; the embassy stays open. */
/** Is there an ambassador who could be called home? */
export function hasAmbassador(state: WorldState, a: string, b: string): boolean {
  const life = state.sim?.life
  return !life || (!!life.posts[a]?.includes(b) && !life.recalled[`${a}|${b}`])
}
export function recallAmbassador(state: WorldState, a: string, b: string, ticks = 60): void {
  const life = state.sim?.life
  if (life?.posts[a]?.includes(b)) life.recalled[`${a}|${b}`] = state.turn + ticks
}

export function advanceEmbassies(r: Round): void {
  const life = lifeOf(r.state)
  for (const [k, until] of Object.entries(life.recalled)) if (until <= r.turn) delete life.recalled[k]
  for (const id of Object.keys(life.posts)) if (!living(r.state, id)) delete life.posts[id]
  // War closes embassies on both sides.
  for (const w of Object.values(r.state.wars)) {
    if (!w.active || w.isCivilWar) continue
    for (const a of w.attackerIds) for (const b of w.defenderIds) {
      const shut = [closeEmbassy(r.state, a, b), closeEmbassy(r.state, b, a)].some(Boolean)
      if (shut) report(r, `${nameOf(r.state, a)} and ${nameOf(r.state, b)} Close Their Embassies`, `With war between them, diplomats of ${nameOf(r.state, a)} and ${nameOf(r.state, b)} have left. A third country will look after their citizens.`, [a, b], { category: 'diplomacy', importance: 'medium' })
    }
  }
  for (const e of r.alive) {
    life.posts[e.id] ??= []
    if (e.isPlayerControlled || r.rng() > 0.05) continue
    const mine = life.posts[e.id]
    const worst = mine.map((id) => ({ id, o: op(r, e.id, id) })).sort((a, b) => a.o - b.o)[0]
    if (worst && worst.o < -78 && living(r.state, worst.id)) {
      closeEmbassy(r.state, e.id, worst.id)
      adjustOpinion(r.state, worst.id, e.id, -3)
      report(r, `${e.name} Closes Its Embassy in ${nameOf(r.state, worst.id)}`, `${e.name} has closed its embassy in ${r.state.entities[worst.id].capital}. Relations stand at ${Math.round(worst.o)}.`, [e.id, worst.id], { category: 'diplomacy', importance: 'medium' })
      continue
    }
    if (mine.length >= networkSize(e) + 3) continue
    const best = r.alive.filter((x) => x.id !== e.id && !mine.includes(x.id) && (possible(e.id, x.id) || op(r, e.id, x.id) > 25) && !r.atWar.has(x.id)).map((x) => ({ x, v: op(r, e.id, x.id) + Math.log10(x.economy.gdpUsd + 1e8) * 4 })).filter((c) => op(r, e.id, c.x.id) > 5).sort((a, b) => b.v - a.v)[0]
    if (!best) continue
    openEmbassy(r.state, e.id, best.x.id)
    adjustOpinion(r.state, best.x.id, e.id, 2)
    if (best.x.isPlayerControlled || best.x.economy.gdpUsd > 1e12) report(r, `${e.name} Opens an Embassy in ${best.x.name}`, `${e.name} opened an embassy in ${best.x.capital}.`, [e.id, best.x.id], { category: 'diplomacy', importance: 'minor' })
  }
}

// ------------------------------------------------------------------ visas
export const VISA_LABEL: Record<VisaRule, string> = { free: 'No visa needed', required: 'Visa needed', strict: 'Strict visa rules', banned: 'Entry banned' }
export const RULES: VisaRule[] = ['free', 'required', 'strict', 'banned']
/** What citizens of `visitor` need to enter `host`. */
export function visaRule(state: WorldState, host: string, visitor: string): VisaRule {
  const set = state.sim?.life?.visas[`${host}|${visitor}`]
  if (set) return set.rule
  const a = state.entities[host]
  const b = state.entities[visitor]
  if (Object.values(state.sim?.orgs ?? {}).some((o) => o.active && o.kind === 'economic_union' && o.memberIds.includes(host) && o.memberIds.includes(visitor))) return 'free'
  if (atWarTogether(state, host, visitor)) return 'banned'
  const o = opinionOf(state, host, visitor)
  if (o < -60) return 'strict'
  const gap = Math.log(Math.max(300, b.economy.gdpPerCapitaUsd) / Math.max(300, a.economy.gdpPerCapitaUsd))
  return o > -15 && (gap > -0.9 || (o > 35 && gap > -1.6)) && (state.sim!.nations[host]?.society?.immigrationPolicy ?? 50) > 15 ? 'free' : 'required'
}
/** Changes the rule; the visited country's guests and its reputation there follow. */
export function setVisa(state: WorldState, host: string, visitor: string, rule: VisaRule, turn: number): { before: VisaRule; opinion: number } {
  const before = visaRule(state, host, visitor)
  const step = RULES.indexOf(before) - RULES.indexOf(rule)
  lifeOf(state).visas[`${host}|${visitor}`] = { rule, turn }
  if (!step) return { before, opinion: 0 }
  const d = step > 0 ? step * 3 : step * 4
  adjustOpinion(state, visitor, host, d)
  if (step < 0) remember(state, visitor, host, 'dispute', step * 2, 'Made it harder for our citizens to enter', turn)
  const c = state.sim!.nations[host]?.culture
  // Guests from a large, near country count for more.
  const weight = clamp((state.entities[visitor].economy.gdpUsd / 1.2e14) * 2 + nearness(state.entities[host], state.entities[visitor]) * 0.02, 0.002, 0.3)
  if (c) c.visitorsM = round(Math.max(0, c.visitorsM * (1 + step * weight * 0.25)), 3)
  return { before, opinion: d }
}
export function advanceVisas(r: Round): void {
  const life = lifeOf(r.state)
  for (const w of Object.values(r.state.wars)) if (w.active && !w.isCivilWar) for (const a of w.attackerIds) for (const b of w.defenderIds) for (const [x, y] of [[a, b], [b, a]]) if (!r.state.entities[x]?.isPlayerControlled && living(r.state, x) && living(r.state, y) && visaRule(r.state, x, y) !== 'banned') life.visas[`${x}|${y}`] = { rule: 'banned', turn: r.turn }
  let left = 2
  for (let i = 0; i < 60 && left > 0; i++) {
    const a = r.alive[Math.floor(r.rng() * r.alive.length)]
    const b = r.alive[Math.floor(r.rng() * r.alive.length)]
    if (a.id === b.id || a.isPlayerControlled || atWarTogether(r.state, a.id, b.id) || r.turn - (life.visas[`${a.id}|${b.id}`]?.turn ?? -999) < 240) continue
    const now = visaRule(r.state, a.id, b.id)
    const o = op(r, a.id, b.id)
    const mirror = visaRule(r.state, b.id, a.id)
    const next: VisaRule | null = o < -35 && now === 'free' ? 'required' : o < -55 && now === 'required' ? 'strict' : o > -20 && now === 'banned' ? 'required' : o > 0 && now === 'strict' ? 'required' : o > 30 && now === 'required' && b.economy.gdpPerCapitaUsd > a.economy.gdpPerCapitaUsd * 0.35 ? 'free' : now === 'free' && mirror === 'strict' ? 'required' : null
    if (!next) continue
    left -= 1
    setVisa(r.state, a.id, b.id, next, r.turn)
    const eases = RULES.indexOf(next) < RULES.indexOf(now)
    if (b.isPlayerControlled || (a.economy.gdpUsd > 5e11 && b.economy.gdpUsd > 5e11)) report(r, eases ? `${a.name} Eases Entry for Citizens of ${b.name}` : `${a.name} Tightens Entry Rules for ${b.name}`, `New rule for citizens of ${b.name} entering ${a.name}: ${VISA_LABEL[next].toLowerCase()} (before: ${VISA_LABEL[now].toLowerCase()}). ${eases ? 'Airlines and hotels expect more guests.' : `The government points to poor relations (${Math.round(o)}).`}`, [a.id, b.id], { category: 'diplomacy', importance: 'minor' })
  }
}

// ----------------------------------------------------------- scholarships
export const SEAT_USD = 14000
/** Well-known programmes that exist when the game starts (seats rounded). */
const PROGRAMMES: [string, string, number][] = [['USA', 'Fulbright Program', 8000], ['GBR', 'Chevening Scholarships', 1500], ['DEU', 'DAAD scholarships', 50000], ['CHN', 'Chinese Government Scholarship', 60000], ['JPN', 'MEXT Scholarship', 9000], ['FRA', 'France Excellence scholarships', 10000], ['KOR', 'Global Korea Scholarship', 4000], ['AUS', 'Australia Awards', 3000], ['TUR', 'Türkiye Scholarships', 15000], ['HUN', 'Stipendium Hungaricum', 12000], ['IND', 'ICCR scholarships', 3500], ['RUS', 'Russian government scholarships', 30000]]
export function seedScholarships(state: WorldState): void {
  for (const [fromId, name, seats] of PROGRAMMES) if (living(state, fromId)) lifeOf(state).scholarships.push({ fromId, toId: null, name, seats, sinceTurn: 0, untilTurn: null, costUsd: 0 })
}
export function offerScholarships(state: WorldState, fromId: string, toId: string | null, seats: number, turn: number, years = 5): Scholarship {
  const s: Scholarship = { fromId, toId, name: toId ? `Scholarships for students from ${nameOf(state, toId)}` : `${of(nameOf(state, fromId))} international scholarships`, seats, sinceTurn: turn, untilTurn: turn + Math.round(years * 121.75), costUsd: seats * SEAT_USD }
  lifeOf(state).scholarships.push(s)
  if (toId) { adjustOpinion(state, toId, fromId, clamp(1 + Math.log10(seats) * 1.2, 1, 6)); remember(state, toId, fromId, 'aid', 5, 'Pays for the studies of our young people', turn) }
  changeConduct(state, fromId, { prestige: 0.5 })
  return s
}
export function advanceScholarships(r: Round): void {
  const life = lifeOf(r.state)
  life.scholarships = life.scholarships.filter((s) => living(r.state, s.fromId) && (!s.toId || living(r.state, s.toId)) && (s.untilTurn == null || s.untilTurn > r.turn))
  for (const s of life.scholarships) {
    const e = r.state.entities[s.fromId]
    e.economy.treasuryUsd -= (s.costUsd * 10) / 121.75
    // Former students remember the country fondly.
    const c = r.state.sim!.nations[s.fromId]?.culture
    if (c && s.costUsd > 0) c.softPower = round(clamp(c.softPower + 0.004 * Math.log10(1 + s.seats), 0, 100), 3)
    if (s.toId && r.rng() < 0.12) adjustOpinion(r.state, s.toId, s.fromId, 1)
  }
  if (r.rng() > 0.35 || life.scholarships.length > 60) return
  const a = r.alive[Math.floor(r.rng() * r.alive.length)]
  if (a.isPlayerControlled || a.economy.gdpUsd < 8e10 || a.economy.debtToGdpPct > 140 || r.atWar.has(a.id)) return
  const b = r.alive.filter((x) => x.id !== a.id && x.economy.gdpPerCapitaUsd < a.economy.gdpPerCapitaUsd * 0.6 && op(r, a.id, x.id) > 5 && !life.scholarships.some((s) => s.fromId === a.id && s.toId === x.id)).sort((x, y) => op(r, a.id, y.id) - op(r, a.id, x.id)).slice(0, 8)
  const to = b[Math.floor(r.rng() * b.length)]
  if (!to) return
  const seats = Math.max(100, Math.round((a.economy.gdpUsd * 2e-6) / SEAT_USD / 50) * 50)
  offerScholarships(r.state, a.id, to.id, seats, r.turn)
  if (to.isPlayerControlled || a.economy.gdpUsd > 1e12) report(r, `${a.name} Offers Scholarships to Students from ${to.name}`, `${a.name} will pay for ${seats.toLocaleString('en-US')} students a year from ${to.name} for five years.`, [a.id, to.id], { category: 'diplomacy', importance: 'minor' })
}

// ----------------------------------------------------------------- visits
const guestName = (state: WorldState, id: string): string => { const p = leaderOf(state, id); return p ? `${p.name}, ${p.title}` : `The leader of ${nameOf(state, id)}` }
function topicOf(state: WorldState, a: string, b: string): string {
  const x = state.sim!.nations[a]?.trade ?? { importPartners: [], exportPartners: [] }
  const l = [areAllied(state, a, b) ? 'defence' : 'security', x.importPartners.includes(b) || x.exportPartners.includes(b) ? 'trade' : 'investment', 'energy', 'science and education', 'travel and tourism']
  return l[Math.floor(hash01(`${a}|${b}|${state.turn}`) * l.length)]
}
export function planVisit(state: WorldState, guestId: string, hostId: string, turn: number, status: StateVisit['status'] = 'planned'): StateVisit {
  return keep(lifeOf(state).visits, { id: nextSimId(state, 'VIS'), guestId, hostId, turn, status, guest: guestName(state, guestId), topic: topicOf(state, guestId, hostId), result: null })
}
/** The visit takes place: how it goes depends on how the leaders get on. */
export function holdVisit(state: WorldState, v: StateVisit, turn: number): void {
  const fit = rapport(state, v.guestId, v.hostId)
  const gain = round(clamp(4 + fit / 20, 0.5, 9), 1)
  v.status = 'done'
  v.turn = turn
  v.guest = guestName(state, v.guestId)
  adjustOpinion(state, v.guestId, v.hostId, gain)
  adjustOpinion(state, v.hostId, v.guestId, gain)
  remember(state, v.hostId, v.guestId, 'support', 3, 'Came to us on a state visit', turn)
  v.result = fit > 25 ? `The two leaders got on well and agreed to work more closely on ${v.topic}.` : fit < -25 ? `The talks on ${v.topic} were cool; the leaders did not take questions together.` : `They spoke about ${v.topic} and agreed to stay in touch.`
}
export const visitProblem = (state: WorldState, a: string, b: string): string | null => (!living(state, a) || !living(state, b) ? 'one of the two governments no longer exists' : atWarTogether(state, a, b) ? 'the two countries are at war' : opinionOf(state, a, b) < -45 || opinionOf(state, b, a) < -45 ? 'relations have become too bad' : isSanctioning(state, b, a) ? 'of the sanctions between them' : null)
/** Each round: visits that are due take place. */
export function runVisits(r: Round): void {
  for (const v of lifeOf(r.state).visits) {
    if (v.status === 'asked' && v.turn <= r.turn) { v.status = 'declined'; v.result = 'No answer came in time.'; adjustOpinion(r.state, v.guestId, v.hostId, -1) }
    if (v.status !== 'planned' || v.turn > r.turn) continue
    const no = visitProblem(r.state, v.guestId, v.hostId)
    if (no) { v.status = 'cancelled'; v.result = `Called off because ${no}.`; continue }
    holdVisit(r.state, v, r.turn)
    const [g, h] = [r.state.entities[v.guestId], r.state.entities[v.hostId]]
    if (h.isPlayerControlled || g.isPlayerControlled || (g.economy.gdpUsd > 1.5e12 && h.economy.gdpUsd > 1.5e12)) report(r, `${g.name} Pays a State Visit to ${h.name}`, `${v.guest}, was received in ${h.capital}. ${v.result}`, [g.id, h.id], { category: 'diplomacy', importance: 'minor' })
  }
}
/** Monthly: governments plan the visits of the coming weeks. */
export function planVisits(r: Round): void {
  const life = lifeOf(r.state)
  const busy = new Set(life.visits.filter((v) => v.status === 'planned' || v.status === 'asked' || (v.status === 'done' && r.turn - v.turn < 30)).map((v) => v.guestId))
  const pairDone = new Set(life.visits.filter((v) => r.turn - v.turn < 120).map((v) => `${v.guestId}|${v.hostId}`))
  let left = 4
  for (let i = 0; i < 40 && left > 0; i++) {
    // Larger countries' leaders travel and receive more.
    const pick = () => { let best = r.alive[Math.floor(r.rng() * r.alive.length)]; for (let k = 0; k < 2; k++) { const x = r.alive[Math.floor(r.rng() * r.alive.length)]; if (x.economy.gdpUsd > best.economy.gdpUsd) best = x } return best }
    const a = pick()
    const b = pick()
    if (a.id === b.id || a.isPlayerControlled || busy.has(a.id) || pairDone.has(`${a.id}|${b.id}`) || !leaderOf(r.state, a.id) || visitProblem(r.state, a.id, b.id)) continue
    const o = op(r, a.id, b.id)
    if (o < 5 && r.rng() > 0.15) continue
    busy.add(a.id)
    left -= 1
    invite(r, a, b)
  }
  // The player hears from someone every few months.
  const me = r.state.entities[r.state.playerEntityId]
  if (!me || !living(r.state, me.id) || life.visits.some((v) => v.hostId === me.id && (v.status === 'asked' || v.status === 'planned')) || r.rng() > 0.15) return
  const l = r.alive.filter((x) => x.id !== me.id && !busy.has(x.id) && !pairDone.has(`${x.id}|${me.id}`) && op(r, x.id, me.id) > 0 && !visitProblem(r.state, x.id, me.id)).sort((x, y) => op(r, y.id, me.id) + nearness(y, me) * 30 - op(r, x.id, me.id) - nearness(x, me) * 30).slice(0, 12)
  if (l.length) invite(r, l[Math.floor(r.rng() * l.length)], me)
}
function invite(r: Round, a: WorldEntity, b: WorldEntity): void {
  const mine = b.isPlayerControlled
  const v = planVisit(r.state, a.id, b.id, r.turn + (mine ? 20 : 3 + Math.floor(r.rng() * 12)), mine ? 'asked' : 'planned')
  if (mine) tell(r.state, r.turn, `${a.name} Proposes a State Visit`, `${v.guest}, would like to visit us and speak about ${v.topic}. Answer on the page "Diplomatic Life" or type "accept the visit of ${a.name}".`, [a.id, b.id], { category: 'diplomacy', importance: 'medium' })
}
