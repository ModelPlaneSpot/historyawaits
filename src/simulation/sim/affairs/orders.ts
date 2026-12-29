import type { FlagDesign, PolicyGoal, Portfolio, RenewItem, WorldState } from '@/domain/schemas'
import { adjustOpinion } from '../../modules/diplomacy'
import { defenceBudgetUsd } from '../../modules/military'
import { withArticles } from '../../modules/news'
import { formatGameDate } from '../../gameDate'
import { refuse, registerOrders, usdText, type CivicOrder, type ParseHelp } from '../civicOrders'
import { clamp, hash01 } from '../ids'
import { lifeOf } from '../life/store'
import { opinionOf } from '../negotiation'
import { ideologyDistance } from '../parties'
import { peopleOf, politicalSystem, portfolioTitle } from '../people'
import { nudgeMood } from '../politics'
import { foes } from '../diary/base'
import { jot } from '../diary/store'
import { listed, living, nameOf } from '../order/base'
import { accuse, answerInvite, breaches, declarePolicy, INVITE, mediate, openInvites, openMediations, openRows } from './abroad'
import { COLOURS, GOAL_TEXT, seaIn, WORKS } from './data'
import { activePacts, moveCompany, pactSize, pullOf, SECTORS, sentHome, signLabour } from './economy'
import { fleetCost, fleetsOf, hasNavy, MISSION, RENEW, renewalsOf, renewCost, sendFleet, shipsFree, startRenewal } from './forces'
import { candidates, GOALS, investigate, joinParties, livePacts, nameSuccessor, openInquiry, pledgesOf, promise } from './home'
import { affairsOf } from './store'
import { awayNow, changeFlag, flagText, lend, restoreFlag } from './world'
import { SEA } from './data'

/** The player's own orders in public affairs. */
const other = (t: string, h: ParseHelp): string | null => { const id = h.country(t); return id && id !== h.me.id ? id : null }
const abroad = (w: WorldState, id: string | null, me: string, ask: string): string => { if (!id || id === me || !living(w, id)) refuse(ask); if (foes(w, me, id!)) refuse(`We are at war with ${nameOf(w, id)}.`); return id! }
const pay = (w: WorldState, id: string, usd: number): void => { if (w.entities[id].economy.treasuryUsd < usd) refuse(`That costs ${usdText(usd)}, more than the treasury holds.`); w.entities[id].economy.treasuryUsd -= usd }
const since = (w: WorldState, id: string, key: string) => w.turn - (w.sim!.nations[id].bonuses[key] ?? -9999)
const mark = (w: WorldState, id: string, key: string, turn: number): void => { w.sim!.nations[id].bonuses[key] = turn }
const YES = /^(?:accept|approve|agree|say yes|confirm|take|attend|join|yes)\b|^(?:we(?:'ll| will)|i(?:'ll| will)) (?:attend|come|accept|mediate)\b/i
const NO = /^(?:decline|refuse|reject|turn down|say no|cancel|skip|ignore)\b/i

