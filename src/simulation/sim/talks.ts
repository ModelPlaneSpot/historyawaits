import type { Deal, DealCondition, DealKind, PeaceTerm, Talk, War, WorldEntity, WorldState } from '@/domain/schemas'
import { countriesIn } from '../validators/diplomacyActions'
import { governingGroup } from './talkPartners'
import { doctrineFor } from '@/igpt/doctrines'
import { adjustOpinion } from '../modules/diplomacy'
import { militaryStrength } from '../modules/military'
import { pushNews, withArticles } from '../modules/news'
import { draftTerms, evaluatePeace, occupiedIn, openWar, termText } from '../modules/peace'
import { regionList } from '../modules/sovereignty'
import { answerDeal, blocked, hasVoice, conditionText, DEAL_NAME, disputeBetween, fairPrice, goodsText, lastAnnexation, listText, mainFear, newDeal, record, signDeal, weighDeal, type Verdict } from './agreements'
import { moneyIn, percentIn, usdText } from './civicOrders'
import { clamp, hash01, round } from './ids'
import { opinionOf } from './negotiation'
import { peopleOf } from './people'
import { areAllied, atWarTogether, changeConduct, memoriesOf, relationLevel, remember, threatLevel, threatOf, treatiesBetween } from './relations'
import { respell } from './mentions'
import { answerQuestion, endingIn, hearRequest, type Heard } from './requests'
import { reactWorld } from './worldReaction'
import { flagUnread, mirror, worldTalk } from './chat/store'

/**
 * Talking to another government. What the player writes is read for its
 * intent (a proposal, an answer to what is on the table, a question, a
 * threat); the other government weighs it with sim/agreements.ts and
 * answers in its own voice. The words follow the decision, never the other
 * way round: "signed" is only written after signDeal() has carried it out.
 */
const KEPT = 80

export function talkWith(state: WorldState, id: string): Talk {
  const talks = (state.sim!.talks ??= {})
  return (talks[id] ??= { messages: [], open: null, refused: {}, lastTurn: state.turn, unread: false })
}
function add(state: WorldState, id: string, from: 'us' | 'them' | 'record', text: string, turn: number): void {
  const t = talkWith(state, id)
  t.messages.push({ turn, from, text: withArticles(text) })
  mirror(state, id, from, text, turn)
  if (t.messages.length > KEPT) t.messages.splice(0, t.messages.length - KEPT)
  t.lastTurn = turn
}

// ----------------------------------------------------------------- voices
export type Style = 'formal' | 'confident' | 'diplomatic' | 'strategic' | 'assertive' | 'sovereign' | 'democratic' | 'royal' | 'authoritarian' | 'revolutionary'
export const STYLE_TEXT: Record<Style, string> = {
  formal: 'Formal, strategic, economically minded', confident: 'Confident, security-focused, pragmatic', diplomatic: 'Diplomatic, independent, protective of its influence', strategic: 'Strategic, commercial, cautious',
  assertive: 'Security-focused, geopolitical, assertive', sovereign: 'Diplomatic, focused on sovereignty and stability', democratic: 'Open, consultative, mindful of voters', royal: 'Courteous, traditional, discreet', authoritarian: 'Guarded, control-minded, transactional', revolutionary: 'Ideological, suspicious, blunt',
}
/** The voice of a country's diplomacy as long as its kind of government lasts. */
const VOICES: Record<string, [Style, string]> = { DEU: ['formal', 'democracy'], USA: ['confident', 'democracy'], FRA: ['diplomatic', 'democracy'], CHN: ['strategic', 'communist_state'], RUS: ['assertive', 'authoritarian'], AUT: ['sovereign', 'democracy'], CHE: ['sovereign', 'democracy'] }
export function styleOf(state: WorldState, id: string): Style {
  const e = state.entities[id]
  const v = VOICES[id]
  if (v && (e.government.type === v[1] || (v[1] === 'authoritarian' && e.government.type !== 'democracy'))) return v[0]
  return e.government.type === 'democracy' ? 'democratic' : e.government.type === 'monarchy' ? 'royal' : e.government.type === 'theocracy' || e.government.type === 'communist_state' ? 'revolutionary' : 'authoritarian'
}
/** The leader's own temper, on top of the country's manner. */
export function leaderTemper(state: WorldState, id: string): string | null {
  const p = peopleOf(state, id).find((x) => x.role === 'head_of_government') ?? peopleOf(state, id).find((x) => x.role === 'head_of_state')
  return p?.personality ?? null
}

