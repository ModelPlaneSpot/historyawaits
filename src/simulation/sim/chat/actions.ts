import type { Chat, ChatAction, ChatAnswer, ChatMessage, ChatProposal, ConferenceKind, Deal, DealKind, IntlOrgKind, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { adjustOpinion, applySanction, isSanctioning } from '../../modules/diplomacy'
import { militaryStrength } from '../../modules/military'
import { applyPeace, draftTerms, evaluatePeace, openWar } from '../../modules/peace'
import { pushNews, withArticles } from '../../modules/news'
import { answerDeal, blocked, conditionText, DEAL_NAME, listText, newDeal, record, signDeal, weighDeal } from '../agreements'
import { usdText } from '../civicOrders'
import { CONFERENCE_LABEL, conferenceKindFrom, organizeConference } from '../conferences'
import { clamp, hash01, round } from '../ids'
import { planVisit, visitProblem } from '../life/abroad'
import { lifeOf } from '../life/store'
import { opinionOf, stanceOn } from '../negotiation'
import { living, listed, nameOf } from '../order/base'
import { rapport } from '../order/leaders'
import { foundOrganization } from '../organizations'
import { areAllied, atWarTogether, conductOf, remember, threatOf } from '../relations'
import { hearRequest } from '../requests'
import { alternative, counterText, dealIn, describe, reasons, sentence, talkWith, voice } from '../talks'
import { phrase } from './phrases'
import { activeMembers, chatName, chatsOf, findProposal, post } from './store'
import { sideIn } from './positions'
import type { Matter } from './topic'

/**
 * Formal proposals made inside a conversation. Every government asked gives
 * its own answer: yes, no, or yes on other terms; some need a few days. The
 * judging changes nothing in the world; only an acceptance is carried out,
 * by the same functions that sign treaties and hold conferences elsewhere.
 */
export interface ActionInput { action: ChatAction; form?: string | null; toIds: string[]; usd?: number | null; aboutId?: string | null; name?: string | null }
interface Judged { answer: 'accept' | 'reject' | 'modify'; reason: string; text: string; counter?: Deal | null; /** How near to the other answer: small = needs time. */ margin?: number }
interface Done { ok: boolean; text: string }
interface Form { id: string; label: string }
interface Def {
  label: string
  group: 'Agreements' | 'Help' | 'Peace and security' | 'Contacts'
  forms?: Form[]
  /** What has to be filled in. */
  needs?: ('usd' | 'country' | 'war' | 'name')[]
  title: (s: WorldState, p: ChatProposal) => string
  say: (s: WorldState, p: ChatProposal) => string
  judge: (s: WorldState, c: Chat, p: ChatProposal, id: string) => Judged
  /** Carried out for one country as soon as it accepts. */
  carry?: (s: WorldState, p: ChatProposal, id: string, turn: number) => Done
  /** Carried out together, once everyone has answered. */
  conclude?: (s: WorldState, c: Chat, p: ChatProposal, yes: string[], turn: number) => Done
  /** Weighty matters are not decided on the spot. */
  weighty?: boolean
}

const N = nameOf
/** A long list ends with a number. */
const some = (s: WorldState, ids: string[], max = 12) => listed([...ids.slice(0, max).map((x) => N(s, x)), ...(ids.length > max ? [`${ids.length - max} more`] : [])])
/** Thirty signatures on one day are one piece of news. */
function oneStory(s: WorldState, from: number, p: ChatProposal, turn: number): void {
  const fresh = s.news.length - from
  if (fresh <= 3) return
  s.news.splice(from, fresh)
  const ids = p.toIds.filter((x) => p.answers[x]?.answer === 'accept')
  pushNews(s, turn, withArticles(`${N(s, p.fromId)}: ${p.title} with ${ids.length} Countries`), withArticles(`${p.title} agreed by ${N(s, p.fromId)} with ${some(s, ids)}.`), [p.fromId, ...ids.slice(0, 5)], { category: 'diplomacy', importance: ids.length > 9 ? 'major' : 'medium' })
}
const pickOf = (id: string, l: string[]) => l[Math.floor(hash01(`${id}|${l[0]}`) * l.length)]
const both = (s: WorldState, a: string, b: string, v: number) => { adjustOpinion(s, a, b, v); adjustOpinion(s, b, a, v) }
/** The answer itself, in words not yet used in this conversation; which part
 *  comes first differs, so that thirty answers do not read alike. */
const put = (s: WorldState, c: Chat, id: string, why: string, pool: 'accept' | 'refuse') => { const a = phrase(s, c, id, pool); const b = sentence(why); return b ? (hash01(`${id}|${c.nextId}|o`) < 0.5 ? `${b} ${a}` : `${a} ${b}`) : a }
const no = (s: WorldState, c: Chat, id: string, why: string, reason = why, margin = 1): Judged => ({ answer: 'reject', reason, text: put(s, c, id, why, 'refuse'), margin })
const yes = (s: WorldState, c: Chat, id: string, why: string, reason = why, margin = 1): Judged => ({ answer: 'accept', reason, text: put(s, c, id, why, 'accept'), margin })
/** How friendly a government has to be, said with the reason. */
const trust = (s: WorldState, c: Chat, id: string, need: number, forWhat: string): Judged => {
  const o = opinionOf(s, id, s.playerEntityId)
  return o >= need ? yes(s, c, id, o > 40 ? 'our relations are close enough for this' : 'it can bring our countries closer', 'relations are good enough', (o - need) / 40)
    : no(s, c, id, o < 0 ? `with relations as they are, ${forWhat} is out of the question` : `${forWhat} takes more trust than there is between us today`, 'not enough trust', (need - o) / 40)
}

// ---------------------------------------------------------------- treaties
const FORM_DEAL: Record<string, DealKind> = { non_aggression: 'non_aggression', border: 'border_settlement', lift_sanctions: 'lift_sanctions', un_support: 'un_support', recognize: 'recognize_annexation', pact: 'defense_pact', base: 'military_base', trade: 'trade_agreement', union: 'economic_union', technology: 'technology' }
function dealOf(s: WorldState, p: ChatProposal, id: string): Deal {
  const me = p.fromId
  if (p.action === 'guarantee') return newDeal('guarantee', me, id, { terms: [{ kind: 'guarantee', fromId: p.form === 'offer' ? me : id, toId: p.form === 'offer' ? id : me }] })
  if (p.action === 'ask_aid' || p.action === 'offer_aid') return newDeal('aid', me, id, { usd: p.usd, quantity: p.action === 'offer_aid' ? 1 : -1 })
  if (p.action === 'peace') { const w = openWar(s, me, id); return newDeal('peace', me, id, { terms: w ? draftTerms(s, w, me) : [] }) }
  return newDeal(FORM_DEAL[p.form ?? ''] ?? 'non_aggression', me, id)
}
function judgeDeal(s: WorldState, c: Chat, p: ChatProposal, id: string): Judged {
  const deal = dealOf(s, p, id)
  const why = blocked(s, deal)
  if (why) return no(s, c, id, why, why)
  const v = answerDeal(s, deal, s.sim!.talks?.[id]?.refused[deal.kind] ?? null)
  if (v.answer === 'accept') return yes(s, c, id, v.for[Math.floor(hash01(`${id}|${p.id}`) * Math.min(2, v.for.length))] ?? '', v.for[0] ?? 'in its interest', v.score)
  if (v.answer === 'counter' && v.counter) return { answer: 'modify', reason: v.against[0] ?? 'wants other terms', text: counterText(s, id, deal, v), counter: v.counter }
  // Too much money: what they could spare.
  if (deal.kind === 'aid' && p.action === 'ask_aid') for (const k of [0.5, 0.25, 0.1, 0.04]) {
    const next = { ...deal, usd: Math.round(((deal.usd ?? 0) * k) / 1e7) * 1e7 }
    if (next.usd >= 1e7 && weighDeal(s, next, id).score >= 0) return { answer: 'modify', reason: 'the sum is too large', text: `${sentence(v.against[0] ?? 'the sum is large for us')} We could give ${usdText(next.usd)}. Would that help you?`, counter: next }
  }
  return { answer: 'reject', reason: v.against[0] ?? 'not in its interest', text: `${phrase(s, c, id, 'refuse')} ${reasons(v.against)}${c.group ? '' : alternative(s, id, deal)}`, margin: -v.score }
}
function carryDeal(s: WorldState, p: ChatProposal, id: string, turn: number): Done {
  const r = signDeal(s, dealOf(s, p, id), turn)
  if (r.ok) { const t = s.sim!.talks?.[id]; if (t) { delete t.refused[dealOf(s, p, id).kind]; if (t.open?.kind === dealOf(s, p, id).kind) t.open = null } }
  return { ok: r.ok, text: r.message }
}
/** Things done together that the requests module already knows. */
const joint = (key: string, need: number, words: string, what: string) => ({
  judge: (s: WorldState, c: Chat, p: ChatProposal, id: string): Judged => {
    const last = s.sim!.nations[p.fromId].bonuses[`joint_${key}_${id}`]
    if (last != null && s.turn - last < 120) return no(s, c, id, `we are already working together on ${what}`, 'already under way')
    if (atWarTogether(s, id, p.fromId)) return no(s, c, id, 'our countries are at war', 'at war')
    return trust(s, c, id, need, what)
  },
  carry: (s: WorldState, _p: ChatProposal, id: string, turn: number): Done => { const h = hearRequest(s, id, words, turn); return { ok: !!h?.done, text: h?.done ?? h?.reply ?? 'nothing came of it' } },
})

// ---------------------------------------------------------- peace and wars
const warOf = (s: WorldState, p: ChatProposal) => (p.aboutId && s.wars[p.aboutId]?.active ? s.wars[p.aboutId] : null)
const warName = (s: WorldState, p: ChatProposal) => { const w = p.aboutId ? s.wars[p.aboutId] : null; return w ? `${N(s, w.attackerIds[0])} and ${N(s, w.defenderIds[0])}` : 'the warring parties' }
const backing = (p: ChatProposal, parties: string[]) => { const l = Object.entries(p.answers).filter(([id, a]) => !parties.includes(id) && a.answer !== 'pending'); return l.length ? clamp((l.filter(([, a]) => a.answer === 'accept').length - l.filter(([, a]) => a.answer === 'reject').length) * 0.03, -0.1, 0.2) : 0 }
function judgeCeasefire(s: WorldState, c: Chat, p: ChatProposal, id: string): Judged {
  const w = warOf(s, p)
  if (!w) return no(s, c, id, 'the fighting is already over', 'the war is over')
  const parties = [...w.attackerIds, ...w.defenderIds]
  const own = parties.includes(id)
  const v = stanceOn(s, id, { kind: 'ceasefire', proposerId: p.fromId, sideA: w.attackerIds, sideB: w.defenderIds }, hash01(`${id}|${w.id}|${Math.floor(s.turn / 20)}`))
  // Enemies stop for a reason: exhaustion, a mediator they trust, the weight
  // of those who stand behind the proposal. A refusal is not forgotten at once.
  const refused = c.proposals.some((x) => x.id !== p.id && x.action === 'ceasefire' && x.aboutId === p.aboutId && x.answers[id]?.answer === 'reject' && s.turn - x.answers[id].turn < 20)
  const score = v.score + (own ? -0.24 + clamp(opinionOf(s, id, p.fromId) / 220, -0.25, 0.2) + clamp((s.turn - w.startTurn) / 900, 0, 0.15) - (refused ? 0.1 : 0) + backing(p, parties) + (c.marks['compromise|war'] != null && s.turn - c.marks['compromise|war'] < 30 ? 0.08 : 0) : 0)
  if (own && (w.ceasefireUntil ?? -1) > s.turn) return yes(s, c, id, 'the guns are already silent, and we will keep it that way', 'already in force')
  return score > 0.05 ? yes(s, c, id, own ? (v.reason === 'needs an end to the fighting' ? 'our people need an end to the fighting' : 'we are ready to stop if the other side does the same') : pickOf(id, ['we support an end to the fighting', 'every day without shelling is a day won', 'six months of quiet would give the diplomats a chance', 'it is not peace, but it is a beginning']), v.reason, Math.abs(score - 0.05) * 1.5)
    : no(s, c, id, own ? (v.reason.includes('winning') ? 'we will not stop now and give the enemy time to recover' : 'a ceasefire now would only freeze an injustice') : (() => { const x = sideIn(s, id, w); return x.side ? `we fear that a pause would help ${N(s, x.enemy)} more than ${N(s, x.side)}` : 'this war will not be ended by a pause' })(), v.reason, Math.abs(score - 0.05) * 1.5)
}
function concludeCeasefire(s: WorldState, c: Chat, p: ChatProposal, yesIds: string[], turn: number): Done {
  const w = warOf(s, p)
  if (!w) return { ok: false, text: 'The war is already over.' }
  const [a, b] = [w.attackerIds[0], w.defenderIds[0]]
  const agreed = (x: string) => x === p.fromId || yesIds.includes(x)
  if (!agreed(a) || !agreed(b)) {
    const missing = [a, b].filter((x) => !agreed(x))
    return { ok: false, text: `No ceasefire: ${listed(missing.map((x) => N(s, x)))} ${missing.some((x) => !(x in p.answers)) ? 'did not take part or did not agree' : 'did not agree'}.` }
  }
  w.ceasefireUntil = turn + 60
  w.offensive = null
  const me = p.fromId
  for (const x of [a, b]) if (x !== me) { adjustOpinion(s, x, me, 4); remember(s, x, me, 'support', 5, x === a || x === b ? 'Brought about a ceasefire' : 'Worked for peace', turn) }
  both(s, a, b, 3)
  pushNews(s, turn, withArticles(`${N(s, a)} and ${N(s, b)} Agree to a Ceasefire`), withArticles(`After talks opened by ${N(s, me)} with ${c.memberIds.length} ${c.memberIds.length === 1 ? 'government' : 'governments'}, the fighting between ${N(s, a)} and ${N(s, b)} is to stop for six months. The occupied land stays as it is until a peace treaty is signed.`), [...new Set([me, a, b])], { category: 'war', importance: 'major', locationEntityId: a })
  return { ok: true, text: `Ceasefire between ${N(s, a)} and ${N(s, b)} for six months, if both keep to it.` }
}
/** Peace between two others, with the player as mediator. */
function judgeMediation(s: WorldState, c: Chat, p: ChatProposal, id: string): Judged {
  const w = warOf(s, p)
  if (!w) return no(s, c, id, 'there is no war left to settle', 'the war is over')
  const [a, b] = [w.attackerIds[0], w.defenderIds[0]]
  if (id !== a && id !== b) return judgeCeasefire(s, c, p, id)
  const winner = w.warScore >= 0 ? a : b
  const terms = draftTerms(s, w, winner)
  if (id === winner) { const v = stanceOn(s, id, { kind: 'ceasefire', proposerId: p.fromId, sideA: w.attackerIds, sideB: w.defenderIds }, 0.5); return v.score > -0.45 ? yes(s, c, id, 'these terms secure what matters to us', 'the terms suit it', v.score + 0.45) : no(s, c, id, 'we can achieve more than that', 'expects to win more') }
  const v = evaluatePeace(s, w, id, terms)
  return v.accept || v.margin + backing(p, [a, b]) > 0 ? yes(s, c, id, 'it is a bitter peace, but it is a peace', v.reasons[0] ?? 'needs peace', Math.abs(v.margin)) : no(s, c, id, `we cannot sign this: ${listText(v.reasons.slice(0, 2)) || 'the terms are too hard'}`, v.reasons[0] ?? 'the terms are too hard', Math.abs(v.margin))
}
function concludePeace(s: WorldState, _c: Chat, p: ChatProposal, yesIds: string[], turn: number): Done {
  const w = warOf(s, p)
  if (!w) return { ok: false, text: 'The war is already over.' }
  const [a, b] = [w.attackerIds[0], w.defenderIds[0]]
  if (!yesIds.includes(a) || !yesIds.includes(b)) return { ok: false, text: `No peace: ${listed([a, b].filter((x) => !yesIds.includes(x)).map((x) => N(s, x)))} did not agree.` }
  const winner = w.warScore >= 0 ? a : b
  const t = applyPeace(s, w, winner, draftTerms(s, w, winner), turn)
  if (!t) return { ok: false, text: 'The treaty could not be concluded.' }
  for (const x of [a, b]) { adjustOpinion(s, x, p.fromId, 5); remember(s, x, p.fromId, 'support', 7, 'Mediated the peace treaty', turn) }
  return { ok: true, text: `Peace treaty between ${N(s, a)} and ${N(s, b)}, mediated by ${N(s, p.fromId)}.` }
}

const crisisBetween = (s: WorldState, a: string, b: string) => Object.values(s.sim!.crises).find((c) => c.status === 'active' && c.partyIds.includes(a) && c.partyIds.includes(b)) ?? null
export const WARNINGS: Form[] = [{ id: 'forces', label: 'Military threat or build-up' }, { id: 'neighbour', label: 'Pressure on another country' }, { id: 'sanctions', label: 'Sanctions against us' }, { id: 'interference', label: 'Interference in our affairs' }]
export const SUMMITS: Form[] = (Object.keys(CONFERENCE_LABEL) as ConferenceKind[]).map((id) => ({ id, label: CONFERENCE_LABEL[id] }))
export const ORGS: Form[] = [{ id: 'security', label: 'Security organization' }, { id: 'defense', label: 'Defence alliance' }, { id: 'trade', label: 'Trade agreement for all members' }, { id: 'economic_union', label: 'Economic union' }, { id: 'regional', label: 'Regional organization' }, { id: 'energy', label: 'Energy partnership' }]
const warnsOf: Record<string, string> = { forces: 'your military build-up', neighbour: 'your pressure on', sanctions: 'your sanctions against us', interference: 'your interference in our internal affairs' }

export const ACTIONS: Record<ChatAction, Def> = {
  diplomatic: {
    label: 'Diplomatic agreement', group: 'Agreements', forms: [{ id: 'non_aggression', label: 'Non-aggression pact' }, { id: 'border', label: 'Settle a territorial dispute' }, { id: 'lift_sanctions', label: 'Lift sanctions on us' }, { id: 'un_support', label: 'Support for a UN Security Council seat' }, { id: 'recognize', label: 'Recognize our annexation' }],
    title: (_s, p) => ({ border: 'Settlement of the territorial dispute', lift_sanctions: 'Lifting of sanctions', un_support: 'Support for a Security Council seat', recognize: 'Recognition of the annexation' })[p.form ?? ''] ?? 'Non-aggression pact',
    say: (s, p) => ({ border: 'We propose to settle our territorial dispute by treaty.', lift_sanctions: `We ask you to lift your sanctions on ${N(s, p.fromId)}.`, un_support: 'We ask for your support for a permanent seat on the UN Security Council.', recognize: 'We ask you to recognize our annexation.' })[p.form ?? ''] ?? 'We propose a non-aggression pact.',
    judge: judgeDeal, carry: carryDeal,
  },
  defense: {
    label: 'Military cooperation agreement', group: 'Peace and security', forms: [{ id: 'pact', label: 'Mutual defence agreement' }, { id: 'exercises', label: 'Joint military exercises' }, { id: 'base', label: 'Military base on their territory' }], weighty: true,
    title: (_s, p) => (p.form === 'exercises' ? 'Joint military exercises' : p.form === 'base' ? 'Military base agreement' : 'Mutual defence agreement'),
    say: (_s, p) => (p.form === 'exercises' ? 'We propose joint military exercises.' : p.form === 'base' ? 'We would like to establish a military base on your territory.' : 'We propose a mutual defence agreement: an attack on one of us would be an attack on both.'),
    judge: (s, c, p, id) => (p.form === 'exercises' ? joint('drill', 25, 'let us hold joint military exercises', 'joint military exercises').judge(s, c, p, id) : judgeDeal(s, c, p, id)),
    carry: (s, p, id, t) => (p.form === 'exercises' ? joint('drill', 25, 'let us hold joint military exercises', 'joint military exercises').carry(s, p, id, t) : carryDeal(s, p, id, t)),
  },
  partnership: {
    label: 'Economic partnership', group: 'Agreements', forms: [{ id: 'trade', label: 'Trade agreement' }, { id: 'technology', label: 'Technology partnership' }, { id: 'union', label: 'Economic union' }],
    title: (_s, p) => (p.form === 'union' ? 'Economic union' : p.form === 'technology' ? 'Technology partnership' : 'Trade agreement'),
    say: (_s, p) => (p.form === 'union' ? 'We propose an economic union between our countries.' : p.form === 'technology' ? 'We propose a technology partnership between our research institutes.' : 'We propose a trade agreement that opens our markets to each other.'),
    judge: judgeDeal, carry: carryDeal,
  },
  ask_aid: { label: 'Request financial assistance', group: 'Help', needs: ['usd'], title: (_s, p) => `Request for ${usdText(p.usd ?? 0)} in assistance`, say: (_s, p) => `We ask you for financial assistance of ${usdText(p.usd ?? 0)}.`, judge: judgeDeal, carry: carryDeal },
  offer_aid: { label: 'Offer financial assistance', group: 'Help', needs: ['usd'], title: (_s, p) => `Offer of ${usdText(p.usd ?? 0)} in assistance`, say: (_s, p) => `We offer you financial assistance of ${usdText(p.usd ?? 0)}.`, judge: judgeDeal, carry: carryDeal },
  meeting: {
    label: 'Propose a meeting', group: 'Contacts', forms: [{ id: 'talks', label: 'Meeting of the leaders' }, { id: 'border', label: 'Emergency meeting on the border' }],
    title: (_s, p) => (p.form === 'border' ? 'Emergency border meeting' : 'Meeting of the leaders'), say: (_s, p) => (p.form === 'border' ? 'We propose an emergency meeting on the situation at our border.' : 'We propose a personal meeting of our leaders.'),
    judge: (s, c, p, id) => {
      const o = opinionOf(s, id, p.fromId)
      const last = s.sim!.nations[id]?.bonuses[`met_${p.fromId}`]
      if (last != null && s.turn - last < 30) return no(s, c, id, 'our leaders met only a short while ago', 'met recently')
      const need = -45 - (doctrineFor(s.entities[id]).diplomacy - 0.5) * 50 - (p.form === 'border' ? 15 : 0)
      if (atWarTogether(s, id, p.fromId) && o < -80) return no(s, c, id, 'there will be no photographs of handshakes while our soldiers are dying', 'at war')
      return o >= need ? yes(s, c, id, o < -10 ? 'we have much to disagree about, which is a reason to meet' : 'there is a lot to talk about', 'is ready to talk', (o - need) / 60) : no(s, c, id, 'we do not see what a meeting would achieve at present', 'relations are too poor', (need - o) / 60)
    },
    carry: (s, p, id, turn) => meet(s, p.fromId, id, turn),
  },
  deescalate: {
    label: 'Request military de-escalation', group: 'Peace and security', title: () => 'Military de-escalation', say: (s) => `We ask you to stand down your forces${s.entities[s.playerEntityId].military.mobilizationLevel > 30 ? ', and we are ready to do the same' : ''}.`,
    judge: (s, c, p, id) => {
      const e = s.entities[id]
      const d = doctrineFor(e)
      if (e.military.mobilizationLevel <= 14) return yes(s, c, id, 'our forces are at their normal peacetime readiness, and there they will stay', 'already at peacetime readiness')
      if (Object.values(s.wars).some((w) => w.active && [...w.attackerIds, ...w.defenderIds].includes(id))) return no(s, c, id, 'we are at war. Our forces stay where they are', 'at war')
      const mine = s.entities[p.fromId].military.mobilizationLevel
      const score = 0.12 + opinionOf(s, id, p.fromId) / 160 + (d.diplomacy - 0.5) * 0.5 - (d.aggression - 0.5) * 0.6 - threatOf(s, id, p.fromId).value / 260 - (mine > 40 ? 0.12 : 0)
      return score > 0 ? yes(s, c, id, mine > 30 ? 'if you do the same, there is no reason for either of us to keep our finger on the trigger' : 'our readiness was a precaution, not a threat', 'was only a precaution', score * 2) : no(s, c, id, mine > 40 ? 'your own forces are mobilized. You go first' : 'we will lower our guard when the danger is gone', 'does not feel safe enough', -score * 2)
    },
    carry: (s, p, id) => {
      const e = s.entities[id]
      const from = e.military.mobilizationLevel
      if (from <= 14) return { ok: true, text: `${N(s, id)} confirms that its forces are at peacetime readiness.` }
      e.military.mobilizationLevel = Math.max(10, round(from * 0.5, 1))
      const me = s.entities[p.fromId]
      if (me.military.mobilizationLevel > 30) me.military.mobilizationLevel = Math.max(10, round(me.military.mobilizationLevel * 0.7, 1))
      const c = crisisBetween(s, id, p.fromId)
      if (c) c.escalation = clamp(c.escalation - 12, 0, 100)
      both(s, id, p.fromId, 2)
      return { ok: true, text: `${N(s, id)} lowers its military readiness from ${Math.round(from)}% to ${Math.round(e.military.mobilizationLevel)}%.` }
    },
  },
  ceasefire: { label: 'Ceasefire', group: 'Peace and security', needs: ['war'], weighty: true, title: (s, p) => `Ceasefire between ${warName(s, p)}`, say: (s, p) => `We propose a ceasefire of six months between ${warName(s, p)}, along the present lines.`, judge: judgeCeasefire, conclude: concludeCeasefire },
  peace: {
    label: 'Peace treaty', group: 'Peace and security', needs: ['war'], weighty: true, title: (s, p) => `Peace treaty between ${warName(s, p)}`,
    say: (s, p) => { const w = warOf(s, p); const mine = w && [...w.attackerIds, ...w.defenderIds].includes(p.fromId); const by = w ? (mine ? p.fromId : w.warScore >= 0 ? w.attackerIds[0] : w.defenderIds[0]) : p.fromId; return w ? `We propose a peace treaty between ${warName(s, p)}: ${describe(s, newDeal('peace', by, by === w.attackerIds[0] ? w.defenderIds[0] : w.attackerIds[0], { terms: draftTerms(s, w, by) })).replace(/^peace: /, '')}.` : 'We propose peace.' },
    judge: (s, c, p, id) => (openWar(s, p.fromId, id) && (!p.aboutId || [...(s.wars[p.aboutId]?.attackerIds ?? []), ...(s.wars[p.aboutId]?.defenderIds ?? [])].includes(p.fromId)) ? judgeDeal(s, c, p, id) : judgeMediation(s, c, p, id)),
    carry: (s, p, id, turn) => (openWar(s, p.fromId, id) ? carryDeal(s, p, id, turn) : { ok: true, text: '' }),
    conclude: (s, c, p, yesIds, turn) => { const w = p.aboutId ? s.wars[p.aboutId] : null; return w && [...w.attackerIds, ...w.defenderIds].includes(p.fromId) ? { ok: !w.active, text: '' } : concludePeace(s, c, p, yesIds, turn) },
  },
  guarantee: {
    label: 'Security guarantee', group: 'Peace and security', forms: [{ id: 'ask', label: 'Request a guarantee for us' }, { id: 'offer', label: 'Guarantee their security' }], weighty: true,
    title: (_s, p) => (p.form === 'offer' ? 'Security guarantee for the others' : 'Security guarantee for us'), say: (_s, p) => (p.form === 'offer' ? 'We offer to guarantee your security: if you are attacked, we will come to your help.' : 'We ask you to guarantee our security.'), judge: judgeDeal, carry: carryDeal,
  },
  intelligence: { label: 'Intelligence-sharing agreement', group: 'Peace and security', title: () => 'Sharing of intelligence', say: () => 'We propose that our intelligence services share what they know about common threats.', ...joint('intel', 40, 'let us share intelligence with each other', 'sharing intelligence') },
  culture: { label: 'Cultural exchange program', group: 'Contacts', title: () => 'Cultural exchange program', say: () => 'We propose an exchange program for students, artists and athletes.', ...joint('people', 0, 'let us start a cultural exchange', 'exchanges between our people') },
  infrastructure: { label: 'Joint infrastructure project', group: 'Agreements', title: () => 'Joint infrastructure project', say: () => 'We propose to plan and pay for an infrastructure project together.', ...joint('link', 15, 'let us build infrastructure together', 'a joint infrastructure project') },
  summit: {
    label: 'International summit', group: 'Contacts', forms: SUMMITS, title: (_s, p) => CONFERENCE_LABEL[(p.form ?? 'economic') as ConferenceKind], say: (s, p) => `We invite you to ${/^[aeiou]/i.test(CONFERENCE_LABEL[(p.form ?? 'economic') as ConferenceKind]) ? 'an' : 'a'} ${CONFERENCE_LABEL[(p.form ?? 'economic') as ConferenceKind].toLowerCase()} in ${s.entities[p.fromId].capital} next month.`,
    judge: (s, c, p, id) => { const v = stanceOn(s, id, { kind: 'attend', hostId: p.fromId, conference: p.form ?? 'economic' }, hash01(`${id}|${p.id}`)); const foe = p.toIds.find((x) => x !== id && atWarTogether(s, id, x)); const cool = foe && p.form !== 'peace' ? 0.45 * (1.4 - doctrineFor(s.entities[id]).diplomacy) : 0; const score = v.score - cool - (doctrineFor(s.entities[id]).aggression > 0.6 ? 0.1 : 0); return score > 0.05 ? yes(s, c, id, score > 0.4 ? pickOf(id, ['our leader will come in person', 'we will gladly come', 'we have been waiting for such a meeting']) : pickOf(id, ['we will send a delegation', 'our foreign minister will attend', 'we will come and listen']), 'accepts the invitation', score) : no(s, c, id, cool > 0.1 ? `we will not sit at one table with ${N(s, foe!)}` : pickOf(id, ['we expect nothing from it but speeches', 'our calendar does not allow it', 'we do not see our interests on the agenda']), cool > 0.1 ? `will not sit with ${N(s, foe!)}` : v.reason === 'accepts the invitation' ? 'expects little from it' : v.reason, -score) },
    conclude: (s, _c, p, yesIds, turn) => {
      if (!yesIds.length) return { ok: false, text: 'Nobody accepted the invitation. The summit will not take place.' }
      const conf = organizeConference(s, p.fromId, conferenceKind(p.form), yesIds, turn, () => 0.5, undefined, yesIds)
      return { ok: true, text: `${conf.title}: ${yesIds.length} ${yesIds.length === 1 ? 'country' : 'countries'} will come (${some(s, yesIds)}). It opens in a month; the agenda: ${listed(conf.agenda.map((x) => x[0].toLowerCase() + x.slice(1)))}.` }
    },
  },
  organization: {
    label: 'Found an international organization', group: 'Agreements', forms: ORGS, needs: ['name'], weighty: true, title: (_s, p) => `Founding of the ${p.name ?? 'new organization'}`.replace('the The', 'the'), say: (_s, p) => `We propose to found the ${(p.name ?? 'new organization').replace(/^the /i, '')} together: ${ORGS.find((o) => o.id === p.form)?.label.toLowerCase() ?? 'an international organization'}.`,
    judge: (s, c, p, id) => {
      const v = stanceOn(s, id, { kind: 'found', founderId: p.fromId, orgKind: p.form ?? 'security' }, hash01(`${id}|${p.id}`))
      // Nobody joins a club with an enemy in it.
      const foe = activeMembers(s, c).find((x) => x !== id && p.toIds.includes(x) && p.answers[x]?.answer !== 'reject' && (atWarTogether(s, id, x) || (p.form === 'defense' && opinionOf(s, id, x) < -50)))
      if (foe) return no(s, c, id, `we will not sit in one organization with ${N(s, foe)}`, `will not join with ${N(s, foe)}`)
      if (p.form === 'defense' && doctrineFor(s.entities[id]).neutral) return no(s, c, id, 'neutrality rules out an alliance', 'neutral')
      const score = v.score - (p.form === 'defense' ? 0.15 : p.form === 'economic_union' ? 0.12 : 0)
      return score > 0.08 ? yes(s, c, id, 'we share the aims and want to be there from the start', v.reason, score - 0.08) : no(s, c, id, 'we do not see what we would gain from it', v.reason, 0.08 - score)
    },
    conclude: (s, _c, p, yesIds, turn) => {
      if (yesIds.length < 1) return { ok: false, text: 'Nobody wants to join. The organization is not founded.' }
      const r = foundOrganization(s, p.fromId, (p.name ?? 'New Partnership').replace(/^the /i, ''), (p.form ?? 'security') as IntlOrgKind, yesIds, turn, () => 0.5, yesIds)
      return r.org ? { ok: true, text: `${r.org.name} founded with ${some(s, r.joined.filter((x) => x !== p.fromId))}.` } : { ok: false, text: 'The organization could not be founded.' }
    },
  },
  sanctions: {
    label: 'Joint sanctions', group: 'Peace and security', needs: ['country'], weighty: true, title: (s, p) => `Joint sanctions against ${N(s, p.aboutId)}`, say: (s, p) => `We propose joint sanctions against ${N(s, p.aboutId)}.`,
    judge: (s, c, p, id) => {
      const x = p.aboutId!
      if (id === x) return no(s, c, id, 'we take note of who proposes this, and we will remember who agrees', 'the target')
      if (isSanctioning(s, id, x)) return yes(s, c, id, `our own sanctions against ${N(s, x)} are already in force`, 'already sanctions it')
      if (areAllied(s, id, x)) return no(s, c, id, `${N(s, x)} is our ally`, `allied with ${N(s, x)}`)
      const v = stanceOn(s, id, { kind: 'sanctions', proposerId: p.fromId, targetId: x }, hash01(`${id}|${x}`))
      const score = v.score + opinionOf(s, id, p.fromId) / 300 + backing(p, []) * 0.7
      return score > 0.12 ? yes(s, c, id, `we share your view of ${N(s, x)}`, v.reason, score - 0.12) : no(s, c, id, v.reason === 'depends on its trade' ? `we depend on trade with ${N(s, x)}` : score > -0.2 ? 'we are not convinced that sanctions would change anything' : `we have no reason to punish ${N(s, x)}`, v.reason, 0.12 - score)
    },
    carry: (s, p, id) => {
      const x = p.aboutId!
      if (!isSanctioning(s, id, x)) { applySanction(s, id, x); adjustOpinion(s, x, id, -20); adjustOpinion(s, x, p.fromId, -4) }
      return { ok: true, text: `${N(s, id)} imposes sanctions on ${N(s, x)}.` }
    },
  },
  warning: {
    label: 'Diplomatic warning', group: 'Peace and security', forms: WARNINGS, title: () => 'Diplomatic warning', say: (s, p) => `${N(s, p.fromId)} formally warns you: ${p.form === 'neighbour' ? `${warnsOf.neighbour} ${p.aboutId ? N(s, p.aboutId) : 'your neighbours'}` : warnsOf[p.form ?? 'forces']} must stop. We will not stand by if it goes on.`,
    judge: (s, _c, p, id) => {
      const d = doctrineFor(s.entities[id])
      const ratio = militaryStrength(s.entities[p.fromId]) / Math.max(1, militaryStrength(s.entities[id]))
      const pals = Object.values(s.treaties).some((t) => t.active && ['defense_pact', 'guarantee'].includes(t.type) && t.memberIds.includes(id) && !t.memberIds.includes(p.fromId))
      const score = clamp(Math.log10(Math.max(0.02, ratio)) * 0.3, -0.4, 0.5) + opinionOf(s, id, p.fromId) / 300 + (conductOf(s, p.fromId).credibility - 60) / 250 - (d.aggression - 0.4) * 0.6 - (pals ? 0.12 : 0) - (p.form === 'sanctions' ? 0.15 : 0)
      return score > 0.05 ? { answer: 'accept', reason: 'takes the warning seriously', text: 'We take note of your concern. We do not want this to go further, and we will act accordingly.', margin: 1 }
        : { answer: 'reject', reason: ratio < 1 ? 'does not feel impressed' : 'will not give way under pressure', text: `${voice(s, id, 'defy', 'warn')}${pals ? ' We do not stand alone.' : ''}`, margin: 1 }
    },
    carry: (s, p, id, turn) => {
      const e = s.entities[id]
      if (p.form === 'sanctions') { if (s.sanctions[`SANC-${id}-${p.fromId}`]) { delete s.sanctions[`SANC-${id}-${p.fromId}`]; return { ok: true, text: `${N(s, id)} lifts its sanctions on ${N(s, p.fromId)}.` } } return { ok: true, text: `${N(s, id)} has no sanctions against us.` } }
      const c = p.form === 'neighbour' && p.aboutId ? crisisBetween(s, id, p.aboutId) : crisisBetween(s, id, p.fromId)
      if (c) c.escalation = clamp(c.escalation - 10, 0, 100)
      const from = e.military.mobilizationLevel
      if (from > 15) e.military.mobilizationLevel = Math.max(10, round(from * 0.7, 1))
      if (p.form === 'neighbour' && p.aboutId && s.entities[p.aboutId]) { adjustOpinion(s, p.aboutId, p.fromId, 5); remember(s, p.aboutId, p.fromId, 'support', 5, `Warned ${N(s, id)} on our behalf`, turn) }
      return { ok: true, text: `${N(s, id)} gives way${from > 15 ? `: its readiness goes from ${Math.round(from)}% to ${Math.round(e.military.mobilizationLevel)}%` : ''}${c ? '; the crisis eases' : ''}.` }
    },
  },
  state_visit: {
    label: 'Invitation to a state visit', group: 'Contacts', title: () => 'Official state visit', say: (s, p) => `We invite your leader to an official state visit in ${s.entities[p.fromId].capital}.`,
    judge: (s, c, p, id) => {
      const why = visitProblem(s, id, p.fromId)
      if (why) return no(s, c, id, why.replace(/^the two countries are/, 'our countries are'), why)
      if (lifeOf(s).visits.some((v) => v.guestId === id && v.hostId === p.fromId && (v.status === 'planned' || (v.status === 'done' && s.turn - v.turn < 120)))) return no(s, c, id, 'our leader has been your guest recently, or will be soon', 'visited recently')
      return trust(s, c, id, 0, 'a state visit')
    },
    carry: (s, p, id, turn) => { const v = planVisit(s, id, p.fromId, turn + 10); return { ok: true, text: `${v.guest}, will come on a state visit next month.` } },
  },
  /** Only other governments ask for this (advance.ts). */
  support: { label: 'Support in a crisis', group: 'Help', title: (s, p) => `Support against ${N(s, p.aboutId)}`, say: (s, p) => `We ask you to stand by us against ${N(s, p.aboutId)}.`, judge: (s, c, _p, id) => no(s, c, id, 'we cannot decide this here') },
}
const conferenceKind = (f: string | null): ConferenceKind => ((f && f in CONFERENCE_LABEL ? f : 'economic') as ConferenceKind)

/** A meeting of two leaders: what comes of it depends on the two. */
export function meet(s: WorldState, a: string, b: string, turn: number): Done {
  const fit = rapport(s, a, b)
  const gain = round(clamp(3 + fit / 25 + (opinionOf(s, b, a) < -20 ? 1 : 0), 0.5, 7), 1)
  both(s, a, b, gain)
  remember(s, b, a, 'support', 2, 'Met our leader for talks', turn)
  for (const [x, y] of [[a, b], [b, a]]) if (s.sim!.nations[x]) s.sim!.nations[x].bonuses[`met_${y}`] = turn
  const c = crisisBetween(s, a, b)
  if (c) c.escalation = clamp(c.escalation - 10, 0, 100)
  return { ok: true, text: `The leaders of ${N(s, a)} and ${N(s, b)} met. ${fit > 25 ? 'They got on well' : fit < -25 ? 'The atmosphere was frosty, but they talked' : 'The talks were businesslike'}${c ? ', and the crisis between them has eased' : ''}. Relations +${gain}.` }
}

// --------------------------------------------------------- making proposals
/** Why the player cannot make this proposal here, or null. */
export function actionProblem(s: WorldState, c: Chat, input: ActionInput): string | null {
  const d = ACTIONS[input.action]
  const to = input.toIds.filter((x) => activeMembers(s, c).includes(x))
  if (!to.length) return 'Choose at least one country.'
  if (d.needs?.includes('usd') && !(input.usd && input.usd >= 1e6)) return 'Name a sum of at least $1 million.'
  if (input.action === 'offer_aid' && (input.usd ?? 0) * to.length > Math.max(0, s.entities[s.playerEntityId].economy.treasuryUsd)) return `Our treasury does not hold ${usdText((input.usd ?? 0) * to.length)}.`
  if (d.needs?.includes('war') && !(input.aboutId && s.wars[input.aboutId]?.active)) return 'Choose the war.'
  if (d.needs?.includes('country') && !(input.aboutId && s.entities[input.aboutId] && input.aboutId !== s.playerEntityId)) return 'Choose the country.'
  if (d.needs?.includes('name') && !input.name?.trim()) return 'Give the organization a name.'
  if (input.action === 'warning' && input.form === 'neighbour' && !(input.aboutId && s.entities[input.aboutId])) return 'Choose the country under pressure.'
  if (c.proposals.some((p) => p.status === 'open' && p.fromId === s.playerEntityId && p.action === input.action && p.form === (input.form ?? null) && p.aboutId === (input.aboutId ?? null) && to.every((x) => p.answers[x]?.answer === 'pending'))) return 'This proposal is already waiting for an answer.'
  return null
}

/** The player puts a formal proposal to some or all in the conversation. */
export function propose(s: WorldState, chatId: string, input: ActionInput, turn: number, said?: ChatMessage): ChatProposal | null {
  const c = chatsOf(s)[chatId]
  if (!c || actionProblem(s, c, input)) return null
  const me = s.playerEntityId
  const toIds = input.toIds.filter((x) => activeMembers(s, c).includes(x))
  const d = ACTIONS[input.action]
  s.sim!.nextId += 1
  const p: ChatProposal = { id: `PR${s.sim!.nextId.toString(36)}`, action: input.action, form: input.form ?? d.forms?.[0].id ?? null, fromId: me, toIds, turn, title: '', usd: input.usd ?? null, aboutId: input.aboutId ?? null, name: input.name?.trim().slice(0, 60) || null, answers: {}, status: 'open', result: null }
  p.title = d.title(s, p)
  if (!c.group) talkWith(s, toIds[0]).chatId = c.id
  c.proposals.push(p)
  if (said) said.proposalId = p.id
  else post(c, me, d.say(s, p), turn, { to: toIds.length === activeMembers(s, c).length ? [] : toIds, proposalId: p.id })
  c.archived = false
  if (input.action === 'warning') for (const id of toIds) { adjustOpinion(s, id, me, -4); remember(s, id, me, 'threat', -4, 'Gave us a formal warning', turn) }
  // Parties to a war hear the others first; their backing counts.
  const w = p.aboutId ? s.wars[p.aboutId] : null
  const late = new Set(w ? [...w.attackerIds, ...w.defenderIds] : [])
  const order = [...toIds].sort((a, b) => Number(late.has(a)) - Number(late.has(b)) || s.entities[b].economy.gdpUsd - s.entities[a].economy.gdpUsd)
  let spoken = 0
  const done: string[] = []
  const news = s.news.length
  for (const id of order) {
    const v = ACTIONS[p.action].judge(s, c, p, id)
    const wait = d.weighty && v.answer !== 'modify' && (v.margin ?? 1) < 0.22 && hash01(`${id}|${p.id}|wait`) < 0.8
    if (wait) {
      p.answers[id] = { answer: 'pending', reason: 'is still deliberating', turn, due: turn + 1 + Math.floor(hash01(`${id}|${p.id}|due`) * 4), counter: null }
      if (!c.group || spoken < 5) { post(c, id, deliberating(s, id), turn, { to: [me], replyTo: null, proposalId: null, mood: 'open' }); spoken += 1 }
      continue
    }
    settleAnswer(s, c, p, id, v, turn, !c.group || spoken < 6, done)
    spoken += 1
  }
  oneStory(s, news, p, turn)
  report(s, c, p, done, order.length, spoken, turn)
  finishIfAnswered(s, c, p, turn)
  return p
}
const deliberating = (s: WorldState, id: string): string => {
  const g = s.entities[id].government.type
  return g === 'democracy' ? 'This is not a decision for one afternoon. Our cabinet will discuss it, and you will have our answer in the coming days.' : g === 'monarchy' ? 'We will take counsel on this and send our answer shortly.' : 'The leadership will examine your proposal. You will hear from us soon.'
}
/** Writes down one government's answer and, if it is a yes, carries it out. */
function settleAnswer(s: WorldState, c: Chat, p: ChatProposal, id: string, v: Judged, turn: number, aloud: boolean, done: string[]): void {
  const a: ChatAnswer = { answer: v.answer, reason: v.reason, turn, due: null, counter: v.counter ?? null }
  p.answers[id] = a
  const me = p.fromId
  const isDeal = v.counter || ['diplomatic', 'partnership', 'ask_aid', 'offer_aid', 'guarantee'].includes(p.action) || (p.action === 'defense' && p.form !== 'exercises')
  let text = v.text
  if (v.answer === 'accept' && ACTIONS[p.action].carry) {
    const r = ACTIONS[p.action].carry!(s, p, id, turn)
    if (r.ok) { if (r.text) done.push(r.text) } else { a.answer = 'reject'; a.reason = r.text; text = `We would agree, but it cannot be carried out: ${r.text}. Nothing has been concluded.` }
  } else if (v.answer === 'modify' && v.counter) {
    // In private talks the terms can also be discussed in words.
    if (!c.group) talkWith(s, id).open = v.counter
    record(s, dealOf(s, p, id), 'countered', turn, `${N(s, id)} answered with its own terms: ${describe(s, v.counter)}`)
  } else if (v.answer === 'reject' && isDeal) {
    const d = dealOf(s, p, id)
    record(s, d, 'rejected', turn, `${N(s, id)} refused: ${v.reason}`)
    talkWith(s, id).refused[d.kind] = turn
  }
  if (p.action === 'warning' && a.answer === 'reject') s.entities[id].military.mobilizationLevel = clamp(s.entities[id].military.mobilizationLevel + 4, 0, 100)
  if (aloud) post(c, id, text, turn, { to: [me], mood: a.answer === 'accept' ? 'agree' : a.answer === 'reject' ? 'object' : 'open' })
}
function report(s: WorldState, c: Chat, p: ChatProposal, done: string[], total: number, spoken: number, turn: number): void {
  if (done.length) post(c, 'record', done.length > 6 ? `In force: ${p.title.toLowerCase()} with ${some(s, Object.entries(p.answers).filter(([, a]) => a.answer === 'accept').map(([id]) => id))}.` : `In force: ${done.map((x) => x.replace(/\.$/, '')).join('; ')}.`, turn, { proposalId: p.id })
  if (c.group && total > spoken) return
  if (c.group && total > 6) {
    const k = (v: ChatAnswer['answer']) => Object.values(p.answers).filter((a) => a.answer === v).length
    post(c, 'note', `${p.title}: ${([['accept', 'accepted'], ['reject', 'refused'], ['modify', 'want other terms'], ['pending', 'still deliberating']] as const).filter(([a]) => k(a)).map(([a, w]) => `${k(a)} ${w}`).join(', ')}.`, turn, { proposalId: p.id })
  }
}
/** Everyone has answered: what needs all of them is now concluded. */
function finishIfAnswered(s: WorldState, c: Chat, p: ChatProposal, turn: number): void {
  if (p.status !== 'open' || Object.values(p.answers).some((a) => a.answer === 'pending')) return
  const yesIds = p.toIds.filter((x) => p.answers[x]?.answer === 'accept' && living(s, x))
  const d = ACTIONS[p.action]
  if (p.action === 'peace' && Object.values(p.answers).some((a) => a.answer === 'modify')) return
  if (d.conclude) {
    const r = d.conclude(s, c, p, yesIds, turn)
    p.status = r.ok ? 'done' : 'failed'
    p.result = r.text || null
    if (r.text) post(c, r.ok ? 'record' : 'note', r.ok ? `In force: ${r.text}` : r.text, turn, { proposalId: p.id })
  } else if (Object.values(p.answers).some((a) => a.answer === 'modify')) return
  else p.status = yesIds.length ? 'done' : 'failed'
  if (p.status === 'done' && p.action === 'sanctions') pushNews(s, turn, withArticles(`Joint Sanctions Against ${N(s, p.aboutId)}`), withArticles(`At the initiative of ${N(s, p.fromId)}, ${some(s, yesIds)} ${yesIds.length === 1 ? 'has' : 'have'} agreed on sanctions against ${N(s, p.aboutId)}.`), [p.fromId, p.aboutId!, ...yesIds.slice(0, 4)], { category: 'diplomacy', importance: 'major' })
}

/** Each round: governments that needed time give their answer. */
export function answerPending(s: WorldState, c: Chat, turn: number, aloud: (id: string, text: string, mood: 'agree' | 'object' | 'open') => void): void {
  for (const p of c.proposals) {
    if (p.status !== 'open' || p.fromId !== s.playerEntityId) continue
    const done: string[] = []
    const news = s.news.length
    let any = false
    for (const id of p.toIds) {
      const a = p.answers[id]
      if (a?.answer !== 'pending' || (a.due ?? 0) > turn) continue
      any = true
      if (!s.entities[id] || !living(s, id) || c.leftIds.includes(id)) { p.answers[id] = { ...a, answer: 'reject', reason: c.leftIds.includes(id) ? 'left the conversation' : 'no longer exists', turn, due: null }; continue }
      const v = ACTIONS[p.action].judge(s, c, p, id)
      const at = c.messages.length
      settleAnswer(s, c, p, id, v, turn, false, done)
      const b = p.answers[id]
      if (c.messages.length === at) aloud(id, `On the proposal "${p.title}": ${v.text}`, b.answer === 'accept' ? 'agree' : b.answer === 'reject' ? 'object' : 'open')
    }
    if (!any) continue
    oneStory(s, news, p, turn)
    if (done.length) post(c, 'record', done.length > 6 ? `In force: ${p.title} with ${done.length} more countries.` : `In force: ${done.map((x) => x.replace(/\.$/, '')).join('; ')}.`, turn, { proposalId: p.id })
    finishIfAnswered(s, c, p, turn)
  }
}

/** The player accepts or refuses the terms a government named, or the
 *  proposal a government made. */
export function answerTerms(s: WorldState, chatId: string, proposalId: string, countryId: string, accept: boolean, turn: number): void {
  const c = chatsOf(s)[chatId]
  const p = c && findProposal(c, proposalId)
  if (!c || !p) return
  const me = s.playerEntityId
  if (p.fromId !== me) { answerOffer(s, c, p, accept, turn); return }
  const a = p.answers[countryId]
  if (a?.answer !== 'modify' || !a.counter) return
  const X = N(s, countryId)
  const open = a.counter
  post(c, me, accept ? `We accept the terms of ${X}.` : `We cannot accept the terms of ${X}.`, turn, { to: [countryId], proposalId: p.id })
  a.counter = null
  a.turn = turn
  const t = s.sim!.talks?.[countryId]
  if (t?.open?.kind === open.kind) t.open = null
  if (accept && open.kind !== 'peace' && weighDeal(s, open, countryId).score < -0.12) { a.answer = 'reject'; a.reason = 'circumstances have changed'; post(c, countryId, 'Circumstances have changed since we named those terms, and we can no longer agree to them.', turn, { to: [me], mood: 'object' }) }
  else if (accept) {
    const r = signDeal(s, open, turn)
    a.answer = r.ok ? 'accept' : 'reject'
    a.reason = r.ok ? 'signed on its terms' : r.message
    post(c, countryId, r.ok ? `${voice(s, countryId, 'yes', 'terms')} The ${DEAL_NAME[open.kind]} is ${open.kind === 'aid' ? 'settled' : 'signed'}${open.conditions.length ? `, with ${listText(open.conditions.map((k) => conditionText(k, open)))}` : ''}.` : `It cannot be signed: ${r.message}.`, turn, { to: [me], mood: r.ok ? 'agree' : 'object' })
    if (r.ok) post(c, 'record', `In force: ${r.message}`, turn, { proposalId: p.id })
  } else { a.answer = 'reject'; a.reason = 'we did not accept its terms'; record(s, open, 'rejected', turn, `${N(s, me)} turned down: ${describe(s, open)}`) }
  if (!Object.values(p.answers).some((x) => x.answer === 'modify' || x.answer === 'pending')) p.status = Object.values(p.answers).some((x) => x.answer === 'accept') ? 'done' : 'failed'
}

/** A proposal another government made to the player. */
function answerOffer(s: WorldState, c: Chat, p: ChatProposal, accept: boolean, turn: number): void {
  const me = s.playerEntityId
  const by = p.fromId
  if (p.status !== 'open') return
  const X = N(s, by)
  post(c, me, accept ? 'We agree.' : 'We cannot do this at present.', turn, { to: [by], proposalId: p.id })
  if (!s.entities[by] || !living(s, by)) { p.status = 'failed'; return }
  const say = (t: string, mood: 'agree' | 'object' | 'open') => post(c, by, t, turn, { to: [me], mood })
  if (!accept) {
    p.answers[me] = { answer: 'reject', reason: 'declined', turn, due: null, counter: null }
    p.status = 'failed'
    say(p.action === 'support' || p.action === 'ask_aid' ? 'We had hoped for more from you. We will have to look for help elsewhere.' : 'We regret this. The offer can be made again when the time is better.', 'object')
    return
  }
  let r: Done
  if (p.action === 'meeting') r = meet(s, by, me, turn)
  else if (p.action === 'ask_aid') { const d = signDeal(s, newDeal('aid', me, by, { usd: p.usd, quantity: 1 }), turn); r = { ok: d.ok, text: d.message } }
  else if (p.action === 'summit') { const l = Object.values(s.entities).filter((e) => e.id !== by && e.id !== me && living(s, e.id)).map((e) => ({ id: e.id, v: opinionOf(s, e.id, by) + Math.log10(e.economy.gdpUsd / 1e10) * 15 })).sort((a, b) => b.v - a.v).slice(0, 9).map((x) => x.id); const conf = organizeConference(s, by, conferenceKind(p.form), [me, ...l], turn, () => 0.5, undefined, [me]); r = { ok: true, text: `We take part in the ${conf.title}: ${conf.participantIds.length} countries, in a month.` }; adjustOpinion(s, by, me, 4) }
  else if (p.action === 'support' && p.aboutId) {
    adjustOpinion(s, by, me, 8); remember(s, by, me, 'support', 10, `Stood by us against ${N(s, p.aboutId)}`, turn)
    adjustOpinion(s, p.aboutId, me, -7); remember(s, p.aboutId, me, 'dispute', -7, `Took the side of ${X} against us`, turn)
    const cr = crisisBetween(s, by, p.aboutId)
    if (cr) { cr.stances[me] = `backs:${by}`; if (!cr.participantIds.includes(me)) cr.participantIds.push(me); cr.escalation = clamp(cr.escalation + (militaryStrength(s.entities[me]) > militaryStrength(s.entities[p.aboutId]) ? -8 : 4), 0, 100) }
    r = { ok: true, text: `${N(s, me)} publicly backs ${X} against ${N(s, p.aboutId)}. ${N(s, p.aboutId)} will not forget it.` }
  } else r = { ok: false, text: 'this can no longer be arranged' }
  p.answers[me] = { answer: r.ok ? 'accept' : 'reject', reason: r.ok ? 'agreed' : r.text, turn, due: null, counter: null }
  p.status = r.ok ? 'done' : 'failed'
  p.result = r.text
  if (r.ok) { say(voice(s, by, 'yes', p.id).replace(/^.*(?:approved it|have our yes).*$/, 'We thank you. It will not be forgotten.'), 'agree'); post(c, 'record', `In force: ${r.text}`, turn, { proposalId: p.id }) } else post(c, 'note', `Nothing was concluded: ${r.text}.`, turn)
}

/** A proposal written out in the message ("We propose a trade agreement to
 *  all of you"). True if there was one. */
export function proposeFromText(s: WorldState, c: Chat, text: string, m: Matter, turn: number, mine: ChatMessage): boolean {
  if (!/\b(?:we|i|let us|let's)\b.*\b(?:propose|offer|suggest|invite|sign|conclude|found|ask|request)|^\s*(?:propose|offer|sign)\b|\blet(?:'s| us)\b/i.test(text) || (/\?\s*$/.test(text) && !/\b(?:would|will|can|could) you\b/i.test(text))) return false
  const all = activeMembers(s, c)
  const to = m.addressed.length ? m.addressed : all
  const go = (input: Omit<ActionInput, 'toIds'>, ids = to) => !!propose(s, c.id, { ...input, toIds: ids }, turn, mine)
  if (/\b(?:summit|conference)\b/i.test(text)) return go({ action: 'summit', form: conferenceKindFrom(text) }, all)
  if (/\bcease\s*-?fire|\btruce\b/i.test(text) && m.warId) return go({ action: 'ceasefire', aboutId: m.warId }, all)
  if (/\bpeace (?:treaty|agreement|deal)\b/i.test(text) && m.warId) return go({ action: 'peace', aboutId: m.warId }, all)
  if (/\bsanctions?\b/i.test(text) && !/lift|end|ease|remove|drop/i.test(text) && m.targetId) return go({ action: 'sanctions', aboutId: m.targetId }, to.filter((x) => x !== m.targetId))
  if (/\bcultur|\bstudent|\bexchange program/i.test(text)) return go({ action: 'culture' })
  if (/\bintelligence\b.*\bshar|\bshar\w*\b.*\bintelligence\b/i.test(text)) return go({ action: 'intelligence' })
  if (/\bexercises?\b|\bmanoeuvres\b|\bdrills?\b/i.test(text)) return go({ action: 'defense', form: 'exercises' })
  if (/\binfrastructure\b|\brailway|\bpipeline|\bbridge\b/i.test(text)) return go({ action: 'infrastructure' })
  if (/\bmeet(?:ing)?\b/i.test(text) && !(m.fresh && m.warId)) return go({ action: 'meeting' })
  if (m.named.length && !/\bto (?:all|each)\b/i.test(text)) return false
  const d = dealIn(s, text, s.playerEntityId, to[0])
  if (!d) return false
  const form = (Object.keys(FORM_DEAL) as string[]).find((k) => FORM_DEAL[k] === d.kind)
  if (d.kind === 'aid') return d.usd ? go({ action: d.quantity === 1 ? 'offer_aid' : 'ask_aid', usd: d.usd }) : false
  // A promise to fight for twenty countries is only made in so many words.
  if (d.kind === 'guarantee') return go({ action: 'guarantee', form: /\bguarantee (?:your|you\b|the (?:security|independence) of|all of your)|\b(?:protect|defend) (?:you|all of you|each of you)\b|\bguarantees? (?:to|for) (?:you|all of you|each of you)\b|\boffer\b.*\bguarantee/i.test(text) ? 'offer' : 'ask' })
  if (!form) return false
  return go({ action: ['pact', 'base'].includes(form) ? 'defense' : ['trade', 'union', 'technology'].includes(form) ? 'partnership' : 'diplomatic', form })
}

/** Countries asked to join: they weigh who is asking and who is there. */
export function inviteToChat(s: WorldState, chatId: string, ids: string[], turn: number): void {
  const c = chatsOf(s)[chatId]
  // What was said between two stays between two: the caller opens a new group.
  if (!c?.group) return
  const me = s.playerEntityId
  for (const id of ids) {
    if (id === me || !s.entities[id] || activeMembers(s, c).includes(id)) continue
    if (c.leftIds.includes(id) && opinionOf(s, id, me) < -40 && turn - (c.marks[`left|${id}`] ?? -99) < 20) { post(c, 'note', `${chatName(s, id)} does not want to return to this conversation for now.`, turn); continue }
    c.leftIds = c.leftIds.filter((x) => x !== id)
    if (!c.memberIds.includes(id)) c.memberIds.push(id)
    post(c, 'note', `${chatName(s, id)} has joined the conversation.`, turn)
  }
}
export function removeFromChat(s: WorldState, chatId: string, id: string, turn: number): void {
  const c = chatsOf(s)[chatId]
  if (!c?.group || !activeMembers(s, c).includes(id)) return
  c.leftIds.push(id)
  c.marks[`left|${id}`] = turn
  post(c, 'note', `${chatName(s, id)} was removed from the conversation.`, turn)
}
