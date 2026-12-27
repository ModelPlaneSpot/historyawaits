import type { AidRequest, StateVisit, VisaRule, WorldState } from '@/domain/schemas'
import { withArticles } from '../../modules/news'
import { adjustOpinion } from '../../modules/diplomacy'
import { moneyIn, refuse, registerOrders, usdText, type ParseHelp } from '../civicOrders'
import { clamp, round } from '../ids'
import { opinionOf } from '../negotiation'
import { nudgeMood } from '../politics'
import { changeConduct } from '../relations'
import { adjectiveless as of, listed, living, nameOf } from '../order/base'
import { closeEmbassy, hasEmbassy, offerScholarships, planVisit, SEAT_USD, setVisa, VISA_LABEL, visaRule } from './abroad'
import { NATIONAL_DAY } from './days'
import { celebrating, declareMourning, holdParade, isMourning, nextNationalDay, paradeCost, unmourned } from './home'
import { lifeOf } from './store'
import { answerProtest, grantAid, grievance, makeStatement, openAid, openProtests, protest, refuseAid } from './words'

/** The player's orders for public and diplomatic life. */
const other = (t: string, h: ParseHelp): string | null => { const id = h.country(t); return id && id !== h.me.id ? id : null }
const abroad = (w: WorldState, id: string | null, me: string, ask: string): string => { if (!id || id === me || !living(w, id)) refuse(ask); return id! }
const YES = /^(?:accept|approve|agree to|grant|welcome|fulfil+|say yes to|confirm|receive)\b/i
const NO = /^(?:decline|refuse|reject|turn down|deny|say no to|cancel)\b/i
/** The open matter a text is about: by country, or the only one. */
const which = <T,>(l: T[], id: string | null, from: (x: T) => string): T | null => (id ? (l.find((x) => from(x) === id) ?? null) : l.length === 1 ? l[0] : null)
const asked = (w: WorldState): StateVisit[] => lifeOf(w).visits.filter((v) => v.status === 'asked' && v.hostId === w.playerEntityId)
/** Repeating a gesture soon after counts for less. */
const fresh = (w: WorldState, id: string, key: string, turn: number, span = 60): number => { const b = w.sim!.nations[id].bonuses; const k = clamp((turn - (b[key] ?? -9999)) / span, 0.1, 1); b[key] = turn; return k }
const ANSWER = /^(accept|decline)$/
type Tone = 'support' | 'criticism' | 'calm' | 'condolence' | 'congratulation'
const TONES: [RegExp, Tone][] = [[/\b(?:condolence|mourn\w*|sympath\w*|sorry for|victims)\b/i, 'condolence'], [/\b(?:congratulat\w*|celebrat\w*)\b/i, 'congratulation'], [/\b(?:condemn\w*|criticis\w*|criticiz\w*|against|warn\w*|denounc\w*)\b/i, 'criticism'], [/\b(?:support\w*|solidarity|in favou?r|praise|back(?:ing)?)\b/i, 'support']]