const SAY: Record<Style, { open: string[]; yes: string[]; but: string[]; no: string[]; defy: string[] }> = {
  formal: { open: ['Our government has examined the proposal with care.', 'We thank {P} for setting out its position clearly.'], yes: ['It serves the interests of both countries, and we agree.'], but: ['Before we can commit ourselves, certain points must be settled.'], no: ['After due consideration we are not in a position to agree.'], defy: ['Such language does not belong between governments. It will not change our position.'] },
  confident: { open: ['Let\'s get right to it.', 'We appreciate you coming to us with this.'], yes: ['This is a good deal for both of us. You have our yes.'], but: ['We can work with this, but it has to work for us too.'], no: ['This one isn\'t in our interest.'], defy: ['We don\'t respond to threats, and we would think hard before making them.'] },
  diplomatic: { open: ['{X} is always open to dialogue between friends and rivals alike.', '{X} has listened to {P} with attention.'], yes: ['We believe this strengthens both our nations, and we accept.'], but: ['We share the intention; the form it takes still needs work.'], no: ['{X} must preserve its freedom of decision, and cannot subscribe to this.'], defy: ['{X} is not in the habit of negotiating under pressure.'] },
  strategic: { open: ['{X} attaches importance to stable relations with {P}.', 'We have noted the proposal.'], yes: ['It is of mutual benefit. We are ready to proceed.'], but: ['Cooperation must rest on mutual benefit. Some conditions are necessary.'], no: ['The conditions for such a step are not yet ripe.'], defy: ['Pressure of this kind has never worked on {X} and will not work now.'] },
  assertive: { open: ['We will speak plainly.', '{X} judges proposals by what they mean for its security.'], yes: ['This suits our interests. Agreed.'], but: ['Our interests have to be respected in this matter.'], no: ['This is not acceptable to {X}.'], defy: ['Do not mistake our patience for weakness. We are prepared for any development.'] },
  sovereign: { open: ['{X} values its relationship with {P}.', '{X} thanks {P} for its message.'], yes: ['It respects our independence and serves stability in our part of the world. We agree.'], but: ['Any such agreement must respect our constitutional position and national sovereignty.'], no: ['It cannot be reconciled with our independence and our constitutional position.'], defy: ['{X} is a sovereign state, and its decisions are not taken under threat.'] },
  democratic: { open: ['Thank you for raising this with us.', 'We have discussed this in cabinet.'], yes: ['We are glad to say yes.'], but: ['We would need to be able to defend this before our parliament and voters.'], no: ['We cannot agree to this.'], defy: ['We are disappointed by that tone. Our people will not be intimidated.'] },
  royal: { open: ['We receive {P}\'s message with respect.', 'Our two countries have much to speak about.'], yes: ['We are pleased to give our agreement.'], but: ['A lasting understanding needs a proper balance.'], no: ['With regret, we must decline.'], defy: ['Our house has outlasted many threats.'] },
  authoritarian: { open: ['Your proposal has been reported to the leadership.', 'We are listening.'], yes: ['The leadership has approved it.'], but: ['Nothing is given for nothing.'], no: ['The leadership has decided against it.'], defy: ['Threats will be answered in kind.'] },
  revolutionary: { open: ['We have read your message.', 'Our people have learned to look carefully at foreign offers.'], yes: ['It serves our people. We accept.'], but: ['We do not accept being treated as a junior partner.'], no: ['We reject it.'], defy: ['Our nation does not bow to threats.'] },
}
export function voice(state: WorldState, id: string, k: keyof (typeof SAY)['formal'], seed: string): string {
  const l = SAY[styleOf(state, id)][k]
  return l[Math.floor(hash01(`${id}${k}${seed}${state.turn}`) * l.length)].replace(/\{X\}/g, state.entities[id].name).replace(/\{P\}/g, state.entities[state.playerEntityId].name)
}
const lower = (t: string) => `${t[0].toLowerCase()}${t.slice(1)}`
export const sentence = (t: string) => (t ? `${t[0].toUpperCase()}${t.slice(1)}.` : '')
const nameOf = (state: WorldState, id: string) => state.entities[id]?.name ?? id

// ----------------------------------------------------------- understanding
const COND: [RegExp, DealCondition][] = [
  [/joint (?:military )?plann|permanent (?:joint )?(?:military )?plann|shared command|joint command/i, 'joint_planning'],
  [/oversight|parliamentary (?:control|review|scrutiny)/i, 'oversight'],
  [/(?:no|without) (?:permanent )?(?:foreign )?(?:troops|soldiers|forces)/i, 'no_permanent_troops'],
  [/sovereign|independence (?:is|be) (?:guaranteed|respected)/i, 'sovereignty'],
  [/(?:technolog\w*) (?:transfer|sharing)|(?:share|transfer) (?:of )?(?:\w+ )?technolog/i, 'technology'],
  [/market access|open (?:our|your|the) market|access to (?:our|your) market/i, 'market_access'],
  [/(?:lift|end|remove|drop)\w* (?:\w+ )?sanctions/i, 'lift_sanctions'],
  [/(?:return|give back|withdraw from|leave) (?:\w+ ){0,3}(?:land|territor\w+|regions?)/i, 'withdraw'],
  [/non.?aggression/i, 'non_aggression'],
  [/ten.year|time.limit|limited (?:to|in time)|for ten years|expire/i, 'time_limit'],
  [/\b(?:pay|payment|contribut\w+|compensat\w+)\b/i, 'payment'],
  [/\binvest/i, 'investment'],
]
const conditionsIn = (t: string): DealCondition[] => COND.filter(([re]) => re.test(t)).map(([, c]) => c)

const UNITS: [RegExp, Deal['unit']][] = [[/aircraft|fighter|jets?\b|planes?\b|bombers?/i, 'aircraft'], [/tanks?\b/i, 'tanks'], [/ships?\b|frigate|destroyer|warship|submarine/i, 'ships'], [/artiller|howitzer|guns?\b/i, 'artillery']]
const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Regions of the given countries named in a text. */
export function regionsIn(state: WorldState, text: string, owners: string[]): string[] {
  const t = ` ${plain(text).replace(/[^a-z0-9]+/g, ' ')} `
  const out: string[] = []
  for (const r of Object.values(state.regions)) {
    if (!owners.includes(r.countryId) && !owners.includes(r.controllerId)) continue
    const n = plain(r.name).replace(/[^a-z0-9]+/g, ' ').trim()
    if (n.length > 2 && t.includes(` ${n} `)) out.push(r.id)
  }
  // "Vienna" for Wien: a capital named by its English name.
  for (const id of owners) {
    const cap = plain(state.entities[id]?.capital ?? '').replace(/[^a-z0-9]+/g, ' ').trim()
    const r = Object.values(state.regions).find((x) => x.countryId === id && x.isCapitalRegion)
    if (cap.length > 2 && r && t.includes(` ${cap} `) && !out.includes(r.id)) out.push(r.id)
  }
  return out
}

