import type { Chat, ChatProposal, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { adjustOpinion } from '../../modules/diplomacy'
import { withArticles } from '../../modules/news'
import { usdText } from '../civicOrders'
import { clamp } from '../ids'
import { wonRecently } from '../diary/diplomacy'
import { opinionOf } from '../negotiation'
import { living, nameOf } from '../order/base'
import { areAllied, atWarTogether, nearness, remember, threatOf } from '../relations'
import { ACTIONS, answerPending, type ActionInput } from './actions'
import { speak } from './converse'
import { phrase } from './phrases'
import { positionOn } from './positions'
import { activeMembers, arrive, chatsOf, mark, openChat, privateChat } from './store'
import type { Matter } from './topic'

/**
 * What happens in International Chat while time passes: answers that needed
 * a few days arrive, governments that had not spoken yet add their view, and
 * now and then one writes on its own. It only writes when something in the
 * world gives it a reason, so a quiet month brings no messages at all.
 */
export function advanceChats(state: WorldState, turn: number, rng: () => number): void {
  if (!state.sim) return
  for (const c of Object.values(chatsOf(state))) {
    if (c.proposals.some((p) => p.status === 'open')) {
      let loud = 0
      answerPending(state, c, turn, (id, text, mood) => { if (!c.group || loud++ < 6) arrive(c, id, text, turn, { to: [state.playerEntityId], mood }) })
      expire(state, c, turn)
    }
    if (c.queue.length && c.topic) late(state, c, turn)
    if (c.asked && turn - c.asked.turn > 30) unanswered(state, c, turn)
  }
  const me = state.playerEntityId
  if (!living(state, me) || !state.sim.nations[me]) return
  // One new matter at a time, and not every few days.
  const b = state.sim.nations[me].bonuses
  watchForces(state, turn)
  if (turn - (b.chatNews ?? -99) < 5 || rng() > 0.45) return
  const l = reasonsToWrite(state, turn).filter((x) => turn - (b[`chat_${x.key}`] ?? -9999) >= x.gap).sort((a, z) => z.weight - a.weight)
  const x = l[0]
  if (!x || rng() * 60 > x.weight) return
  b.chatNews = turn
  b[`chat_${x.key}`] = turn
  x.write()
}

/** An offer nobody answered for four months lapses. */
function expire(state: WorldState, c: Chat, turn: number): void {
  for (const p of c.proposals) {
    if (p.status !== 'open' || p.fromId === state.playerEntityId || turn - p.turn < 40) continue
    p.status = 'failed'
    p.result = 'No answer came in time.'
    p.answers[state.playerEntityId] = { answer: 'reject', reason: 'no answer in time', turn, due: null, counter: null }
    if (state.entities[p.fromId]) adjustOpinion(state, p.fromId, state.playerEntityId, -1)
  }
}
/** Someone who wanted to say something has had time to think. */
function late(state: WorldState, c: Chat, turn: number): void {
  if (turn <= c.topic!.turn) return
  const id = c.queue.shift()!
  if (!activeMembers(state, c).includes(id) || !state.sim!.nations[id] || turn - c.topic!.turn > 20) return
  const m: Matter = { ...c.topic!, addressed: [], named: [], ask: 'statement', everyone: false, rest: false, open: false, fresh: false }
  const last = [...c.messages].reverse().find((x) => x.from !== id && state.entities[x.from] && x.from !== state.playerEntityId)
  const earlier = last && c.views[last.from] ? [{ id: last.from, pos: positionOn(state, c, last.from, m), msg: last }] : []
  speak(state, c, id, m, positionOn(state, c, id, m), earlier, turn, null)
  c.unread += 1
}
function unanswered(state: WorldState, c: Chat, turn: number): void {
  const q = c.asked!
  c.asked = null
  if (!living(state, q.by)) return
  adjustOpinion(state, q.by, state.playerEntityId, -2)
  remember(state, q.by, state.playerEntityId, 'dispute', -2, 'Left our question without an answer', turn)
  arrive(c, q.by, 'We asked you for an explanation and have received none. We take note of that as well.', turn, { mood: 'object' })
}
/** Remembers how ready the player's forces were a month ago. */
function watchForces(state: WorldState, turn: number): void {
  const me = state.playerEntityId
  const b = state.sim!.nations[me].bonuses
  if (b.chatForces == null || turn - (b.chatForcesAt ?? 0) >= 10) { b.chatForcesWas = b.chatForces ?? state.entities[me].military.mobilizationLevel; b.chatForces = state.entities[me].military.mobilizationLevel; b.chatForcesAt = turn }
}

interface Cause { key: string; gap: number; weight: number; write: () => void }
/** Something the other side did ("Closed the strait..."), not a headline about both. */
const DEED = /^(?:\w+ed|Gave|Put|Took|Broke|Sent|Built|Left|Made|Sold|Cut|Withdrew|Shot|Struck|Hit)\b/
function reasonsToWrite(state: WorldState, turn: number): Cause[] {
  const me = state.playerEntityId
  const P = state.entities[me]
  const nation = state.sim!.nations[me]
  const out: Cause[] = []
  const N = (x: string) => nameOf(state, x)
  const others = Object.values(state.entities).filter((e) => e.id !== me && living(state, e.id) && state.sim!.nations[e.id] && !atWarTogether(state, e.id, me)).map((e) => ({ e, o: opinionOf(state, e.id, me), near: nearness(e, P) }))
  const big = (gdp: number) => clamp(Math.log10(gdp / 1e10) * 4, 0, 14)
  /** A line in the conversation with that government. */
  const line = (id: string, text: string, mood: 'agree' | 'object' | 'open' = 'open') => { const c = privateChat(state, id, turn)!; arrive(c, id, text, turn, { to: [me], mood }); return c }
  const offer = (id: string, text: string, input: Omit<ActionInput, 'toIds'>) => {
    const c = line(id, text)
    state.sim!.nextId += 1
    const p: ChatProposal = { id: `PR${state.sim!.nextId.toString(36)}`, action: input.action, form: input.form ?? null, fromId: id, toIds: [me], turn, title: '', usd: input.usd ?? null, aboutId: input.aboutId ?? null, name: null, answers: { [me]: { answer: 'pending', reason: '', turn, due: null, counter: null } }, status: 'open', result: null }
    p.title = withArticles(ACTIONS[p.action].title(state, p))
    c.proposals.push(p)
    c.messages[c.messages.length - 1].proposalId = p.id
  }

  // Our forces are on the move: neighbours and the great powers ask why.
  const b = state.sim!.nations[me].bonuses
  const rise = P.military.mobilizationLevel - (b.chatForcesWas ?? P.military.mobilizationLevel)
  if (rise >= 8 && P.military.mobilizationLevel >= 22) {
    const x = others.filter((y) => y.near >= 0.75 || y.e.economy.gdpUsd > 2e12).sort((a, z) => z.near * 30 + big(z.e.economy.gdpUsd) + threatOf(state, z.e.id, me).value / 3 - (a.near * 30 + big(a.e.economy.gdpUsd) + threatOf(state, a.e.id, me).value / 3))[0]
    if (x) out.push({ key: 'deployment', gap: 60, weight: 55, write: () => { const c = line(x.e.id, `We have noticed that ${N(me)} has raised the readiness of its forces to ${Math.round(P.military.mobilizationLevel)}% within weeks. ${x.o > 20 ? 'As a friend, we ask you' : `${N(x.e.id)} asks you`} what this is meant for.`); c.asked = { by: x.e.id, about: 'deployment', turn } } })
  }
  // A crisis on the border.
  for (const c of Object.values(state.sim!.crises)) {
    if (c.status !== 'active') continue
    if (c.partyIds.includes(me)) {
      const id = c.partyIds.find((x) => x !== me)
      const x = others.find((y) => y.e.id === id)
      if (x && c.escalation >= 30 && doctrineFor(x.e).diplomacy > 0.3) out.push({ key: `border_${x.e.id}`, gap: 60, weight: 40 + c.escalation / 3, write: () => offer(x.e.id, `The situation between our countries is becoming dangerous. ${N(x.e.id)} proposes an emergency meeting before something happens that neither of us wants.`, { action: 'meeting', form: 'border' }) })
      continue
    }
    // An ally or friend in trouble with someone else.
    const [a, z] = c.partyIds
    if (!z || c.escalation < 30) continue
    for (const [id, foe] of [[a, z], [z, a]]) {
      const x = others.find((y) => y.e.id === id)
      if (x && state.entities[foe] && foe !== me && (areAllied(state, id, me) || x.o > 45) && !areAllied(state, me, foe) && !c.stances[me]) out.push({ key: `support_${c.id}`, gap: 9999, weight: 38 + c.escalation / 4, write: () => offer(id, `You know that ${N(foe)} is putting us under pressure. In this hour we look to our friends: will ${N(me)} stand by us openly?`, { action: 'support', aboutId: foe }) })
    }
  }
  // Friends at war, or in ruins, ask for help.
  for (const x of others) {
    if (x.o < 15) continue
    const war = Object.values(state.wars).find((w) => w.active && w.defenderIds.includes(x.e.id) && !w.isCivilWar)
    const hit = (state.sim!.events ?? []).find((v) => v.ids[0] === x.e.id && turn - v.turn <= 10 && ['major', 'critical'].includes(v.severity) && /earthquake|flood|drought|hurricane|typhoon|cyclone|famine|tsunami|wildfire|volcan/i.test(`${v.title} ${v.body}`))
    if (!war && (!hit || x.e.economy.gdpUsd > P.economy.gdpUsd * 1.5)) continue
    if (P.economy.gdpUsd < x.e.economy.gdpUsd * 0.8 && P.economy.gdpPerCapitaUsd < 15000) continue
    const usd = clamp(Math.round((Math.min(x.e.economy.gdpUsd * 0.01, P.economy.gdpUsd * 0.0006)) / 1e7) * 1e7, 1e7, 1e10)
    if (usd > P.economy.treasuryUsd * 0.5) continue
    const again = (nation.bonuses[`chat_help_${x.e.id}`] ?? -1) > 0
    out.push({ key: `help_${x.e.id}`, gap: 200, weight: 30 + x.o / 5 + (x.near === 1 ? 8 : 0), write: () => offer(x.e.id, war ? `${again ? `You know what this war is doing to our people, and it has not become less` : `Since ${N(war.attackerIds[0])} attacked us, our people lack medicine, power and shelter`}. We ask ${N(me)} for ${usdText(usd)} in humanitarian assistance.` : `You will have heard what has happened to us: ${hit!.title}. Our own means are not enough. We ask ${N(me)} for ${usdText(usd)} in emergency assistance.`, { action: 'ask_aid', usd }) })
  }
  // Something we did, which somebody cannot leave without a word.
  const bad = (state.sim!.memories ?? []).filter((x) => x.aboutId === me && turn - x.turn <= 4 && x.weight <= -5 && !['war', 'invasion'].includes(x.kind) && DEED.test(x.text)).sort((a, z) => a.weight - z.weight)[0]
  const angry = bad && others.find((x) => x.e.id === bad.holderId)
  if (bad && angry) out.push({ key: `protest_${angry.e.id}`, gap: 40, weight: 36 - bad.weight, write: () => { const c = line(angry.e.id, `${N(angry.e.id)} protests in the strongest terms. You ${bad.text[0].toLowerCase()}${bad.text.slice(1)}. How do you explain this?`, 'object'); c.asked = { by: angry.e.id, about: 'decision', turn } } })
  const good = (state.sim!.memories ?? []).filter((x) => x.aboutId === me && turn - x.turn <= 4 && x.weight >= 8 && ['aid', 'support'].includes(x.kind)).sort((a, z) => z.weight - a.weight)[0]
  const glad = good && others.find((x) => x.e.id === good.holderId)
  if (good && glad) out.push({ key: `thanks_${glad.e.id}`, gap: 90, weight: 26, write: () => { line(glad.e.id, `We want you to know that this was noticed here: you ${good.text[0].toLowerCase()}${good.text.slice(1)}. ${N(glad.e.id)} does not forget its friends.`, 'agree') } })
  // Congratulations after an election.
  if (P.government.type === 'democracy' && wonRecently(state, me, 6)) {
    const x = others.filter((y) => y.o > 25).sort((a, z) => z.o + big(z.e.economy.gdpUsd) * 2 - a.o - big(a.e.economy.gdpUsd) * 2)[0]
    if (x) out.push({ key: 'election', gap: 100, weight: 60, write: () => { line(x.e.id, `${N(x.e.id)} congratulates you on the election. We look forward to ${areAllied(state, x.e.id, me) ? 'continuing our alliance' : 'working with you'}, and there is enough to do.`, 'agree'); adjustOpinion(state, x.e.id, me, 1) } })
  }
  // A tense neighbour complains; a neutral one warns.
  const wary = others.filter((x) => x.near === 1 && x.o < -20 && P.military.mobilizationLevel > 30).sort((a, z) => a.o - z.o)[0]
  if (wary) out.push({ key: `tension_${wary.e.id}`, gap: 120, weight: 30, write: () => { const c = line(wary.e.id, `Your troops near our border are at a readiness of ${Math.round(P.military.mobilizationLevel)}%. Our people ask themselves what is coming. We expect you to tell us.`, 'object'); c.asked = { by: wary.e.id, about: 'border', turn } } })
  // A country with a plan looks for partners in it.
  if (turn % 7 === 0) {
    const warm = state.sim!.climate ? others.filter((x) => x.o > 15 && x.e.economy.gdpUsd > 2e11 && doctrineFor(x.e).diplomacy > 0.65).sort((a, z) => z.o + big(z.e.economy.gdpUsd) - a.o - big(a.e.economy.gdpUsd)) : []
    const x = warm[turn % Math.max(1, Math.min(6, warm.length))]
    if (x && turn - (nation.bonuses.chatSummit ?? -999) > 180 && !Object.values(state.sim!.conferences).some((c) => c.status === 'scheduled' && c.participantIds.includes(me))) {
      const form = x.e.economy.growthRatePct < 1 ? 'trade' : others.some((y) => y.near === 1 && Object.values(state.wars).some((w) => w.active && [...w.attackerIds, ...w.defenderIds].includes(y.e.id))) ? 'security' : doctrineFor(x.e).economicFocus > 0.65 ? 'development' : 'climate'
      const why: Record<string, string> = { trade: 'Trade is slowing, and that hurts all of us', security: 'The war in our neighbourhood concerns us all', development: 'Too many countries are being left behind', climate: 'The climate will not wait for our calendars' }
      out.push({ key: `initiative_${x.e.id}`, gap: 500, weight: 20 + x.o / 8, write: () => { nation.bonuses.chatSummit = turn; offer(x.e.id, `${why[form]}. ${N(x.e.id)} is calling a ${form} summit in ${x.e.capital}, and we would like ${N(me)} to be there from the start. Will you join us?`, { action: 'summit', form }) } })
    }
  }
  // A new war: someone gathers the governments it concerns.
  const war = Object.values(state.wars).find((w) => w.active && !w.isCivilWar && w.startTurn > 0 && turn - w.startTurn <= 6 && living(state, w.attackerIds[0]) && living(state, w.defenderIds[0]) && ![...w.attackerIds, ...w.defenderIds].includes(me))
  if (war) {
    const [a, d] = [war.attackerIds[0], war.defenderIds[0]]
    const care = others.filter((x) => ![...war.attackerIds, ...war.defenderIds].includes(x.e.id)).map((x) => ({ ...x, w: big(x.e.economy.gdpUsd) + Math.max(nearness(x.e, state.entities[a]), nearness(x.e, state.entities[d])) * 14 + (areAllied(state, x.e.id, d) ? 10 : 0) + doctrineFor(x.e).diplomacy * 8 })).sort((x, z) => z.w - x.w).slice(0, 6)
    const ours = Math.max(nearness(P, state.entities[a]), nearness(P, state.entities[d])) >= 0.75 || P.economy.gdpUsd > 1e12 || areAllied(state, me, d) || areAllied(state, me, a)
    const host = care.filter((x) => x.o > -20).sort((x, z) => doctrineFor(z.e).diplomacy - doctrineFor(x.e).diplomacy)[0]
    if (host && ours && care.length >= 4) out.push({ key: `war_${war.id}`, gap: 9999, weight: 58, write: () => {
      const c = openChat(state, care.map((x) => x.e.id), turn, { title: withArticles(`Consultation on the war between ${N(a)} and ${N(d)}`), by: host.e.id })!
      c.topic = { subject: 'war', ids: [a, d], warId: war.id, aim: null, targetId: null, turn }
      arrive(c, host.e.id, `${N(a)} has attacked ${N(d)}. ${N(host.e.id)} has opened this conversation so that we do not learn each other's positions from the newspapers. What does ${N(me)} intend to do?`, turn)
      c.queue = care.filter((x) => x !== host).slice(0, 3).map((x) => x.e.id)
    } })
  }
  // Open conversations are taken up again when the war in them turns.
  for (const c of Object.values(chatsOf(state))) {
    if (!c.group || c.archived || !c.topic?.warId || turn - c.lastTurn < 8) continue
    const w = state.wars[c.topic.warId]
    if (!w || w.active || w.endTurn == null || turn - w.endTurn > 6 || !mark(c, 'warover', turn, 9999)) continue
    const id = activeMembers(state, c).sort((a, z) => doctrineFor(state.entities[z]).diplomacy - doctrineFor(state.entities[a]).diplomacy)[0]
    if (id) out.push({ key: `over_${c.id}`, gap: 9999, weight: 60, write: () => { arrive(c, id, `The war between ${N(w.attackerIds[0])} and ${N(w.defenderIds[0])} is over. ${phrase(state, c, id, 'thanks')} Now comes the harder part: making sure that it stays over.`, turn, { mood: 'agree' }) } })
  }
  return out
}