const itemIn = (t: string): RenewItem | null => (/\bair[- ]?defen[cs]e\b/i.test(t) ? 'air_defence' : /\btanks?\b/i.test(t) ? 'tanks' : /\b(?:aircraft|planes?|jets?|fighters?|air ?force)\b/i.test(t) ? 'aircraft' : /\b(?:ships?|warships?|frigates?|destroyers?|fleet)\b/i.test(t) ? 'ships' : /\b(?:artillery|guns|howitzers?)\b/i.test(t) ? 'artillery' : null)
const PORTFOLIOS: [RegExp, Portfolio][] = [[/\bfinance|treasury\b/i, 'finance'], [/\bforeign|secretary of state\b/i, 'foreign'], [/\bdefen[cs]e|war\b/i, 'defense'], [/\binterior|home\b/i, 'interior'], [/\beconom\w*|trade\b/i, 'economy'], [/\bhealth\b/i, 'health'], [/\beducation|schools?\b/i, 'education'], [/\benergy\b/i, 'energy'], [/\bjustice\b/i, 'justice'], [/\bscience|research\b/i, 'science']]
const portfolioIn = (t: string): Portfolio | null => PORTFOLIOS.find(([re]) => re.test(t))?.[1] ?? null
const plain = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const initials = (x: string) => x.replace(/\([^)]*\)/g, '').split(/[\s-]+/).filter((w) => /^[A-Z]/.test(w)).map((w) => w[0]).join('')
/** Which of the parties a text names, by name, short name or initials. */
/** "Lend museum treasures to Egypt": whichever famous work is at home. */
const someWork = (t: string, h: ParseHelp) => {
  if (!/\b(?:museums?|treasures?|artworks?|works? of art|art|paintings?|sculptures?|masterpieces?)\b/i.test(t)) return null
  const owner = /\bborrow\b/i.test(t) ? other(t, h) : h.me.id
  return WORKS.find((w) => w.owner === owner && !awayNow(h.world, w.name)) ?? null
}
/** Without a name: the party closest to ours. */
const closestParty = (h: ParseHelp): string | null => {
  const own = h.me.parties.find((p) => p.id === h.me.government.rulingPartyId)
  return own ? ([...h.me.parties].filter((p) => p.id !== own.id).sort((a, b) => ideologyDistance(own, a) - ideologyDistance(own, b))[0]?.id ?? null) : null
}
const partyIn = (t: string, h: ParseHelp): string | null => {
  const words = new Set(plain(t).split(/[^a-z0-9]+/))
  const hit = h.me.parties.filter((p) => p.id !== h.me.government.rulingPartyId).find((p) => { const n = plain(p.name); const s = p.name.match(/\(([^)]+)\)/)?.[1]; const i = initials(p.name); return plain(t).includes(n.replace(/\s*\(.*$/, '')) || (s && words.has(plain(s))) || (i.length > 1 && words.has(i.toLowerCase())) })
  return hit?.id ?? null
}
const colourList = (t: string): string[] => { const l: [number, string][] = []; let x = t.toLowerCase(); for (const c of Object.keys(COLOURS).sort((a, b) => b.length - a.length)) { const re = new RegExp(`\\b${c}\\b`, 'g'); x = x.replace(re, (m, i: number) => { l.push([i, COLOURS[c]]); return '#'.repeat(m.length) }) } return l.sort((a, b) => a[0] - b[0]).map((y) => y[1]) }
/** "green, white and red with a yellow star" */
export function designIn(t: string): FlagDesign | null {
  const cut = t.search(/\bwith\b/i)
  const [a, b] = cut > 0 ? [t.slice(0, cut), t.slice(cut)] : [t, '']
  const colors = colourList(a).slice(0, 5)
  if (!colors.length) return null
  const emblem = (['star', 'sun', 'crescent', 'circle'] as const).find((e) => new RegExp(`\\b${e === 'crescent' ? 'crescent|moon' : e === 'circle' ? 'circle|disc|dis[ck]' : e}\\b`, 'i').test(b)) ?? 'none'
  const middle = colors[Math.floor(colors.length / 2)]
  return { dir: /\bvertical\b/i.test(t) ? 'v' : 'h', colors, emblem, emblemColor: colourList(b)[0] ?? (['#ffffff', '#fcd116', '#e5b700', '#6ab2e7'].includes(middle) ? '#c8102e' : '#ffffff') }
}
const sectorIn = (t: string): string => (/\bnurs|care\b|doctors?/i.test(t) ? SECTORS[0] : /\bbuild|construct/i.test(t) ? SECTORS[1] : /\bfarm|harvest|agricultur/i.test(t) ? SECTORS[2] : /\bhotel|restaurant|tourism/i.test(t) ? SECTORS[3] : /\bcomput|software|\bit\b|engineer|tech/i.test(t) ? SECTORS[4] : /\bship|sailor/i.test(t) ? SECTORS[5] : SECTORS[1])
const workIn = (t: string) => WORKS.find((w) => w.re.test(t)) ?? null

