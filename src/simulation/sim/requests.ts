import { lifeOf } from './life/store'
import { governingGroup } from './talkPartners'
import type { Deal, IntlOrg, NationSim, WorldEntity, WorldState } from '@/domain/schemas'
import { countriesIn } from '../validators/diplomacyActions'
import { adjustOpinion, applyLiftSanction, applyRecognize, applySanction, isSanctioning } from '../modules/diplomacy'
import { forcesOf, militaryStrength } from '../modules/military'
import { applyTransferEquipment, type EquipmentUnit } from '../modules/nationalActions'
import { openWar } from '../modules/peace'
import { applyDeclareWar } from '../modules/war'
import { willIntervene } from '../modules/warSupport'
import { occupiedBy } from '../modules/sovereignty'
import { DEAL_NAME, listText, mainFear, newDeal } from './agreements'
import { moneyIn, usdText } from './civicOrders'
import { clamp, round } from './ids'
import { nameCountries } from './mentions'
import { opinionOf } from './negotiation'
import { findOrg, admitMember, membershipsOf, removeMember, theOrg, voteOnAdmission } from './organizations'
import { areAllied, atWarTogether, conductOf, endTreaty, relationLevel, remember, threatOf, treatiesBetween, TREATY_NAME } from './relations'
import { setBilateralTariff, setEmbargo } from './tradePolicy'

/**
 * What the player asks of another government outside a treaty: "sanction
 * Russia", "leave NATO", "lower your tariffs", "is your army strong?". Each
 * request is weighed by that country's interests and, if granted, carried
 * out here before the answer says so (`done` becomes the record line).
 */
export interface Heard { reply: string; done?: string; deal?: Deal }

const nameOf = (s: WorldState, id: string) => s.entities[id]?.name ?? id
const big = (n: number) => (n >= 1e6 ? `${round(n / 1e6, 1)} million` : Math.round(n).toLocaleString('en-US'))
const warsOf = (s: WorldState, id: string) => Object.values(s.wars).filter((w) => w.active && !w.isCivilWar && [...w.attackerIds, ...w.defenderIds].includes(id))
const enemiesOf = (s: WorldState, id: string) => [...new Set(warsOf(s, id).flatMap((w) => (w.attackerIds.includes(id) ? w.defenderIds : w.attackerIds)))]
/** Countries named in the text besides the two talking; disputed states too. */
function thirdIn(s: WorldState, text: string, me: string, them: string): string | null {
  const low = ` ${text.toLowerCase()} `
  const named = countriesIn(s, text).filter((x) => x !== them && x !== me)
  if (named[0]) return named[0]
  return Object.values(s.entities).find((e) => e.id !== me && e.id !== them && e.kind !== 'country' && new RegExp(`\\b${e.name.toLowerCase().replace(/[^a-z ]/g, '.')}\\b`).test(low))?.id ?? (/\bpalestin/i.test(text) && s.entities.PSE ? 'PSE' : null)
}

// -------------------------------------------------------------- endings
const ENDING: [RegExp, string][] = [[/alliance|allies|defen[cs]e (?:pact|agreement|treaty)/i, 'defense_pact'], [/trade/i, 'trade_agreement'], [/non.?aggression/i, 'non_aggression'], [/economic union/i, 'economic_union'], [/guarantee/i, 'guarantee'], [/\bbase\b/i, 'military_base'], [/technolog/i, 'technology']]
/** "Let's cancel our trade agreement": read before any new proposal. */
export function endingIn(s: WorldState, id: string, text: string, turn: number): Heard | null {
  const me = s.playerEntityId
  const m = text.match(/\b(?:cancel|end|terminate|break(?: off)?|scrap|tear up|quit|dissolve|leave|withdraw from|pull out of|no longer (?:want|need))\s+(?:the\s+|our\s+|this\s+|your\s+|any\s+)*((?:[\w-]+\s+){0,3}?(?:alliance|pact|agreement|treaty|deal|union|partnership|guarantee|base))\b/i) ?? text.match(/\b(we are no longer allies)\b/i)
  if (!m || /\byour\b/i.test(m[0]) || /\bif\b|\bunless\b|\?$/i.test(text) || thirdIn(s, text, me, id)) return null
  const kind = ENDING.find(([re]) => re.test(m[1]))?.[1]
  if (!kind) return null
  const t = treatiesBetween(s, me, id).find((x) => x.type === kind && x.memberIds.length === 2)
  if (!t) {
    const wide = kind === 'defense_pact' ? membershipsOf(s, me).find((o) => o.kind === 'defense' && o.memberIds.includes(id)) : null
    return { reply: wide ? `We are allies through ${wide.abbrev}. That alliance does not end between two members; you would have to leave ${wide.abbrev}.` : `There is no ${TREATY_NAME[kind as 'guarantee']} between us to end.` }
  }
  endTreaty(s, t, turn, 'broken', me)
  return { reply: `We regret this decision, and we will remember it. The ${TREATY_NAME[t.type]} between us is over.`, done: `Ended: ${TREATY_NAME[t.type]} with ${nameOf(s, id)}. Our word counts for less with others.` }
}

