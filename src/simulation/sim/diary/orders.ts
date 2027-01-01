import type { WorldState } from '@/domain/schemas'
import { adjustOpinion } from '../../modules/diplomacy'
import { forcesOf } from '../../modules/military'
import { withArticles } from '../../modules/news'
import { formatGameDate } from '../../gameDate'
import { refuse, registerOrders, usdText, type CivicOrder, type ParseHelp } from '../civicOrders'
import { clamp } from '../ids'
import { opinionOf } from '../negotiation'
import { nudgeMood } from '../politics'
import { hasEmbassy } from '../life/abroad'
import { celebrating, isMourning } from '../life/home'
import { NATIONAL_DAY } from '../life/days'
import { lifeOf } from '../life/store'
import { fighting, listed, living, nameOf } from '../order/base'
import { a_, boss, foes, headline, fresh, matter, minister, yearOf } from './base'
import { CITIES, PACTS } from './data'
import { pressTopics, record, sendAmbassador, stands, wonRecently } from './diplomacy'
import { advertise, appeal, budgetView, builders, campaignCost, freeLinks, openFactory, openOffice, SITE, startSite, suitors } from './economy'
import { basesOf, canSail, inspect, OLD, patrol, recruit, recruitingNow, response, retire, techTest, testChance, type Old } from './forces'
import { celebrate } from './society'
import { diaryOf, jot } from './store'