registerOrders(
  {
    kind: 'visit_answer', category: 'diplomacy', prompt: 'visit_answer|accept or decline (target = the country whose leader wants to visit)',
    parse: (t, h) => {
      if (!/\bvisit\b/i.test(t) || !h.world.sim || !(YES.test(t) || NO.test(t))) return null
      const v = which(asked(h.world), other(t, h), (x) => x.guestId)
      return v ? { detail: YES.test(t) ? 'accept' : 'decline', target: v.guestId } : null
    },
    label: (p, w) => `${p.detail === 'accept' ? 'Receive' : 'Do not receive'} the leader of ${nameOf(w, p.target)}`,
    headline: (p, w, A) => (p.detail === 'accept' ? `${A} to Receive the Leader of ${nameOf(w, p.target)}` : null),
    apply: (d, id, p, turn) => {
      if (!ANSWER.test(p.detail)) refuse('Accept or decline the visit?')
      const v = asked(d).find((x) => x.guestId === p.target) ?? refuse('No such visit is waiting for an answer.')
      if (p.detail === 'decline') {
        v.status = 'declined'
        v.result = 'We declined.'
        adjustOpinion(d, v.guestId, id, -3)
        return `We decline the visit. ${nameOf(d, v.guestId)} takes it badly: opinion of us is now ${Math.round(opinionOf(d, v.guestId, id))}.`
      }
      v.status = 'planned'
      v.turn = turn + 4
      return `${v.guest}, will arrive in ${d.entities[id].capital} in about two weeks. The talks will be about ${v.topic}.`
    },
  },
  {
    kind: 'aid_answer', category: 'diplomacy', prompt: 'aid_answer|accept or decline (target = the country asking for aid; quantity = USD to give instead of the sum asked)',
    parse: (t, h) => {
      if (!/\b(?:aid|help|assistance|relief)\b/i.test(t) || !/\brequest|appeal|\bask/i.test(t) || !(YES.test(t) || NO.test(t))) return null
      const a = which(openAid(h.world), other(t, h), (x) => x.fromId)
      return a ? { detail: YES.test(t) ? 'accept' : 'decline', target: a.fromId, quantity: moneyIn(t) } : null
    },
    label: (p, w) => `${p.detail === 'accept' ? 'Grant' : 'Turn down'} the aid request of ${nameOf(w, p.target)}`,
    headline: (p, w, A) => (p.detail === 'accept' ? `${A} Sends Aid to ${nameOf(w, p.target)}` : `${A} Turns Down ${of(nameOf(w, p.target))} Request for Aid`),
    apply: (d, id, p, turn) => {
      if (!ANSWER.test(p.detail)) refuse('Grant the request or turn it down?')
      const a: AidRequest = openAid(d).find((x) => x.fromId === p.target) ?? refuse('No such request is waiting for an answer.')
      if (p.detail === 'decline') { refuseAid(d, a); return `We turn down the request of ${nameOf(d, a.fromId)}. Its opinion of us is now ${Math.round(opinionOf(d, a.fromId, id))}.` }
      const usd = Math.min(p.quantity && p.quantity > 0 ? p.quantity : a.usd, a.usd * 5)
      if (d.entities[id].economy.treasuryUsd < usd) refuse(`The treasury does not hold ${usdText(usd)}.`)
      grantAid(d, a, usd, turn)
      return `We send ${usdText(usd)} to ${nameOf(d, a.fromId)} for ${a.why}. Its opinion of us is now ${Math.round(opinionOf(d, a.fromId, id))}.`
    },
  },
  {
    kind: 'protest_answer', category: 'diplomacy', prompt: 'protest_answer|regret or reject (target = the country that sent us a protest note)',
    parse: (t, h) => {
      if (!/\bprotest(?:s| note)?\b/i.test(t) || !/^(?:apologi[sz]e|express regret|regret|accept|reject|dismiss|ignore|refuse|answer)\b/i.test(t)) return null
      const n = which(openProtests(h.world), other(t, h), (x) => x.fromIds[0])
      return n ? { detail: /^(?:apolog|express|regret|accept)/i.test(t) ? 'regret' : 'reject', target: n.fromIds[0] } : null
    },
    label: (p, w) => `${p.detail === 'regret' ? 'Express regret over' : 'Reject'} the protest of ${nameOf(w, p.target)}`,
    headline: (p, w, A) => `${A} ${p.detail === 'regret' ? 'Expresses Regret to' : 'Rejects the Protest of'} ${nameOf(w, p.target)}`,
    mood: (p) => (p.detail === 'regret' ? -0.3 : 0.2),
    apply: (d, id, p) => {
      const n = openProtests(d).find((x) => x.fromIds[0] === p.target) ?? refuse('No protest is waiting for an answer.')
      answerProtest(d, n, p.detail === 'regret' ? 'regret' : 'rejected')
      return `${p.detail === 'regret' ? 'We express regret' : 'We reject the protest'}. ${of(nameOf(d, n.fromIds[0]))} opinion of us is now ${Math.round(opinionOf(d, n.fromIds[0], id))}.`
    },
  },
  {
    kind: 'protest_note', category: 'diplomacy', prompt: 'protest_note (target = country): send a formal diplomatic protest',
    parse: (t, h) => (/\b(?:protest note|note of protest|(?:formal|official|diplomatic|strong)\s+protest|formally protest|summon\b.*\bambassador)\b/i.test(t) && !/^(?:reject|ignore|answer|accept)/i.test(t) && other(t, h) ? { target: other(t, h) } : null),
    label: (p, w) => `Formal protest to ${nameOf(w, p.target)}`,
    headline: (p, w, A) => `${A} Formally Protests to ${nameOf(w, p.target)}`,
    mood: () => 0.2,
    apply: (d, id, p, turn) => {
      const T = abroad(d, p.target, id, 'To which country should we protest?')
      if (fresh(d, id, `note_${T}`, turn) < 0.5) refuse(`We protested to ${nameOf(d, T)} only weeks ago.`)
      const why = grievance(d, id, T)
      const n = protest(d, id, T, why ?? 'its conduct towards us', turn)
      if (!why) adjustOpinion(d, T, id, -2)
      return withArticles(`The ambassador of ${nameOf(d, T)} was called in and given our note${why ? `. Our complaint: ${why}` : ' about its conduct'}. ${n.answer === 'regret' ? `${nameOf(d, T)} expressed regret.` : `${nameOf(d, T)} rejected the protest.`}${why ? '' : ' Without a clear reason, the note did more harm than good.'}`)
    },
  },
  {
    kind: 'embassy_close', category: 'diplomacy', importance: 'major', prompt: 'embassy_close (target = country): close our embassy there',
    parse: (t, h) => (/^(?:close|shut(?: down)?|withdraw|evacuate)\b.*\bembass(?:y|ies)\b/i.test(t) && other(t, h) ? { target: other(t, h) } : null),
    label: (p, w) => `Close our embassy in ${nameOf(w, p.target)}`,
    headline: (p, w, A) => `${A} Closes Its Embassy in ${nameOf(w, p.target)}`,
    apply: (d, id, p) => {
      const T = abroad(d, p.target, id, 'Which embassy should we close?')
      if (!closeEmbassy(d, id, T)) refuse(`We have no embassy in ${nameOf(d, T)}.`)
      adjustOpinion(d, T, id, -7)
      const back = hasEmbassy(d, T, id) && opinionOf(d, T, id) < -40 && closeEmbassy(d, T, id)
      return `Our embassy in ${d.entities[T].capital} is closed. ${nameOf(d, T)}'s opinion of us is now ${Math.round(opinionOf(d, T, id))}.${back ? ` It closes its embassy here in return.` : ''}`
    },
  },
  {
    kind: 'mourning', category: 'government', prompt: 'mourning (percent = number of days): declare national mourning',
    parse: (t, h) => (/\bmourning\b/i.test(t) && /\b(?:declare|announce|proclaim|hold|call|observe|order|days?)\b/i.test(t) && !other(t, h) ? { quantity: Number(t.match(/\b(\d{1,2})[- ]days?\b/i)?.[1] ?? 3) } : null),
    label: (p) => `${p.quantity ?? 3} days of national mourning`,
    headline: (p, _w, A) => `${A} Declares ${p.quantity ?? 3} Days of National Mourning`,
    apply: (d, id, p, turn) => {
      if (isMourning(d, id)) refuse('The country is already in mourning.')
      const l = unmourned(d, id)
      const days = clamp(p.quantity ?? 3, 1, 14)
      if (!l.length) {
        const k = fresh(d, id, 'mourn_empty', turn, 240)
        declareMourning(d, id, 'a decision of the government', days, turn)
        nudgeMood(d, id, k < 1 ? -1.8 : -0.9)
        return `Flags fly at half-mast for ${days} days. As there was no recent tragedy, many people wonder why.`
      }
      const why = l.sort((a, b) => b.deaths - a.deaths)[0].why
      const friends = declareMourning(d, id, why, days, turn)
      return `Flags fly at half-mast for ${days} days after ${why}. The country moves closer together.${friends.length ? ` Condolences came from ${listed(friends.map((x) => nameOf(d, x)))}.` : ''}`
    },
  },
  {
    kind: 'parade', category: 'military', prompt: 'parade: hold a military parade',
    parse: (t, h) => (/\b(?:military|army|victory|naval|armed forces|troops?|tanks?)\b.*\bparade\b|\bparade\b.*\b(?:military|army|troops|tanks|soldiers)\b|^(?:hold|organi[sz]e|stage|have)\s+(?:a|the|our)\s+(?:big\s+|grand\s+|huge\s+)?parade$/i.test(t) && !/\b(?:ban|cancel|stop)\b/i.test(t) && !other(t, h) ? {} : null),
    label: () => 'Hold a military parade',
    headline: (_p, _w, A) => `${A} Holds a Military Parade`,
    apply: (d, id, _p, turn) => {
      const e = d.entities[id]
      if (isMourning(d, id)) refuse('The country is in mourning. A parade would be out of place.')
      const since = turn - (d.sim!.nations[id].bonuses.turn_parade ?? -9999)
      if (since < 60) refuse('The last parade was only a short while ago.')
      const cost = paradeCost(e)
      if (e.economy.treasuryUsd < cost) refuse(`A parade costs ${usdText(cost)}, more than the treasury holds.`)
      d.sim!.nations[id].bonuses.turn_parade = turn
      const day = nextNationalDay(id, turn - 4)
      const feast = !!day && day.turn <= turn + 4
      const worried = holdParade(d, id, feast ? day.day.name : 'a show of strength', turn)
      if (feast) nudgeMood(d, id, 0.8)
      return `Troops, tanks and aircraft pass through ${e.capital}${feast ? ` for ${day.day.name}, and the crowds are large` : ''}. It costs ${usdText(cost)}; morale of the forces is now ${Math.round(e.military.morale)}.${worried.length ? ` ${listed(worried.slice(0, 4).map((x) => nameOf(d, x)))} watched with concern.` : ''}`
    },
  },
  {
    kind: 'congratulate', category: 'diplomacy', prompt: 'congratulate (target = country celebrating its national day)',
    parse: (t, h) => { const id = /\bcongratulat\w*|\bbest wishes\b/i.test(t) ? other(t, h) : null; return id && feastNear(h.world, id) ? { target: id } : null },
    label: (p, w) => `Congratulate ${nameOf(w, p.target)} on its national day`,
    apply: (d, id, p, turn) => {
      const T = abroad(d, p.target, id, 'Which country?')
      if (!feastNear(d, T)) refuse(`${nameOf(d, T)} is not celebrating at the moment.`)
      const k = fresh(d, id, `congrat_${T}`, turn, 100)
      if (k < 0.9) refuse('We have already sent our congratulations.')
      adjustOpinion(d, T, id, 2)
      return `Our congratulations on ${NATIONAL_DAY[T].name} were read out on the evening news in ${d.entities[T].capital}. Opinion of us is now ${Math.round(opinionOf(d, T, id))}.`
    },
  },
  {
    kind: 'statement', category: 'diplomacy', prompt: 'statement|support, criticism, calm, condolence or congratulation (target = country): a public statement by our leader',
    parse: (t, h) => { if (!/^(?:make|issue|give|release|publish|deliver)\s+(?:an?\s+|the\s+)?(?:\w+\s+){0,2}statements?\b/i.test(t)) return null; const id = other(t, h); return id ? { detail: TONES.find(([re]) => re.test(t))?.[1] ?? 'calm', target: id } : null },
    label: (p, w) => `Public statement about ${nameOf(w, p.target)}: ${p.detail === 'calm' ? 'a call for calm' : p.detail}`,
    headline: (p, w, A) => `${A}'s Leader Speaks About ${nameOf(w, p.target)}`,
    apply: (d, id, p, turn) => {
      const T = abroad(d, p.target, id, 'A statement about which country?')
      const tone = TONES.some(([, x]) => x === p.detail) ? (p.detail as Tone) : 'calm'
      const s = makeStatement(d, id, tone, T, `Statement on ${nameOf(d, T)}`, turn) ?? refuse('We have no leader who could speak at the moment.')
      const k = fresh(d, id, `say_${T}`, turn)
      const gain = round({ support: 3, criticism: -4, calm: 1, condolence: 2, congratulation: 2 }[tone] * k, 1)
      adjustOpinion(d, T, id, gain)
      if (tone === 'calm') changeConduct(d, id, { prestige: 0.3 * k })
      return `${s.speaker}: ${s.text} Opinion of us in ${nameOf(d, T)}: ${Math.round(opinionOf(d, T, id))}.${k < 0.6 ? ' Speaking about it so often has less effect.' : ''}`
    },
  },
  {
    kind: 'scholarship', category: 'diplomacy', prompt: 'scholarship|offer or end (target = country or none for the whole world, quantity = students a year)',
    parse: (t, h) => {
      if (!/\bscholarships?\b/i.test(t)) return null
      const end = /^(?:end|stop|cancel|cut|abolish)\b/i.test(t)
      const id = other(t, h)
      if (!end && !id && !/\b(?:foreign|international|world|abroad|other countries)\b/i.test(t)) return null
      const q = t.match(/\b(\d[\d,]*)\s*(thousand|k)?\b/i)
      return { detail: end ? 'end' : 'offer', target: id, quantity: q ? Number(q[1].replace(/,/g, '')) * (q[2] ? 1000 : 1) : null }
    },
    label: (p, w) => (p.detail === 'end' ? `End our scholarships${p.target ? ` for ${nameOf(w, p.target)}` : ''}` : `${(p.quantity ?? 500).toLocaleString('en-US')} scholarships a year for ${p.target ? `students from ${nameOf(w, p.target)}` : 'foreign students'}`),
    headline: (p, w, A) => (p.detail === 'end' ? null : `${A} Offers Scholarships to ${p.target ? `Students From ${nameOf(w, p.target)}` : 'Foreign Students'}`),
    apply: (d, id, p, turn) => {
      const life = lifeOf(d)
      const T = p.target && p.target !== id ? abroad(d, p.target, id, 'Which country?') : null
      const have = life.scholarships.filter((s) => s.fromId === id && s.toId === T)
      if (p.detail === 'end') {
        if (!have.length) refuse('We have no such programme.')
        life.scholarships = life.scholarships.filter((s) => !have.includes(s))
        if (T) adjustOpinion(d, T, id, -3)
        return `The programme ends: ${have.map((s) => s.name).join(', ')}.`
      }
      if (have.some((s) => s.costUsd > 0)) refuse('We already run such a programme. End it first if you want another size.')
      const seats = Math.round(clamp(p.quantity ?? 500, 10, 200000))
      const usd = seats * SEAT_USD
      if (usd > d.entities[id].economy.treasuryUsd) refuse(`${seats.toLocaleString('en-US')} scholarships cost ${usdText(usd)} a year, more than the treasury holds.`)
      offerScholarships(d, id, T, seats, turn)
      return `For five years we pay for ${seats.toLocaleString('en-US')} students a year${T ? ` from ${nameOf(d, T)}` : ' from all over the world'}: ${usd < 1e6 ? `$${usd.toLocaleString('en-US')}` : usdText(usd)} a year.${T ? ` Opinion of us there is now ${Math.round(opinionOf(d, T, id))}.` : ' Our cultural influence will slowly grow.'}`
    },
  },
  {
    kind: 'visa', category: 'diplomacy', prompt: 'visa|free, required, strict or banned (target = country whose citizens want to enter ours)',
    parse: (t, h) => {
      const id = other(t, h)
      if (!id || !/\bvisas?\b|\bentry (?:rules|requirements|ban)\b|\b(?:citizens|travell?ers|visitors|tourists)\b.*\b(?:enter|entry|entering)\b|\b(?:entry|enter\w*)\b.*\b(?:citizens|travell?ers|visitors|tourists)\b/i.test(t)) return null
      if (/^(?:ask|tell|propose|offer|negotiate|sign)\b/i.test(t)) return null
      const now = visaRule(h.world, h.me.id, id)
      const rule: VisaRule | null = /\b(?:ban|banned|bar|forbid|prohibit|block|entry ban|stop (?:issuing|all))\b/i.test(t) ? 'banned' : /\b(?:abolish|scrap|remove|waive|visa[- ]free|without (?:a )?visas?|drop|end|lift|free)\b/i.test(t) ? 'free' : /\b(?:strict\w*|tighten|restrict\w*|toughen|harder|limit)\b/i.test(t) ? (now === 'free' ? 'required' : 'strict') : /\b(?:ease|relax|loosen|easier|simplify)\b/i.test(t) ? (now === 'banned' ? 'strict' : now === 'strict' ? 'required' : 'free') : /\b(?:require|introduce|demand|need|impose|reintroduce)\b/i.test(t) ? 'required' : null
      return rule ? { detail: rule, target: id } : null
    },
    label: (p, w) => `Entry rules for citizens of ${nameOf(w, p.target)}: ${(VISA_LABEL[p.detail as VisaRule] ?? p.detail).toLowerCase()}`,
    headline: (p, w, A) => `${A} Changes Entry Rules for ${nameOf(w, p.target)}: ${VISA_LABEL[p.detail as VisaRule] ?? ''}`,
    apply: (d, id, p, turn) => {
      const T = abroad(d, p.target, id, 'For citizens of which country?')
      const rule = p.detail as VisaRule
      if (!VISA_LABEL[rule]) refuse('Choose one: no visa, visa needed, strict rules or an entry ban.')
      if (Object.values(d.sim!.orgs).some((o) => o.active && o.kind === 'economic_union' && o.memberIds.includes(id) && o.memberIds.includes(T)) && rule !== 'free') refuse(`We and ${nameOf(d, T)} belong to the same union: its citizens may travel freely.`)
      const { before, opinion } = setVisa(d, id, T, rule, turn)
      if (before === rule) refuse(`That already is the rule: ${VISA_LABEL[rule].toLowerCase()}.`)
      let back = ''
      if (opinion <= -4 && visaRule(d, T, id) === 'free' && opinionOf(d, T, id) < 40) { setVisa(d, T, id, 'required', turn); back = ` ${nameOf(d, T)} answers in kind: our citizens now need a visa.` }
      return withArticles(`For citizens of ${nameOf(d, T)} the rule is now: ${VISA_LABEL[rule].toLowerCase()} (before: ${VISA_LABEL[before].toLowerCase()}). Opinion of us there: ${Math.round(opinionOf(d, T, id))}. We expect ${opinion > 0 ? 'more' : 'fewer'} visitors.${back}`)
    },
  },
)
/** Celebrated within the last three weeks, or about to. */
function feastNear(w: WorldState, id: string): boolean { return [-2, -1, 0, 1, 2, 3, 4, 5, 6, 7].some((k) => w.turn - k >= 0 && celebrating(w.turn - k).includes(id)) }
/** A visit made or received by order of the player goes on record. */
export function noteVisit(d: WorldState, guestId: string, hostId: string, turn: number): void {
  const v = planVisit(d, guestId, hostId, turn, 'done')
  v.result = `They spoke about ${v.topic}.`
}