// ------------------------------------------------------------- questions
export function answerQuestion(s: WorldState, id: string, raw: string): Heard | null {
  const me = s.playerEntityId
  const text = nameCountries(s, raw, me)
  const asks = /\?\s*$/.test(text) || /^\s*(?:what|who|how|do|does|did|are|is|will|would|when|where|which|why|can|could|have|has|tell (?:me|us) about)\b/i.test(text)
  if (!asks || /^\s*(?:can|could|may) (?:we|i)\b|\b(?:give|send|sell|lend) us\b/i.test(text)) return null
  const e = s.entities[id]
  const n = s.sim?.nations[id]
  const third = thirdIn(s, text, me, id)
  const secret = opinionOf(s, id, me) < -30
  if (third && /\b(?:think|opinion|view|feel|stance|position|see|like|trust|hate|relations?|about|fear|afraid)\b/i.test(text)) {
    const op = opinionOf(s, id, third)
    const th = threatOf(s, id, third)
    const T = nameOf(s, third)
    const with_ = areAllied(s, id, third) ? `${T} is our ally.` : enemiesOf(s, id).includes(third) ? `We are at war with ${T}.` : ''
    return { reply: `${with_ ? `${with_} ` : ''}We would call our relations with ${T} ${relationLevel(op).toLowerCase()}.${th.value >= 35 ? ` It worries us: ${th.why[0]}.` : op >= 40 ? ' We value that friendship.' : op <= -40 ? ' We expect little good from that government.' : ' We watch developments there calmly.'}${isSanctioning(s, id, third) ? ' Our sanctions against it are in force.' : ''}` }
  }
  if (/\b(?:who (?:is|are|leads|rules|governs)|your (?:leader|president|prime minister|king|chancellor|name))\b/i.test(text) && /\b(?:leader|president|minister|king|queen|chancellor|you|rules|leads|governs|in charge)\b/i.test(text)) {
    const g = e.government
    const hog = g.headOfGovernment && g.headOfGovernment !== g.headOfState ? ` ${g.headOfGovernmentTitle ?? 'Head of government'}: ${g.headOfGovernment}.` : ''
    return { reply: `You are speaking with the government of ${e.name}. ${g.headOfStateTitle ?? 'Head of state'}: ${g.headOfState}.${hog}` }
  }
  if (/\b(?:nukes?|nuclear|atomic|warheads?)\b/i.test(text) && /\b(?:have|has|got|own|many|possess|developing|building)\b/i.test(text)) {
    const w = forcesOf(e).warheads
    const making = !!n?.bonuses.nukeCost
    return { reply: w > 0 ? `It is no secret that we do: about ${Math.round(w).toLocaleString('en-US')} warheads. They exist to prevent war.` : making ? 'Our nuclear activities are our own affair. We have nothing further to say on it.' : 'No. We have no nuclear weapons and no programme to build them.' }
  }
  if (/\b(?:attack|invade|declare war|threaten|hostile|danger)\b/i.test(text) && /\b(?:us|we|our|me)\b/i.test(text)) {
    if (atWarTogether(s, me, id)) return { reply: 'Our countries are already at war.' }
    const op = opinionOf(s, id, me)
    return { reply: areAllied(s, me, id) ? 'We are allies. The question should not arise.' : op > -30 ? 'No. We have no such plans, and we expect the same of you.' : `We do not discuss our plans with a government we have these relations with. We would call them ${relationLevel(op).toLowerCase()}. Conduct yourselves accordingly.` }
  }
  if (/\b(?:army|military|armed forces|troops|soldiers|tanks|strong|powerful|navy|air force|weapons)\b/i.test(text)) {
    const f = e.military
    const ratio = militaryStrength(s.entities[me]) / Math.max(1, militaryStrength(e))
    return { reply: secret ? 'You will understand that we do not discuss our defences with you. Strong enough.' : `We have ${big(f.personnelActive)} active soldiers, ${big(f.equipment.tanks)} tanks, ${big(f.equipment.aircraft)} combat aircraft and ${big(f.equipment.ships)} warships, and spend ${round(e.economy.militarySpendingPctOfGdp, 1)}% of our GDP on defence. ${ratio > 1.5 ? 'We know that yours are the stronger forces.' : ratio < 0.67 ? 'We believe that is more than you can say.' : 'Our forces are roughly a match for yours.'}` }
  }
  if (/\b(?:economy|econom\w+|gdp|inflation|unemployment|debt|growth|rich|poor|money)\b/i.test(text) && !/\b(?:give|send|lend|union|agreement|support us)\b/i.test(text)) {
    const c = e.economy
    return { reply: `Our economy produces ${usdText(c.gdpUsd)} a year and is ${c.growthRatePct >= 0 ? 'growing' : 'shrinking'} by ${Math.abs(c.growthRatePct).toFixed(1)}%. Inflation stands at ${c.inflationPct.toFixed(1)}%, unemployment at ${c.unemploymentRatePct.toFixed(1)}%.${c.growthRatePct < 0.5 ? ' We are open to anything that would bring more trade.' : ''}` }
  }
  if (/\bwhat (?:do|would|does) (?:you|your \w+) (?:need|want)\b/i.test(text)) {
    const f = mainFear(s, id, me)
    return { reply: `${e.economy.growthRatePct < 1.5 ? 'Growth, above all: more trade would help us.' : 'Stability, so that our economy can go on growing.'}${f && f.value >= 35 ? ` And security: ${nameOf(s, f.id)} worries us.` : ''}` }
  }
  if (/\b(?:help|defend|support|protect|stand (?:by|with)) us\b/i.test(text) && /\bif\b|\bwhen\b|attacked/i.test(text)) return { reply: areAllied(s, me, id) ? 'We have signed a promise to stand by you, and we take our promises seriously. How we help would depend on the situation.' : `We have promised you nothing of the kind. If you want such a promise, propose a ${DEAL_NAME.defense_pact}.` }
  if (/\bour (?:enemy|friend|ally)\b|\b(?:enemies|friends|allies)\s*\?*$/i.test(text) && /^\s*(?:are|is) /i.test(text)) { const op = opinionOf(s, id, me); return { reply: areAllied(s, me, id) ? 'We are allies.' : op >= 40 ? 'We count you among our friends.' : op <= -40 ? 'You have given us little reason to call you a friend.' : 'Neither friend nor enemy. That can change in either direction.' } }
  if (/\b(?:at war|wars?|fighting|doing in|troops in|enem(?:y|ies))\b/i.test(text) && !/\b(?:join|help)\b/i.test(text)) {
    const l = enemiesOf(s, id)
    const fear = mainFear(s, id)
    return { reply: l.length ? `We are at war with ${listText(l.slice(0, 4).map((x) => nameOf(s, x)))}.` : `We are at peace with everyone.${fear && fear.value >= 35 ? ` The country that worries us most is ${nameOf(s, fear.id)}.` : ''}` }
  }
  if (/\b(?:allies|alliances?|friends|on your side)\b/i.test(text) && !/\b(?:our ally|become|join|be (?:our )?(?:friends|allies)|we be|wanna)\b/i.test(text)) {
    const orgs = membershipsOf(s, id).filter((o) => o.kind === 'defense').map((o) => theOrg(o))
    const pals = [...e.relations].filter((r) => s.entities[r.otherEntityId] && r.opinion >= 40).sort((a, b) => b.opinion - a.opinion).slice(0, 3).map((r) => nameOf(s, r.otherEntityId))
    return { reply: `${orgs.length ? `We belong to ${listText(orgs)}. ` : 'We belong to no military alliance. '}${pals.length ? `Our closest friends are ${listText(pals)}.` : 'We have few close friends.'}` }
  }
  if (/\b(?:population|how many people|citizens|inhabitants)\b/i.test(text)) return { reply: `${big(e.population.total)} people live in ${e.name}.` }
  if (/\belections?\b/i.test(text) && /\bwhen|next\b/i.test(text)) return { reply: e.government.electionDueTurn == null ? 'No election is planned in our country.' : `Our next election is due in about ${Math.max(1, Math.round((e.government.electionDueTurn - s.turn) / 10))} months.` }
  if (/^\s*how are you|how(?:'s| is) it going|how are things/i.test(text)) return { reply: `Well enough, thank you. ${e.population.unrest > 50 ? 'These are restless times at home.' : enemiesOf(s, id).length ? 'The war is on everyone\'s mind.' : 'Things are calm here.'} What can we do for you?` }
  return null
}

// -------------------------------------------------------------- requests
interface Ctx { s: WorldState; me: string; id: string; them: WorldEntity; op: number; text: string; turn: number; third: string | null; pay: number; org: IntlOrg | null }
type Ask = [RegExp, (c: Ctx) => Heard | null]
const NO = (why: string): Heard => ({ reply: why })
const yes = (c: Ctx, need: number): boolean => c.op + c.pay >= need
/** What stands in the way, said honestly with the figure behind it. */
const cold = (c: Ctx, need: number) => (c.op < 0 ? `With relations as they are (${Math.round(c.op)}), that is out of the question.` : `That takes more trust than there is between us today: relations are at ${Math.round(c.op)}, and it would need about ${need}.`)
const affair = (c: Ctx): Heard => { adjustOpinion(c.s, c.id, c.me, -2); return NO('That is an internal matter of our country, and we do not take instructions on it.') }

/** Working together on one thing: a real, modest gain for both sides. */
function together(key: string, need: number, what: string, gain: string, effect: (e: WorldEntity, n: NationSim) => void, cost = 0.005) {
  return (c: Ctx): Heard => {
    const b = c.s.sim!.nations[c.me].bonuses
    const last = b[`joint_${key}_${c.id}`]
    if (last != null && c.turn - last < 120) return NO(`We are already working together on ${what}. Let us see the results before we plan the next step.`)
    if (!yes(c, need)) return NO(`${cold(c, need)} We would not start with ${what}.`)
    b[`joint_${key}_${c.id}`] = c.turn
    let paid = 0
    for (const x of [c.me, c.id]) {
      const e = c.s.entities[x]
      const usd = (cost / 100) * e.economy.gdpUsd
      if (x === c.me) paid = usd
      e.economy.treasuryUsd -= usd
      effect(e, c.s.sim!.nations[x])
    }
    adjustOpinion(c.s, c.id, c.me, 4)
    adjustOpinion(c.s, c.me, c.id, 4)
    remember(c.s, c.id, c.me, 'support', 5, `Worked with us on ${what}`, c.turn)
    return { reply: `Gladly. Our ministries have agreed on ${what}, and the work begins now.`, done: `Agreed: ${what} with ${c.them.name}. ${gain}; it costs us ${usdText(paid)}. Relations improve.` }
  }
}
const growth = (x: number) => (e: WorldEntity) => { e.economy.growthRatePct += x }

const ASKS: Ask[] = [
  // Third countries.
  [/\b(?:stop|don'?t|do not|leave|quit)\b.*\b(?:threaten\w*|bully\w*|attack\w*|harass\w*|invad\w*|alone|bomb\w*|fighting)\b/i, (c) => (!c.third ? null : enemiesOf(c.s, c.id).includes(c.third) ? NO(`The war with ${nameOf(c.s, c.third)} will end when its causes are settled. If you want to help, bring both sides to the table.`) : NO(`We mean ${nameOf(c.s, c.third)} no harm${opinionOf(c.s, c.id, c.third) < -30 ? ', but we will defend our interests' : ''}.`))],
  // Wars.
  [/\b(?:declare war|attack|invade|go to war|fight|bomb|join (?:us|our|the|forces)|help us (?:fight|against|defeat)|stand with us|side with us|team up)\b/i, (c) => {
    const X = c.third ?? (/\bwar\b|\bfight\b/i.test(c.text) ? (enemiesOf(c.s, c.me)[0] ?? null) : null)
    if (!X) return null
    if (/terror|climate|crime|drugs/i.test(c.text)) return null
    const T = nameOf(c.s, X)
    if (areAllied(c.s, c.id, X)) { adjustOpinion(c.s, c.id, c.me, -5); return NO(`${T} is our ally. We will not turn against it.`) }
    const war = warsOf(c.s, c.me).find((w) => [...w.attackerIds, ...w.defenderIds].includes(X) && !(w.attackerIds.includes(X) === w.attackerIds.includes(c.me)))
    if (enemiesOf(c.s, c.id).includes(X)) return NO(`We are already at war with ${T}.`)
    if (!war) return /declare war|attack|invade|go to war|bomb/i.test(c.text) ? NO(`We will not start a war with ${T} on request. ${opinionOf(c.s, c.id, X) < -30 ? `But we share your concern about it, and would talk about a ${DEAL_NAME.defense_pact}.` : `We have no quarrel with it that would justify one.`}`) : { reply: '', deal: newDeal('defense_pact', c.me, c.id) }
    const will = war.defenderIds.includes(c.me) ? willIntervene(c.s, c.id, war) + c.pay / 60 : (c.op - 60 + c.pay) / 60 + Math.max(0, -opinionOf(c.s, c.id, X) - 30) / 60 - (forcesOf(c.s.entities[X]).warheads > 0 ? 1.5 : 0)
    const bound = areAllied(c.s, c.me, c.id) && war.defenderIds.includes(c.me)
    if (will < (bound ? 0.7 : 1.1)) return NO(`Your war with ${T} is not one we can enter. ${forcesOf(c.s.entities[X]).warheads > 0 ? `${T} has nuclear weapons, and the risk is too great.` : bound ? 'We will do what we can short of that.' : 'Our people would not understand why their soldiers should die in it.'} We can talk about other support.`)
    applyDeclareWar(c.s, c.id, X, c.turn)
    remember(c.s, c.me, c.id, 'support', 25, `Went to war beside us against ${T}`, c.turn)
    return { reply: `You will not stand alone. Our forces are entering the war against ${T}.`, done: `${c.them.name} has entered the war against ${T}.` }
  }],
  [/\bsanctions?\b/i, (c) => {
    if (!c.third) return null
    const T = nameOf(c.s, c.third)
    if (/\b(?:lift|end|drop|remove|stop|ease)\b/i.test(c.text)) {
      if (!isSanctioning(c.s, c.id, c.third)) return NO(`We have no sanctions against ${T}.`)
      if (opinionOf(c.s, c.id, c.third) < -40 && !yes(c, 95)) return NO(`Our sanctions against ${T} have good reasons, and those reasons still stand.`)
      if (!yes(c, 45)) return NO(cold(c, 45))
      applyLiftSanction(c.s, c.id, c.third)
      return { reply: `At your request we have reviewed them. Our sanctions against ${T} are lifted.`, done: `${c.them.name} lifted its sanctions on ${T}.` }
    }
    if (isSanctioning(c.s, c.id, c.third)) return NO(`Our sanctions against ${T} are already in force.`)
    const v = opinionOf(c.s, c.id, c.third)
    if (areAllied(c.s, c.id, c.third) || v > 10) return NO(`Our relations with ${T} are good. We see no reason to punish it.`)
    if (c.op * 0.7 + c.pay - v < 65) return NO(`Sanctions against ${T} would cost our own economy too. We are not convinced they are worth it.`)
    applySanction(c.s, c.id, c.third)
    adjustOpinion(c.s, c.third, c.id, -20)
    adjustOpinion(c.s, c.third, c.me, -6)
    return { reply: `We share your view of ${T}. Our sanctions take effect today.`, done: `${c.them.name} imposed sanctions on ${T}.` }
  }],
  [/\b(?:stop|end|halt|cut|quit|cease|do(?: not|n't))\s+(?:\w+\s+){0,2}?(?:buying|trading|trade|importing|imports?|selling|exports?|business|supplying|arming|helping|supporting)\b/i, (c) => {
    if (!c.third) return null
    const T = nameOf(c.s, c.third)
    if (c.s.sim!.nations[c.id].trade.embargoes.includes(c.third)) return NO(`We no longer trade with ${T}.`)
    const v = opinionOf(c.s, c.id, c.third)
    if (areAllied(c.s, c.id, c.third) || c.op * 0.7 + c.pay - v < 85) return NO(`Our companies and households depend on that trade. We will not cut our ties with ${T} for the sake of a request.`)
    setEmbargo(c.s, c.id, c.third, true)
    return { reply: `It will hurt us as well, but you are right. We are ending our trade with ${T}.`, done: `${c.them.name} imposed a trade embargo on ${T}.` }
  }],
  // Organizations.
  [/\b(?:leave|quit|exit|withdraw from|get out of|pull out of)\b/i, (c) => {
    if (!c.org) return null
    if (!c.org.memberIds.includes(c.id)) return NO(`We are not a member of ${theOrg(c.org)}.`)
    const need = c.org.kind === 'defense' ? 150 : 135
    if (!yes(c, need)) { adjustOpinion(c.s, c.id, c.me, -3); return NO(`${c.org.abbrev} is part of how we secure our future. We are not leaving it${c.pay ? ', and that is not a question of money' : ''}.`) }
    removeMember(c.s, c.org, c.id, c.turn)
    return { reply: `It was not an easy decision. We are leaving ${theOrg(c.org)}.`, done: `${c.them.name} left ${theOrg(c.org)}.` }
  }],
  [/\bjoin\b|\bbecome (?:a )?member/i, (c) => {
    if (!c.org) return null
    if (c.org.memberIds.includes(c.id)) return NO(`We are already a member of ${theOrg(c.org)}.`)
    if (!c.org.memberIds.includes(c.me)) return NO(`You are not a member of ${theOrg(c.org)} yourselves. We would want to hear that from its members.`)
    if (!yes(c, 35)) return NO(cold(c, 35))
    const v = voteOnAdmission(c.s, c.org, c.id, () => 0.5)
    if (!v.passed) { const no = Object.keys(v.votes).filter((m) => v.votes[m] === 'no'); return NO(`We would be willing. But the members do not want us: ${listText(no.slice(0, 3).map((m) => nameOf(c.s, m)))}${no.length > 3 ? ` and ${no.length - 3} more` : ''} voted against${no[0] ? `, because ${v.reasons[no[0]]}` : ''}.`) }
    admitMember(c.s, c.org, c.id, c.turn)
    return { reply: `We have applied, and the members have voted for us. We are proud to join ${theOrg(c.org)}.`, done: `${c.them.name} joined ${theOrg(c.org)}.` }
  }],
  [/\b(?:split|divide|carve up|partition|conquer|take)\b/i, (c) => { if (!c.third) return null; adjustOpinion(c.s, c.id, c.me, -5); return NO(`We will not discuss dividing up ${nameOf(c.s, c.third)}. Borders are not bargaining chips.`) }],
  // Their borders and territory.
  [/\b(?:withdraw|pull (?:out|back)|get out|leave)\b.*\b(?:troops|soldiers|forces|army|from|of|out)\b/i, (c) => {
    const held = c.third ? occupiedBy(c.s, c.id, c.third) : []
    if (c.third && !held.length) return NO(`We hold no land of ${nameOf(c.s, c.third)}.`)
    if (!c.third) return null
    adjustOpinion(c.s, c.id, c.me, -3)
    return NO(`Our forces are in ${nameOf(c.s, c.third)} for reasons of our own security. They will leave when there is a peace settlement, not before.`)
  }],
  [/\brecogni[sz]e\b/i, (c) => {
    if (!c.third) return null
    const x = c.s.entities[c.third]
    if (x.kind !== 'disputed_entity') return NO(`We already have full diplomatic relations with ${x.name}.`)
    const b = c.s.sim!.nations[c.id].bonuses
    if (b[`recog_${x.id}`]) return NO(`We have already recognized ${x.name}.`)
    if (!yes(c, 65) || opinionOf(c.s, c.id, x.id) < -20) return NO(`Recognizing ${x.name} would have consequences for our relations with others. ${c.op >= 65 ? 'We do not support it.' : 'Our position is unchanged.'}`)
    b[`recog_${x.id}`] = 1
    applyRecognize(c.s, c.id, x.id)
    return { reply: `We have decided to recognize ${x.name}.`, done: `${c.them.name} recognized ${x.name}.` }
  }],
  [/\b(?:become|be|join|merge|unite|unify|part of)\b.*\b(?:part of (?:our|us|\w+)|with us|our country|one country|our (?:state|province)|unite|unify|merge)\b|\b(?:unite|merge|unify)\b/i, (c) => { adjustOpinion(c.s, c.id, c.me, -8); return NO(`${c.them.name} is a sovereign country and will remain one. We are ready to work closely with you, but not to disappear.`) }],
  [/\bsurrender\b|^\s*(?:just )?give up[.!]*$|\bcapitulate\b/i, (c) => { adjustOpinion(c.s, c.id, c.me, -5); return NO('Surrender? We are not at war. If that was meant as a threat, we have taken note of it.') }],
  // Trade.
  [/\btariffs?\b|\bdut(?:y|ies)\b/i, (c) => {
    const now = c.s.sim!.nations[c.id].trade.tariffsOn[c.me] ?? 0
    if (now <= 0) return { reply: `We have no special tariffs on your goods, only those that apply to everyone. A ${DEAL_NAME.trade_agreement} would lower them further.` }
    if (!yes(c, 10)) return NO(`Those tariffs answer how things stand between us. ${cold(c, 10)}`)
    setBilateralTariff(c.s, c.id, c.me, 0)
    return { reply: 'Very well. The special tariffs on your goods are lifted.', done: `${c.them.name} lifted its ${round(now, 0)}% tariff on our goods.` }
  }],
  [/\b(?:let'?s (?:trade|do business|make a deal)|trade with (?:us|you|each other)|(?:buy(?:ing)?|purchas\w+|import(?:ing)?|sell(?:ing)?(?: us| you)?|get|want)\b.*\b(?:oil|gas|coal|energy|grain|wheat|food|steel|cars|chips|goods|minerals|metals|uranium|lithium|products|medicine)|(?:cheap|cheaper|lower|more)\b.*\b(?:oil|gas|energy|prices?|goods))\b/i, (c) => {
    if (c.s.sim!.nations[c.id].trade.embargoes.includes(c.me)) return NO('Our embargo against you is in force. It would have to be settled first.')
    if (treatiesBetween(c.s, c.me, c.id).some((t) => t.type === 'trade_agreement' || t.type === 'economic_union')) return NO('Our companies already trade freely with each other under our agreement. Prices are set by the market, not by governments.')
    return { reply: '', deal: newDeal('trade_agreement', c.me, c.id) }
  }],
  // Arms and help.
  [/^(?!.*\b(?:give up|stop|end|abandon|dismantle|destroy)\b).*\b(?:give|send|lend|have|get|need|want|donate)\b.*\b(tanks?|jets?|planes?|aircraft|fighters?|ships?|artillery|weapons?|arms|nukes?|nuclear|warheads?|missiles?|ammunition)\b/i, (c) => {
    if (/nuke|nuclear|warhead/i.test(c.text)) return NO(forcesOf(c.them).warheads > 0 ? 'Never. Nuclear weapons are not handed to anyone, not even to friends.' : 'We have none, and would not give them away if we did.')
    const unit: EquipmentUnit = /jet|plane|aircraft|fighter/i.test(c.text) ? 'aircraft' : /ship/i.test(c.text) ? 'ships' : /artiller/i.test(c.text) ? 'artillery' : 'tanks'
    const need = enemiesOf(c.s, c.me).length ? 55 : 80
    const b = c.s.sim!.nations[c.me].bonuses
    const spare = Math.floor(c.them.military.equipment[unit] * 0.02)
    if (spare < 1 || !yes(c, need) || c.turn - (b[`gift_${c.id}`] ?? -9999) < 180) return NO(`We do not give weapons away${c.op >= need ? ' again so soon' : ''}. If you are interested in buying, name a number and we will name a price.`)
    b[`gift_${c.id}`] = c.turn
    const asked = Number(c.text.match(/\b(\d[\d,]*)\b/)?.[1]?.replace(/,/g, '')) || spare
    const got = applyTransferEquipment(c.s, c.id, c.me, unit, Math.min(asked, spare))
    return { reply: `For a friend, we can spare ${got} ${unit}. They are on their way.`, done: `${c.them.name} gave us ${got} ${unit}.` }
  }],
  [/\b(?:pay|give|send|owe|lend|loan|borrow)\b(?: (?:us|me))?\b/i, (c) => (c.pay || !moneyIn(c.text) ? null : { reply: '', deal: newDeal('aid', c.me, c.id, { usd: moneyIn(c.text), quantity: -1 }) })],
  [/\breparations?\b|\bcompensat/i, (c) => { adjustOpinion(c.s, c.id, c.me, -4); return NO('We owe you nothing, and see no ground for such a demand.') }],
  [/\b(?:need|want|ask for|send|give us)\b.*\b(?:help|support|assistance)\b|^\s*help(?: us)?\s*[.!]*$/i, (c) => { const foes = enemiesOf(c.s, c.me); return NO(yes(c, 10) ? `Tell us what you need. ${foes.length ? `We can talk about weapons, money or our part in your war with ${nameOf(c.s, foes[0])}.` : 'If it is money, name a sum; if it is weapons, name a number.'}` : cold(c, 10)) }],
  // Cooperation with an effect for both.
  [/\bterror\w*|\bextremis/i, together('terror', 0, 'the fight against terrorism', 'Stability rises a little in both countries', (e) => { e.government.stability = clamp(e.government.stability + 0.8, 0, 100) })],
  [/\b(?:exercises?|drills?|manoeuv|maneuv|train (?:together|our))/i, together('drill', 25, 'joint military exercises', 'Both armies are better trained', (e) => { if (e.military.forces) e.military.forces.training = clamp(e.military.forces.training + 2, 0, 100); e.military.morale = clamp(e.military.morale + 1, 0, 100) })],
  [/\b(?:share|exchange|swap)\b.*\b(?:intelligence|information|intel|secrets)\b/i, together('intel', 40, 'sharing intelligence', 'Both countries are safer', (e) => { e.government.stability = clamp(e.government.stability + 0.8, 0, 100); e.government.coupRisk = clamp(e.government.coupRisk - 1, 0, 100) })],
  [/\bclimate\b|\bemissions?\b|\bglobal warming\b|\benvironment/i, together('climate', 0, 'climate protection', 'Emissions fall by 0.5% in both countries', (_e, n) => { if (n.climate) n.climate.co2Mt = round(n.climate.co2Mt * 0.995, 2) }, 0.02)],
  [/\bspace\b|\bmoon\b|\bmars\b|\bsatellites?\b/i, together('space', 20, 'space research', 'Both gain prestige and know-how', (e, n) => { if (n.culture) n.culture.softPower = clamp(round(n.culture.softPower + 0.4, 2), 0, 100); growth(0.02)(e) }, 0.02)],
  [/\b(?:pipelines?|railways?|rail|bridge|tunnel|highway|power line|canal|factory|infrastructure)\b/i, together('link', 15, 'a joint infrastructure project', 'Growth rises by 0.05 points in both countries', growth(0.05), 0.05)],
  [/\b(?:students?|universit\w*|culture|cultural|exchange program\w*|football|sports?|tourism|tourists)\b/i, together('people', 0, 'exchanges between our people', 'Both gain influence', (_e, n) => { if (n.culture) n.culture.softPower = clamp(round(n.culture.softPower + 0.3, 2), 0, 100) })],
  [/\bvisas?\b|\bborders?\b/i, (c) => (c.s.sim!.orgs.EU?.memberIds.includes(c.me) && c.s.sim!.orgs.EU.memberIds.includes(c.id) ? NO('Our citizens already travel freely between our countries as members of the EU.') : null)],
  [/\bvisas?\b|\b(?:open|freely|free movement)\b.*\bborders?\b|\bborders?\b.*\bopen\b|\bopen your borders\b|\btravel (?:freely|without)/i, (c) => { const h = together('visa', 30, 'travel without visas', 'Travel and business grow (growth +0.03 points)', growth(0.03), 0.002)(c); if (c.s.sim!.nations[c.me].bonuses[`joint_visa_${c.id}`] === c.turn) for (const k of [`${c.me}|${c.id}`, `${c.id}|${c.me}`]) lifeOf(c.s).visas[k] = { rule: 'free', turn: c.turn }; return h }],
  [/\b(?:airspace|pass (?:through|over)|passage|transit|overfly|fly over)\b/i, (c) => NO(yes(c, 50) ? `As friends we have no objection. Your movements in peacetime will not be hindered. For anything lasting, let us agree on a ${DEAL_NAME.military_base}.` : `Foreign forces on our soil or in our skies need a treaty. ${cold(c, 50)}`)],
  [/\brefugees?\b|\bimmigrants?\b/i, (c) => {
    const b = c.s.sim!.nations[c.me].bonuses
    if (!yes(c, 45) || c.turn - (b[`refuge_${c.id}`] ?? -9999) < 180) return NO(c.op >= 45 ? 'We have only just taken people in. We need time.' : `Our own cities are under strain. ${cold(c, 45)}`)
    b[`refuge_${c.id}`] = c.turn
    const k = Math.min(20000, Math.round(c.them.population.total * 0.0005), Math.round(c.s.entities[c.me].population.total * 0.0005))
    c.s.entities[c.me].population.total -= k
    c.them.population.total += k
    c.them.population.unrest = clamp(c.them.population.unrest + 0.5, 0, 100)
    return { reply: `We will do our part and take in ${k.toLocaleString('en-US')} people.`, done: `${c.them.name} takes in ${k.toLocaleString('en-US')} refugees from us.` }
  }],
  [/\bextradit|\bhand over\b.*\b(?:criminals?|suspects?|terrorists?)|\bcriminals\b/i, together('police', 20, 'extradition and police work', 'Unrest falls a little in both countries', (e) => { e.population.unrest = clamp(e.population.unrest - 0.5, 0, 100) }, 0.001)],
  // Matters we can only answer.
  [/\bspy(?:ing)?\b|\bspies\b|\bhacking\b|\bcyber/i, (c) => NO(c.op >= 0 ? 'We do not comment on intelligence matters. You may be assured that we mean you no harm.' : 'We do not comment on intelligence matters. You might look at your own services first.')],
  [/\bnuclear\b|\bnukes?\b|\bdisarm/i, (c) => {
    const n = c.s.sim!.nations[c.id]
    if (forcesOf(c.them).warheads > 0) return NO('Our deterrent is not up for discussion while others keep theirs.')
    if (!n.bonuses.nukeCost) return NO('We have no nuclear weapons programme.')
    if (!yes(c, 60) || (mainFear(c.s, c.id)?.value ?? 0) > 70) return NO('Our programme answers the threats around us. Remove those, and we can talk.')
    n.bonuses.nukeCost = 0
    return { reply: 'We accept your concern. The programme is stopped.', done: `${c.them.name} stopped its nuclear weapons programme.` }
  }],
  [/\bvote (?:for|with) us\b|\bat the un\b|\bun vote\b/i, (c) => NO(yes(c, 40) ? 'You know that we usually see things alike. We decide each vote on its merits, and we will not forget who our friends are.' : 'We decide each vote on its merits. We make no promises.')],
  [/\b(?:(?<!congratulations on (?:your|the|winning the) )elections?|democracy|human rights|oppress\w*|political prisoners?|prisoners?|dissidents|opposition|free press|protest\w*|minorit\w*|women|genocide|torture)\b/i, (c) => {
    if (c.them.government.type === 'democracy') return NO('We are a democracy with free elections and independent courts. You are welcome to see for yourselves.')
    if (!/prisoner|dissident|opposition|oppress/i.test(c.text) || !yes(c, 70) || c.s.sim!.nations[c.id].bonuses.amnesty) return affair(c)
    c.s.sim!.nations[c.id].bonuses.amnesty = 1
    c.them.population.unrest = clamp(c.them.population.unrest - 2, 0, 100)
    return { reply: 'Out of respect for you, a number of people will be pardoned. We do not wish to discuss it in public.', done: `${c.them.name} pardoned political prisoners at our request. Unrest there eases.` }
  }],
  [/\b(?:visit|summit|meet(?:ing)?|invite|come to|conference)\b/i, (c) => {
    const b = c.s.sim!.nations[c.me].bonuses
    if (c.op < -50) return NO(`Our leader will not meet yours while relations are at ${Math.round(c.op)}.`)
    if (c.turn - (b[`gest_visit_${c.id}`] ?? -9999) < 60) return NO('Our leaders met only recently. Let us first carry out what was discussed.')
    b[`gest_visit_${c.id}`] = c.turn
    adjustOpinion(c.s, c.id, c.me, 5)
    adjustOpinion(c.s, c.me, c.id, 3)
    remember(c.s, c.id, c.me, 'support', 4, 'Met our leader for talks', c.turn)
    return { reply: 'We accept with pleasure. The meeting of our leaders has taken place in a good spirit.', done: `Our leaders met. ${c.them.name}'s view of us rises to ${Math.round(opinionOf(c.s, c.id, c.me))}.` }
  }],
  // Tone.
  [/\b(?:sorry|apologi[sz]e|apologies|forgive|regret)\b/i, (c) => {
    const b = c.s.sim!.nations[c.me].bonuses
    const fresh = c.turn - (b[`gest_apologize_${c.id}`] ?? -9999) >= 60
    if (!fresh) return NO('We have heard your apology. Now we would like to see it borne out.')
    b[`gest_apologize_${c.id}`] = c.turn
    adjustOpinion(c.s, c.id, c.me, 5)
    remember(c.s, c.id, c.me, 'support', 4, 'Apologized to us', c.turn)
    return NO(c.op < -20 ? 'We take note of your apology. It does not undo what happened, but it is a beginning.' : 'That is good of you to say. Let us look ahead.')
  }],
  [/\b(?:idiots?|stupid|weak|losers?|pathetic|clowns?|dumb|morons?|hate you|ugly|coward\w*|fools?|trash|garbage|suck|shut up|joke of|worthless|liars?|damn|hell|fuck\w*|shit\w*|bastards?|get lost|go away|nobody likes you)\b/i, (c) => { adjustOpinion(c.s, c.id, c.me, -6); remember(c.s, c.id, c.me, 'dispute', -6, 'Insulted us', c.turn); return NO('That is no way for one government to speak to another. We will remember it.') }],
  [/\b(?:congratulations?|congrats|happy (?:new year|birthday|holidays|independence|national)|merry christmas|best wishes|well done|good luck|condolences|praise|admire|love (?:you|your)|great (?:country|leader|people)|you are (?:great|strong|the best))\b/i, (c) => {
    const b = c.s.sim!.nations[c.me].bonuses
    if (c.turn - (b[`gest_kind_${c.id}`] ?? -9999) >= 60) { b[`gest_kind_${c.id}`] = c.turn; adjustOpinion(c.s, c.id, c.me, 1.5) }
    return NO('Thank you for your kind words. We return them warmly.')
  }],
  [/\b(?:friends?|friendship|friendly|closer|better relations|improve (?:our )?relations|get along|cooperat\w*|work together|partners?)\b/i, (c) => {
    const b = c.s.sim!.nations[c.me].bonuses
    if (c.turn - (b[`gest_kind_${c.id}`] ?? -9999) >= 60) { b[`gest_kind_${c.id}`] = c.turn; adjustOpinion(c.s, c.id, c.me, 2) }
    return NO(c.op >= 40 ? 'We already count you among our friends. Let us build on it.' : c.op > -20 ? 'We would welcome that. Friendship grows out of what we do together: trade, for a start.' : 'After all that has happened, that will take time. Show us that you mean it.')
  }],
  [/\bweather\b|\bnice day\b|\bhow was\b/i, () => NO('A pleasant subject for a reception. Was there something you wished to discuss?')],
  [/\bjoke\b|\bfunny\b|\bhaha|\blol\b/i, () => NO('Diplomats tell no jokes; they only write communiqués that sound like them. Was there something else?')],
  [/^\s*(?:bye|goodbye|see you|farewell|that is all|nothing)\b/i, () => NO('Goodbye. Our door remains open.')],
]