export const AFFAIRS_ORDERS: CivicOrder[] = [
  {
    kind: 'policy_goals', category: 'diplomacy', prompt: 'policy_goals|trade,peace: publish our foreign policy priorities (of: trade, alliances, peace, rights, energy, climate, region, strength, development)',
    parse: (t) => { if (!/\bforeign[- ]policy\b/i.test(t) || !/\b(?:announce|publish|set|declare|change|make|update|our|new)\b/i.test(t)) return null; const x = t.replace(/^.*?\bforeign[- ]policy\b/i, ''); const l = (Object.keys(GOAL_TEXT) as PolicyGoal[]).filter((g) => GOAL_TEXT[g].re.test(x)).slice(0, 3); return l.length ? { detail: l.join(',') } : null },
    label: (p) => `Publish our foreign policy priorities: ${listed(p.detail.split(',').map((g) => GOAL_TEXT[g as PolicyGoal]?.name ?? g))}`,
    apply: (d, id, p, turn) => {
      const goals = p.detail.split(',').filter((g): g is PolicyGoal => g in GOAL_TEXT).slice(0, 3)
      if (!goals.length) refuse('Which priorities? For example: "announce our foreign policy priorities: trade and peace".')
      const old = affairsOf(d).policies[id]
      if (old && turn - old.turn < 40) refuse(`Our priorities were published on ${formatGameDate(old.turn)}. Changing them again so soon would look confused; wait a few months.`)
      const text = declarePolicy(d, id, goals, turn)
      jot(d, 'foreign_policy', [id], 'We Publish Our Foreign Policy Priorities', text, turn)
      return `${text} Governments that share these aims think better of us.`
    },
  },
  {
    kind: 'mediation_reply', category: 'diplomacy', prompt: 'mediation_reply|accept or |decline (target = one of the two countries): answer a request to mediate between two others',
    parse: (t, h) => { if (!/\bmediat\w*/i.test(t) || !(YES.test(t) || NO.test(t) || /^mediate$/i.test(t))) return null; const l = openMediations(h.world); const id = other(t, h); if (id && !l.some((m) => m.aId === id || m.bId === id)) return null; return { detail: NO.test(t) ? 'decline' : 'accept', target: id } },
    label: (p) => (p.detail === 'decline' ? 'Decline the request to mediate' : 'Accept the request to mediate'),
    apply: (d, id, p, turn) => {
      const m = openMediations(d).find((x) => !p.target || x.aId === p.target || x.bId === p.target) ?? refuse('Nobody has asked us to mediate right now.')
      const [a, b] = [nameOf(d, m.aId), nameOf(d, m.bId)]
      if (p.detail === 'decline') {
        m.status = 'declined'
        m.result = 'We declined.'
        for (const x of [m.aId, m.bId]) adjustOpinion(d, x, id, -1)
        return `We decline to mediate between ${a} and ${b}. Both regret it.`
      }
      const text = mediate(d, m, hash01(`${m.id}|${id}|luck`), turn)
      jot(d, 'mediation', [id, m.aId, m.bId], m.status === 'success' ? `We Bring ${a} and ${b} Together` : `Our Mediation Between ${a} and ${b} Fails`, text, turn)
      return withArticles(m.status === 'success' ? `${text} Our standing in the world rises.` : `${text} Both thank us for trying.`)
    },
  },
  {
    kind: 'settle_row', category: 'diplomacy', prompt: 'settle_row (target = ally): settle a disagreement with an ally',
    parse: (t, h) => { const id = /^(?:settle|resolve|end|solve|smooth over|sort out)\b.*\b(?:dispute|disagreement|row|quarrel|differences|argument)\b/i.test(t) ? other(t, h) : null; return id && openRows(h.world, h.me.id).some((x) => x.aId === id || x.bId === id) ? { target: id } : null },
    label: (p, w) => `Settle the disagreement with ${nameOf(w, p.target)}`,
    apply: (d, id, p, turn) => {
      const T = abroad(d, p.target, id, 'With which ally?')
      const x = openRows(d, id).find((y) => y.aId === T || y.bId === T) ?? refuse(`There is no open disagreement with ${nameOf(d, T)}.`)
      x.settled = true
      adjustOpinion(d, T, id, 5)
      adjustOpinion(d, id, T, 3)
      jot(d, 'alliance_row', [id, T], `We Settle Our Disagreement With ${nameOf(d, T)}`, `It was about ${x.why}. Both sides moved a little.`, turn)
      return withArticles(`We talked it over with ${nameOf(d, T)} and found common ground on ${x.why.split(':')[0]}. Relations recover.`)
    },
  },
  {
    kind: 'accuse_breach', category: 'diplomacy', prompt: 'accuse_breach (target = country): accuse a country in public of breaking an agreement with us',
    parse: (t, h) => (/^(?:accuse|blame|denounce|report|charge)\b/i.test(t) && /\b(?:treat(?:y|ies)|agreements?|pacts?|deals?|ceasefire)\b/i.test(t) && other(t, h) ? { target: other(t, h) } : null),
    label: (p, w) => `Accuse ${nameOf(w, p.target)} of breaking an agreement`,
    headline: (p, w, c) => `${c} Accuses ${nameOf(w, p.target)} of Breaking an Agreement`,
    apply: (d, id, p, turn) => {
      const T = p.target && p.target !== id && living(d, p.target) ? p.target : refuse('Accuse which country?')
      if (since(d, id, `accuse_${T}`) < 40) refuse(`We accused ${nameOf(d, T)} only recently. Saying it again changes nothing.`)
      mark(d, id, `accuse_${T}`, turn)
      const known = new Set(affairsOf(d).charges.map((c) => c.key))
      const text = accuse(d, id, T, breaches(d).find((b) => b.by === id && b.against === T && !known.has(b.key)) ?? null, turn)
      jot(d, 'violation', [id, T], `We Accuse ${nameOf(d, T)} of Breaking an Agreement`, text, turn)
      return withArticles(text)
    },
  },
  {
    kind: 'invitation_reply', category: 'diplomacy', prompt: 'invitation_reply|accept or |decline (target = host): answer an invitation to a summit, conference or state visit',
    parse: (t, h) => { if (!(YES.test(t) || NO.test(t)) || !/\b(?:invitations?|summit|conference|state visit)\b/i.test(t)) return null; const l = openInvites(h.world); const id = other(t, h); if (l.length ? id && !l.some((x) => x.fromId === id) : !/\binvitation/i.test(t) || lifeOf(h.world).visits.some((v) => v.status === 'asked')) return null; return { detail: NO.test(t) ? 'decline' : 'accept', target: id } },
    label: (p, w) => `${p.detail === 'decline' ? 'Decline' : 'Accept'} the invitation${p.target ? ` from ${nameOf(w, p.target)}` : ''}`,
    apply: (d, _id, p) => { const x = openInvites(d).find((y) => !p.target || y.fromId === p.target) ?? refuse('We have no open invitation to answer.'); return withArticles(`${answerInvite(d, x, p.detail !== 'decline')}${p.detail === 'decline' ? '' : ` The ${INVITE[x.kind]} is about ${x.topic}.`}`) },
  },
  {
    kind: 'new_rulers', category: 'diplomacy', prompt: 'new_rulers|yes or |no (target = country): recognize, or refuse to recognize, a government that took power without an election',
    parse: (t, h) => { const m = /\brecogni[sz]\w*\b.*\b(?:new\s+)?(?:government|rulers?|regime|leadership|junta)\b/i.test(t); const id = m ? other(t, h) : null; return id && h.world.entities[id]?.kind === 'country' ? { target: id, detail: /^(?:refuse|do not|don't|never|decline|withdraw|stop)\b|\bnot recogni/i.test(t) ? 'no' : 'yes' } : null },
    label: (p, w) => `${p.detail === 'no' ? 'Refuse to recognize' : 'Recognize'} the new government of ${nameOf(w, p.target)}`,
    apply: (d, id, p, turn) => {
      const T = abroad(d, p.target, id, 'The new government of which country?')
      const x = [...affairsOf(d).newRegimes].reverse().find((y) => y.countryId === T) ?? refuse(`${nameOf(d, T)} has no new rulers whose recognition is in question.`)
      const yes = p.detail !== 'no'
      if ((yes ? x.yes : x.no).includes(id)) refuse('That is already our position.')
      x.yes = x.yes.filter((y) => y !== id)
      x.no = x.no.filter((y) => y !== id)
      ;(yes ? x.yes : x.no).push(id)
      adjustOpinion(d, T, id, yes ? 12 : -12)
      for (const o of yes ? x.no : x.yes) if (living(d, o)) adjustOpinion(d, o, id, -1)
      jot(d, 'recognition', [id, T], yes ? `We Recognize the New Government of ${nameOf(d, T)}` : `We Do Not Recognize the New Rulers of ${nameOf(d, T)}`, `${x.yes.length} governments work with them, ${x.no.length} refuse.`, turn)
      return withArticles(yes ? `We work with the new government of ${nameOf(d, T)}. It is grateful; some others are not.` : `We refuse to recognize the new rulers of ${nameOf(d, T)}.`)
    },
  },
  {
    kind: 'renew_equipment', category: 'military', prompt: 'renew_equipment|tanks (or aircraft, ships, artillery, air_defence; quantity = percent of the stock): modernize our equipment step by step',
    parse: (t) => { if (!/^(?:moderni[sz]e|renew|upgrade|overhaul|update|refit)\b/i.test(t) || t.length > 70) return null; const i = itemIn(t); const pct = Number(t.match(/(\d{1,3})\s*(?:%|percent)/i)?.[1] ?? 0); return i ? { detail: i, quantity: pct || (/\ball\b/i.test(t) ? 100 : /\bhalf\b/i.test(t) ? 50 : 25) } : null },
    label: (p) => `Modernize ${p.quantity ?? 25}% of our ${RENEW[p.detail as RenewItem]?.name ?? 'equipment'}`,
    apply: (d, id, p, turn) => {
      const item = (p.detail in RENEW ? p.detail : refuse('Modernize what: tanks, aircraft, ships, artillery or air defence?')) as RenewItem
      const share = clamp((p.quantity ?? 25) / 100, 0.05, 1)
      if (renewalsOf(d, id).some((x) => !x.done && x.item === item)) refuse(`Our ${RENEW[item].name} are already being modernized.`)
      const e = d.entities[id]
      if (item !== 'air_defence' && e.military.equipment[item] < 1) refuse(`We have no ${RENEW[item].name} to modernize.`)
      const usd = renewCost(e, item, share)
      if (usd > defenceBudgetUsd(e) * 4) refuse(`That would cost ${usdText(usd)}, far more than our industry can handle in a few years. Try a smaller share.`)
      const x = startRenewal(d, id, item, share, turn)
      jot(d, 'modernization', [id], `We Modernize Our ${RENEW[item].name.replace(/^./, (c) => c.toUpperCase())}`, `${Math.round(share * 100)}% of the stock until ${formatGameDate(x.dueTurn)}.`, turn)
      return `${Math.round(share * 100)}% of our ${RENEW[item].name} will be modernized step by step until ${formatGameDate(x.dueTurn)}. The ${usdText(usd)} are paid month by month. Such programmes sometimes take longer than planned.`
    },
  },
  {
    kind: 'send_fleet', category: 'military', prompt: 'send_fleet|red (sea: med, red, gulf, aden, indian, scs, taiwan, japan, pacific, baltic, black, northsea, arctic, atlantic, southatl, guinea, carib; quantity = ships): send warships to a sea',
    parse: (t) => {
      if (!/^(?:send|deploy|move|sail|station|dispatch|order)\b/i.test(t) || !/\b(?:ships?|warships?|fleet|navy|frigates?|destroyers?|aircraft carriers?|carriers?|carrier group)\b/i.test(t)) return null
      const m = t.match(/^(.*?)\b(?:to|into|in|towards)\s+(.{3,60})$/i)
      const s = m ? seaIn(m[2]) : null
      return s ? { detail: `${s.id}${/\b(?:protect|escort|guard)\b/i.test(t) ? '|escort' : /\b(?:deter|warn|against|threaten)\b/i.test(t) ? '|deterrence' : ''}`, quantity: Number(m![1].match(/\b(\d{1,3})\b/)?.[1] ?? 0) || null } : null
    },
    label: (p) => { const s = SEA[p.detail.split('|')[0]]; return `Send ${p.quantity ?? 'some'} warships to ${s?.name ?? 'sea'}` },
    headline: (p, _w, c) => { const s = SEA[p.detail.split('|')[0]]; return s ? `${c} Sends Warships to ${s.name}` : null },
    apply: (d, id, p, turn) => {
      const [sea, how] = p.detail.split('|')
      const s = SEA[sea] ?? refuse('To which sea?')
      const e = d.entities[id]
      if (!hasNavy(e)) refuse('We have no navy that could do this.')
      const free = shipsFree(d, id)
      if (free < 1) refuse('Half of our ships must stay at home, and the rest are already at sea. Bring some home first.')
      const n = Math.min(free, p.quantity ?? Math.max(1, Math.min(8, Math.round(free * 0.3))))
      const { f, pleased, worried } = sendFleet(d, id, s, n, how === 'escort' || how === 'deterrence' ? how : 'presence', turn, null)
      jot(d, 'fleet', [id, ...worried.slice(0, 2)], `Our Ships Sail to ${s.name}`, `${f.ships} ships are now there, ${MISSION[f.mission]}.`, turn)
      return withArticles(`${n} of our ships sail to ${s.name}${p.quantity && p.quantity > n ? ` (more cannot leave: half of the navy stays at home)` : ''}. They stay until you call them home, and cost ${usdText(fleetCost(f.ships))} a month.${pleased.length ? ` ${listed(pleased.slice(0, 3).map((x) => nameOf(d, x)))} welcome${pleased.length === 1 ? 's' : ''} it.` : ''}${worried.length ? ` ${listed(worried.slice(0, 3).map((x) => nameOf(d, x)))} protest${worried.length === 1 ? 's' : ''}.` : ''}`)
    },
  },
  {
    kind: 'fleet_home', category: 'military', prompt: 'fleet_home|red (or without a sea: all): bring our warships home',
    parse: (t) => (/^(?:bring|call|order|recall|withdraw|pull|return)\b/i.test(t) && /\b(?:ships?|warships?|fleets?|navy)\b/i.test(t) && (/\b(?:home|back|recall|withdraw)\b/i.test(t)) ? { detail: seaIn(t)?.id ?? '' } : null),
    label: (p) => `Bring our ships home${SEA[p.detail] ? ` from ${SEA[p.detail].name}` : ''}`,
    apply: (d, id, p, turn) => {
      const l = fleetsOf(d, id).filter((f) => !p.detail || f.seaId === p.detail)
      if (!l.length) refuse(p.detail ? `We have no ships in ${SEA[p.detail]?.name ?? 'that sea'}.` : 'None of our ships are abroad.')
      const n = l.reduce((a, f) => a + f.ships, 0)
      const a = affairsOf(d)
      a.fleets = a.fleets.filter((f) => !l.includes(f))
      jot(d, 'fleet', [id], 'Our Ships Come Home', `${n} ships return from ${listed(l.map((f) => SEA[f.seaId].name))}.`, turn)
      return `${n} ${n === 1 ? 'ship comes' : 'ships come'} home from ${listed(l.map((f) => SEA[f.seaId].name))}.`
    },
  },
  {
    kind: 'party_pact', category: 'government', prompt: 'party_pact|list or |merger, then |party id: our ruling party runs together with, or merges with, another party',
    parse: (t, h) => { const m = /\b(?:merge|unite|fuse)\b/i.test(t) ? 'merger' : /\b(?:alliance|joint list|run together|join forces|electoral pact|cooperate|team up)\b/i.test(t) ? 'list' : null; const p = m ? (partyIn(t, h) ?? (m === 'list' && /\b(?:party|electoral|election) (?:alliance|pact)\b|\bjoint list\b/i.test(t) ? closestParty(h) : null)) : null; return p ? { detail: `${m}|${p}` } : null },
    label: (p, w) => { const [k, x] = p.detail.split('|'); const n = w.entities[w.playerEntityId].parties.find((y) => y.id === x)?.name ?? 'another party'; return k === 'merger' ? `Merge our party with ${n}` : `Run in the next election together with ${n}` },
    apply: (d, id, p, turn) => {
      const [k, x] = p.detail.split('|')
      const e = d.entities[id]
      const a = e.parties.find((y) => y.id === e.government.rulingPartyId) ?? refuse('No party governs this country.')
      const b = e.parties.find((y) => y.id === x && y.id !== a.id) ?? refuse('Which party?')
      if (e.government.type !== 'democracy') refuse('Without free elections there is no need for party alliances.')
      if (since(d, id, 'pact') < 60) refuse('The parties have only just talked about this. Try again in a few months.')
      mark(d, id, 'pact', turn)
      const old = livePacts(d, id)
      if (k === 'list' && old.some((y) => [y.aId, y.bId].includes(b.id) || [y.aId, y.bId].includes(a.id))) refuse('One of the two parties already runs with a partner.')
      const far = ideologyDistance(a, b)
      const small = b.approval / Math.max(1, a.approval)
      if (k === 'merger' ? far > 0.6 || small > 0.6 : far > 1.1) return `${b.name} says no: ${far > 0.6 ? 'our programmes are too different' : 'it is too large to give up its own name'}.`
      const total = Math.max(1, e.parties.reduce((s, y) => s + y.approval, 0))
      const both = Math.round(((a.approval + b.approval) / total) * 100)
      joinParties(d, e, a, b, k === 'merger' ? 'merger' : 'list', turn)
      jot(d, 'party_pact', [id], k === 'merger' ? `${b.name} Merges Into ${a.name}` : `${a.name} and ${b.name} Run Together`, `Together they stand at about ${both}% support.`, turn)
      return k === 'merger' ? `${b.name} joins ${a.name}. Its members, voters and seats come with it.` : `${b.name} agrees: ${a.name} and ${b.name} run in the next election together. Joint lists win more seats, and both will govern together if they win.`
    },
  },
  {
    kind: 'promise', category: 'government', prompt: 'promise|jobs (of: growth, jobs, prices, debt, corruption, health, education, defence, calm; quantity = target): make the voters a promise that will be checked',
    parse: (t, h) => { const m = t.match(/^(?:(?:i |we )?promise|pledge|vow|set (?:a |the |ourselves a )?(?:goal|target))\b(.*)$/i); if (!m || other(t, h)) return null; const g = (Object.keys(GOALS) as (keyof typeof GOALS)[]).find((k) => GOALS[k].re.test(m[1])); const n = m[1].match(/\b(?:to|under|below|above|over|of|at)\s+(-?\d+(?:\.\d+)?)/i); return g ? { detail: g, quantity: n ? Number(n[1]) : null } : null },
    label: (p) => { const g = GOALS[p.detail as keyof typeof GOALS]; return `Promise the voters: ${g?.label.toLowerCase() ?? p.detail} ${p.quantity != null && g ? `${g.up ? 'up' : 'down'} to ${g.text(p.quantity)}` : g?.up ? 'up' : 'down'}` },
    apply: (d, id, p, turn) => {
      if (!(p.detail in GOALS)) refuse('Promise what? For example: "promise to cut unemployment to 4%".')
      const k = p.detail as keyof typeof GOALS
      const g = GOALS[k]
      const open = pledgesOf(d, id).filter((x) => x.status === 'open')
      if (open.some((x) => x.goal === k)) refuse(`We already have an open promise on ${g.label.toLowerCase()}.`)
      if (open.length >= 5) refuse('Five promises are open already. Nobody would believe another one.')
      const v = g.value(d.entities[id], d.sim!.nations[id])
      if (p.quantity != null && (g.up ? p.quantity <= v : p.quantity >= v)) refuse(`${g.label} is already at ${g.text(v)}. A promise must be better than that.`)
      const x = promise(d, id, k, p.quantity, turn)
      nudgeMood(d, id, 0.8)
      jot(d, 'promise', [id], `We Promise: ${g.label}`, `From ${g.text(x.start)} to ${g.text(x.target)} by ${formatGameDate(x.dueTurn)}.`, turn)
      return `We promise to bring ${g.label.toLowerCase()} from ${g.text(x.start)} to ${g.text(x.target)} by ${formatGameDate(x.dueTurn)}. Voters like to hear it, and will remember it if we fail.`
    },
  },
  {
    kind: 'investigate', category: 'government', prompt: 'investigate|finance: have one of our ministers investigated',
    parse: (t, h) => { const pf = /^(?:investigate|probe|open an? (?:investigation|inquiry)|start an? (?:investigation|inquiry)|look into)\b/i.test(t) && /\b(?:minister|secretary)\b/i.test(t) && !other(t, h) ? portfolioIn(t) : null; return pf ? { detail: pf } : null },
    label: (p, w) => `Investigate the ${portfolioTitle(w.playerEntityId, p.detail as Portfolio)}`,
    apply: (d, id, p, turn) => {
      const pf = p.detail as Portfolio
      const n = d.sim!.nations[id]
      const x = d.sim!.people[n.cabinet[pf] ?? ''] ?? refuse('This office is empty.')
      if (openInquiry(d, id)) refuse('An investigation is already under way. One at a time.')
      if (since(d, id, `inq_${x.id}`) < 240) refuse(`${x.name} was investigated only recently.`)
      // People who exist in real life are never accused of anything.
      if (x.real) return `Investigators looked at the files of ${x.name} and found no reason to open an inquiry.`
      mark(d, id, `inq_${x.id}`, turn)
      const q = investigate(d, x, turn)
      jot(d, 'inquiry', [id], `Inquiry Into Our ${portfolioTitle(id, pf)}`, `It concerns the suspicion of ${q.what}.`, turn)
      return `Investigators look into ${x.name}: there are rumours of ${q.what}. The result is expected by ${formatGameDate(q.dueTurn)}. Whoever is found guilty has to go.`
    },
  },
  {
    kind: 'successor', category: 'government', prompt: 'successor|person id: choose who will follow our leader',
    parse: (t, h) => { if (!/\b(?:successor|succeed (?:me|us|the leader|the president)|heir)\b/i.test(t) || !/^(?:name|choose|pick|appoint|make|declare|select|set|prepare|designate)\b/i.test(t)) return null; const l = candidates(h.world, h.me.id); const pf = portfolioIn(t); const x = l.find((p) => plain(t).includes(plain(p.name)) || plain(t).split(/[^a-z]+/).includes(plain(p.name).split(' ').pop()!)) ?? (pf ? l.find((p) => p.portfolio === pf) : null); return { detail: x?.id ?? '' } },
    label: (p, w) => `Choose ${w.sim!.people[p.detail]?.name ?? 'the most able minister'} as successor to the leader`,
    apply: (d, id, p, turn) => {
      const e = d.entities[id]
      if (politicalSystem(e).includes('monarchy') && d.sim!.nations[id].politics.heirId && e.government.type !== 'democracy') refuse('The heir to the throne follows by law.')
      const x = peopleOf(d, id).find((y) => y.id === p.detail) ?? candidates(d, id)[0] ?? refuse('There is nobody who could follow.')
      if (affairsOf(d).successors[id]?.personId === x.id) refuse(`${x.name} is already the chosen successor.`)
      nameSuccessor(d, id, x, turn)
      jot(d, 'succession', [id], `${x.name} Is to Follow Our Leader`, `${x.title}. If the leader dies or steps down, the change will be calmer.`, turn)
      return `${x.name} is now prepared to take over if the leader dies or steps down between elections. The change will be calmer that way.`
    },
  },
  {
    kind: 'labour_pact', category: 'economy', prompt: 'labour_pact|sector (target = country): workers from there may come and work here, or ours there',
    parse: (t, h) => (/\b(?:labou?r|workers?|work(?:force)?|guest[- ]?worker|recruitment)\s+(?:agreement|deal|pact|treaty|accord|mobility)\b|\b(?:bring in|recruit|hire)\b.*\b(?:workers|nurses|builders|engineers)\b.*\bfrom\b/i.test(t) && other(t, h) ? { target: other(t, h), detail: sectorIn(t) } : null),
    label: (p, w) => `Labour agreement with ${nameOf(w, p.target)} (${p.detail || 'building'})`,
    apply: (d, id, p, turn) => {
      const T = abroad(d, p.target, id, 'An agreement with which country?')
      const [e, x] = [d.entities[id], d.entities[T]]
      // Workers go where wages are higher.
      const [from, to] = e.economy.gdpPerCapitaUsd >= x.economy.gdpPerCapitaUsd ? [x, e] : [e, x]
      if (activePacts(d, id).some((y) => y.fromId === from.id && y.toId === to.id)) refuse(`We already have a labour agreement with ${nameOf(d, T)}.`)
      if (opinionOf(d, T, id) < -5) return `${nameOf(d, T)} is not interested: relations between us are too poor.`
      const y = signLabour(d, from.id, to.id, SECTORS.includes(p.detail) ? p.detail : SECTORS[1], pactSize(from, to), turn)
      jot(d, 'labour_pact', [id, T], `Labour Agreement With ${nameOf(d, T)}`, `${y.workers.toLocaleString('en-US')} people work in ${y.sector}.`, turn)
      return withArticles(from.id === T ? `${nameOf(d, T)} agrees. ${y.workers.toLocaleString('en-US')} people come to work in ${y.sector}. The agreement runs until ${formatGameDate(y.untilTurn)}.` : `${nameOf(d, T)} agrees. ${y.workers.toLocaleString('en-US')} of our people can work there in ${y.sector}, and will send home about ${usdText(sentHome(d, y))} a year.`)
    },
  },
  {
    kind: 'attract_company', category: 'economy', prompt: 'attract_company|company id: offer a foreign company money to move its headquarters here',
    parse: (t, h) => { if (!/^(?:persuade|convince|attract|invite|get|lure|ask|bring)\b/i.test(t) || !/\b(?:move|relocate|come|headquarters?)\b/i.test(t)) return null; const x = plain(t); const c = Object.values(h.world.sim?.companies ?? {}).filter((y) => y.status === 'active' && y.countryId !== h.me.id).sort((a, b) => b.name.length - a.name.length).find((y) => new RegExp(`\\b${plain(y.name).replace(/[^a-z0-9 ]/g, '.')}\\b`).test(x)); return c ? { detail: c.id } : null },
    label: (p, w) => `Offer ${w.sim!.companies?.[p.detail]?.name ?? 'a company'} money to move here`,
    apply: (d, id, p, turn) => {
      const c = d.sim!.companies?.[p.detail]
      if (!c || c.status !== 'active' || c.countryId === id) refuse('Which foreign company?')
      const x = c!
      if (x.stateShare > 0.2) return `${x.name} belongs in part to the state of ${nameOf(d, x.countryId)}, which will not let it go.`
      if (foes(d, id, x.countryId)) refuse(`We are at war with ${nameOf(d, x.countryId)}.`)
      if (since(d, id, 'lure') < 60) refuse('We made such an offer only recently. Wait a few months before the next one.')
      mark(d, id, 'lure', turn)
      const usd = Math.round((x.employees * 2500) / 1e6) * 1e6
      if (pullOf(d, x, id) + 0.3 + hash01(`${x.id}|${turn}`) * 0.25 < 0) return `${x.name} thanks us for the offer but stays in ${nameOf(d, x.countryId)}, where conditions are better for it. Lower taxes, growth and calm would help.`
      pay(d, id, usd)
      const m = moveCompany(d, x, id, 'an offer from the government', turn)
      adjustOpinion(d, m.fromId, id, -4)
      jot(d, 'relocation', [id, m.fromId], `${x.name} Moves to Us`, `About ${m.jobs.toLocaleString('en-US')} jobs come with it.`, turn)
      return withArticles(`${x.name} accepts our offer of ${usdText(usd)} and moves its headquarters here from ${nameOf(d, m.fromId)}, with about ${m.jobs.toLocaleString('en-US')} jobs. ${nameOf(d, m.fromId)} is not pleased.`)
    },
  },
  {
    kind: 'new_flag', category: 'government', prompt: 'new_flag|green, white and red with a star: give our country a new flag; or new_flag|old: bring back the old one',
    parse: (t, h) => { if (!/\bflag\b/i.test(t) || other(t, h)) return null; if (/^(?:restore|bring back|return to|go back to|use|raise)\b.*\b(?:old|original|former|previous)\b/i.test(t)) return { detail: 'old' }; const m = t.match(/^(?:change|make|design|adopt|redesign|give|introduce|create|set)\b.*?\bflag\b(.*)$/i); return m && designIn(m[1] || t) ? { detail: (colourList(m[1]).length ? m[1] : t).replace(/\|/g, ' ').trim().slice(0, 120) } : null },
    label: (p) => { const x = designIn(p.detail); return p.detail === 'old' ? 'Bring back the old flag' : `Adopt a new flag${x ? `: ${flagText(x)}` : ''}` },
    headline: (p, _w, c) => (p.detail === 'old' ? `${c} Brings Back Its Old Flag` : `${c} Adopts a New Flag`),
    apply: (d, id, p, turn) => {
      if (p.detail === 'old') {
        if (!restoreFlag(d, id)) refuse('Our old flag is still flying.')
        jot(d, 'flag', [id], 'We Bring Back the Old Flag', 'It flies again over all public buildings.', turn)
        return 'The old flag flies again over all public buildings.'
      }
      const x = designIn(p.detail) ?? refuse('Which colours? For example: "change our flag to green, white and red with a star".')
      const soon = since(d, id, 'flag') < 365
      changeFlag(d, id, x, 'a decision of the government', turn)
      mark(d, id, 'flag', turn)
      nudgeMood(d, id, soon ? -3 : -1)
      jot(d, 'flag', [id], 'We Adopt a New Flag', `It is ${flagText(x)}.`, turn)
      return `Our new flag is ${flagText(x)}. It now flies over all public buildings. Some people are proud, others miss the old one${soon ? ', and many are tired of new flags' : ''}.`
    },
  },
  {
    kind: 'museum_loan', category: 'government', prompt: 'museum_loan|part of the name of a famous work (target = country it goes to or comes from): lend it, or ask to borrow it, for a year',
    parse: (t, h) => { if (!/\b(?:lend|loan|borrow)\b/i.test(t)) return null; const w = workIn(t) ?? someWork(t, h); if (!w) return null; const id = other(t.replace(w.re, ' '), h) ?? (w.owner !== h.me.id ? w.owner : null); return id ? { detail: w.name, target: w.owner === h.me.id ? id : w.owner } : null },
    label: (p, w) => { const x = WORKS.find((y) => y.name === p.detail); return x?.owner === w.playerEntityId ? `Lend ${p.detail} to ${nameOf(w, p.target)}` : `Ask ${nameOf(w, p.target)} to lend us ${p.detail}` },
    apply: (d, id, p, turn) => {
      const x = WORKS.find((y) => y.name === p.detail) ?? refuse('Which work of art?')
      const T = abroad(d, p.target, id, 'Which country?')
      const away = awayNow(d, x.name)
      if (away) refuse(`${x.name.replace(/^./, (c) => c.toUpperCase())}: already on loan to ${nameOf(d, away.toId)} until ${formatGameDate(away.untilTurn)}.`)
      const mine = x.owner === id
      if (!mine && opinionOf(d, x.owner, id) < 12) return withArticles(`The ${x.from} says no: ${nameOf(d, x.owner)} lends such treasures only to friends.`)
      lend(d, x.name, mine ? id : x.owner, mine ? T : id, turn)
      jot(d, 'loan', [id, T], mine ? `We Lend ${x.name} to ${nameOf(d, T)}` : `${nameOf(d, x.owner)} Lends Us ${x.name}`, `For a year, from the ${x.from}.`, turn)
      if (!mine) nudgeMood(d, id, 0.4)
      return withArticles(mine ? `The ${x.from} sends ${x.name} to ${d.entities[T].capital} for a year. ${nameOf(d, T)} is delighted.` : `The ${x.from} sends us ${x.name} for a year. Long queues form in front of our national museum.`)
    },
  },
]
registerOrders(...AFFAIRS_ORDERS)
/** Read before the general rules, like the orders of the world diary. */
export function affairsOrder(t: string, h: ParseHelp): { note: string; quantity: number | null; target: string | null } | null {
  for (const o of AFFAIRS_ORDERS) {
    const p = o.parse(t, h)
    if (p) return { note: p.detail ? `${o.kind}|${p.detail}` : o.kind, quantity: p.quantity ?? null, target: p.target ?? null }
  }
  return null
}
