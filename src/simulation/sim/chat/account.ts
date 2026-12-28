import type { Chat, War, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { adjustOpinion, isSanctioning } from '../../modules/diplomacy'
import { forcesOf } from '../../modules/military'
import { evaluatePeace, termText } from '../../modules/peace'
import { mainFear } from '../agreements'
import { usdText } from '../civicOrders'
import { hash01 } from '../ids'
import { opinionOf } from '../negotiation'
import { listed, nameOf } from '../order/base'
import { powerOf } from '../order/base'
import { areAllied, atWarTogether, memoriesOf, relationLevel, threatOf } from '../relations'
import { usedUp } from './phrases'
import { leaning } from './positions'
import { mark } from './store'
import type { Matter } from './topic'

/** A government explains itself: why it does what it does, what it would
 *  accept, how it takes a reproach. Every sentence is read from the state. */

export const COMPLAINT = /\bdisappoint|\bdissatisf|\bunhappy\b|\bangry\b|\bdispleas|\bfrustrat|\blet us down\b|\b(?:concerned|alarmed|worried) (?:about|by|at) (?:your\b|the (?:behaviou?r|conduct|actions?|polic\w+) of)|\bwe (?:deeply |strongly )?(?:regret|deplore|object to|protest against|resent)\b|\bwe expected (?:more|better)\b|\bnot (?:happy|satisfied|pleased) with\b/i
/** "What are your interests in ...?" */
export const INTERESTS = /\bwhat (?:are|is|do) (?:your|you\b.*\bwant\b)[^?]*?(?:interests?|ambitions?|goals?|priorit\w+|aims?|intentions?|plans?|want)\b|\bwhat (?:do|does) you(?:r country|r government)? want\b/i
export const WHY = /\bwhy\b.{5,}|\bexplain\b.{4,}|\bhow (?:do|can|could) you (?:justify|defend|explain)|\bwhat (?:is|was|are|were) (?:the|your) reasons?\b/i

const lower = (s: string) => s[0].toLowerCase() + s.slice(1)
const memory = (s: WorldState, id: string, x: string, sign: 1 | -1) => memoriesOf(s, id, x).find((m) => m.weight * sign >= 3 && /^[A-Z]\w+(?:ed|t|e|k|w)\b/.test(m.text) && !m.text.includes(nameOf(s, id)))

/** Why a government stands by a country, or does not. */
function whyFor(s: WorldState, id: string, x: string): string {
  const X = nameOf(s, x)
  const out: string[] = []
  const n = s.sim!.nations[id]
  if (areAllied(s, id, x)) out.push(`${X} is our ally, and we keep our commitments.`)
  if ((doctrineFor(s.entities[id]).protects ?? []).includes(x)) out.push(`Its security is tied to our own.`)
  if (n?.trade.importPartners.includes(x)) out.push(`We buy a good part of what we need from ${X}.`)
  else if (n?.trade.exportPartners?.includes(x)) out.push(`${X} is an important market for our companies.`)
  const m = memory(s, id, x, 1)
  if (m) out.push(`We also remember that ${X} ${lower(m.text)}.`)
  const foe = (doctrineFor(s.entities[id]).rivals ?? []).find((y) => s.entities[y] && opinionOf(s, x, y) < -30)
  if (foe) out.push(`And we both have our experience with ${nameOf(s, foe)}.`)
  const level = relationLevel(opinionOf(s, id, x)).toLowerCase()
  if (leaning(s, id, x) > 0.25) return [`We make no secret of it: our relations with ${X} are ${level}.`, ...out.slice(0, 2)].join(' ')
  return `You assume more than there is. Our relations with ${X} are ${level}, no more than that.${out.length ? ` ${out[0]} That is not the same as approving of everything it does.` : ' We decide from case to case.'}`
}
/** Why a government is against a country, or that it is not. */
function whyAgainst(s: WorldState, id: string, x: string): string {
  const me = s.playerEntityId
  const X = x === me ? 'you' : nameOf(s, x)
  const w = Object.values(s.wars).find((y) => y.active && atWarTogether(s, id, x) && [...y.attackerIds, ...y.defenderIds].includes(id) && [...y.attackerIds, ...y.defenderIds].includes(x))
  const out: string[] = []
  if (w) out.push(w.defenderIds.includes(id) ? `We did not start this war. ${x === me ? 'You' : X} attacked us, and we defend ourselves.` : `We went to war because we saw no other way to settle what lies between us and ${X}. We know that few here share this view.`)
  if (isSanctioning(s, id, x)) out.push(`Our sanctions against ${X} are an answer to what has happened, and they can be lifted when it changes.`)
  const m = memory(s, id, x, -1)
  if (m) out.push(`We have not forgotten that ${X} ${x === me ? lower(m.text).replace(/\bus\b/, 'us') : lower(m.text)}.`)
  const t = threatOf(s, id, x)
  if (t.value >= 35 && t.why[0]) out.push(`We look at the facts: ${t.why[0]}.`)
  if ((doctrineFor(s.entities[id]).rivals ?? []).includes(x)) out.push(`Our interests and ${x === me ? 'yours' : `those of ${X}`} have collided for a long time.`)
  if (!out.length) return `We take no steps against ${X}. Our relations are ${relationLevel(opinionOf(s, id, x)).toLowerCase()}, and we see no reason to make them worse.`
  return out.slice(0, 3).join(' ')
}

/** The answer to "why do you ...?", or null if there is nothing to explain. */
export function explainSelf(s: WorldState, chat: Chat, id: string, m: Pick<Matter, 'named'>, text: string): string | null {
  const me = s.playerEntityId
  const e = s.entities[id]
  const other = m.named.find((x) => x !== id && s.entities[x])
  if (/\b(?:refus|reject|declin|turn(?:ed)? down|say no|said no|not (?:accept|agree|sign|join))/i.test(text)) {
    const p = [...chat.proposals].reverse().find((x) => x.answers[id] && ['reject', 'modify'].includes(x.answers[id].answer))
    if (p) return `On "${p.title}": ${p.answers[id].reason ? `${p.answers[id].reason[0].toUpperCase()}${p.answers[id].reason.slice(1)}.` : 'it does not suit our interests.'} If that changes, or if the terms do, we will look at it again.`
  }
  if (/\b(?:troops|army|military|arms|arming|weapons|defen[cs]e (?:budget|spending)|mobili[sz]|build-?up|missiles?|nuclear|warheads?)\b/i.test(text) && !other) {
    const f = mainFear(s, id)
    return [`We spend ${e.economy.militarySpendingPctOfGdp.toFixed(1)}% of our economy on defence, and ${Math.round(e.military.mobilizationLevel)}% of our forces are at readiness.`, f && f.value >= 30 ? `The reason has a name: ${f.id === me ? `you. ${threatOf(s, id, me).why[0] ? `We see that ${threatOf(s, id, me).why[0]}.` : ''}` : `${nameOf(s, f.id)}. ${threatOf(s, id, f.id).why[0] ? `We see that ${threatOf(s, id, f.id).why[0]}.` : ''}`}` : 'It is a precaution, and it is directed against nobody.', forcesOf(e).warheads > 0 && /nuclear|warhead/i.test(text) ? 'Our nuclear weapons exist so that nobody is tempted to test us.' : ''].filter(Boolean).join(' ')
  }
  const hostile = /\b(?:attack|invad|bomb|occup|sanction|oppos|against|hostile|fight|threaten|block|condemn|hate|embargo)/i.test(text)
  const kind = /\b(?:support|help|back|side with|siding|defend|protect|arm(?:ing)?|trad\w+ with|friend|all(?:y|ied)|close to|deal\w* with|buy\w* from|sell\w* to)/i.test(text)
  if (other) {
    if (kind && !/\bnot (?:support|help|back|defend)|n't (?:support|help|back|defend)/i.test(text)) return whyFor(s, id, other)
    if (kind) return leaning(s, id, other) > 0.4 ? `But we do. ${whyFor(s, id, other)}` : `Our means are limited, and our relations with ${nameOf(s, other)} are ${relationLevel(opinionOf(s, id, other)).toLowerCase()}. We help where our own interests are at stake.`
    if (hostile) return whyAgainst(s, id, other)
    return opinionOf(s, id, other) < -10 ? whyAgainst(s, id, other) : whyFor(s, id, other)
  }
  if (hostile || /\b(?:us|our|me)\b/i.test(text)) return whyAgainst(s, id, me)
  return null
}

/** What a government is after: its declared ambition, its worry, its trade. */
export function interestsOf(s: WorldState, id: string): string {
  const e = s.entities[id]
  const a = powerOf(s, id)?.ambition
  const f = mainFear(s, id)
  const n = s.sim!.nations[id]
  const partners = (n?.trade.exportPartners ?? []).filter((x) => s.entities[x]).slice(0, 2)
  return [
    a ? `Our great aim for these years is no secret: to ${lower(a.title).replace(/\bits\b/, 'our')}.` : 'We want what most countries want: security, work and a say in what concerns us.',
    f && f.value >= 30 ? `Our first concern abroad is ${f.id === s.playerEntityId ? 'your own country' : nameOf(s, f.id)}.` : 'We feel threatened by nobody at present, and we would like to keep it that way.',
    partners.length ? `And our trade with ${listed(partners.map((x) => nameOf(s, x)))} must stay open.` : e.economy.growthRatePct < 1.5 ? 'And we need growth at home.' : '',
  ].filter(Boolean).join(' ')
}

/** The player is displeased. What comes back depends on what there is
 *  between the two; a friend listens, a rival does not. */
export function hearComplaint(s: WorldState, chat: Chat, id: string, turn: number, open: boolean): string {
  const me = s.playerEntityId
  const P = nameOf(s, me)
  const o = opinionOf(s, id, me)
  const done = memory(s, me, id, -1)
  const own = memory(s, id, me, -1)
  const what = done ? `We take it that you mean that we ${lower(done.text).replace(/\bus\b/g, 'you').replace(/\bour\b/g, 'your')}.` : isSanctioning(s, id, me) ? 'We take it that you mean our sanctions.' : null
  if (mark(chat, `complaint|${id}`, turn, 60) && open) adjustOpinion(s, id, me, o > 40 ? -1 : -2)
  if (o > 40) return `${pick(id, chat, [`It weighs on us to hear this from ${P}.`, `When a friend speaks like this, we listen.`])} ${what ?? 'We are not aware of a step of ours that was directed against you.'} ${pick(id, chat, ['Tell us what you expect of us, and we will look at it seriously.', 'Let our foreign ministers sit down together before this grows.'])}`
  if (o > -20) return `${pick(id, chat, ['We have heard your criticism.', 'We take note of it.', 'That is plain speaking, and we prefer it to silence.'])} ${what ?? 'But you will have to be more precise: which of our decisions do you mean?'} ${own ? `We have a question of our own: you ${lower(own.text)}.` : 'We decide in our own interest, as you do. Make us a proposal, and we will look at it.'}`
  return `${pick(id, chat, [`${P} is in no position to give us marks.`, 'We do not need your approval.', 'Your disappointment does not surprise us, and it does not move us.'])} ${own ? `It was you who ${lower(own.text)}.` : `Our relations are ${relationLevel(o).toLowerCase()}, and that is not only our doing.`}`
}

/** What a country at war would sign, by the same rules that decide it. */
export function warTerms(s: WorldState, war: War, id: string): string {
  const v = evaluatePeace(s, war, id, [])
  const l = v.counter ?? []
  if (v.accept || !l.length) return 'We would sign a peace treaty that ends this war along the present lines. A mere pause that lets the other side recover is another matter.'
  return `If you ask for our terms, here they are: ${listed(l.slice(0, 4).map((t) => termText(s, t)))}. Below that, we will not sign.`
}

/** When the common arguments are used up, each still has its own situation. */
export function ownWords(s: WorldState, chat: Chat, id: string, m: Matter): string | null {
  const e = s.entities[id]
  const c = e.economy
  const [a, b] = m.ids.filter((x) => x !== id && s.entities[x])
  const f = mainFear(s, id)
  const l: [string, string][] = []
  const same = a && b && relationLevel(opinionOf(s, id, a)) === relationLevel(opinionOf(s, id, b))
  if (same) l.push(['ties', `We are on the same terms with ${nameOf(s, a)} as with ${nameOf(s, b)}, and we can speak to both.`])
  else if (a && b) l.push(['ties', `Our relations with ${nameOf(s, a)} are ${relationLevel(opinionOf(s, id, a)).toLowerCase()}, those with ${nameOf(s, b)} are ${relationLevel(opinionOf(s, id, b)).toLowerCase()}. That is the background of what we say.`])
  else if (a) l.push(['ties', `Our relations with ${nameOf(s, a)} are ${relationLevel(opinionOf(s, id, a)).toLowerCase()}, and we do not want to lose sight of that.`])
  if (f && f.value >= 30 && !m.ids.includes(f.id)) l.push(['fear', `Seen from ${e.capital}, ${nameOf(s, f.id)} is the more pressing worry.`])
  if (c.inflationPct > 4) l.push(['prices', `Prices in our country are rising by ${c.inflationPct.toFixed(1)}% a year. Anything that makes that worse will be hard to explain at home.`])
  if (c.growthRatePct < 1.2) l.push(['growth', `Our economy ${c.growthRatePct < 0 ? 'is shrinking' : `grows by only ${c.growthRatePct.toFixed(1)}%`}. We need calm to put that right.`])
  if (e.population.unrest > 35) l.push(['home', 'We have tensions of our own at home, and they come first.'])
  if (c.gdpPerCapitaUsd < 9000) l.push(['poor', `${nameOf(s, id)} has ${Math.round(e.population.total / 1e6) || 'less than one'} million people to think of, and most of them ask first about work and bread.`])
  if (c.gdpUsd > 1.5e12) l.push(['weight', `With an economy of ${usdText(c.gdpUsd)}, ${nameOf(s, id)} will be asked to pay for whatever is decided here. So we want to know the plan first.`])
  if (c.militarySpendingPctOfGdp > 2.5) l.push(['arms', `We already spend ${c.militarySpendingPctOfGdp.toFixed(1)}% of our economy on defence. We know what insecurity costs.`])
  const a_ = powerOf(s, id)?.ambition
  if (a_) l.push(['aim', `Our own goal in these years is to ${lower(a_.title).replace(/\bits\b/, 'our')}, and we will judge every plan by whether it helps or hinders that.`])
  const ruling = e.parties.find((p) => p.ruling)
  if (ruling && !e.government.type.match(/monarchy|junta/)) l.push(['party', `The ${ruling.name.replace(/^the /i, '')} governs our country, and its voters will ask us what we said here.`])
  const count = (k: string) => chat.said.filter((x) => x === `ow:${k}`).length
  const best = l.filter(([k]) => count(k) < 3 && !chat.said.includes(`ow:${id}:${k}`)).sort((x, y) => count(x[0]) - count(y[0]) || hash01(`${id}${x[0]}`) - hash01(`${id}${y[0]}`))[0]
  if (!best) return null
  usedUp(chat, `ow:${best[0]}`)
  usedUp(chat, `ow:${id}:${best[0]}`)
  return best[1]
}
const pick = (id: string, chat: Chat, l: string[]) => l[Math.floor(hash01(`${id}|${chat.nextId}|${l[0]}`) * l.length)]
