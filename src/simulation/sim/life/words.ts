import type { AidRequest, DiplomaticNote, LeaderStatement, WorldEntity, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { adjustOpinion } from '../../modules/diplomacy'
import { withArticles } from '../../modules/news'
import { usdText } from '../civicOrders'
import { clamp, hash01, nextSimId } from '../ids'
import { opinionOf } from '../negotiation'
import { areAllied, changeConduct, nearness, remember } from '../relations'
import { listed, living, nameOf, op, report, tell, type Round } from '../order/base'
import { leaderOf } from '../order/leaders'
import { keep, lifeOf } from './store'

/** Protest notes, condemnations, public statements and requests for aid. */

// -------------------------------------------------- protests, condemnations
/** Memories of events carry the headline, which may tell of the holder's own
 *  deed: only the other side's doings are a reason to complain. */
const blames = (state: WorldState, text: string, holder: string, about: string): boolean => text.startsWith(nameOf(state, about)) || !(text.includes(nameOf(state, about)) || text.includes(nameOf(state, holder)))
const quoted = (state: WorldState, text: string, about: string): string => (text.startsWith(nameOf(state, about)) ? text : `it ${text[0].toLowerCase()}${text.slice(1)}`)
/** What a country has done to another that it remembers most bitterly. */
export function grievance(state: WorldState, holder: string, about: string, since = 366): string | null {
  const l = (state.sim?.memories ?? []).filter((m) => m.holderId === holder && m.aboutId === about && m.weight < 0 && state.turn - m.turn <= since && blames(state, m.text, holder, about))
  const m = l.sort((a, b) => a.weight - b.weight)[0]
  return m ? quoted(state, m.text, about) : null
}
export function protest(state: WorldState, from: string, to: string, why: string, turn: number): DiplomaticNote {
  const mine = state.entities[to].isPlayerControlled
  const n = keep(lifeOf(state).notes, { id: nextSimId(state, 'NOTE'), kind: 'protest', fromIds: [from], toId: to, why, turn, answer: null, dueTurn: mine ? turn + 20 : null })
  if (!mine) answerProtest(state, n, hash01(`${n.id}|answer`) < doctrineFor(state.entities[to]).diplomacy * 0.7 + opinionOf(state, to, from) / 200 ? 'regret' : 'rejected')
  return n
}
export function answerProtest(state: WorldState, n: DiplomaticNote, answer: 'regret' | 'rejected' | 'ignored'): number {
  n.answer = answer
  n.dueTurn = null
  const d = { regret: 3, rejected: -2, ignored: -1 }[answer]
  adjustOpinion(state, n.fromIds[0], n.toId, d)
  if (answer === 'regret') changeConduct(state, n.toId, { credibility: 0.5 })
  return d
}
export const openProtests = (state: WorldState): DiplomaticNote[] => (state.sim?.life?.notes ?? []).filter((n) => n.toId === state.playerEntityId && n.dueTurn != null)

export function advanceNotes(r: Round): void {
  const life = lifeOf(r.state)
  for (const n of openProtests(r.state)) if (n.dueTurn! <= r.turn) answerProtest(r.state, n, 'ignored')
  const fresh = (r.state.sim!.memories ?? []).filter((m) => r.turn - m.turn < 10 && m.turn <= r.turn && m.weight <= -3 && living(r.state, m.holderId) && living(r.state, m.aboutId))
  // Those who suffer something protest.
  let left = 3
  for (const m of fresh.sort((a, b) => a.weight - b.weight)) {
    if (left <= 0) break
    if (m.kind === 'invasion' || m.kind === 'annexation' || m.kind === 'war' || r.state.entities[m.holderId].isPlayerControlled || !blames(r.state, m.text, m.holderId, m.aboutId)) continue
    if (m.aboutId === r.state.playerEntityId && life.notes.some((n) => n.kind === 'protest' && n.toId === m.aboutId && r.turn - n.turn < 40)) continue
    if (r.rng() > (m.aboutId === r.state.playerEntityId ? 0.8 : 0.35) || life.notes.some((n) => n.fromIds[0] === m.holderId && n.toId === m.aboutId && r.turn - n.turn < 90)) continue
    left -= 1
    const n = protest(r.state, m.holderId, m.aboutId, quoted(r.state, m.text, m.aboutId), r.turn)
    const [A, B] = [nameOf(r.state, m.holderId), nameOf(r.state, m.aboutId)]
    if (n.dueTurn) tell(r.state, r.turn, `${A} Sends Us a Formal Protest`, `${A} called in our ambassador and handed over a protest note. Its complaint about us: ${n.why}. You can express regret or reject it on the page "Diplomatic Life".`, [m.holderId, m.aboutId], { category: 'diplomacy', importance: 'medium' })
    else if (r.state.entities[m.holderId].economy.gdpUsd > 8e11 || r.state.entities[m.aboutId].economy.gdpUsd > 8e11) report(r, `${A} Formally Protests to ${B}`, `${A} handed the ambassador of ${B} a protest note. Its complaint: ${n.why}. ${B} ${n.answer === 'regret' ? 'expressed regret' : 'rejected the protest'}.`, [m.holderId, m.aboutId], { category: 'diplomacy', importance: 'minor' })
  }
  // Attacks and land grabs are condemned by many.
  const acts = new Map<string, { victim: string; why: string }>()
  for (const m of fresh) if (m.kind === 'invasion' || m.kind === 'annexation') acts.set(m.aboutId, { victim: m.holderId, why: m.kind === 'invasion' ? `the attack on ${nameOf(r.state, m.holderId)}` : `the annexation of land belonging to ${nameOf(r.state, m.holderId)}` })
  for (const [id, act] of acts) {
    if (life.notes.some((n) => n.kind === 'condemnation' && n.toId === id && r.turn - n.turn < 60)) continue
    const by = r.alive.filter((e) => e.id !== id && e.id !== act.victim && !e.isPlayerControlled && !areAllied(r.state, e.id, id) && (areAllied(r.state, e.id, act.victim) || (doctrineFor(e).diplomacy >= 0.4 && op(r, e.id, id) < op(r, e.id, act.victim) + 10)) && op(r, e.id, id) < 45).sort((a, b) => b.economy.gdpUsd - a.economy.gdpUsd).slice(0, 14)
    if (by.length < 2) continue
    condemn(r.state, by.map((e) => e.id), id, act.why, r.turn)
    report(r, `${by.length} Countries Condemn ${nameOf(r.state, id)}`, `${listed(by.slice(0, 5).map((e) => e.name))}${by.length > 5 ? ` and ${by.length - 5} more governments` : ''} publicly condemned ${act.why}.`, [id, act.victim, ...by.slice(0, 5).map((e) => e.id)], { category: 'diplomacy', importance: 'medium' })
  }
}
export function condemn(state: WorldState, by: string[], id: string, why: string, turn: number): void {
  keep(lifeOf(state).notes, { id: nextSimId(state, 'NOTE'), kind: 'condemnation', fromIds: by, toId: id, why, turn, answer: null, dueTurn: null })
  for (const x of by) adjustOpinion(state, x, id, -2)
  changeConduct(state, id, { prestige: -clamp(by.length * 0.3, 0.3, 4) })
}

// ------------------------------------------------------------- statements
type Tone = LeaderStatement['tone']
const LINES: Record<Tone, string[]> = {
  support: ['"We stand with {B}, and we will say so wherever it matters."', '"{B} can count on us, today and tomorrow."', '"What {B} is doing deserves support, not suspicion."'],
  criticism: ['"What {B} has done is wrong, and we will not pretend otherwise."', '"{B} is playing with fire. There will be consequences."', '"Nobody can accept this as normal. We expect {B} to change course."'],
  calm: ['"This is the moment for cool heads. We ask everyone to talk."', '"We are following events closely and are in contact with all sides."', '"Nobody gains if this gets worse. Our offer to help stands."'],
  condolence: ['"Our thoughts are with the people of {B}. We are ready to help."', '"We mourn with {B}. No country should face such days alone."', '"To the families in {B}: you are not forgotten."'],
  congratulation: ['"We congratulate {B} and look forward to working together."', '"This is good news for {B}, and good news for its friends."', '"Congratulations to {B}. Let us build on this."'],
}
const ACCENT: Record<string, string> = { combative: 'Asked whether that was a threat, the answer was: "It is a fact."', technocratic: 'A paper with figures was handed out afterwards.', charismatic: 'The clip was seen by millions within hours.', cautious: 'Questions were not allowed.', populist: 'Supporters cheered every sentence.' }
export function makeStatement(state: WorldState, countryId: string, tone: Tone, aboutId: string | null, topic: string, turn: number, key = ''): LeaderStatement | null {
  const p = leaderOf(state, countryId)
  if (!p) return null
  const l = LINES[tone]
  const text = `"${withArticles(l[Math.floor(hash01(`${p.id}|${turn}|${topic}|${key}`) * l.length)].replace(/\{B\}/g, nameOf(state, aboutId)).replace(/^"/, ''))}`
  return keep(lifeOf(state).statements, { id: nextSimId(state, 'SAY'), turn, countryId, speaker: `${p.name}, ${p.title}`, text: ACCENT[p.personality] && (tone === 'criticism' || (tone === 'support' && p.personality !== 'combative')) ? `${text} ${ACCENT[p.personality]}` : text, topic, tone, aboutId })
}
/** Leaders comment on what happened in the past month. */
export function advanceStatements(r: Round): void {
  const seen = new Set<string>()
  const talk = /^(?:war|battle|peace|election|leadership|territorial|diplomacy|military|space|disaster|crisis|conference)$/
  const bad = /attack|seize|coup|kill|dead|strike|invade|annex|threat|expel|explo|blame|collapse|arrest|shot|crash|missile|sanction|declares war/i
  const topics = r.state.sim!.history.slice(-400).filter((h) => r.turn - h.turn < 10 && (h.importance === 'critical' || h.importance === 'major') && h.entityIds.length && talk.test(h.category) && r.state.entities[h.entityIds[0]]?.kind === 'country' && living(r.state, h.entityIds[0]) && !seen.has(h.title) && !!seen.add(h.title))
  let left = 5
  while (left > 0 && topics.length) {
    left -= 1
    const h = topics.splice(Math.floor(r.rng() * topics.length), 1)[0]
    const about = h.entityIds[0]
    const other = h.entityIds.find((x) => x !== about) ?? null
    const pool = r.alive.filter((e) => e.id !== about && !e.isPlayerControlled && e.id !== other).map((e) => ({ e, v: Math.log10(e.economy.gdpUsd + 1e8) + nearness(e, r.state.entities[about]) * 1.5 + Math.abs(op(r, e.id, about)) / 60 + r.rng() * 2 })).sort((a, b) => b.v - a.v)
    const who = pool[0]?.e
    if (!who) continue
    const o = op(r, who.id, about)
    const tone: Tone = /\bdies\b/i.test(h.title) || (h.category === 'disaster' && !/agreement|together|conference|eases|over\b|vaccine/i.test(h.title)) ? 'condolence' : /^(?:peace|election|space)$/.test(h.category) && !bad.test(h.title) ? (o > -20 ? 'congratulation' : 'calm') : bad.test(h.title) || /^(?:war|battle|territorial)$/.test(h.category) ? (o < -15 ? 'criticism' : 'calm') : o > 40 ? 'support' : 'calm'
    const s = makeStatement(r.state, who.id, tone, about, h.title, r.turn, String(left))
    if (!s) continue
    if (tone === 'support' || tone === 'condolence') adjustOpinion(r.state, about, who.id, 1)
    else if (tone === 'criticism') adjustOpinion(r.state, about, who.id, -1)
    if (about === r.state.playerEntityId) report(r, `${who.name} Speaks About ${nameOf(r.state, about)}`, `${s.speaker}, on "${h.title}": ${s.text}`, [who.id, about], { category: 'diplomacy', importance: 'minor' })
  }
}

// ------------------------------------------------------------ aid requests
export const openAid = (state: WorldState): AidRequest[] => (state.sim?.life?.aid ?? []).filter((a) => a.status === 'open' && a.toId === state.playerEntityId)
export function requestAid(state: WorldState, fromId: string, toId: string, kind: AidRequest['kind'], usd: number, why: string, turn: number): AidRequest {
  return keep(lifeOf(state).aid, { id: nextSimId(state, 'AID'), fromId, toId, kind, usd: Math.round(usd / 1e6) * 1e6, why, turn, dueTurn: turn + (state.entities[toId].isPlayerControlled ? 20 : 10), status: 'open', givenUsd: 0 })
}
export function grantAid(state: WorldState, a: AidRequest, usd: number, turn: number): void {
  const [giver, taker] = [state.entities[a.toId], state.entities[a.fromId]]
  const share = usd / Math.max(1, a.usd)
  a.status = 'granted'
  a.givenUsd = usd
  giver.economy.treasuryUsd -= usd
  taker.economy.treasuryUsd += usd
  adjustOpinion(state, a.fromId, a.toId, clamp(3 + share * 4, 2, 10))
  remember(state, a.fromId, a.toId, 'aid', 8, 'Helped us when we asked', turn)
  changeConduct(state, a.toId, { prestige: 0.6 })
  if (a.kind === 'humanitarian') taker.population.unrest = clamp(taker.population.unrest - clamp((usd / Math.max(1, taker.economy.gdpUsd)) * 400, 0.3, 4), 0, 100)
}
export function refuseAid(state: WorldState, a: AidRequest): void {
  a.status = 'refused'
  adjustOpinion(state, a.fromId, a.toId, -2)
}
/** Would a government help? The better the relations, the likelier. */
export function aidChance(state: WorldState, a: Pick<AidRequest, 'fromId' | 'toId' | 'usd'>): number {
  const g = state.entities[a.toId]
  if (g.economy.treasuryUsd < a.usd * 3 || g.economy.debtToGdpPct > 200) return 0
  return clamp(0.3 + opinionOf(state, a.toId, a.fromId) / 90 + (areAllied(state, a.toId, a.fromId) ? 0.2 : 0), 0, 0.95)
}
function needOf(r: Round, e: WorldEntity): { kind: AidRequest['kind']; why: string; share: number } | null {
  const n = r.state.sim!.nations[e.id]
  const loss = lifeOf(r.state).tragedies.find((t) => t.countryId === e.id && t.deaths > 0 && r.turn - t.turn <= 20)
  const poor = e.economy.gdpPerCapitaUsd
  if (loss && poor < 15000) return { kind: 'humanitarian', why: `help after ${loss.why}`, share: 0.004 }
  if (n.epidemic && poor < 8000) return { kind: 'humanitarian', why: 'medicine and doctors against the epidemic', share: 0.003 }
  if (r.atWar.has(e.id) && poor < 12000) return { kind: 'humanitarian', why: 'food and shelter for people driven out by the war', share: 0.004 }
  const guests = Object.values(n.society?.refugees ?? {}).reduce((a, b) => a + b, 0)
  if (guests > e.population.total * 0.015 && poor < 12000) return { kind: 'humanitarian', why: `care for ${Math.round(guests / 1000).toLocaleString('en-US')},000 refugees`, share: 0.003 }
  if ((n.finance?.rating ?? 60) < 30 && e.economy.treasuryUsd < e.economy.gdpUsd * 0.02) return { kind: 'financial', why: 'money to pay salaries and debts, because nobody lends to it any more', share: 0.006 }
  if (e.population.unrest > 45 && poor < 5000) return { kind: 'humanitarian', why: 'food for the poorest families', share: 0.003 }
  return null
}
export function advanceAid(r: Round): void {
  const life = lifeOf(r.state)
  for (const a of life.aid) {
    if (a.status !== 'open') continue
    if (!living(r.state, a.fromId) || !living(r.state, a.toId)) { a.status = 'refused'; continue }
    if (a.dueTurn > r.turn) continue
    const yes = !r.state.entities[a.toId].isPlayerControlled && r.rng() < aidChance(r.state, a)
    if (yes) grantAid(r.state, a, a.usd, r.turn)
    else refuseAid(r.state, a)
    const [A, B] = [nameOf(r.state, a.fromId), nameOf(r.state, a.toId)]
    if (r.state.entities[a.fromId].isPlayerControlled || (yes && a.usd > 5e8)) report(r, yes ? `${B} Sends ${usdText(a.usd)} to ${A}` : `${B} Turns Down ${A}'s Request for Aid`, yes ? `${B} answers the request of ${A} with ${usdText(a.usd)} (${a.kind} aid).` : `${B} says it cannot help at the moment.`, [a.toId, a.fromId], { category: 'diplomacy', importance: 'minor' })
  }
  const recent = new Set(life.aid.filter((a) => r.turn - a.turn < 200).map((a) => a.fromId))
  const needy = r.alive.filter((e) => !e.isPlayerControlled && !recent.has(e.id) && e.economy.gdpUsd > 1e9).map((e) => ({ e, n: needOf(r, e) })).filter((x) => x.n)
  let left = 3
  while (left > 0 && needy.length) {
    left -= 1
    const { e, n } = needy.splice(Math.floor(r.rng() * needy.length), 1)[0]
    if (r.rng() > 0.6) continue
    const donors = r.alive.filter((x) => x.id !== e.id && x.economy.gdpPerCapitaUsd > e.economy.gdpPerCapitaUsd * 2 && x.economy.gdpUsd > 5e10 && op(r, e.id, x.id) > -10).map((x) => ({ x, v: op(r, e.id, x.id) / 25 + Math.log10(x.economy.gdpUsd / 1e11) * 1.5 + nearness(e, x) + (areAllied(r.state, e.id, x.id) ? 1 : 0) })).sort((a, b) => b.v - a.v).slice(0, 8)
    // The player is asked now and then, not every month.
    const quiet = life.aid.some((a) => a.toId === r.state.playerEntityId && r.turn - a.turn < 60)
    const pool = donors.filter((d) => !d.x.isPlayerControlled)
    const to = (quiet ? null : donors.find((d) => d.x.isPlayerControlled && r.rng() < 0.5)?.x) ?? pool[Math.floor(r.rng() * Math.min(4, pool.length))]?.x
    if (!to) continue
    const a = requestAid(r.state, e.id, to.id, n!.kind, clamp(e.economy.gdpUsd * n!.share, 1e7, Math.min(3e9, to.economy.gdpUsd * 0.0006)), n!.why, r.turn)
    if (to.isPlayerControlled) tell(r.state, r.turn, `${e.name} Asks Us for ${n!.kind === 'financial' ? 'Financial' : 'Humanitarian'} Aid`, `${e.name} asks us for ${usdText(a.usd)}. It needs ${a.why}. Answer on the page "Diplomatic Life".`, [e.id, to.id], { category: 'diplomacy', importance: 'medium' })
    else if (e.economy.gdpUsd > 8e10) report(r, `${e.name} Asks ${to.name} for Aid`, `${e.name} has asked ${to.name} for ${usdText(a.usd)}. It needs ${a.why}.`, [e.id, to.id], { category: 'diplomacy', importance: 'minor' })
  }
}