/** Something asked of them that is not a treaty. Null: not understood. */
export function hearRequest(s: WorldState, id: string, raw: string, turn: number): Heard | null {
  const me = s.playerEntityId
  const text = nameCountries(s, raw, me)
  // "We will pay you $5 billion if you leave NATO."
  const offer = /\b(?:we|i)(?:'ll| will| can| would| offer to)? (?:pay|give|offer|send)(?: to)? you\b|\bin (?:return|exchange) for \$/i.test(text) ? moneyIn(text) : null
  const them = s.entities[id]
  const rest = offer ? text.replace(/^.*?\b(?:if you|to|for you to)\b/i, '') : text
  const c: Ctx = { s, me, id, them, op: opinionOf(s, id, me), text: rest, turn, third: thirdIn(s, rest, me, id), org: findOrg(s, rest.replace(/^.*?\b(?:join|leave|quit|exit|from|out of|member of)\s+/i, '').replace(/[.!?]+$/, '')), pay: offer ? clamp((offer / Math.max(1, them.economy.gdpUsd)) * 100 * 15, 0, 60) : 0 }
  if (atWarTogether(s, me, id)) return openWar(s, me, id) ? { reply: (governingGroup(s, id) ? 'We are at war with you.' : 'Our countries are at war.') + ' Until the fighting ends we will speak of nothing but peace. If you want it, tell us your terms.' } : null
  if (conductOf(s, me).credibility < 25 && offer) return { reply: 'Your government has broken its word too often. We would want to see the money first.' }
  for (const [re, answer] of ASKS) {
    if (!re.test(rest)) continue
    const h = answer(c)
    if (!h) continue
    if (offer && h.done) {
      s.entities[me].economy.treasuryUsd -= offer
      them.economy.treasuryUsd += offer
      h.done += ` We paid ${usdText(offer)}.`
    }
    return h
  }
  return null
}