/** The player's own orders for the same small things. */
const other = (t: string, h: ParseHelp): string | null => { const id = h.country(t); return id && id !== h.me.id ? id : null }
const abroad = (w: WorldState, id: string | null, me: string, ask: string): string => { if (!id || id === me || !living(w, id)) refuse(ask); if (foes(w, me, id!)) refuse(`We are at war with ${nameOf(w, id)}.`); return id! }
const pay = (w: WorldState, id: string, usd: number): void => { if (w.entities[id].economy.treasuryUsd < usd) refuse(`That costs ${usdText(usd)}, more than the treasury holds.`); w.entities[id].economy.treasuryUsd -= usd }
/** Chance that is fixed for the day, so that a repeated order changes nothing. */
const luck = (w: WorldState, key: string): (() => number) => { let s = [...`${key}|${w.turn}`].reduce((a, c) => (a * 33 + c.charCodeAt(0)) >>> 0, 5381); return () => { s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0; return s / 2 ** 32 } }
const since = (w: WorldState, id: string, key: string) => w.turn - (w.sim!.nations[id].bonuses[key] ?? -9999)
const now = (w: WorldState, a: string, b: string) => `Its opinion of us is now ${Math.round(opinionOf(w, a, b))}.`
/** Two of our cities, named in the text. */
const link = (t: string, id: string): [string, string] | null => { const plain = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f’']/g, '').toLowerCase(); const l = (CITIES[id] ?? []).filter((c) => plain(t).includes(plain(c[0]))); return l.length === 2 ? [l[0][0], l[1][0]] : null }
const unitIn = (t: string): Old | null => (/\btanks?\b/i.test(t) ? 'tanks' : /\b(?:aircraft|planes?|jets?|fighters?)\b/i.test(t) ? 'aircraft' : /\b(?:ships?|warships?|frigates?|destroyers?)\b/i.test(t) ? 'ships' : /\b(?:artillery|guns|howitzers?)\b/i.test(t) ? 'artillery' : null)
const feast = (w: WorldState, id: string) => [-2, -1, 0, 1, 2, 3, 4].some((k) => w.turn - k >= 0 && celebrating(w.turn - k).includes(id))

export const DIARY_ORDERS: CivicOrder[] = [
  {
    kind: 'ministers_meet', category: 'diplomacy', prompt: 'ministers_meet (target = country): our foreign minister meets theirs',
    parse: (t, h) => (/\bforeign (?:ministers?|secretar(?:y|ies))\b/i.test(t) && /\b(?:meet\w*|send|talks?|visit)\b/i.test(t) && !/^(?:tell|say|write)\b/i.test(t) && other(t, h) ? { target: other(t, h) } : null),
    label: (p, w) => `Our foreign minister meets the one of ${nameOf(w, p.target)}`,
    apply: (d, id, p, turn) => {
      const T = abroad(d, p.target, id, 'With the foreign minister of which country?')
      const o = opinionOf(d, T, id)
      if (o < -75) refuse(`${nameOf(d, T)} refuses to meet us.`)
      const k = fresh(d, id, `fm_${T}`, turn, 60)
      const rng = luck(d, `fm${T}`)
      const good = rng() < (o < -15 ? 0.6 : 0.9)
      adjustOpinion(d, T, id, good ? 2 * k : -1)
      const text = `${minister(d, id, 'foreign')} and ${minister(d, T, 'foreign')} met in ${d.entities[T].capital} and spoke about ${matter(d, id, T, rng)}. ${good ? 'The talks went well.' : 'They parted without agreeing.'}`
      jot(d, 'ministers_meet', [id, T], `Our Foreign Minister in ${d.entities[T].capital}`, text, turn)
      return withArticles(`${text[0].toUpperCase()}${text.slice(1)} ${now(d, T, id)}${k < 0.6 ? ' Meeting so often has less effect.' : ''}`)
    },
  },
  {
    kind: 'win_congrats', category: 'diplomacy', prompt: 'win_congrats (target = country that has just held an election): congratulate the winner',
    parse: (t, h) => { const id = /\bcongratulat\w*/i.test(t) ? other(t, h) : null; return id && wonRecently(h.world, id) && (!feast(h.world, id) || /\b(?:elect\w*|president|chancellor|prime minister|leader|victory|win\w*)\b/i.test(t)) ? { target: id } : null },
    label: (p, w) => `Congratulate the winner of the election in ${nameOf(w, p.target)}`,
    apply: (d, id, p, turn) => {
      const T = abroad(d, p.target, id, 'Congratulate the winner in which country?')
      if (!wonRecently(d, T)) refuse(`There was no election in ${nameOf(d, T)} lately.`)
      if (since(d, id, `win_${T}`) < 60) refuse('We have already sent our congratulations.')
      fresh(d, id, `win_${T}`, turn)
      adjustOpinion(d, T, id, 2.5)
      jot(d, 'win_congrats', [id, T], `We Congratulate ${boss(d, T)}`, `Our congratulations on the election in ${nameOf(d, T)} were among the first.`, turn)
      return `${boss(d, T)} thanks us for the congratulations. ${now(d, T, id)}`
    },
  },
  {
    kind: 'ambassador', category: 'diplomacy', prompt: 'ambassador (target = country): appoint a new ambassador there',
    parse: (t, h) => (/^(?:appoint|name|nominate|send|choose|replace)\b.*\bambassador\b/i.test(t) && !/\bsend\b.*\b(?:home|away|back)\b/i.test(t) && other(t, h) ? { target: other(t, h) } : null),
    label: (p, w) => `Appoint a new ambassador to ${nameOf(w, p.target)}`,
    apply: (d, id, p, turn) => {
      const T = abroad(d, p.target, id, 'An ambassador to which country?')
      if (!hasEmbassy(d, id, T)) refuse(`We have no embassy in ${nameOf(d, T)}. Open one first.`)
      const back = (lifeOf(d).recalled[`${id}|${T}`] ?? -1) > turn
      const last = diaryOf(d).ambassadors[`${id}|${T}`]
      if (last && turn - last.turn < 60) refuse(`${last.name} took over the embassy only a short while ago.`)
      const name = sendAmbassador(d, id, T, turn)
      if (back) adjustOpinion(d, T, id, 2)
      jot(d, 'ambassador', [id, T], `${name} Is Our New Ambassador to ${nameOf(d, T)}`, `${name} takes over the embassy in ${d.entities[T].capital}${last ? ` from ${last.name}` : ''}.`, turn)
      return `${name} is our new ambassador in ${d.entities[T].capital}.${back ? ' The recall is over.' : ''} ${now(d, T, id)}`
    },
  },
  {
    kind: 'anniversary', category: 'diplomacy', prompt: 'anniversary (target = a treaty partner): commemorate a treaty together',
    parse: (t, h) => (/\b(?:commemorate|mark|celebrate|remember)\b.*\b(?:treaty|treaties|agreement|pact|alliance|accords?|peace)\b|\b(?:treaty|alliance) anniversary\b/i.test(t) && other(t, h) ? { target: other(t, h) } : null),
    label: (p, w) => `Commemorate our agreement with ${nameOf(w, p.target)}`,
    apply: (d, id, p, turn) => {
      const T = abroad(d, p.target, id, 'A treaty with which country?')
      const pact = PACTS.find((x) => x.ids.includes(id) && x.ids.includes(T))?.name ?? (Object.values(d.treaties).some((t) => t.active && t.memberIds.includes(id) && t.memberIds.includes(T)) ? 'our common treaty' : null)
      if (!pact) refuse(`We have no treaty with ${nameOf(d, T)} to commemorate.`)
      if (since(d, id, `anniv_${T}`) < 115) refuse('We held such a ceremony less than a year ago.')
      fresh(d, id, `anniv_${T}`, turn)
      adjustOpinion(d, T, id, 2)
      jot(d, 'anniversary', [id, T], `A Ceremony for ${pact}`, `The leaders of ${nameOf(d, id)} and ${nameOf(d, T)} laid flowers and spoke of their friendship.`, turn)
      return `Both leaders speak at a ceremony for ${pact}. ${now(d, T, id)}`
    },
  },
  {
    kind: 'press', category: 'government', prompt: 'press: our leader holds a press conference',
    parse: (t) => (/\bpress (?:conference|briefing)\b|^(?:meet|face|speak to|talk to) the (?:press|media|journalists)\b/i.test(t) ? {} : null),
    label: () => 'Hold a press conference',
    apply: (d, id, _p, turn) => {
      const e = d.entities[id]
      const x = record(e)
      const news = pressTopics(d, id, turn)
      const k = fresh(d, id, 'press', turn, 40)
      nudgeMood(d, id, (x.good ? 1 : 0.4) * k)
      const text = `Journalists asked about ${x.text}${news ? `, and about the news ${news}` : ''}.`
      jot(d, 'press', [id], `${boss(d, id)} Faces the Press`, text, turn)
      return `${text} ${x.good ? 'With good news to share, our leader made a strong impression.' : 'An open answer won some respect, though the problem remains.'}${k < 0.6 ? ' Holding one so often has less effect.' : ''}`
    },
  },
  {
    kind: 'position', category: 'diplomacy', prompt: 'position|support or calm (target = the country in a war or dispute whose side we take): publish our official position',
    parse: (t, h) => { if (!/\bofficial (?:position|statement|stance)\b|\b(?:our|a|formal) position\b/i.test(t)) return null; const id = other(t, h); return id ? { target: id, detail: /\b(?:calm|peace|restraint|neutral\w*|ceasefire|both sides)\b/i.test(t) ? 'calm' : 'support' } : null },
    label: (p, w) => (p.detail === 'calm' ? `Official position: ${nameOf(w, p.target)} and its opponents should keep calm` : `Official position: we stand by ${nameOf(w, p.target)}`),
    headline: (p, w, A) => (p.detail === 'calm' ? `${A} Calls for Calm Around ${nameOf(w, p.target)}` : `${A} Takes the Side of ${nameOf(w, p.target)}`),
    apply: (d, id, p, turn) => {
      const T = abroad(d, p.target, id, 'Our position on which country?')
      const war = Object.values(d.wars).find((w) => w.active && [...w.attackerIds, ...w.defenderIds].includes(T) && ![...w.attackerIds, ...w.defenderIds].includes(id))
      const foe = war ? (war.attackerIds.includes(T) ? war.defenderIds[0] : war.attackerIds[0]) : null
      const k = fresh(d, id, `pos_${T}`, turn, 90)
      if (p.detail === 'calm') { adjustOpinion(d, T, id, 0.5 * k); if (foe) adjustOpinion(d, foe, id, 0.5 * k) } else { adjustOpinion(d, T, id, 4 * k); if (foe) adjustOpinion(d, foe, id, -4 * k) }
      const s = foe ? stands(d, T, foe, [...war!.attackerIds, ...war!.defenderIds]) : null
      const text = p.detail === 'calm' ? `Our government calls on ${nameOf(d, T)}${foe ? ` and ${nameOf(d, foe)}` : ''} to settle the matter by talks.` : `Our government stands by ${nameOf(d, T)}${foe ? ` against ${nameOf(d, foe)}` : ''}.`
      jot(d, 'position', [id, T, ...(foe ? [foe] : [])], `Our Official Position on ${nameOf(d, T)}`, text, turn)
      return withArticles(`${text}${s && p.detail !== 'calm' ? ` ${s.pro.length} other governments see it the same way, ${s.contra.length} ${s.contra.length === 1 ? "does" : "do"} not.` : ''} ${nameOf(d, T)}'s opinion of us: ${Math.round(opinionOf(d, T, id))}.${foe ? ` ${nameOf(d, foe)}: ${Math.round(opinionOf(d, foe, id))}.` : ''}`)
    },
  },
  {
    kind: 'condolence', category: 'diplomacy', prompt: 'condolence (target = country): send our condolences',
    parse: (t, h) => (/^(?:send|offer|express|give|convey)\b.*\b(?:condolences?|sympath\w*)\b/i.test(t) && other(t, h) ? { target: other(t, h) } : null),
    label: (p, w) => `Send condolences to ${nameOf(w, p.target)}`,
    apply: (d, id, p, turn) => {
      const T = p.target && p.target !== id && living(d, p.target) ? p.target : refuse('To which country?')
      const loss = lifeOf(d).tragedies.filter((x) => x.countryId === T && turn - x.turn <= 25).pop()
      if (!loss) refuse(`${nameOf(d, T)} has suffered no great loss lately.`)
      if (since(d, id, `cond_${T}`) < 25) refuse('We have already sent our condolences.')
      fresh(d, id, `cond_${T}`, turn)
      adjustOpinion(d, T, id, 2.5)
      jot(d, 'condolence', [id, T], `Our Condolences to ${nameOf(d, T)}`, `After ${loss!.why}, our government sent its sympathy.`, turn)
      return `After ${loss!.why}, our words were received with thanks. ${now(d, T, id)}`
    },
  },
  {
    kind: 'delegation', category: 'diplomacy', prompt: 'delegation (target = country): send a government delegation for talks about cooperation',
    parse: (t, h) => (/^(?:send|dispatch|organi[sz]e)\b.*\bdelegation\b/i.test(t) && other(t, h) ? { target: other(t, h) } : null),
    label: (p, w) => `Send a delegation to ${nameOf(w, p.target)}`,
    apply: (d, id, p, turn) => {
      const T = abroad(d, p.target, id, 'A delegation to which country?')
      if (opinionOf(d, T, id) < -60) refuse(`${nameOf(d, T)} does not want to receive a delegation from us.`)
      const k = fresh(d, id, `deleg_${T}`, turn, 90)
      const topic = matter(d, id, T, luck(d, `deleg${T}`))
      adjustOpinion(d, T, id, 2 * k)
      jot(d, 'delegation', [id, T], `Our Delegation in ${d.entities[T].capital}`, `Our officials and experts spoke about ${topic}.`, turn)
      return withArticles(`Our officials and experts spoke with ${nameOf(d, T)} about ${topic}. ${now(d, T, id)}${k < 0.6 ? ' Another delegation so soon has less effect.' : ''}`)
    },
  },
  {
    kind: 'inspection', category: 'military', prompt: 'inspection (target = host country, optional): inspect our military bases abroad',
    parse: (t, h) => (/^(?:inspect|check|visit|review)\b.*\b(?:military |air |naval |army |overseas |foreign )*bases?\b/i.test(t) ? { target: other(t, h) } : null),
    label: (p, w) => (p.target ? `Inspect our base in ${nameOf(w, p.target)}` : 'Inspect our military bases'),
    apply: (d, id, p, turn) => {
      if (since(d, id, 'inspect') < 30) refuse('The last inspection was only a short while ago.')
      const l = basesOf(d, id)
      if (p.target && !l.some((b) => b.hostId === p.target)) refuse(`We have no base in ${nameOf(d, p.target)}.`)
      const b = l.find((x) => x.hostId === p.target) ?? l[0]
      fresh(d, id, 'inspect', turn)
      const text = inspect(d, id, b ?? { hostId: id, name: 'the bases at home' })
      jot(d, 'inspection', [id, ...(b ? [b.hostId] : [])], b ? `Inspection of Our Base in ${nameOf(d, b.hostId)}` : 'Inspection of Our Bases', text, turn)
      return `${text}${b ? '' : ' We have no bases abroad.'} The training of our forces is now at ${Math.round(forcesOf(d.entities[id]).training)}.`
    },
  },
  {
    kind: 'retirement', category: 'military', prompt: 'retirement|tanks, aircraft, ships or artillery (quantity): retire old equipment',
    parse: (t) => { if (!/^(?:retire|decommission|scrap|phase out|mothball)\b/i.test(t)) return null; const u = unitIn(t); const n = t.match(/\b(\d[\d,]*)\b/); return u ? { detail: u, quantity: n ? Number(n[1].replace(/,/g, '')) : null } : null },
    label: (p) => `Retire ${p.quantity ? p.quantity.toLocaleString('en-US') : 'some'} old ${OLD[p.detail as Old]?.[1] ?? 'equipment'}`,
    apply: (d, id, p, turn) => {
      const u = p.detail as Old
      if (!OLD[u]) refuse('Tanks, aircraft, ships or artillery?')
      const have = d.entities[id].military.equipment[u]
      const n = Math.round(p.quantity ?? Math.max(1, have * 0.03))
      if (!Number.isFinite(n) || n < 1) refuse('How many?')
      if (n > have) refuse(`We have only ${have.toLocaleString('en-US')}.`)
      const usd = retire(d, id, u, n)
      const what = `${n.toLocaleString('en-US')} old ${OLD[u][n === 1 ? 0 : 1]}`
      jot(d, 'retirement', [id], `We Retire ${what}`, `${(have - n).toLocaleString('en-US')} remain in service.`, turn)
      return `We retire ${what}; ${(have - n).toLocaleString('en-US')} remain. This saves ${usd < 1e6 ? `$${usd.toLocaleString('en-US')}` : usdText(usd)}, and the rest can be maintained better.`
    },
  },
  {
    kind: 'patrol', category: 'military', prompt: 'patrol (target = an ally): joint naval patrol',
    parse: (t, h) => (/\b(?:joint|naval|maritime|sea|navy|common)\b.*\bpatrols?\b|\bpatrol\b.*\b(?:seas?|together|jointly)\b/i.test(t) && other(t, h) ? { target: other(t, h) } : null),
    label: (p, w) => `Joint naval patrol with ${nameOf(w, p.target)}`,
    headline: (p, w, A) => `Navies of ${A} and ${nameOf(w, p.target)} Patrol Together`,
    apply: (d, id, p, turn) => {
      const T = abroad(d, p.target, id, 'A patrol with which country?')
      if (!canSail(d.entities[id])) refuse('Our navy is too small for this.')
      if (!canSail(d.entities[T])) refuse(`${nameOf(d, T)} has no navy for this.`)
      if (opinionOf(d, T, id) < 15) refuse(`${nameOf(d, T)} does not want to sail with us: relations are not close enough.`)
      if (since(d, id, `patrol_${T}`) < 40) refuse('Our ships patrolled together only a short while ago.')
      fresh(d, id, `patrol_${T}`, turn)
      const x = patrol(d, id, T)
      jot(d, 'patrol', [id, T], `Joint Patrol With ${nameOf(d, T)}`, `Our ships are sailing together near ${x.where}.`, turn)
      return withArticles(`Our ships and those of ${nameOf(d, T)} sail together near ${x.where}. ${x.freed ? 'Merchant ships can pass a little more easily. ' : ''}${now(d, T, id)}`)
    },
  },
  {
    kind: 'recruitment', category: 'military', prompt: 'recruitment (quantity = soldiers wanted): start a recruitment campaign',
    parse: (t) => { if (!/\brecruit(?:ment|ing)\s+(?:campaign|drive|initiative|programme|program|offensive)\b/i.test(t) || /^(?:stop|end|cancel)\b/i.test(t)) return null; const n = t.match(/\b(\d[\d,]*)\s*(k|thousand)?\b/i); return { quantity: n ? Number(n[1].replace(/,/g, '')) * (n[2] ? 1000 : 1) : null } },
    label: (p) => `Recruitment campaign${p.quantity ? ` for ${p.quantity.toLocaleString('en-US')} soldiers` : ''}`,
    headline: (_p, _w, A) => `${A} Starts a Recruitment Campaign`,
    apply: (d, id, p, turn) => {
      const e = d.entities[id]
      if (recruitingNow(d, id)) refuse('A campaign is already running.')
      const max = Math.round(e.population.total * 0.004)
      const goal = Math.round(clamp(p.quantity && p.quantity > 0 ? p.quantity : e.military.personnelActive * 0.02, 50, max))
      const cost = Math.round(goal * Math.min(9000, e.economy.gdpPerCapitaUsd * 0.2 + 300))
      if (cost > e.economy.treasuryUsd) refuse(`That costs ${usdText(cost)}, more than the treasury holds.`)
      recruit(d, id, goal, turn)
      jot(d, 'recruitment', [id], `We Look for ${goal.toLocaleString('en-US')} New Soldiers`, `The campaign runs until ${formatGameDate(turn + 40)}.`, turn)
      return `The campaign for ${goal.toLocaleString('en-US')} volunteers runs until ${formatGameDate(turn + 40)} and costs ${usdText(cost)}. At the moment we can expect about ${Math.round(goal * response(e)).toLocaleString('en-US')} to sign up.`
    },
  },
  {
    kind: 'tech_test', category: 'military', prompt: 'tech_test|what is tested: test new (not nuclear) military equipment',
    parse: (t) => { if (/\bnuclear|nuke|atomic|warhead|space\b/i.test(t)) return null; const m = t.match(/^(?:test|try out)(?:[- ]fire)?\s+((?:a|an|the|our)?\s*(?:new\s+)?[\w\s-]{0,30}?\b(?:missiles?|rockets?|drones?|jets?|aircraft|fighters?|tanks?|radars?|lasers?|weapons?|submarines?|torpedo(?:es)?|air defen[cs]e(?: system)?|equipment|prototype))\s*$/i); return m ? { detail: m[1].trim().toLowerCase() } : null },
    label: (p) => `Test ${p.detail}`,
    apply: (d, id, p, turn) => {
      const e = d.entities[id]
      if (since(d, id, 'tech_test') < 30) refuse('Our engineers are still working on the results of the last test.')
      const cost = Math.round(clamp(e.economy.gdpUsd * 1e-5, 2e6, 1.5e8))
      pay(d, id, cost)
      fresh(d, id, 'tech_test', turn)
      const ok = luck(d, `test${p.detail}`)() < testChance(e)
      const worried = techTest(d, id, ok)
      jot(d, 'tech_test', [id, ...worried], ok ? 'Our Test Was a Success' : 'Our Test Failed', `We tested ${p.detail || 'new equipment'}.`, turn)
      return `The test of ${p.detail || 'new equipment'} ${ok ? 'was a success' : 'failed; the engineers have learned something all the same'}. It cost ${usdText(cost)}. Our military technology is now at ${e.military.techLevel.toFixed(1)}.${worried.length ? ` ${listed(worried.slice(0, 4).map((x) => nameOf(d, x)))} ${worried.length === 1 ? 'is' : 'are'} worried.` : ''}`
    },
  },
  {
    kind: 'factory', category: 'economy', prompt: 'factory: help one of our companies to open a new factory',
    parse: (t, h) => (/^(?:open|build|found|help (?:to )?(?:open|build))\b.*\b(?:factor(?:y|ies)|plant)\b/i.test(t) && !/\b(?:power|nuclear|solar|wind|desalination|\d{2,})\b/i.test(t) && !/\b(?:tanks?|armou?r(?:ed)?|ammunition|munitions?|shells?|missiles?|aircraft|fighter|jets?|planes?|aerospace)\s+(?:plants?|factor(?:y|ies)|works)\b/i.test(t) && !other(t, h) ? { detail: /\bcars?|auto/i.test(t) ? 'automotive' : /\bchips?|semicond/i.test(t) ? 'semiconductors' : /\b(?:arms|weapons?|ammunition|tanks?)\b/i.test(t) ? 'defense' : /\b(?:medicine|drugs?|pharma\w*)\b/i.test(t) ? 'pharmaceuticals' : /\bfood\b/i.test(t) ? 'food' : '' } : null),
    label: (p) => `Help a company to open a new ${p.detail === 'automotive' ? 'car ' : p.detail === 'semiconductors' ? 'chip ' : p.detail === 'defense' ? 'arms ' : p.detail === 'pharmaceuticals' ? 'medicine ' : p.detail === 'food' ? 'food ' : ''}factory`,
    apply: (d, id, p, turn) => {
      const all = builders(d, id)
      const l = (p.detail ? all.filter((c) => c.sector === p.detail) : all).filter((c) => c.cash > 0).sort((a, b) => b.cash - a.cash)
      if (!l.length) refuse(p.detail && all.length ? 'We have no company in that industry. Try a factory of another kind.' : 'We have no industrial company that could do this.')
      const c = l[0]
      const usd = Math.round(clamp(c.cash * 0.6, 2e7, 5e9))
      const grant = Math.round(usd * 0.3)
      if (since(d, id, 'factory') < 40) refuse('We helped a company to open a factory only a short while ago.')
      pay(d, id, grant)
      fresh(d, id, 'factory', turn)
      const f = openFactory(d, c, usd, grant, turn, luck(d, 'factory'))
      nudgeMood(d, id, 0.4)
      jot(d, 'factory', [id], `${c.name} Opens a New ${headline(f.plant)}`, `The plant in ${f.place} gives work to ${f.jobs.toLocaleString('en-US')} people.`, turn)
      return `${c.name} builds ${a_(f.plant)} in ${f.place} for ${usdText(usd)}. We pay ${usdText(grant)} of it. It gives work to ${f.jobs.toLocaleString('en-US')} people.`
    },
  },
  {
    kind: 'airport', category: 'economy', prompt: 'airport|city: enlarge an existing airport',
    parse: (t, h) => { if (!/^(?:expand|enlarge|extend|modernize|modernise|upgrade)\b.*\bairports?\b/i.test(t)) return null; const c = (CITIES[h.me.id] ?? []).find((x) => t.toLowerCase().includes(x[0].toLowerCase())); return { detail: c?.[0] ?? '' } },
    label: (p) => `Enlarge the airport${p.detail ? ` of ${p.detail}` : ' of the capital'}`,
    headline: (p, w, A) => `${A} Enlarges the Airport of ${p.detail || w.entities[w.playerEntityId].capital}`,
    apply: (d, id, p, turn) => {
      const e = d.entities[id]
      if (diaryOf(d).sites.some((s) => s.countryId === id && s.kind === 'airport')) refuse('We are already enlarging an airport.')
      if (SITE.airport.usd(e, 1) > e.economy.treasuryUsd) refuse(`That costs ${usdText(SITE.airport.usd(e, 1))}, more than the treasury holds.`)
      const place = p.detail || e.capital
      const s = startSite(d, id, 'airport', place, `Enlarged Airport of ${place}`, turn)
      jot(d, 'airport', [id], `We Enlarge the Airport of ${place}`, `It should be ready by ${formatGameDate(s.dueTurn)}.`, turn)
      return `The airport of ${place} is being enlarged for ${usdText(s.costUsd)}. It should be ready by ${formatGameDate(s.dueTurn)} and bring more visitors.`
    },
  },
  {
    kind: 'rail_link', category: 'economy', prompt: 'rail_link|City A–City B: a railway between two of our cities',
    parse: (t, h) => { if (!/\b(?:rail(?:way|road)?|train|connect)\b/i.test(t) || !/^(?:build|connect|link|construct|lay)\b/i.test(t) || /high[- ]speed|bullet|maglev|highway|motorway|expressway|\d+\s*km/i.test(t)) return null; const l = link(t, h.me.id); return l ? { detail: l.join('–') } : null },
    label: (p) => `Build a railway ${p.detail}`,
    headline: (p, _w, A) => `${A} Builds a New Railway: ${p.detail}`,
    apply: (d, id, p, turn) => {
      const x = freeLinks(d, id).find((l) => `${l[0]}–${l[1]}` === p.detail) ?? refuse('This line is already being built, or the cities are too far apart.')
      const cost = SITE.rail_link.usd(d.entities[id], x[2])
      if (cost > d.entities[id].economy.treasuryUsd) refuse(`That costs ${usdText(cost)}, more than the treasury holds.`)
      const s = startSite(d, id, 'rail_link', p.detail, `New Railway Between ${x[0]} and ${x[1]}`, turn, x[2])
      jot(d, 'rail_link', [id], `A New Railway Between ${x[0]} and ${x[1]}`, `It should be ready by ${formatGameDate(s.dueTurn)}.`, turn)
      return `The new line between ${x[0]} and ${x[1]} is ${x[2].toLocaleString('en-US')} kilometres long and costs ${usdText(s.costUsd)}. It should be ready by ${formatGameDate(s.dueTurn)}.`
    },
  },
  {
    kind: 'headquarters', category: 'economy', prompt: 'headquarters: invite foreign companies to open a regional headquarters here',
    parse: (t) => (/\b(?:invite|attract|bring|persuade|win)\b.*\b(?:headquarters|head offices?|regional offices?)\b/i.test(t) ? {} : null),
    label: () => 'Invite foreign companies to open a headquarters here',
    apply: (d, id, _p, turn) => {
      const e = d.entities[id]
      if (since(d, id, 'hq') < 60) refuse('Our last invitation is still being considered.')
      const cost = Math.round(clamp(e.economy.gdpUsd * 1e-5, 2e6, 5e7))
      pay(d, id, cost)
      fresh(d, id, 'hq', turn)
      const rng = luck(d, 'hq')
      const l = suitors(d, id).sort((a, b) => b.revenue - a.revenue)
      if (!l.length || rng() > 0.15 + appeal(e) * 0.8) return `We spent ${usdText(cost)}, but no company decided to come. Stability, calm streets and low taxes attract them.`
      const c = l[Math.floor(rng() * Math.min(12, l.length))]
      const jobs = openOffice(d, c, id, turn, rng)
      jot(d, 'headquarters', [id, c.countryId], `${c.name} Opens a Headquarters Here`, `It brings ${jobs} jobs.`, turn)
      return `${c.name} from ${nameOf(d, c.countryId)} opens its regional headquarters in ${e.capital} and brings ${jobs} well-paid jobs. The invitation cost ${usdText(cost)}.`
    },
  },
  {
    kind: 'budget_speech', category: 'government', prompt: 'budget_speech: present the national budget to parliament and the public',
    parse: (t) => (/^(?:present|announce|unveil|publish)\b.*\b(?:national|annual|state|government|yearly|our|the)?\s*budget\s*$/i.test(t) && !/\b(?:military|defen[cs]e|army|education|health)\b/i.test(t) ? {} : null),
    label: () => 'Present the national budget',
    headline: (_p, _w, A) => `${A} Presents Its Budget`,
    apply: (d, id, _p, turn) => {
      const b = d.sim!.nations[id].bonuses
      if (b.budget_year === yearOf(turn)) refuse('This year’s budget has already been presented.')
      b.budget_year = yearOf(turn)
      const v = budgetView(d.entities[id])
      nudgeMood(d, id, v.sound ? 0.8 : -0.6)
      jot(d, 'budget', [id], `Our Budget for ${yearOf(turn)}`, v.text, turn)
      return `${v.text} ${v.sound ? 'Most people find it solid.' : 'Critics speak of a mountain of debt.'}`
    },
  },
  {
    kind: 'university', category: 'economy', prompt: 'university|city: found a new university',
    parse: (t, h) => { if (!/^(?:open|found|build|establish|create)\s+(?:a|an|one)\s+(?:new\s+|major\s+|big\s+|public\s+){0,2}university\b(?!\s+(?:district|quarter|campus))/i.test(t)) return null; const c = (CITIES[h.me.id] ?? []).find((x) => t.toLowerCase().includes(x[0].toLowerCase())); return { detail: c?.[0] ?? '' } },
    label: (p) => `Found a new university${p.detail ? ` in ${p.detail}` : ''}`,
    headline: (_p, _w, A) => `${A} Founds a New University`,
    apply: (d, id, p, turn) => {
      const e = d.entities[id]
      const cost = SITE.university.usd(e, 1)
      if (cost > e.economy.treasuryUsd) refuse(`That costs ${usdText(cost)}, more than the treasury holds.`)
      if (diaryOf(d).sites.filter((s) => s.countryId === id && s.kind === 'university').length >= 3) refuse('Three universities are already being built.')
      const place = p.detail || e.capital
      const s = startSite(d, id, 'university', place, `New University of ${place}`, turn)
      jot(d, 'university', [id], `A New University for ${place}`, `It should open by ${formatGameDate(s.dueTurn)}.`, turn)
      return `A new university is founded in ${place} for ${usdText(s.costUsd)}. It should open by ${formatGameDate(s.dueTurn)}.`
    },
  },
  {
    kind: 'tourism', category: 'economy', prompt: 'tourism: an advertising campaign for tourists from abroad',
    parse: (t) => (/\b(?:tourism|tourist|travel) (?:campaign|advertising|ads?|promotion|drive)\b|^(?:advertise|promote)\b.*\b(?:country|tourism|abroad)\b/i.test(t) && !/\d/.test(t) ? {} : null),
    label: () => 'Launch an international tourism campaign',
    headline: (_p, _w, A) => `${A} Invites the World`,
    apply: (d, id, _p, turn) => {
      const e = d.entities[id]
      const c = d.sim!.nations[id].culture
      if (since(d, id, 'tour') < 60) refuse('Our last campaign is still running.')
      if (campaignCost(e) > e.economy.treasuryUsd) refuse(`That costs ${usdText(campaignCost(e))}, more than the treasury holds.`)
      fresh(d, id, 'tour', turn)
      advertise(d, id)
      jot(d, 'tourism', [id], 'Our Tourism Campaign Starts', 'Films and posters show our country all over the world.', turn)
      return `The campaign costs ${usdText(campaignCost(e))}. ${c ? `${c.visitorsM.toFixed(1)} million people visit us a year; ` : ''}up to a tenth more can be expected over the next years${fighting(d).has(id) ? ', but few will come while we are at war' : ''}.`
    },
  },
  {
    kind: 'census', category: 'government', prompt: 'census: count the population',
    parse: (t) => (/\bcensus\b|^count (?:the|our) (?:people|population|citizens)\b/i.test(t) && !/^(?:cancel|stop|end|abolish)\b/i.test(t) ? {} : null),
    label: () => 'Hold a national census',
    headline: (_p, _w, A) => `${A} Counts Its People`,
    apply: (d, id, _p, turn) => {
      const x = diaryOf(d)
      const e = d.entities[id]
      if (x.counting != null) refuse(`A census is already under way. Results come by ${formatGameDate(x.counting)}.`)
      if (turn - (x.censuses[id]?.turn ?? -9999) < 240) refuse('The last census is less than two years old.')
      const cost = Math.round(e.population.total * clamp(e.economy.gdpPerCapitaUsd * 3e-4, 0.8, 15))
      pay(d, id, cost)
      x.counting = turn + 40
      return `Counting begins and costs ${usdText(cost)}. The results will be published by ${formatGameDate(turn + 40)}.`
    },
  },
  {
    kind: 'festival', category: 'government', prompt: 'festival (target = a guest country, optional): organize an international cultural festival',
    parse: (t, h) => (/^(?:hold|organi[sz]e|host|start|launch|celebrate|plan)\b.*\b(?:cultural?|culture|music|film|art|arts|dance|food|international)\b.*\b(?:festival|celebrations?)\b/i.test(t) ? { target: other(t, h) } : null),
    label: (p, w) => `Organize an international cultural festival${p.target ? ` with ${nameOf(w, p.target)}` : ''}`,
    headline: (p, w, A) => `${A} Hosts a Cultural Festival${p.target ? ` With ${nameOf(w, p.target)}` : ''}`,
    apply: (d, id, p, turn) => {
      if (isMourning(d, id)) refuse('The country is in mourning. A festival would be out of place.')
      if (since(d, id, 'festival') < 60) refuse('Our last festival was only a few months ago.')
      const T = p.target ? abroad(d, p.target, id, 'With which country?') : null
      if (T && opinionOf(d, T, id) < -45) refuse(`${nameOf(d, T)} does not want to take part.`)
      const cost = Math.round(clamp(d.entities[id].economy.gdpUsd * 2e-5, 1e6, 1.2e8))
      pay(d, id, cost)
      fresh(d, id, 'festival', turn)
      const guests = T ? [T] : guestList(d, id, 6)
      celebrate(d, id, guests, T ? 3 : 1.6)
      jot(d, 'festival', [id, ...guests], `Our Festival${T ? ` With ${nameOf(d, T)}` : ''}`, guests.length ? `Artists came from ${listed(guests.map((x) => nameOf(d, x)))}.` : 'Artists from many countries took part.', turn)
      return withArticles(`For two weeks there is music, film and dance all over the country. It costs ${usdText(cost)}.${guests.length ? ` Guests came from ${listed(guests.map((x) => nameOf(d, x)))}.` : ''} Our cultural influence grows${T ? `. ${now(d, T, id)}` : '.'}`)
    },
  },
  {
    kind: 'embassy_feast', category: 'diplomacy', prompt: 'embassy_feast: celebrate our national day in our embassies abroad',
    parse: (t) => (/\bnational day\b.*\b(?:abroad|embass(?:y|ies)|foreign capitals)\b|\bembass(?:y|ies)\b.*\bnational day\b/i.test(t) ? {} : null),
    label: () => 'Celebrate our national day in our embassies',
    apply: (d, id, _p, turn) => {
      const day = NATIONAL_DAY[id]
      if (!day) refuse('Our country has no national day on record.')
      if (!feast(d, id)) refuse(`${day.name} is on ${new Date(`2027-${day.md}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })}. The invitations can go out about two weeks before.`)
      if (since(d, id, 'feast') < 100) refuse('This year’s receptions have already been held.')
      const guests = guestList(d, id, 10).filter((x) => hasEmbassy(d, id, x))
      if (!guests.length) refuse('We have no embassy in a friendly country.')
      const cost = guests.length * 2e5
      pay(d, id, cost)
      fresh(d, id, 'feast', turn)
      for (const g of guests) adjustOpinion(d, id, g, 1)
      jot(d, 'embassy_feast', [id, ...guests], `${day.name} in Our Embassies`, `Receptions were held in ${listed(guests.map((x) => d.entities[x].capital))}.`, turn)
      return `Receptions for ${day.name} are held in ${listed(guests.map((x) => d.entities[x].capital))}. It costs $${cost.toLocaleString('en-US')}, and we make friends there.`
    },
  },
]
function guestList(d: WorldState, id: string, n: number): string[] {
  return d.entities[id].relations.filter((x) => x.opinion > 15 && living(d, x.otherEntityId) && !foes(d, id, x.otherEntityId)).sort((a, b) => b.opinion - a.opinion || a.otherEntityId.localeCompare(b.otherEntityId)).slice(0, n).map((x) => x.otherEntityId)
}
registerOrders(...DIARY_ORDERS)
/** Read before everything else: most of these would otherwise pass for a
 *  letter to a government or a programme at home. */
export function diaryOrder(t: string, h: ParseHelp): { note: string; quantity: number | null; target: string | null } | null {
  for (const o of DIARY_ORDERS) {
    const p = o.parse(t, h)
    if (p) return { note: p.detail ? `${o.kind}|${p.detail}` : o.kind, quantity: p.quantity ?? null, target: p.target ?? null }
  }
  return null
}