/** Peace terms in plain words, from `me` to `them`. */
export function peaceTermsIn(state: WorldState, text: string, me: string, them: string): PeaceTerm[] {
  const out: PeaceTerm[] = []
  const war = openWar(state, me, them)
  const mine = war ? occupiedIn(state, war).filter((r) => r.controllerId === me && r.countryId === them).map((r) => r.id) : []
  for (const part of text.split(/[;.]|,(?=\s*(?:and\s+)?(?:we|you|they|both|all|[a-z]+ (?:pays?|cedes?|keeps?|holds?|returns?))\b)|\band\b(?=\s+(?:we|you|they|both|all other|a demil|prison|reparations|\$))/i)) {
    const t = part.trim()
    if (!t) continue
    const named = regionsIn(state, t, [me, them])
    if (/demilitari[sz]/i.test(t)) { if (named.length || mine.length) out.push({ kind: 'demilitarized', regionIds: named.length ? named : mine }); continue }
    if (/repar|compensat|\bpays?\b/i.test(t)) {
      const wePay = /\b(?:we|us)\b[^,]*\b(?:pay|offer|compensate)/i.test(t) && !/pay us/i.test(t)
      const from = wePay ? me : them
      out.push({ kind: 'reparations', fromId: from, toId: wePay ? them : me, usd: moneyIn(t) ?? Math.round((state.entities[from].economy.gdpUsd * 0.02) / 1e8) * 1e8 })
      continue
    }
    const rec = t.match(/recogni[sz]\w* (?:the )?independence of (.+)/i)
    if (rec) { const id = countriesIn(state, rec[1])[0]; if (id) out.push({ kind: 'recognition', byId: /^\s*we\b/i.test(t) ? me : them, entityId: id }); continue }
    if (/(?:limit|restrict|reduc|cut|cap)\w*.*(?:army|military|armed forces|defen[cs]e|troops)|disarm/i.test(t)) { const w = /\bour (?:army|military|armed|defen)/i.test(t); out.push({ kind: 'arms_limit', countryId: w ? me : them, spendingPct: percentIn(t) ?? 1 }); continue }
    if (/new (?:government|elections)|step down|regime|change of government|resign/i.test(t)) { out.push({ kind: 'government', countryId: them }); continue }
    if (/prisoner/i.test(t)) out.push({ kind: 'prisoners' })
    if (/non.?aggression|not attack/i.test(t)) out.push({ kind: 'non_aggression' })
    if (/guarantee/i.test(t)) out.push(/\byou\b[^,]*guarantee/i.test(t) ? { kind: 'guarantee', fromId: them, toId: me } : { kind: 'guarantee', fromId: me, toId: them })
    if (/trade|sanctions/i.test(t)) out.push({ kind: 'trade' })
    const keepAll = /(?:keep|retain|annex|cede|hand over|get)\b.*(?:everything we hold|all (?:the )?(?:occupied|land we|territor|regions we)|occupied (?:land|territor|regions)|what we hold|land we hold)/i.test(t)
    if (keepAll && mine.length) out.push({ kind: 'territory', regionIds: mine, toId: me })
    else if (named.length) {
      const give = /\bwe\b[^,]*\b(?:cede|give|return|hand (?:over|back)|withdraw from|leave)\b/i.test(t)
      out.push({ kind: 'territory', regionIds: named, toId: give ? them : me })
    }
    if (/withdraw|pull (?:out|back)|return (?:all|the|occupied)|give back/i.test(t) && !named.length) out.push({ kind: 'withdrawal' })
  }
  return out
}

/** The proposal in a message, if there is one. */
export function dealIn(state: WorldState, text: string, me: string, them: string): Deal | null {
  const t = text
  const mk = (kind: DealKind, extra: Partial<Deal> = {}) => newDeal(kind, me, them, extra)
  const money = moneyIn(t)
  const war = openWar(state, me, them)
  const conds = conditionsIn(t)
  const pay = money && conds.some((c) => c === 'payment' || c === 'investment') ? money : null
  const withConds = (d: Deal, skip: DealCondition[] = []): Deal => ({ ...d, conditions: conds.filter((c) => !skip.includes(c) && ((c !== 'payment' && c !== 'investment') || pay)), paymentUsd: pay })

  if (war && (/peace|cease.?fire|armistice|end (?:the|this|our) war|surrender|truce|settle|terms|reparation|demilitari/i.test(t) || (peaceTermsIn(state, t, me, them).length > 0 && /keep|cede|withdraw|return/i.test(t)))) {
    const terms = peaceTermsIn(state, t, me, them)
    return mk('peace', { terms: terms.length ? terms : [{ kind: 'withdrawal' }, { kind: 'prisoners' }, { kind: 'non_aggression' }] })
  }
  if (/security council|permanent (?:un )?seat|\bun seat/i.test(t)) return withConds(mk('un_support'))
  if (/recogni[sz]\w*.*(?:annex|sovereignty over|as part of|as (?:our|\w+) territor)/i.test(t)) return withConds(mk('recognize_annexation'), ['sovereignty'])
  if (/(?:lift|end|drop|remove|ease)\w* (?:\w+ ){0,3}sanctions/i.test(t)) return withConds(mk('lift_sanctions'), ['lift_sanctions'])
  if (/\b(?:military |naval |air )?base\b|station (?:\w+ )?(?:troops|forces|soldiers)/i.test(t)) return withConds(mk('military_base'))
  const unit = UNITS.find(([re]) => re.test(t))?.[1] ?? null
  if (unit && /buy|purchas|acquir|order|procure|sell|interested in|offer/i.test(t)) {
    const q = Number((t.replace(/\$\s*[\d.,]+\s*(?:trillion|billion|million|bn|[tbm])?\b/gi, '').match(/\b(\d[\d,]*)\b/)?.[1] ?? '').replace(/,/g, '')) || null
    const selling = /\b(?:sell|offer)\b/i.test(t) && !/sell us|buy|purchas/i.test(t)
    const d = mk(selling ? 'arms_sale' : 'arms_purchase', { unit, quantity: q })
    return { ...d, usd: q ? (money ?? fairPrice(d)) : null }
  }
  if (/economic union|customs union|common market|join (?:our|the) (?:\w+ )?union/i.test(t)) return withConds(mk('economic_union'))
  if (/technolog\w*|research (?:partnership|cooperation|agreement)|scientific/i.test(t) && /partnership|cooperat|agreement|joint|together|shar/i.test(t) && !/defen[cs]e (?:agreement|pact|treaty)|trade agreement/i.test(t)) return withConds(mk('technology'), ['technology'])
  if (/guarantee (?:your|austria|the security|the independence)|security guarantee|protect (?:you|us)|guarantee our/i.test(t)) {
    // Only a clear offer binds the player to fight for somebody else.
    const we = /guarantee (?:your|you\b|austria|the (?:security|independence) of)|protect you\b|guarantees? (?:to|for) you\b|\b(?:offer|give|grant|extend|provide)\b.*guarantee/i.test(t) && !/(?:guarantee our|protect us|your guarantee|guarantee us|you guarantee|from you|\b(?:you|your \w+) (?:offer|give|grant|extend|provide))/i.test(t)
    return withConds(mk('guarantee', { terms: [{ kind: 'guarantee', fromId: we ? me : them, toId: we ? them : me }] }))
  }
  if (/non.{0,2}ag+res+ion|not (?:to )?attack each other/i.test(t)) return withConds(mk('non_aggression'), ['non_aggression'])
  if (/(?:mutual |military |joint )?defen[cs]e (?:agreement|pact|treaty|alliance|union|cooperation)|military (?:alliance|pact|agreement)|\balliance\b|\bally\b|\ballies\b/i.test(t)) return withConds(mk('defense_pact'))
  if (/trade (?:agreement|deal|pact|treaty)|free trade|(?:more|increase|expand) (?:\w+ )?trade/i.test(t)) return withConds(mk('trade_agreement'))
  const land = regionsIn(state, t, [me, them])
  if (/territorial dispute|border (?:dispute|settlement|question|treaty)|resolve (?:our|the) dispute|disputed (?:land|territor)|drop (?:your|our) claim/i.test(t) || (land.length && /buy|purchas|cede|sell|exchange|swap|give (?:us|you)|hand over|return|for \$/i.test(t))) return mk('border_settlement', { regionIds: land, usd: land.length ? money : null })
  if (/\b(?:aid|loan|financial (?:help|assistance|support)|economic (?:help|assistance|aid)|money)\b/i.test(t)) return mk('aid', { usd: money, quantity: /\b(?:we|our)\b[^.?]*\b(?:offer|give|send|provide|grant|lend)\b/i.test(t) && !/(?:give|send|lend|provide|offer) us/i.test(t) ? 1 : -1 })
  return null
}

