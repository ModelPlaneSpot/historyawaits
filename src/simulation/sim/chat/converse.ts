import type { Chat, ChatHint, ChatMessage, ChatSubject, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { adjustOpinion } from '../../modules/diplomacy'
import { clamp, hash01 } from '../ids'
import { opinionOf } from '../negotiation'
import { listed, nameOf } from '../order/base'
import { areAllied, atWarTogether, conductOf, nearness, remember } from '../relations'
import { talk, threaten } from '../talks'
import { COMPLAINT, explainSelf, hearComplaint, INTERESTS, interestsOf, ownWords, warTerms, WHY } from './account'
import { proposeFromText } from './actions'
import { phrase, usedUp } from './phrases'
import { matterWar, partiesOf, positionOn, sideIn, viewOf, type Fact, type Position } from './positions'
import { activeMembers, chatName, chatsOf, mark, post, worldTalk } from './store'
import { readMatter, SUBJECT_NAME, type Matter } from './topic'

/**
 * What happens when the player writes. With one government, the bilateral
 * talks answer (sim/talks.ts). In a group it takes two steps, so that a
 * hundred participants cost no more than ten: first everyone's interest in
 * the matter is measured and a few are chosen; then only those speak, each
 * from its own position and the facts of the world, and with an eye on what
 * was said before. Nothing said here signs anything: that is actions.ts.
 */

const LEAN: Record<ChatSubject, (d: ReturnType<typeof doctrineFor>) => number> = {
  war: (d) => d.diplomacy * 8, crisis: (d) => d.diplomacy * 10, sanctions: (d) => d.sanctionsUse * 14, trade: (d) => d.economicFocus * 14, climate: (d) => d.diplomacy * 8, nuclear: (d) => d.militaryFocus * 8, arms: (d) => d.militaryFocus * 14,
  security: (d) => d.militaryFocus * 10, aid: (d) => d.diplomacy * 10, border: () => 4, energy: (d) => d.economicFocus * 8, migration: () => 4, health: (d) => d.diplomacy * 6, terror: () => 5, technology: (d) => d.economicFocus * 10, general: (d) => d.diplomacy * 8,
}
/** Step one: how much reason a member has to speak on this. */
export function relevance(state: WorldState, chat: Chat, id: string, m: Matter, score: number): number {
  const e = state.entities[id]
  let r = 0
  if (m.addressed.includes(id)) r += 200
  if (m.targetId === id) r += 70
  if (m.named.includes(id)) r += 45
  const war = matterWar(state, m)
  if (war && partiesOf(war).includes(id)) r += 55
  for (const x of m.ids.slice(0, 4)) {
    if (x === id || !state.entities[x]) continue
    r += (Math.abs(opinionOf(state, id, x)) / 100) * 16
    if (areAllied(state, id, x)) r += 10
    if (nearness(e, state.entities[x]) === 1) r += 14
  }
  r += LEAN[m.subject](doctrineFor(e)) + Math.abs(score) * 14 + clamp(Math.log10(e.economy.gdpUsd / 1e10) * 5, 0, 17)
  if (hasOwnStake(state, id, m.subject)) r += 16
  // Whoever has just spoken lets others speak.
  const recent = chat.messages.slice(-10).filter((x) => x.from === id).length
  r -= m.addressed.includes(id) ? 0 : Math.min(45, recent * 18)
  return r + hash01(`${id}|${chat.id}|${chat.nextId}`) * 14
}
function hasOwnStake(state: WorldState, id: string, s: ChatSubject): boolean {
  const e = state.entities[id]
  const r = e.economy.resources
  if (s === 'energy' || s === 'climate') return Math.max(r.oil ?? 0, r.naturalGas ?? 0) > 60
  if (s === 'aid') return e.economy.gdpPerCapitaUsd < 5000
  if (s === 'nuclear') return (e.military.forces?.warheads ?? 0) > 0
  if (s === 'trade') return e.economy.growthRatePct < 1
  if (s === 'arms' || s === 'security') return e.military.mobilizationLevel > 35
  return false
}

const CLOSE: Partial<Record<ChatSubject, Record<'for' | 'against' | 'open', string[]>>> = {
  war: { for: ['Let the guns fall silent first; the rest can be negotiated.', 'We propose that both sides name one person each who can speak for them.', 'We are ready to help supervise a ceasefire.'], against: ['A ceasefire that only gives one side time to rearm is no peace.', 'First the causes, then the signatures.'], open: ['We would like to hear what guarantees are being offered.', 'What would happen the day after a ceasefire? Nobody has answered that yet.'] },
  sanctions: { for: ['If we do this, we do it together, or it will not work.', 'We should name the conditions under which they would end.'], against: ['Pressure closes the very channels we need.', 'Those who suffer from sanctions are rarely those who decide.'], open: ['We would first want to see what they cost each of us.'] },
  trade: { for: ['We propose to begin with the tariffs that hurt the most.', 'Our ministries could start on a list next month.'], against: ['We will not open our market and hope for the best.'], open: ['We would look at it sector by sector.'] },
  climate: { for: ['We would sign a common target if it is binding for all.', 'The next step should be a date, not another speech.'], against: ['We will not sign a target that switches off our industry.'], open: ['Who pays for it? That is the question on which this will stand or fall.'] },
  nuclear: { for: ['We propose talks on limits that can be verified.'], against: ['We will not discuss our own security arrangements in this round.'], open: ['Without inspections, no promise on this is worth much.'] },
  arms: { for: ['We propose a ceiling that everyone can check.'], against: ['We will talk about limits when the dangers are gone.'], open: ['Limits only make sense if the strongest go first.'] },
  security: { for: ['Regular consultations between our staffs would be a good start.'], against: ['We will not tie our security to decisions made by others.'], open: ['We would want to know against whom this is meant.'] },
  aid: { for: ['We would contribute if others do so too.'], against: ['We cannot promise money we do not have.'], open: ['We would like to know who controls how the money is spent.'] },
  border: { for: ['A joint commission could do more than another round of statements.'], against: ['Our territory is not a subject for negotiation.'], open: ['Maps should be studied by experts, not shouted about.'] },
  crisis: { for: ['Both sides should keep their forces apart while we talk.', 'We offer to pass messages, if that helps.'], against: ['This is for those directly concerned to settle.'], open: ['We need facts before we take a position.'] },
  energy: { for: ['Long contracts would help both sellers and buyers.'], against: ['Prices are made by the market, not in this conversation.'], open: ['We would like to talk about storage before we talk about prices.'] },
  migration: { for: ['A fair key for sharing the burden is overdue.'], against: ['We decide ourselves who comes to our country.'], open: ['Help in the countries of origin would do more than quotas.'] },
  health: { for: ['We propose a common early warning system.'], against: ['We trust our own health service.'], open: ['Who would lead this?'] },
  terror: { for: ['We propose that our services exchange names, not only good wishes.'], against: ['We do not share what our services know.'], open: ['We would need to agree first on whom we call a terrorist.'] },
  technology: { for: ['Joint research with open results would be our suggestion.'], against: ['Sensitive know-how will stay at home.'], open: ['We would need rules on who owns the results.'] },
}
const freshLine = (chat: Chat, l: string[], seed: string): string | null => {
  const start = Math.floor(hash01(seed) * l.length)
  for (let i = 0; i < l.length; i++) { const x = l[(start + i) % l.length]; if (!chat.said.includes(x)) { usedUp(chat, x); return x } }
  return null
}
/** The best argument nobody in this conversation has made yet, of its own. */
function argue(chat: Chat, id: string, facts: Fact[], n: number, must = false): string[] {
  const out: string[] = []
  const recent = chat.said.slice(-45)
  const kind = (f: Fact) => `kind:${f.key.split(':').slice(0, 2).join(':')}`
  const used = (f: Fact) => recent.filter((x) => x === kind(f)).length
  // Arguments others have just made count for less, however good.
  const order = [...facts].sort((a, b) => b.weight - used(b) * 2.2 - a.weight + used(a) * 2.2)
  for (const f of order) {
    if (out.length >= n) break
    if (used(f) >= 2 && !(must && !out.length)) continue
    const own = `${id}#${f.key}`
    // The same words from two mouths sound rehearsed.
    if (chat.said.includes(own) || chat.said.includes(f.text)) continue
    usedUp(chat, own)
    usedUp(chat, kind(f))
    usedUp(chat, f.text)
    out.push(f.text)
  }
  return out
}

/** Asked what should be done, a government says what it would do. */
function advice(state: WorldState, id: string, m: Matter, score: number, side: string | null): string {
  const T = m.targetId ? nameOf(state, m.targetId) : ''
  const v = viewOf(score)
  const war = matterWar(state, m)
  if (m.aim === 'press' && T) return score > 0.35 ? `If you ask us: real pressure on ${T}, all of us together, and clear conditions for ending it.` : v === 'for' ? `We would raise the pressure on ${T} step by step, and keep one line open.` : v === 'open' ? `We would first tell ${T} privately what is at stake, and only then act in public.` : score > -0.4 ? `We would talk to ${T} before doing anything that cannot be undone.` : `We would do nothing against ${T}. That is our advice to everyone here.`
  if (m.aim === 'help' && T) return v === 'for' ? `We would give ${T} what it needs now, and argue about the bill later.` : v === 'open' ? `We would help the people of ${T}, but stay out of the quarrel.` : `We would keep out of it. ${T} has to sort this out itself.`
  if (war) return side ? `We would make sure that ${nameOf(state, side)} can hold out, and talk when ${nameOf(state, side)} is ready to talk.` : `We would bring both sides to one table, if need be in ${state.entities[id].capital}, and stay until there is a result.`
  if (m.subject === 'crisis' && m.ids.length > 1) return `We would ask ${nameOf(state, m.ids[0])} and ${nameOf(state, m.ids[1])} to pull back a little, both on the same day.`
  return ({ for: 'We would go ahead with it, with those who are willing, and leave the door open for the others.', open: 'We would begin small, look at the results after a year, and then decide on the rest.', against: 'We would leave it alone. There are more urgent matters on our table.' })[v]
}

/** Step two: one government's contribution. */
export function speak(state: WorldState, chat: Chat, id: string, m: Matter, pos: Position, earlier: { id: string; pos: Position; msg: ChatMessage }[], turn: number, replyTo: number | null): ChatMessage {
  const war = matterWar(state, m)
  const me = state.playerEntityId
  const view = viewOf(pos.score)
  const parts: string[] = []
  let to: string[] = []
  let ref = replyTo
  // Whom to answer: an opponent first, then a friend of the same opinion.
  const last = earlier.filter((x) => x.id !== id).slice(-4)
  const rivalSaid = m.addressed.includes(id) ? undefined : last.find((x) => viewOf(x.pos.score) !== 'open' && view !== 'open' && viewOf(x.pos.score) !== view)
  const friendSaid = last.find((x) => viewOf(x.pos.score) === view && view !== 'open' && opinionOf(state, id, x.id) > 5)
  const foreign = war && !m.aim && m.subject === 'war' ? sideIn(state, id, war) : null
  if (rivalSaid && hash01(`${id}r${chat.nextId}`) < 0.75) {
    const o = opinionOf(state, id, rivalSaid.id)
    parts.push(phrase(state, chat, id, o > 35 ? 'friendDiffer' : o < -35 && (conductOf(state, rivalSaid.id).aggression > 20 || atWarTogether(state, id, rivalSaid.id)) ? 'foe' : 'differ', rivalSaid.id))
    ref = rivalSaid.msg.id
    to = [rivalSaid.id]
  } else if (friendSaid && hash01(`${id}f${chat.nextId}`) < 0.6) { parts.push(phrase(state, chat, id, 'same', friendSaid.id)); ref = friendSaid.msg.id }
  const asked = m.addressed.includes(id) && m.open
  if (m.targetId === id && m.aim === 'press') parts.push(phrase(state, chat, id, 'hurt'))
  else if (asked && war && partiesOf(war).includes(id) && m.aim !== 'press' && m.aim !== 'help') parts.push(warTerms(state, war, id))
  else if (asked && !foreign?.own) parts.push(advice(state, id, m, pos.score, foreign?.side ?? pos.side))
  else if (foreign?.own) { /* the facts speak for a country at war */ }
  else if (foreign) {
    if (!foreign.side && !parts.length) parts.push(phrase(state, chat, id, view === 'for' ? 'peace' : view === 'open' ? 'open' : 'doubt'))
  } else if (!parts.length || rivalSaid) parts.push(phrase(state, chat, id, pos.score > 0.4 ? 'yes' : view === 'for' ? 'mild' : view === 'open' ? 'open' : pos.score > -0.35 ? 'doubt' : 'no'))
  const facts = argue(chat, id, pos.facts, parts.length > 1 && !asked ? 1 : 2, m.addressed.includes(id))
  parts.push(...facts)
  if (facts.length < 2 || hash01(`${id}c${chat.nextId}`) < 0.45) {
    const c = CLOSE[m.subject]?.[war && foreign?.own ? (view === 'for' ? 'for' : 'against') : view]
    const line = c ? freshLine(chat, c, `${id}${chat.nextId}`) : null
    if (line) parts.push(line)
  }
  // Nothing but a phrase is no contribution.
  if (!facts.length && (!asked || parts.length < 2)) { const own = ownWords(state, chat, id, m); if (own) parts.push(own) }
  if (!parts.length) parts.push(phrase(state, chat, id, 'open'))
  chat.views[id] = { view, text: pos.reason, turn, subject: m.subject, ids: m.ids }
  return post(chat, id, parts.join(' '), turn, { replyTo: ref, to: to.length ? to : m.addressed.includes(id) ? [me] : [], mood: view === 'for' ? 'agree' : view === 'against' ? 'object' : 'open' })
}

/** The player writes into a conversation. */
export function sayInChat(state: WorldState, chatId: string, text: string, turn: number): void {
  const chat = chatsOf(state)[chatId]
  const said = text.trim().slice(0, 1000)
  if (!chat || !said) return
  chat.archived = false
  chat.unread = 0
  if (!chat.group) { sayPrivately(state, chat, said, turn); return }
  const me = state.playerEntityId
  const m = readMatter(state, chat, said)
  const mine = post(chat, me, said, turn, { to: m.addressed })
  const members = activeMembers(state, chat)
  if (!members.length) { post(chat, 'note', 'Nobody else is left in this conversation. Add a country to go on.', turn); return }
  if (m.fresh) chat.topic = { subject: m.subject, ids: m.ids, warId: m.warId, aim: m.aim, targetId: m.targetId, turn }
  if (m.ask === 'threat') { threatInGroup(state, chat, m, members, turn, mine.id); return }
  if (m.ask === 'greeting' || m.ask === 'thanks') {
    const l = members.map((id) => ({ id, w: opinionOf(state, id, me) / 50 + hash01(`${id}${chat.nextId}`) * 3 + (m.addressed.includes(id) ? 9 : 0) })).sort((a, b) => b.w - a.w).slice(0, m.ask === 'greeting' ? 3 : 1)
    for (const { id } of l) post(chat, id, phrase(state, chat, id, m.ask === 'greeting' ? 'hello' : 'thanks'), turn, { replyTo: mine.id })
    return
  }
  // A formal proposal written out in words goes to everyone it names.
  if (proposeFromText(state, chat, said, m, turn, mine)) { chat.queue = []; return }
  if (m.ask === 'why' || m.ask === 'complaint') { if (faceToFace(state, chat, m, said, turn, mine.id)) return }
  if (!m.fresh && !chat.topic) {
    const id = members.map((x) => ({ x, w: doctrineFor(state.entities[x]).diplomacy + hash01(`${x}${chat.nextId}`) * 0.5 + (m.addressed.includes(x) ? 5 : 0) })).sort((a, b) => b.w - a.w)[0].x
    post(chat, id, `${phrase(state, chat, id, 'what')} ${agenda(state, members)}`.trim(), turn, { replyTo: mine.id })
    return
  }
  discuss(state, chat, m, turn, mine.id)
  takeSides(state, chat, m, turn)
}
const agenda = (state: WorldState, members: string[]): string => {
  const w = Object.values(state.wars).find((x) => x.active && !x.isCivilWar && state.entities[x.attackerIds[0]] && state.entities[x.defenderIds[0]] && partiesOf(x).some((y) => members.includes(y))) ?? Object.values(state.wars).find((x) => x.active && !x.isCivilWar && state.entities[x.attackerIds[0]] && state.entities[x.defenderIds[0]])
  return w ? `There is, for example, the war between ${nameOf(state, w.attackerIds[0])} and ${nameOf(state, w.defenderIds[0])}.` : 'Trade, security and the climate would all deserve our time.'
}

/** A question or reproach to certain governments is theirs to answer. */
function faceToFace(state: WorldState, chat: Chat, m: Matter, said: string, turn: number, replyTo: number): boolean {
  const me = state.playerEntityId
  let any = false
  for (const id of m.addressed.slice(0, 6)) {
    const a = m.ask === 'complaint' ? hearComplaint(state, chat, id, turn, true) : INTERESTS.test(said) ? interestsOf(state, id) : explainSelf(state, chat, id, m, said)
    if (!a) continue
    any = true
    const msg = post(chat, id, a, turn, { replyTo, to: [me], mood: m.ask === 'complaint' && opinionOf(state, id, me) < -20 ? 'object' : 'open' })
    // Somebody with a stake in it has a word to add.
    const about = m.ask === 'why' && !INTERESTS.test(said) ? m.named.find((x) => x !== id) : null
    const by = INTERESTS.test(said) ? undefined : activeMembers(state, chat).filter((x) => x !== id && !m.addressed.includes(x) && (x === about || (about ? (opinionOf(state, x, id) < -35 || opinionOf(state, x, about) < -45) : areAllied(state, x, id) && opinionOf(state, x, id) > 45))).sort((x, y) => Number(y === about) - Number(x === about) || state.entities[y].economy.gdpUsd - state.entities[x].economy.gdpUsd)[0]
    if (by && m.addressed.length < 3) {
      const X = nameOf(state, id)
      const o = opinionOf(state, by, id)
      const text = m.ask === 'complaint' ? (opinionOf(state, by, me) > 25 ? `Both ${X} and ${nameOf(state, me)} are close to us. We would be glad to help clear this up before it grows.` : `${X} is our ally. We do not share this criticism.`) : by === about ? (o > 15 ? `We value what ${X} has said about us. Good relations between two countries are directed against nobody.` : o > -20 ? `We know where we stand with ${X}, and it is enough for both of us.` : `We have listened carefully to what ${X} says about us, and we will remember it.`) : `${X} calls this an explanation. We see what its choice means for others${m.warId && about ? `, above all for those who are fighting ${nameOf(state, about)}` : ''}.`
      post(chat, by, text, turn, { replyTo: msg.id, to: [id], mood: o > 15 ? 'agree' : 'object' })
    }
  }
  return any
}

export function discuss(state: WorldState, chat: Chat, m: Matter, turn: number, replyTo: number | null, max?: number): void {
  const members = activeMembers(state, chat)
  const all = members.map((id) => { const pos = positionOn(state, chat, id, m); return { id, pos, r: relevance(state, chat, id, m, pos.score) } }).sort((a, b) => b.r - a.r)
  for (const x of all) chat.views[x.id] = { view: viewOf(x.pos.score), text: x.pos.reason, turn, subject: m.subject, ids: m.ids }
  const n = max ?? (m.everyone ? Math.min(10, members.length) : m.addressed.length ? Math.min(8, m.addressed.length) + (all.filter((x) => x.r > 60 && !m.addressed.includes(x.id)).length ? 1 : 0) : Math.round(clamp(2 + members.length / 6, 2, 5)))
  const heard = new Set(chat.messages.filter((x) => turn - x.turn < 60).map((x) => x.from))
  const pool = m.rest ? all.filter((x) => !heard.has(x.id)) : all
  if (m.rest && !pool.length) { post(chat, 'note', 'Everyone in this conversation has already spoken.', turn); return }
  const chosen = m.rest ? pool.slice(0, Math.max(n, 10)) : pool.slice(0, n).filter((x, i) => i < 2 || x.r > 8)
  // Those it concerns speak first, then the debate alternates where it can.
  const spoken: { id: string; pos: Position; msg: ChatMessage }[] = []
  for (const x of chosen) spoken.push({ id: x.id, pos: x.pos, msg: speak(state, chat, x.id, m, x.pos, spoken, turn, replyTo) })
  rejoin(state, chat, m, spoken, turn)
  for (const x of spoken) for (const y of spoken) if (x.id < y.id) weigh(state, chat, x, y, m, turn)
  if ((m.everyone || m.rest) && members.length > n) {
    // Nobody is left out: a roll call for those who did not take the floor.
    const c = (v: string, word: string) => { const l = all.filter((x) => viewOf(x.pos.score) === v); return l.length ? `${l.length} ${word}${all.length <= 60 ? ` (${l.map((x) => nameOf(state, x.id)).join(', ')})` : ''}` : '' }
    const what = m.aim === 'press' && m.targetId ? `pressure on ${nameOf(state, m.targetId)}` : m.aim === 'help' && m.targetId ? `help for ${nameOf(state, m.targetId)}` : matterWar(state, m) ? 'an end to the fighting' : SUBJECT_NAME[m.subject]
    post(chat, 'note', `Positions on ${what}: ${[c('for', 'in favour'), c('against', 'against'), c('open', 'undecided')].filter(Boolean).join('; ')}. The list of participants gives the reasons.${m.rest && pool.length <= chosen.length ? ' Everyone has now spoken.' : ''}`, turn)
  }
  if (!bloc(state, chat, m, all, turn)) if (!askToInvite(state, chat, m, all, turn)) compromise(state, chat, m, all, turn)
  walkOut(state, chat, m, all, turn)
  chat.queue = all.filter((x) => !chosen.includes(x) && x.r > 34 && !chat.leftIds.includes(x.id)).slice(0, 3).map((x) => x.id)
}

/** One or two governments answer each other. */
function rejoin(state: WorldState, chat: Chat, m: Matter, spoken: { id: string; pos: Position; msg: ChatMessage }[], turn: number): void {
  let left = 2
  for (const x of spoken) {
    if (!left) return
    const against = spoken.find((y) => y.id !== x.id && y.msg.replyTo === x.msg.id && viewOf(y.pos.score) !== viewOf(x.pos.score))
    if (!against) continue
    const fact = argue(chat, x.id, x.pos.facts, 1)[0] ?? ''
    if (!fact && opinionOf(state, x.id, against.id) > -20) continue
    post(chat, x.id, `${phrase(state, chat, x.id, 'answer', against.id)}${fact ? ` ${fact}` : ''}`, turn, { to: [against.id], replyTo: against.msg.id, mood: 'object' })
    left -= 1
  }
  void m
}
/** Open quarrels and shared positions leave a small mark, not every time. */
function weigh(state: WorldState, chat: Chat, x: { id: string; pos: Position }, y: { id: string; pos: Position }, m: Matter, turn: number): void {
  const [a, b] = [viewOf(x.pos.score), viewOf(y.pos.score)]
  if (a === 'open' || b === 'open' || m.subject === 'general') return
  const apart = Math.abs(x.pos.score - y.pos.score)
  if (a !== b && apart > 0.7 && mark(chat, `clash|${x.id}|${y.id}`, turn, 40)) { adjustOpinion(state, x.id, y.id, -1); adjustOpinion(state, y.id, x.id, -1) }
  if (a === b && Math.min(Math.abs(x.pos.score), Math.abs(y.pos.score)) > 0.45 && mark(chat, `accord|${x.id}|${y.id}`, turn, 60)) { adjustOpinion(state, x.id, y.id, 1); adjustOpinion(state, y.id, x.id, 1) }
}

type Ranked = { id: string; pos: Position; r: number }[]
/** Governments of one mind find each other and speak together. */
function bloc(state: WorldState, chat: Chat, m: Matter, all: Ranked, turn: number): boolean {
  if (all.length < 5 || m.subject === 'general') return false
  for (const v of ['for', 'against'] as const) {
    const like = all.filter((x) => viewOf(x.pos.score) === v && Math.abs(x.pos.score) > 0.25)
    const head = like.slice().sort((a, b) => state.entities[b.id].economy.gdpUsd * doctrineFor(state.entities[b.id]).diplomacy - state.entities[a.id].economy.gdpUsd * doctrineFor(state.entities[a.id]).diplomacy)[0]
    if (!head) continue
    const with_ = like.filter((x) => x !== head && opinionOf(state, head.id, x.id) > 25 && opinionOf(state, x.id, head.id) > 25).slice(0, 5)
    if (with_.length < 2 || !mark(chat, `bloc|${m.subject}|${m.targetId ?? m.warId ?? ''}|${v}`, turn, 120)) continue
    const ids = [head.id, ...with_.map((x) => x.id)]
    const what = m.aim === 'press' && m.targetId ? `measures against ${nameOf(state, m.targetId)}` : m.aim === 'help' && m.targetId ? `help for ${nameOf(state, m.targetId)}` : m.subject === 'war' ? 'an end to the fighting' : m.subject === 'crisis' ? 'a mediated way out of this crisis' : SUBJECT_NAME[m.subject] === 'trade and the economy' ? 'lower trade barriers' : m.subject === 'climate' ? 'a common climate target' : m.subject === 'arms' || m.subject === 'nuclear' ? 'limits on arms' : `common action on ${SUBJECT_NAME[m.subject]}`
    const text = v === 'for' ? `${listed(ids.map((x) => nameOf(state, x)))} support ${what} together` : `${listed(ids.map((x) => nameOf(state, x)))} jointly oppose ${what}`
    chat.blocs.push({ ids, text, turn })
    post(chat, head.id, `We speak here also for ${listed(with_.map((x) => nameOf(state, x.id)))}. We have agreed among ourselves: we ${v === 'for' ? `support ${what} and will act together` : `will not support ${what}, and we will hold to that together`}.`, turn, { mood: v === 'for' ? 'agree' : 'object' })
    return true
  }
  return false
}
/** "We cannot talk about this war without those who fight it." */
function askToInvite(state: WorldState, chat: Chat, m: Matter, all: Ranked, turn: number): boolean {
  const war = matterWar(state, m)
  const missing = (war ? [war.attackerIds[0], war.defenderIds[0]] : m.ids).find((x) => x !== state.playerEntityId && state.entities[x] && !activeMembers(state, chat).includes(x) && !chat.leftIds.includes(x))
  if (!missing) return false
  const by = all.filter((x) => opinionOf(state, x.id, missing) > -45 && !atWarTogether(state, x.id, missing)).sort((a, b) => doctrineFor(state.entities[b.id]).diplomacy + opinionOf(state, b.id, missing) / 150 - doctrineFor(state.entities[a.id]).diplomacy - opinionOf(state, a.id, missing) / 150)[0]
  if (!by || !mark(chat, `invite|${missing}`, turn, 9999)) return false
  const X = nameOf(state, missing)
  const hint: ChatHint = { kind: 'invite', ids: [missing], action: null, form: null, label: `Invite ${chatName(state, missing)}` }
  post(chat, by.id, war ? `We are discussing a war while one of those who fight it is not here. ${nameOf(state, by.id)} asks that ${X} be invited.` : `We are talking about ${X} without ${X}. ${nameOf(state, by.id)} asks that it be invited to this conversation.`, turn, { hint })
  return true
}
/** Where opinions are split, somebody in the middle looks for a way out. */
function compromise(state: WorldState, chat: Chat, m: Matter, all: Ranked, turn: number): boolean {
  const pro = all.filter((x) => viewOf(x.pos.score) === 'for').length
  const con = all.filter((x) => viewOf(x.pos.score) === 'against').length
  if (Math.min(pro, con) < (all.length > 4 ? 2 : 1)) return false
  const war = matterWar(state, m)
  const by = all.filter((x) => Math.abs(x.pos.score) < 0.4 && x.id !== m.targetId && !(war && partiesOf(war).includes(x.id))).sort((a, b) => doctrineFor(state.entities[b.id]).diplomacy - Math.abs(b.pos.score) - doctrineFor(state.entities[a.id]).diplomacy + Math.abs(a.pos.score))[0]
  if (!by || doctrineFor(state.entities[by.id]).diplomacy < 0.45 || !mark(chat, `compromise|${m.subject}`, turn, 60)) return false
  const T = m.targetId ? nameOf(state, m.targetId) : ''
  const h = (action: ChatHint['action'], form: string | null, label: string, ids: string[] = []): ChatHint => ({ kind: 'action', ids, action, form, label })
  const offers: Partial<Record<ChatSubject, [string, ChatHint]>> = {
    trade: ['Let us not decide everything at once: a trade summit could settle the easy goods first and leave the difficult ones for later.', h('summit', 'trade', 'Propose a trade summit')],
    climate: ['A common target, but with more time and money for the poorer countries: could we agree on that? A summit should work it out.', h('summit', 'climate', 'Propose a climate summit')],
    arms: ['Nobody has to disarm tomorrow. Let us begin by counting: a conference on limits that can be checked.', h('summit', 'disarmament', 'Propose a disarmament conference')],
    nuclear: ['Nobody has to give up anything tomorrow. Let us begin with rules that can be checked, at a conference.', h('summit', 'disarmament', 'Propose a disarmament conference')],
    border: ['A joint commission with neutral experts would commit nobody and help everybody.', h('summit', 'territorial', 'Propose a border conference')],
    aid: ['A shared fund, with each paying according to its means, might be something all of us could accept.', h('summit', 'development', 'Propose a development summit')],
    security: ['We could begin with a conference on security that is open to all, and see how far the common ground reaches.', h('summit', 'security', 'Propose a security conference')],
  }
  const o: [string, ChatHint] | undefined = m.aim === 'press' && m.targetId ? [`Between doing nothing and full sanctions there is a middle way: a formal warning to ${T}, and sanctions only if it is ignored.`, activeMembers(state, chat).includes(m.targetId) ? h('warning', 'neighbour', `Send ${T} a formal warning`, [m.targetId]) : h('summit', 'security', 'Call a security conference')]
    : war ? ['A ceasefire along the present lines, for six months and under observation, would commit nobody to a final settlement. Could both sides live with that?', h('ceasefire', null, 'Propose the ceasefire', [war.id])] : offers[m.subject]
  if (!o) return false
  post(chat, by.id, `We hear two camps, and both have a point. ${o[0]}`, turn, { hint: o[1], mood: 'open' })
  return true
}
function walkOut(state: WorldState, chat: Chat, m: Matter, all: Ranked, turn: number): void {
  const me = state.playerEntityId
  const x = all.find((y) => {
    const o = opinionOf(state, y.id, me)
    const cornered = (m.targetId === y.id && m.aim === 'press') || (m.ask === 'accusation' && m.addressed.includes(y.id))
    return cornered && o < -35 && hash01(`${y.id}|out|${chat.nextId}`) < 0.3 + (1 - doctrineFor(state.entities[y.id]).diplomacy) * 0.5
  })
  if (x) leave(state, chat, x.id, turn)
}
export function leave(state: WorldState, chat: Chat, id: string, turn: number): void {
  post(chat, id, phrase(state, chat, id, 'leave'), turn, { mood: 'object' })
  chat.leftIds.push(id)
  chat.marks[`left|${id}`] = turn
  post(chat, 'note', `${chatName(state, id)} has left the conversation.`, turn)
}
/** The player speaks up for or against somebody in front of others. */
function takeSides(state: WorldState, chat: Chat, m: Matter, turn: number): void {
  const me = state.playerEntityId
  const x = m.targetId
  if (!m.fresh || !x || !state.entities[x] || m.ask === 'question' || (m.aim !== 'press' && m.aim !== 'help') || activeMembers(state, chat).length < 2) return
  if (!mark(chat, `side|${x}|${m.aim}`, turn, 60)) return
  const war = matterWar(state, m)
  const other = war ? (war.attackerIds.includes(x) ? war.defenderIds[0] : war.attackerIds[0]) : null
  const [friend, foe] = m.aim === 'help' ? [x, other] : [other, x]
  if (friend && friend !== me) { adjustOpinion(state, friend, me, 2); remember(state, friend, me, 'support', 3, 'Spoke up for us in front of other governments', turn) }
  if (foe && foe !== me) { adjustOpinion(state, foe, me, -3); remember(state, foe, me, 'dispute', -3, 'Spoke against us in front of other governments', turn) }
}
function threatInGroup(state: WorldState, chat: Chat, m: Matter, members: string[], turn: number, replyTo: number): void {
  const target = m.addressed[0] ?? m.named.find((x) => members.includes(x)) ?? m.named[0]
  const me = state.playerEntityId
  if (!target) {
    for (const id of members.slice().sort((a, b) => state.entities[b].economy.gdpUsd - state.entities[a].economy.gdpUsd).slice(0, 2)) post(chat, id, phrase(state, chat, id, 'hurt'), turn, { replyTo, mood: 'object' })
    return
  }
  const answer = threaten(state, me, target, turn)
  if (members.includes(target)) post(chat, target, answer, turn, { replyTo, to: [me], mood: 'object' })
  const friends = members.filter((x) => x !== target).map((id) => ({ id, w: (areAllied(state, id, target) ? 60 : 0) + opinionOf(state, id, target) - opinionOf(state, id, me) * 0.5 })).sort((a, b) => b.w - a.w)
  for (const { id, w } of friends.slice(0, 2)) if (w > 30) post(chat, id, `${areAllied(state, id, target) ? `${nameOf(state, target)} is our ally. Whoever threatens it will have to reckon with us as well.` : `${nameOf(state, id)} asks ${nameOf(state, me)} to take these words back. Threats against ${nameOf(state, target)} help nobody.`}`, turn, { to: [me], replyTo, mood: 'object' })
  const o = opinionOf(state, target, me)
  if (members.includes(target) && o < -30 && doctrineFor(state.entities[target]).diplomacy < 0.7) leave(state, chat, target, turn)
}

// ------------------------------------------------------- with one country
function sayPrivately(state: WorldState, chat: Chat, said: string, turn: number): void {
  const id = chat.memberIds[0]
  const t = (state.sim!.talks ??= {})
  t[id] ??= { messages: [], open: null, refused: {}, lastTurn: turn, unread: false }
  t[id].chatId = chat.id
  const me = state.playerEntityId
  if (chat.asked && !/^\s*(?:hello|hi)\b/i.test(said) && !t[id].open) {
    const a = explained(state, chat, said, turn)
    if (a) { post(chat, me, said, turn, { to: [id] }); post(chat, id, a, turn, { to: [me] }); return }
  }
  if (COMPLAINT.test(said) || INTERESTS.test(said) || (!t[id].open && WHY.test(said))) {
    const a = COMPLAINT.test(said) ? hearComplaint(state, chat, id, turn, false) : INTERESTS.test(said) ? interestsOf(state, id) : explainSelf(state, chat, id, readMatter(state, chat, said), said)
    if (a) { chat.archived = false; post(chat, me, said, turn, { to: [id] }); post(chat, id, a, turn, { to: [me] }); t[id].lastTurn = turn; return }
  }
  if (!talk(state, id, said, turn)) { post(chat, me, said, turn, { to: [id] }); post(chat, 'note', 'There is nobody left who could answer for this government.', turn) }
  syncAnswers(state, chat)
}
/** The player's explanation to a worried government. */
function explained(state: WorldState, chat: Chat, said: string, turn: number): string | null {
  const q = chat.asked!
  const me = state.playerEntityId
  const calm = /exercis|manoeuv|maneuv|training|routine|defen[cs]|precaution|not (?:directed|aimed|meant|a threat|against)|no (?:threat|hostile|intention|plans)|nothing to fear|protect|deter|peaceful|regret|sorry|apolog|misunderst|withdraw|stand down|reduce|mean you no harm/i.test(said)
  const rude = /none of your|not your (?:business|concern)|internal (?:matter|affair)|mind your|do as we (?:like|please)|get used to it|deal with it/i.test(said)
  if (!calm && !rude) return null
  chat.asked = null
  const word = conductOf(state, me).credibility
  if (rude) { adjustOpinion(state, q.by, me, -4); remember(state, q.by, me, 'dispute', -4, 'Refused to explain itself to us', turn); return 'That answer does not reassure us, and it was not meant to. We will draw our own conclusions.' }
  if (word < 45) { adjustOpinion(state, q.by, me, 1); return 'We have heard your explanation. You will understand that after broken promises we would like to see it confirmed by deeds.' }
  adjustOpinion(state, q.by, me, 3)
  remember(state, q.by, me, 'promise', 3, 'Explained itself openly when we were worried', turn)
  return 'Thank you for this explanation. We take you at your word, and we will tell our people so. If anything changes, please let us know first.'
}
/** Terms accepted or refused in words count for the proposal they came from. */
export function syncAnswers(state: WorldState, chat: Chat): void {
  const id = chat.memberIds[0]
  if (state.sim!.talks?.[id]?.open) return
  for (const p of chat.proposals) {
    const a = p.answers[id]
    if (a?.answer !== 'modify' || !a.counter) continue
    const last = [...(state.sim!.proposals ?? [])].reverse().find((r) => r.kind === a.counter!.kind && (r.fromId === id || r.toId === id))
    a.answer = last?.outcome === 'accepted' && last.turn >= a.turn ? 'accept' : 'reject'
    a.counter = null
    a.reason = a.answer === 'accept' ? 'signed on the terms agreed in the talks' : 'the terms were not accepted'
    p.status = a.answer === 'accept' ? 'done' : 'failed'
  }
}

/** A question about the world put to a single government: its position,
 *  or null when the message is about something else. */
function discussAlone(state: WorldState, id: string, said: string, strict: boolean): string | null {
  const chat = privateFor(state, id)
  if (!chat || !state.sim!.nations[id]) return null
  const m = readMatter(state, chat, said)
  if (!m.fresh && (strict || !chat.topic)) return null
  if (strict && /\b(?:between us|with us|of us|about us|our (?:relations|countries)|threat)\b/i.test(said)) return null
  if (m.fresh) chat.topic = { subject: m.subject, ids: m.ids, warId: m.warId, aim: m.aim, targetId: m.targetId, turn: state.turn }
  if (m.subject === 'general' && !m.ids.length) return null
  const pos = positionOn(state, chat, id, m)
  const scratch: Chat = { ...chat, messages: [], views: chat.views, nextId: chat.nextId, marks: chat.marks }
  return speak(state, scratch, id, { ...m, addressed: [id] }, pos, [], state.turn, null).text
}
worldTalk.answer = discussAlone
const privateFor = (state: WorldState, id: string): Chat | null => { const c = state.sim!.talks?.[id]?.chatId; return c ? (chatsOf(state)[c] ?? null) : null }