type Intent = 'accept' | 'reject' | 'threat' | 'why' | 'status' | 'thanks' | 'greeting' | 'withdraw' | 'question' | null
function intentOf(t: string): Intent {
  const s = t.trim().toLowerCase()
  if (/\bor (?:else|face)\b|face (?:the )?(?:consequences|war|our)|we (?:will|shall) (?:attack|invade|destroy|bomb|crush|annex|use force)|ultimatum|(?:prepare|ready) for war|last warning|you will regret/.test(s)) return 'threat'
  if (/^(?:we )?(?:withdraw|take back|drop) (?:our|the) (?:offer|proposal)|never ?mind|forget it/.test(s)) return 'withdraw'
  if (/^(?:no\b|we (?:must )?(?:reject|refuse|decline)|we (?:can ?not|can't|won't|will not) (?:accept|agree)|unacceptable|not acceptable|rejected)/.test(s)) return 'reject'
  if (/^(?:yes\b|agreed|deal\b|accepted|ok(?:ay)?\b|very well|we (?:\w+ )?(?:accept|agree)\b|\w+ (?:accepts|agrees)\b|sign it|let'?s sign|that is acceptable)|\baccepts?\b|\bagrees?\b(?! with (?:each|one))/.test(s) && !/would you|will you|do you|can you/.test(s)) return 'accept'
  if (/^why\b|what (?:would it take|do you want|are your (?:conditions|terms|concerns))|explain/.test(s)) return 'why'
  if (/relations? (?:between|with)|what do you think (?:of|about) us|how do you (?:see|view)|your (?:view|opinion|position|stance)|do you (?:trust|fear|feel|like|hate|love) (?:us|me)|\bthreat\b/.test(s)) return 'status'
  if (/thank|grateful|appreciate/.test(s)) return 'thanks'
  if (/^(?:hello|hi|good (?:morning|day|evening|afternoon)|greetings|dear)\b/.test(s) && s.length < 90) return 'greeting'
  if (/\?\s*$/.test(s)) return 'question'
  return null
}

// --------------------------------------------------------------- answering
/** The player says something to a government; it answers. */
export function talk(state: WorldState, id: string, text: string, turn: number): string {
  const me = state.playerEntityId
  const them = state.entities[id]
  const t = talkWith(state, id)
  const said = text.trim().slice(0, 600)
  if (!said || !them || id === me || !hasVoice(state, id)) return ''
  add(state, id, 'us', said, turn)
  t.unread = false
  if (t.open && turn - t.lastTurn > 60) t.open = null
  const reply = (r: string) => { add(state, id, 'them', r, turn); return r }
  // The record line ("in force") only follows what has been carried out.
  const heard = (h: Heard) => {
    if (h.deal) return reply(consider(state, id, h.deal, turn))
    reply(h.reply)
    if (h.done) add(state, id, 'record', h.done, turn)
    return h.reply
  }
  const intent = intentOf(said)
  if (intent === 'threat') return reply(threaten(state, me, id, turn))
  const early = endingIn(state, id, said, turn) ?? answerQuestion(state, id, said)
  if (early) return heard(early)
  const open = t.open
  const fresh = dealIn(state, said, me, id)
  const sameKind = fresh && open && (fresh.kind === open.kind || /^\s*(?:we|germany|\w+) (?:accept|agree)/i.test(said))

  if (open) {
    const mentioned = conditionsIn(said)
    const partly = mentioned.length > 0 || (open.kind === 'peace' && peaceTermsIn(state, said, me, id).length > 0) || (open.kind.startsWith('arms') && moneyIn(said))
    if (intent === 'accept' && !partly) return reply(close(state, id, open, turn))
    if (intent === 'reject' && !partly) {
      t.open = null
      record(state, open, 'rejected', turn, `${nameOf(state, me)} turned down: ${describe(state, open)}`)
      if (open.fromId === id) { adjustOpinion(state, id, me, -2); t.refused[open.kind] = turn }
      return reply(`${open.fromId === id ? 'We regret that.' : 'Then we leave it there for now.'} The matter can be raised again when circumstances change.`)
    }
    if (intent === 'withdraw') { t.open = null; return reply('Understood. Nothing has been agreed.') }
    if (intent === 'why') return reply(explain(state, open.fromId === id ? open : { ...open, conditions: [] }, id))
    if (partly && (!fresh || sameKind || intent === 'accept')) return reply(revise(state, id, open, said, intent, turn))
  }
  if (fresh) {
    if (atWarTogether(state, me, id) && fresh.kind !== 'peace') return reply(`${governingGroup(state, id) ? 'We are at war with you.' : 'Our countries are at war.'} Until the fighting ends there is nothing to say about ${/^[aeiou]/.test(DEAL_NAME[fresh.kind]) ? 'an' : 'a'} ${DEAL_NAME[fresh.kind]}. If you want peace, tell us your terms.`)
    if ((fresh.kind === 'arms_purchase' || fresh.kind === 'arms_sale') && !fresh.quantity) return reply(`We are willing to talk about it. How many ${fresh.unit === 'ships' ? 'ships' : (fresh.unit ?? 'aircraft')} do you have in mind, and at what price?`)
    if (fresh.kind === 'aid' && !fresh.usd) return reply('What sum are you thinking of? A figure would let our finance ministry give you an answer.')
    return reply(consider(state, id, fresh, turn))
  }
  if (intent === 'accept' || intent === 'reject') return reply('There is no proposal on the table at the moment. What do you suggest?')
  if (intent === 'why' ) { const last = [...(state.sim!.proposals ?? [])].reverse().find((p) => p.toId === id && p.fromId === me); return reply(last ? `On the ${DEAL_NAME[last.kind]}: ${explain(state, newDeal(last.kind, me, id), id)}` : status(state, id)) }
  if (intent === 'thanks') return reply(opinionOf(state, id, me) >= 0 ? 'The feeling is mutual. We look forward to working together.' : 'We take note of it. Deeds will matter more than words.')
  if (intent === 'greeting') return reply(`${opinionOf(state, id, me) >= 20 ? `It is good to hear from ${nameOf(state, me)}.` : opinionOf(state, id, me) <= -20 ? `${nameOf(state, id)} is listening.` : `${nameOf(state, id)} greets ${nameOf(state, me)}.`} ${opinionOf(state, id, me) >= 20 ? 'How can we help?' : opinionOf(state, id, me) <= -20 ? 'State your business.' : 'What would you like to discuss?'}`)
  // The state of the world, not of relations between the two.
  const world = intent === 'status' || intent === 'question' || intent === null ? worldTalk.answer(state, id, said, intent === 'status') : null
  if (intent === 'status' && world) return reply(world)
  if (intent === 'status') return reply(status(state, id))
  const asked = hearRequest(state, id, said, turn)
  if (asked) return heard(asked)
  if (world) return reply(world)
  // Peace offered where there is no war to end.
  if (!atWarTogether(state, me, id) && /\b(?:cease\s*-?fire|truce|armistice|peace(?:\s+(?:deal|treaty|agreement|talks))?|stop (?:the )?(?:fighting|war))\b/i.test(said)) return reply(`There is no war between us at present${state.sim?.talks?.[id] && opinionOf(state, id, me) <= -50 ? ', though there is little trust either' : ''}. If you want a guarantee that it stays that way, we can discuss a non-aggression pact.`)
  // Nothing understood: perhaps it is only the spelling.
  const fixed = respell(said, (w) => Object.values(state.entities).some((e) => e.name.toLowerCase().includes(w)))
  if (fixed !== said) {
    const d = atWarTogether(state, me, id) ? null : dealIn(state, fixed, me, id)
    if (d && !d.kind.startsWith('arms') && (d.kind !== 'aid' || d.usd)) return reply(consider(state, id, d, turn))
    const h = answerQuestion(state, id, fixed) ?? hearRequest(state, id, fixed, turn)
    if (h) return heard(h)
  }
  return reply(`${intent === 'question' ? 'We would need to know more precisely what you mean before our government can take a position.' : 'We are not certain what you are proposing.'} Are you thinking of ${listText(topicsFor(state, id).slice(0, 3).map((x) => x.short)).replace(/ and ([^,]*)$/, ' or $1')}?`)
}

/** A new proposal from the player. */
function consider(state: WorldState, id: string, deal: Deal, turn: number): string {
  const t = talkWith(state, id)
  const why = blocked(state, deal)
  const lead = voice(state, id, 'open', deal.kind)
  if (why) return `${lead} It cannot go forward, however: ${withArticles(why)}.`
  const v = answerDeal(state, deal, t.refused[deal.kind] ?? null)
  if (v.answer === 'accept') return `${lead} ${v.for[0] ? `${sentence(v.for[0])} ` : ''}${finish(state, id, deal, turn)}`
  if (v.answer === 'counter' && v.counter) {
    t.open = v.counter
    record(state, deal, 'countered', turn, `${nameOf(state, id)} answered with its own terms: ${describe(state, v.counter)}`)
    return `${lead} ${counterText(state, id, deal, v)}`
  }
  t.open = null
  t.refused[deal.kind] = turn
  record(state, deal, 'rejected', turn, `${nameOf(state, id)} refused: ${v.against[0] ?? 'not in its interest'}`)
  // Asking for the impossible costs a little goodwill, not more.
  if (v.score < -0.6) adjustOpinion(state, id, state.playerEntityId, deal.kind === 'border_settlement' && deal.regionIds.length ? -8 : -2)
  return `${lead} ${voice(state, id, 'no', deal.kind)} ${reasons(v.against)}${alternative(state, id, deal)}`
}
export const reasons = (l: string[]) => (l.length ? `${sentence(l[0])}${l[1] ? ` ${sentence(l[1])}` : ''}` : '')

/** Signs, and only then says so. */
function finish(state: WorldState, id: string, deal: Deal, turn: number): string {
  const t = talkWith(state, id)
  const r = signDeal(state, deal, turn)
  t.open = null
  if (!r.ok) return `We would agree, but it cannot be signed: ${r.message}. Nothing has been concluded.`
  delete t.refused[deal.kind]
  add(state, id, 'record', `In force: ${r.message}`, turn)
  return `${voice(state, id, 'yes', deal.kind)} The ${DEAL_NAME[deal.kind]} is ${deal.kind === 'un_support' ? 'promised in writing' : deal.kind === 'aid' || deal.kind === 'lift_sanctions' || deal.kind === 'recognize_annexation' ? 'settled' : 'signed'}.`
}

/** The player accepts what is on the table. */
function close(state: WorldState, id: string, open: Deal, turn: number): string {
  // Things may have changed since the terms were named.
  if (open.fromId !== id && open.kind !== 'peace') {
    const w = weighDeal(state, open, id)
    if (w.score < -0.12) { talkWith(state, id).open = null; return `Circumstances have changed since we named those terms, and we can no longer agree to them. ${reasons(w.against)}` }
  }
  return finish(state, id, open, turn)
}

/** "We accept oversight but request permanent joint military planning." */
function revise(state: WorldState, id: string, open: Deal, said: string, intent: Intent, turn: number): string {
  const t = talkWith(state, id)
  const me = state.playerEntityId
  if (open.kind === 'peace') return consider(state, id, newDeal('peace', me, id, { terms: peaceTermsIn(state, said, me, id) }), turn)
  if (open.kind.startsWith('arms') && moneyIn(said)) {
    const next = { ...open, usd: moneyIn(said)! }
    if (open.fromId !== id) return consider(state, id, next, turn)
  }
  const keep = new Set<DealCondition>()
  const asked = new Set<DealCondition>()
  const dropped = new Set<DealCondition>()
  for (const part of said.split(/\bbut\b|\bhowever\b|;|\.|,\s*(?:and\s+)?(?=we\b|request|ask|in return|provided)|\bprovided\b|\bin return\b|\bif\b/i)) {
    const c = conditionsIn(part)
    const no = /\b(?:reject|refuse|can ?not|can't|won't|will not|without|no longer|drop|not accept|impossible)\b/i.test(part) && !/no permanent|without permanent/i.test(part)
    for (const k of c) (no ? dropped : open.conditions.includes(k) ? keep : asked).add(k)
  }
  const usd = moneyIn(said)
  // Named conditions are accepted; the rest stay open unless all were taken.
  const all = /\b(?:all|both|these|your) (?:\w+ )?(?:conditions|terms|points)\b/i.test(said)
  const conditions = [...new Set([...open.conditions.filter((k) => !dropped.has(k) && (all || keep.has(k) || (intent !== 'accept' && !dropped.size && !keep.size))), ...asked])]
  if (open.fromId === id) {
    // Their offer: they weigh what the player wants on top.
    const next: Deal = { ...open, conditions: [...new Set([...open.conditions, ...asked])], paymentUsd: usd ?? open.paymentUsd ?? (asked.has('payment') || asked.has('investment') ? Math.round((state.entities[id].economy.gdpUsd * 0.002) / 1e8) * 1e8 : null) }
    const cost = 0.05 * asked.size + clamp((((next.paymentUsd ?? 0) / Math.max(1, state.entities[id].economy.gdpUsd)) * 100) * 0.4, 0, 1)
    if (weighDeal(state, open, id).score + 0.05 >= cost) return `We can accept ${listText([...asked].map((k) => conditionText(k, next)))}. ${finish(state, id, next, turn)}`
    return `That is more than we can give. Our offer stands as it was: ${describe(state, open)}.`
  }
  const next: Deal = { ...open, conditions, paymentUsd: usd ?? open.paymentUsd }
  const w = weighDeal(state, next, id)
  const missing = open.conditions.filter((k) => !conditions.includes(k))
  if (w.score >= 0) {
    if (blocked(state, next)) return `${sentence(blocked(state, next)!)} Nothing has been signed.`
    return `${nameOf(state, id)} accepts these terms${conditions.length ? `: ${listText(conditions.map((k) => conditionText(k, next)))}` : ''}. ${finish(state, id, next, turn)}`
  }
  // Close, but something they need is missing.
  const full: Deal = { ...next, conditions: [...new Set([...conditions, ...missing.filter((k) => !dropped.has(k))])] }
  if (weighDeal(state, full, id).score >= 0 && full.conditions.length > conditions.length) {
    t.open = full
    record(state, next, 'countered', turn, `${nameOf(state, id)} still asks for ${listText(missing.map((k) => conditionText(k, full)))}`)
    return `${asked.size ? `We are prepared to accept ${listText([...asked].map((k) => conditionText(k, full)))}, ` : `We are close to an agreement, `}but we still need ${listText(missing.map((k) => conditionText(k, full)))}. On that basis we are ready to sign.`
  }
  const v = answerDeal(state, next)
  if (v.answer === 'counter' && v.counter) { t.open = v.counter; record(state, next, 'countered', turn, `${nameOf(state, id)} answered with its own terms: ${describe(state, v.counter)}`); return counterText(state, id, next, v) }
  t.open = null
  t.refused[open.kind] = turn
  record(state, next, 'rejected', turn, `${nameOf(state, id)} refused: ${w.against[0] ?? 'the terms are not acceptable'}`)
  return `On these terms we cannot agree. ${reasons(w.against)} We remain open to other proposals.`
}

export function counterText(state: WorldState, id: string, deal: Deal, v: Verdict): string {
  const c = v.counter!
  const concern = v.against[0] ? ` ${sentence(v.against[0])}` : ''
  if (deal.kind === 'peace') return `${v.against[0] ? `Not on those terms${v.against[0].startsWith('it ') ? '' : ''}. ` : ''}We would sign a peace under which ${listText(c.terms.map((x) => termText(state, x)))}. Do you accept?`
  if (deal.kind.startsWith('arms')) return `${v.for[0] ? `${sentence(v.for[0])} ` : ''}We could agree on ${goodsText(c)} for ${usdText(c.usd ?? 0)}. Do you accept?`
  if (deal.kind === 'border_settlement') return `${sentence(v.against[0] ?? 'this is no small matter')} We would only consider it for ${usdText(c.usd ?? 0)}. Do you accept?`
  const news = c.conditions.filter((k) => !deal.conditions.includes(k))
  return `${voice(state, id, 'but', deal.kind)}${concern} We would be prepared to ${deal.kind === 'un_support' ? 'support your bid' : deal.kind === 'lift_sanctions' ? 'lift our sanctions' : deal.kind === 'recognize_annexation' ? 'recognize it' : `sign ${/^[aeiou]/.test(DEAL_NAME[deal.kind]) ? 'an' : 'a'} ${DEAL_NAME[deal.kind]}`} on condition of ${listText(news.map((k) => conditionText(k, c)))}. Can you agree to that?`
}

/** What they might agree to instead of what they refused. */
export function alternative(state: WorldState, id: string, deal: Deal): string {
  const me = state.playerEntityId
  const tries: DealKind[] = deal.kind === 'defense_pact' || deal.kind === 'military_base' ? ['guarantee', 'non_aggression', 'trade_agreement'] : deal.kind === 'economic_union' ? ['trade_agreement', 'technology'] : deal.kind === 'peace' ? [] : ['trade_agreement', 'non_aggression']
  for (const k of tries) {
    if (k === deal.kind) continue
    const d = newDeal(k, me, id, k === 'guarantee' ? { terms: [{ kind: 'guarantee', fromId: me, toId: id }] } : {})
    if (!blocked(state, d) && answerDeal(state, d).answer !== 'reject') return ` We could, however, talk about a ${DEAL_NAME[k]}.`
  }
  return opinionOf(state, id, me) < 10 ? ' Better relations between us would have to come first.' : ''
}

function explain(state: WorldState, deal: Deal, id: string): string {
  if (deal.kind === 'peace') { const w = openWar(state, deal.fromId, deal.toId); return w ? `${sentence(listText(evaluatePeace(state, w, id, deal.terms).reasons) || 'we weigh every clause against what our people can bear')}` : 'There is no war between us.' }
  const w = weighDeal(state, deal, id)
  return `${w.against.length ? `Our concerns are these: ${listText(w.against.slice(0, 3))}.` : 'We have no great objection.'}${w.for.length ? ` In its favour, ${listText(w.for.slice(0, 2))}.` : ''}`
}

/** How they see the player: the score, the fear, and what they remember. */
function status(state: WorldState, id: string): string {
  const me = state.playerEntityId
  const op = opinionOf(state, id, me)
  const th = threatOf(state, id, me)
  const mem = memoriesOf(state, id, me)[0]
  const fear = mainFear(state, id, me)
  return `We would call relations with ${nameOf(state, me)} ${relationLevel(op).toLowerCase()}.${th.value >= 35 ? ` We do watch your military strength closely: ${th.why[0]}.` : ' We do not see you as a danger.'}${mem ? (mem.weight > 0 ? ` We remember with appreciation that you ${lower(mem.text)}.` : ` We have not forgotten that you ${lower(mem.text)}.`) : ''}${fear && fear.value >= 40 ? ` Our main worry is ${state.entities[fear.id].name}.` : ''}`
}

/** A threat: it may move a much weaker country, and always costs goodwill. */
export function threaten(state: WorldState, actorId: string, id: string, turn: number): string {
  const ratio = militaryStrength(state.entities[actorId]) / Math.max(1, militaryStrength(state.entities[id]))
  adjustOpinion(state, id, actorId, -14)
  remember(state, id, actorId, 'threat', -14, 'Threatened us', turn)
  reactWorld(state, { kind: 'threat', actorId, targetId: id, what: `the threat against ${nameOf(state, id)}` }, turn)
  const e = state.entities[id]
  e.military.mobilizationLevel = clamp(e.military.mobilizationLevel + 12, 0, 100)
  pushNews(state, turn, withArticles(`${nameOf(state, actorId)} Threatens ${nameOf(state, id)}`), withArticles(`${nameOf(state, actorId)} has threatened ${nameOf(state, id)}, which put its armed forces on higher readiness.`), [actorId, id], { category: 'diplomacy', importance: 'major' })
  const cowed = ratio >= 10 && !Object.keys(state.treaties).some((k) => state.treaties[k].active && ['defense_pact', 'guarantee'].includes(state.treaties[k].type) && state.treaties[k].memberIds.includes(id) && !state.treaties[k].memberIds.includes(actorId))
  if (cowed && isSanctionedBy(state, id, actorId)) {
    delete state.sanctions[`SANC-${id}-${actorId}`]
    return `${voice(state, id, 'defy', 't')} Still, we have no wish for a conflict. Our sanctions on you are lifted. We expect the threats to end.`
  }
  return `${voice(state, id, 'defy', 't')} Our forces have been placed on alert${cowed ? ', and we are asking our friends abroad for support' : ' and our partners informed'}.`
}
const isSanctionedBy = (state: WorldState, a: string, b: string) => !!state.sanctions[`SANC-${a}-${b}`]

/** A deal in one line. */
export function describe(state: WorldState, d: Deal): string {
  const c = d.conditions.length ? ` with ${listText(d.conditions.map((k) => conditionText(k, d)))}` : ''
  if (d.kind === 'peace') return `peace: ${listText(d.terms.map((x) => termText(state, x)))}`
  if (d.kind.startsWith('arms')) return `${goodsText(d)} for ${usdText(d.usd ?? 0)}`
  if (d.kind === 'aid') return `${usdText(d.usd ?? 0)} in assistance`
  if (d.kind === 'border_settlement' && d.regionIds.length) return `${regionList(state, d.regionIds)}${d.usd ? ` for ${usdText(d.usd)}` : ''}`
  return `${DEAL_NAME[d.kind]}${c}`
}

// ------------------------------------------------------------------ topics
export interface Topic { short: string; text: string }
/** What there is to talk about with this government, most pressing first. */
export function topicsFor(state: WorldState, id: string): Topic[] {
  const me = state.playerEntityId
  const M = nameOf(state, me)
  const X = nameOf(state, id)
  const out: Topic[] = []
  const war = openWar(state, me, id)
  if (war) {
    const terms = draftTerms(state, war, me)
    out.push({ short: 'peace terms', text: `We propose peace: ${terms.map((t) => (t.kind === 'territory' ? `we keep ${t.regionIds.map((r) => state.regions[r].name).join(', ')}` : t.kind === 'reparations' ? `you pay ${usdText(t.usd)} in reparations` : t.kind === 'withdrawal' ? 'we return all other occupied land' : t.kind === 'prisoners' ? 'prisoners are exchanged' : t.kind === 'arms_limit' ? `you limit your military spending to ${t.spendingPct}%` : 'a non-aggression promise')).join('; ')}.` })
    if (war.active) return out
  }
  const x = disputeBetween(state, me, id)
  if (x.claimedByA.length || x.claimedByB.length || (!war && (x.heldByA.length || x.heldByB.length))) out.push({ short: 'our territorial dispute', text: 'We propose a peaceful resolution to our territorial dispute.' })
  if (isSanctionedBy(state, id, me)) out.push({ short: 'your sanctions on us', text: 'We ask you to lift your sanctions on our country.' })
  const has = (k: string) => treatiesBetween(state, me, id).some((t) => t.type === k && t.memberIds.length === 2)
  if (!areAllied(state, me, id)) out.push({ short: 'a mutual defence agreement', text: `${M} proposes a mutual defense agreement with ${X}.` })
  if (!has('trade_agreement') && !has('economic_union')) out.push({ short: 'a trade agreement', text: `We would like to sign a trade agreement with ${X}.` })
  if (!has('economic_union')) out.push({ short: 'an economic union', text: 'Would your government consider joining our economic union?' })
  if (state.entities[id].military.equipment.aircraft >= 100) out.push({ short: 'buying aircraft', text: 'We are interested in purchasing 20 fighter aircraft from your country.' })
  if (!has('military_base')) out.push({ short: 'a military base', text: `${M} wants to establish a military base in your territory.` })
  if (!has('technology')) out.push({ short: 'a technology partnership', text: 'We propose a technology partnership between our research institutes.' })
  if (!has('non_aggression') && !areAllied(state, me, id)) out.push({ short: 'a non-aggression pact', text: 'We propose a non-aggression pact.' })
  if (!state.sim?.orgs.UN?.vetoIds.includes(me) && !has('un_support')) out.push({ short: 'our bid for a UN Security Council seat', text: 'Would you support our bid for a permanent UN Security Council seat?' })
  if (lastAnnexation(state, me)) out.push({ short: 'recognition of our annexation', text: 'We ask you to recognize our annexation.' })
  out.push({ short: 'how you see relations between us', text: 'How do you see relations between our countries?' })
  // A group governing a territory has no bases, air force or UN vote to offer.
  if (governingGroup(state, id)) return out.filter((x) => !/military base|buying aircraft|UN Security Council|economic union|mutual defence/.test(x.short))
  return out
}

// ---------------------------------------------------- offers to the player
/** A government turns to the player with a proposal of its own. */
export function offerToPlayer(state: WorldState, deal: Deal, turn: number, why: string): boolean {
  const t = talkWith(state, deal.fromId)
  if (t.open || blocked(state, deal) || (t.refused[deal.kind] != null && turn - t.refused[deal.kind] < 120)) return false
  t.open = deal
  t.unread = true
  flagUnread(state, deal.fromId)
  const X = nameOf(state, deal.fromId)
  add(state, deal.fromId, 'them', `${why} We propose ${deal.kind === 'peace' ? `peace on these terms: ${listText(deal.terms.map((x) => termText(state, x)))}` : /^[aeiou]/.test(describe(state, deal)) ? `an ${describe(state, deal)}` : /^\d|\$/.test(describe(state, deal)) ? describe(state, deal) : `a ${describe(state, deal)}`}. Do you accept?`, turn)
  pushNews(state, turn, withArticles(`${X} Proposes ${titled(DEAL_NAME[deal.kind])} to ${nameOf(state, deal.toId)}`), withArticles(`${why} ${X} is waiting for an answer (International Chat).`), [deal.fromId, deal.toId], { category: deal.kind === 'peace' ? 'war' : 'diplomacy', importance: deal.kind === 'peace' ? 'major' : 'medium', locationEntityId: deal.fromId })
  return true
}
const titled = (t: string) => t.replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\b(For|The|Of|In|To|A|An)\b/g, (w) => w.toLowerCase())

/** An enemy of the player names its terms; the war goes on until the
 *  player answers. */
export function offerPeaceToPlayer(state: WorldState, war: War, fromId: string, turn: number): boolean {
  const me = state.playerEntityId
  const t = talkWith(state, fromId)
  if (t.open?.kind === 'peace' && turn - t.lastTurn < 20) return false
  if (war.active && war.lastTalksTurn != null && turn - war.lastTalksTurn < 20) return false
  const mine = war.attackerIds.includes(fromId) ? war.warScore : -war.warScore
  // Turned down once, the same government does not keep sending the same
  // offer: only a real change on the battlefield, or months, bring it back.
  const b = state.sim?.nations[fromId]?.bonuses
  const last = b?.[`peaceScore_${war.id}`]
  if (b && last != null && t.refused.peace != null && Math.abs(mine - last) < 12 && turn - t.refused.peace < 90) return false
  if (b) b[`peaceScore_${war.id}`] = Math.round(mine)
  // The loser offers what the winner would ask for, as far as it can bear.
  let terms = draftTerms(state, war, mine >= 0 ? fromId : me)
  if (mine < 0) { const v = evaluatePeace(state, war, fromId, terms); if (!v.accept) terms = v.counter ?? [{ kind: 'withdrawal' }, { kind: 'non_aggression' }] }
  t.open = null
  delete t.refused.peace
  war.lastTalksTurn = turn
  return offerToPlayer(state, newDeal('peace', fromId, me, { terms }), turn, mine < -25 ? 'Our country has suffered enough. We are ready to end this war.' : mine > 25 ? 'The outcome of this war is clear. We offer you a way out of it.' : 'Neither side is gaining from this war.')
}

/** The player let an ally down. */
export function brokenPromise(state: WorldState, allyId: string, turn: number): void {
  const me = state.playerEntityId
  changeConduct(state, me, { credibility: -15, prestige: -5 })
  adjustOpinion(state, allyId, me, -25)
  remember(state, allyId, me, 'broken_promise', -20, 'Did not help us when we were attacked', turn)
  add(state, allyId, 'them', 'We called on you when we were attacked, and you did not come. We will remember it.', turn)
  talkWith(state, allyId).unread = true
  flagUnread(state, allyId)
  pushNews(state, turn, withArticles(`${nameOf(state, me)} Leaves ${nameOf(state, allyId)} to Fight Alone`), withArticles(`${nameOf(state, me)} has not answered ${nameOf(state, allyId)}'s call for help under their pact. Its promises are worth less now.`), [me, allyId], { category: 'diplomacy', importance: 'major' })
}

/** Leader, government and mood, for the head of the conversation. */
export function facing(state: WorldState, e: WorldEntity): { leader: string; government: string; opinion: number; level: string; threat: string; style: string; temper: string | null } {
  const me = state.playerEntityId
  const g = e.government
  const op = opinionOf(state, e.id, me)
  const first = g.headOfGovernment && g.headOfGovernmentRole !== 'ceremonial' ? `${g.headOfGovernmentTitle ?? 'Head of government'} ${g.headOfGovernment}` : `${g.headOfStateTitle ?? 'Head of state'} ${g.headOfState}`
  return { leader: first, government: g.type.replace(/_/g, ' '), opinion: round(op, 0), level: relationLevel(op), threat: threatLevel(threatOf(state, e.id, me).value), style: STYLE_TEXT[styleOf(state, e.id)], temper: leaderTemper(state, e.id) }
}
export { doctrineFor }
