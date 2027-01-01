import type { AmbitionKind, Demand, MilitaryDoctrine, SecretPact, Tender, UnKind, UnVote, WorldState } from '@/domain/schemas'
import { withArticles } from '../../modules/news'
import { adjustOpinion } from '../../modules/diplomacy'
import { forcesOf } from '../../modules/military'
import { formatGameDate } from '../../gameDate'
import { moneyIn, refuse, registerOrders, usdText, type ParseHelp } from '../civicOrders'
import { clamp, round } from '../ids'
import { opinionOf } from '../negotiation'
import { findOrg, matchOrgName } from '../organizations'
import { changeConduct, remember } from '../relations'
import { listed, living, nameOf, orderOf, powerOf, unit } from './base'
import { blocName, campaign, heatBetween, influenceCost, isNeutral, rivalryOf, WAY, type InfluenceWay } from './blocs'
import { chooseCoalition, talksOpen } from './coalition'
import { awardTender, canBid, DOCTRINE, ITEM, limitArms, openTender, rankBids, setDoctrine, standoff, TERMS } from './forces'
import { rapport } from './leaders'
import { endAmbition, GOAL, makeAmbition } from './nation'
import { demandProblem, demandText, expose, issueUltimatum, knownPacts, openUltimatums, PACT, pactBetween, refuseUltimatum, secretStance, signSecret, yieldTo } from './pacts'
import { blockedNow, blockStrait, CHAINS, closeStrait, keepersOf, openStrait, secureSupply, STRAIT, straitIn } from './supply'
import { councilOf, countUp, lobby, openDrafts, propose, votersOf } from './un'
import { fleetsOf, sail } from '../navy/fleets'
import { routeBetween, SEAS } from '../navy/seas'

/** The player's orders for the systems of the world order. */
const other = (t: string, h: ParseHelp): string | null => { const id = h.country(t); return id && id !== h.me.id ? id : null }
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
const say = withArticles
const need = (w: WorldState, id: string | null, me: string, ask: string): string => { if (!id || !w.entities[id] || id === me) refuse(ask); return id! }
const pay = (w: WorldState, id: string, usd: number) => { if (w.entities[id].economy.treasuryUsd < usd) refuse(`This costs ${usdText(usd)}, more than the treasury holds.`) }

const DOCTRINE_WORD: [RegExp, MilitaryDoctrine][] = [[/\b(?:mobile|manoeuv\w*|maneuv\w*|blitz\w*)\b/i, 'mobile'], [/\b(?:mechani[sz]ed|armou?red|tank)\b/i, 'mechanized'], [/\bterritorial\b/i, 'territorial'], [/\b(?:naval|navy|maritime|sea)\b/i, 'naval'], [/\b(?:air|aerial)\b/i, 'air'], [/\b(?:expedition\w*|power projection|overseas)\b/i, 'expeditionary'], [/\b(?:defensive|defen[cs]e of the homeland|homeland)\b/i, 'defensive'], [/\b(?:mass|mobili[sz]ation|total defen[cs]e)\b/i, 'mass'], [/\b(?:nuclear|deterrence)\b/i, 'deterrence'], [/\bbalanced\b/i, 'balanced']]
const ITEM_WORD: [RegExp, Tender['item']][] = [[/\bsubmarines?\b/i, 'submarines'], [/\b(?:fighters?|jets?|(?:war)?planes?|aircraft)\b/i, 'fighters'], [/\btanks?\b/i, 'tanks'], [/\b(?:frigates?|(?:war)?ships?|destroyers?|corvettes?)\b/i, 'frigates'], [/\b(?:air[- ]defen[cs]e|missile defen[cs]e|patriots?)\b/i, 'air_defence']]
const WAY_WORD: [RegExp, InfluenceWay][] = [[/\b(?:invest\w*|loans?|infrastructure|economic(?:ally)?)\b/i, 'investment'], [/\b(?:military|arms|weapons|training)\b/i, 'military'], [/\b(?:media|cultur\w*|television|schools?|scholarships?|propaganda)\b/i, 'media'], [/\b(?:pressure|threats?|coercion|force)\b/i, 'pressure'], [/\b(?:politic\w*|part(?:y|ies)|allies|groups?|prox(?:y|ies))\b/i, 'politics']]
const pick = <T,>(l: [RegExp, T][], t: string): T | null => l.find(([re]) => re.test(t))?.[1] ?? null
const DEMAND_WORD: [RegExp, Demand][] = [[/\bsanctions?\b/i, 'lift_sanctions'], [/\bnuclear\b/i, 'end_nuclear'], [/\b(?:ties|alliance|links|relations)\s+(?:with|to)\b|\bbreak (?:with|off)\b|\bcut (?:ties|links)\b/i, 'cut_ties'], [/\b(?:pay|compensat\w*|reparations?|money)\b/i, 'pay'], [/\b(?:disarm\w*|troops|army|armed forces|military|demobili[sz]e|withdraw|stand down)\b/i, 'disarm']]
const UN_WORD: [RegExp, UnKind][] = [[/\bcondemn\w*/i, 'condemn'], [/\b(?:cease ?-?fire|truce|end(?:ing)? the war|stop(?:ping)? the war|peace between)\b/i, 'ceasefire'], [/\bsanction\w*/i, 'sanctions'], [/\b(?:peace ?-?keep\w*|blue helmets)\b/i, 'peacekeepers'], [/\b(?:nuclear|proliferation)\b/i, 'nonproliferation'], [/\b(?:humanitarian|aid|food|help)\b/i, 'humanitarian'], [/\bclimate\b/i, 'climate'], [/\b(?:negotiat\w*|talks)\b/i, 'talks'], [/\bdevelopment\b/i, 'development'], [/\b(?:epidemic|pandemic|vaccine|health)\b/i, 'health'], [/\b(?:passage|shipping|strait|canal|navigation)\b/i, 'passage']]
const AMBITION_WORD: [RegExp, AmbitionKind][] = [[/\bjoin\b|\bmember(?:ship)?\b/i, 'join_org'], [/\b(?:trade routes?|strait|canal|red sea)\b/i, 'trade_route'], [/\b(?:region\w*|neighbou?rhood|hegemon\w*)\b/i, 'regional_power'], [/\b(?:energy|oil|gas)\b/i, 'energy'], [/\b(?:debt|deficit|finances)\b/i, 'debt'], [/\b(?:cultur\w*|soft power)\b/i, 'culture'], [/\b(?:technolog\w*|science|innovation|research)\b/i, 'technology'], [/\b(?:military|army|armed forces|defen[cs]e)\b/i, 'military'], [/\b(?:stab\w*|order|peace at home|unity)\b/i, 'stability'], [/\b(?:reunif\w*|unite with|reunite|recover (?:our|all))\b/i, 'reunify'], [/\b(?:living standards?|incomes?|prosper\w*|richer|wealth\w*|poverty)\b/i, 'prosperity'], [/\b(?:econom\w*|gdp)\b/i, 'economy_rank']]

/** The open draft a text is about. */
function draftIn(w: WorldState, t: string, h: ParseHelp): string | null {
  const l = openDrafts(w)
  const id = t.match(/\bUNR\w+/i)?.[0]
  if (id) return l.find((x) => x.id.toLowerCase() === id.toLowerCase())?.id ?? null
  if (l.length === 1) return l[0].id
  const kind = pick(UN_WORD, t)
  const c = h.country(t)
  return (l.find((x) => kind === x.kind && (!c || x.subjectIds.includes(c))) ?? l.find((x) => kind === x.kind) ?? l.find((x) => c && x.subjectIds.includes(c)) ?? l.find((x) => votersOf(w, x).includes(h.me.id)))?.id ?? null
}
const draft = (w: WorldState, id: string) => openDrafts(w).find((x) => x.id === id) ?? refuse('There is no such draft before the United Nations.')
const between = (t: string, h: ParseHelp): [string, string] | null => { const m = t.match(/\bbetween\s+(.+?)\s+and\s+(.+?)(?:\s+(?:over|because|about|for)\b.*)?$/i); if (!m) return null; const a = h.country(m[1]); const b = h.country(m[2]); return a && b && a !== b ? [a, b] : null }

registerOrders(
  // --------------------------------------------------------- armed forces
  {
    kind: 'doctrine', category: 'military', importance: 'major', prompt: 'doctrine|balanced, defensive, territorial, mobile, mechanized, expeditionary, air, naval, mass or deterrence: the military doctrine',
    parse: (t, h) => { if (!/\bdoctrine\b/i.test(t) || other(t, h)) return null; const d = pick(DOCTRINE_WORD, t.replace(/\bmilitary doctrine\b/i, 'doctrine')); return d ? { detail: d } : null },
    label: (p) => `Military doctrine: ${DOCTRINE[p.detail as MilitaryDoctrine]?.name ?? p.detail}`,
    headline: (p, _w, A) => `${A} Adopts a New Military Doctrine: ${DOCTRINE[p.detail as MilitaryDoctrine]?.name ?? ''}`,
    apply: (d, id, p) => {
      const k = p.detail as MilitaryDoctrine
      const e = d.entities[id]
      if (!DOCTRINE[k]) refuse('Choose one: balanced, defensive, territorial, mobile, mechanized, expeditionary, air, naval, mass or deterrence.')
      if (e.military.doctrine === k) refuse(`That already is our doctrine: ${DOCTRINE[k].name.toLowerCase()}.`)
      if (k === 'deterrence' && !forcesOf(e).warheads) refuse('Nuclear deterrence needs nuclear weapons, which we do not have.')
      setDoctrine(e, k)
      return `The armed forces reorganize: ${DOCTRINE[k].name.toLowerCase()}. ${DOCTRINE[k].text} Training and readiness suffer at first; new equipment is bought to match from now on.`
    },
  },
  {
    kind: 'upkeep', category: 'military', prompt: 'upkeep|more or normal: money for maintenance, spare parts and readiness of the armed forces',
    parse: (t, h) => {
      if (other(t, h)) return null
      if (/\b(?:maintenance|upkeep|spare parts)\b/i.test(t) && /\b(?:back to normal|normal|usual|cut|reduce|end|stop)\b/i.test(t) && !/\bcanal|road|rail/i.test(t)) return { detail: 'normal' }
      return /\b(?:military|army|armed forces|equipment|weapons|fleet|air force|navy)\b/i.test(t) && /\b(?:maintenance|upkeep|spare parts|repair|fix)\b/i.test(t) || /\breadiness\b.*\b(?:programme|program|crisis|recovery)\b|\b(?:restore|recover|fix)\b.*\breadiness\b/i.test(t) ? { detail: 'more' } : null
    },
    label: (p) => (p.detail === 'more' ? 'More money for military maintenance' : 'Usual money for military maintenance'),
    headline: (p, _w, A) => (p.detail === 'more' ? `${A} Launches a Readiness Programme for Its Armed Forces` : null),
    apply: (d, id, p) => {
      const e = d.entities[id]
      const more = p.detail !== 'normal'
      if ((e.military.upkeep ?? 1) === (more ? 1.3 : 1)) refuse(more ? 'The readiness programme is already running.' : 'Maintenance is already at its usual level.')
      e.military.upkeep = more ? 1.3 : 1
      const pct = round(e.economy.militarySpendingPctOfGdp * 0.09, 2)
      return more ? `Workshops get ${pct}% of GDP a year more (${usdText((pct / 100) * e.economy.gdpUsd)}). Readiness is ${Math.round(e.military.ready?.overall ?? 65)}% now and will rise over the coming year.` : 'Maintenance spending returns to its usual level.'
    },
  },
  {
    kind: 'arms_plan', category: 'military', importance: 'major', prompt: 'arms_plan|start or stop: build up our own arms industry to depend less on foreign suppliers',
    parse: (t, h) => {
      if (other(t, h) || !(/\b(?:our own|domestic|national|home-?made|self[- ]sufficien\w*|independen\w*)\b/i.test(t) && /\b(?:arms|weapons?|defen[cs]e) (?:industry|production|supply|suppliers?)\b|\b(?:arms|weapons)\b/i.test(t))) return null
      return /\bnuclear\b/i.test(t) || moneyIn(t) != null ? null : { detail: /\b(?:stop|end|cancel)\b/i.test(t) ? 'stop' : 'start' }
    },
    label: (p) => (p.detail === 'stop' ? 'End the arms independence programme' : 'Build up our own arms industry'),
    headline: (p, _w, A) => (p.detail === 'stop' ? null : `${A} Wants to Make Its Own Weapons`),
    apply: (d, id, p) => {
      const a = powerOf(d, id)!.arms
      const on = p.detail !== 'stop'
      if ((a.plan === 'home') === on) refuse(on ? 'The programme is already running.' : 'No such programme is running.')
      a.plan = on ? 'home' : null
      return on ? `The programme costs 0.06% of GDP a year. ${Math.round(a.home * 100)}% of our equipment is made at home today; the share can rise by up to 12 points a year, within what our industry can handle.` : 'The programme ends. What has been built stays.'
    },
  },
  {
    kind: 'tender', category: 'military', importance: 'major', prompt: 'tender|fighters, tanks, frigates, submarines or air_defence (quantity = number): invite foreign firms to bid',
    parse: (t) => { if (!/\b(?:tenders?|invite (?:bids|offers)|competition for|call for (?:bids|offers))\b/i.test(t) || /\bTND/i.test(t)) return null; const i = pick(ITEM_WORD, t); const n = t.match(/\b(\d[\d,]*)\b/); return i ? { detail: i, quantity: n ? Number(n[1].replace(/,/g, '')) : null } : null },
    label: (p) => `Invite offers for ${p.quantity ?? 'new'} ${ITEM[p.detail as Tender['item']]?.name ?? 'weapons'}`,
    headline: (p, _w, A) => `${A} Invites Offers for ${cap(ITEM[p.detail as Tender['item']]?.name ?? 'weapons')}`,
    apply: (d, id, p, turn) => {
      const item = p.detail as Tender['item']
      if (!ITEM[item]) refuse('What should we buy: fighters, tanks, frigates, submarines or air defence?')
      if (orderOf(d).tenders.some((t) => t.buyerId === id && !t.winnerId && !t.why)) refuse('We already have a tender under way.')
      const q = Math.round(p.quantity ?? { fighters: 24, tanks: 60, frigates: 3, submarines: 2, air_defence: 6 }[item])
      if (q < 1 || q > 2000) refuse('Give a sensible number.')
      pay(d, id, q * ITEM[item].usd)
      const t = openTender(d, id, item, q, turn)
      const l = rankBids(d, t)
      if (!l.length) { t.why = 'no acceptable offers'; refuse('No country with such weapons is willing to sell them to us.') }
      return say(`${l.length} countries have made offers for ${q} ${ITEM[item].name}: ${listed(l.slice(0, 4).map((b) => `${nameOf(d, b.id)} (${TERMS[t.bids[b.id]]})`))}. Compare them on the Armed forces page and choose within five months.`)
    },
  },
  {
    kind: 'tender_pick', category: 'military', prompt: 'tender_pick (target = country): accept its offer in our arms tender',
    parse: (t, h) => { if (!/^(?:accept|choose|pick|award|select|buy)\b.*\b(?:tender|offer|bid|contract)\b/i.test(t) || !orderOf(h.world).tenders.some((x) => x.buyerId === h.me.id && !x.winnerId && !x.why)) return null; const id = other(t, h); return id ? { target: id } : null },
    label: (p, w) => `Accept the arms offer of ${nameOf(w, p.target)}`,
    apply: (d, id, p, turn) => {
      const t = orderOf(d).tenders.find((x) => x.buyerId === id && !x.winnerId && !x.why) ?? refuse('We have no open tender.')
      const b = rankBids(d, t).find((x) => x.id === p.target) ?? refuse(`${nameOf(d, p.target)} has made no offer.`)
      pay(d, id, t.usd)
      return say(awardTender(d, t, b.id, turn, b.why))
    },
  },
  {
    kind: 'tender_bid', category: 'military', prompt: 'tender_bid|standard, discount or technology (target = the buying country): offer our weapons in its tender',
    parse: (t, h) => { if (!/^(?:bid|make (?:a |an )?(?:bid|offer)|offer|compete)\b/i.test(t) || !/\b(?:tender|bid|contract)\b/i.test(t)) return null; const id = other(t, h); return id ? { target: id, detail: /\bdiscount|cheap/i.test(t) ? 'discount' : /\btechnolog|production|know-?how/i.test(t) ? 'technology' : 'standard' } : null },
    label: (p, w) => `Bid for the arms contract of ${nameOf(w, p.target)}, ${TERMS[(p.detail || 'standard') as keyof typeof TERMS]}`,
    apply: (d, id, p) => {
      const b = need(d, p.target, id, 'Whose tender?')
      const t = orderOf(d).tenders.find((x) => x.buyerId === b && !x.winnerId && !x.why) ?? refuse(`${nameOf(d, b)} has no open tender.`)
      if (t.bids[id]) refuse('We have already made an offer.')
      if (!canBid(d, t)) refuse(`Our industry cannot offer ${ITEM[t.item].name}, or trade between us is blocked.`)
      t.bids[id] = (p.detail in TERMS ? p.detail : 'standard') as keyof typeof TERMS
      const l = rankBids(d, t)
      const place = l.findIndex((x) => x.id === id)
      return say(`Our offer is in: ${t.quantity} ${ITEM[t.item].name} ${TERMS[t.bids[id]]}. ${place === 0 ? 'Our people there think we are ahead.' : `Our people there think ${nameOf(d, l[0].id)} is ahead (${l[0].why[0] ?? 'a strong offer'}).`} The decision comes on ${formatGameDate(t.dueTurn)}.`)
    },
  },
  {
    kind: 'arms_control', category: 'diplomacy', importance: 'critical', prompt: 'arms_control (target = nuclear power): propose limits on nuclear arsenals',
    parse: (t, h) => { if (!/\b(?:arms (?:control|limit\w*|reduction)|nuclear (?:arms )?(?:limits?|treaty|talks|disarmament|reductions?)|limit (?:our |both |the )?nuclear)\b/i.test(t) || /\bconference|summit\b/i.test(t)) return null; const id = other(t, h); return id ? { target: id } : null },
    label: (p, w) => `Propose a nuclear arms agreement to ${nameOf(w, p.target)}`,
    apply: (d, id, p, turn) => {
      const b = need(d, p.target, id, 'With which country?')
      const [mine, theirs] = [forcesOf(d.entities[id]).warheads, forcesOf(d.entities[b]).warheads]
      if (!mine || !theirs) refuse(`Such an agreement needs two nuclear powers; ${mine ? nameOf(d, b) : 'our country'} is not one.`)
      const s = standoff(d, id, b)
      if (s.limit) refuse(`We already have an agreement: no more than ${s.limit.toLocaleString('en-US')} warheads each.`)
      const score = opinionOf(d, b, id) / 100 + rapport(d, id, b) / 200 + (mine > theirs ? 0.3 : -0.25) + (heatBetween(d, id, b) > 70 ? -0.25 : 0.1) + (s.stability < 45 ? 0.15 : 0)
      if (score < 0) return say(`${nameOf(d, b)} turns the proposal down: ${mine <= theirs ? 'it sees no reason to give up its lead' : 'it does not trust us enough'}. Better relations would help.`)
      const c = limitArms(d, id, b, turn)
      changeConduct(d, id, { prestige: 6 })
      const x = rivalryOf(d, id, b)
      if (x) { x.heat = round(unit(x.heat - 12), 1); x.raceSince = null }
      return say(`${nameOf(d, b)} agrees: for ten years neither side keeps more than ${c.toLocaleString('en-US')} warheads, and each may inspect the other. The world breathes easier.`)
    },
  },
  {
    kind: 'nuclear_alert', category: 'military', importance: 'major', prompt: 'nuclear_alert|raise or lower: the alert level of our nuclear forces',
    parse: (t) => (/\bnuclear\b.*\balert\b|\balert\b.*\bnuclear\b|\bdefcon\b/i.test(t) ? { detail: /\b(?:lower|reduce|stand down|end|normal|cancel|off)\b/i.test(t) ? 'lower' : 'raise' } : null),
    label: (p) => `${p.detail === 'lower' ? 'Lower' : 'Raise'} the nuclear alert level`,
    headline: (p, _w, A) => `${A} ${p.detail === 'lower' ? 'Lowers' : 'Raises'} the Alert Level of Its Nuclear Forces`,
    mood: (p) => (p.detail === 'lower' ? 1 : -2),
    apply: (d, id, p, turn) => {
      const e = d.entities[id]
      if (!forcesOf(e).warheads) refuse('We have no nuclear forces.')
      const now = e.military.alert ?? 0
      const up = p.detail !== 'lower'
      if (up ? now >= 2 : now <= 0) refuse(up ? 'Our nuclear forces are already on the highest alert short of war.' : 'Our nuclear forces are on normal alert.')
      e.military.alert = now + (up ? 1 : -1)
      for (const x of Object.values(d.entities)) if (x.id !== id && living(d, x.id) && forcesOf(x).warheads && heatBetween(d, id, x.id) > 20) { adjustOpinion(d, x.id, id, up ? -6 : 3); if (up) remember(d, x.id, id, 'threat', -8, 'Put its nuclear forces on alert', turn) }
      changeConduct(d, id, { aggression: up ? 5 : -2 })
      return `Our nuclear forces are now on ${['normal', 'raised', 'high'][e.military.alert]} alert. ${up ? 'Rivals will think twice, but a mistake has become more dangerous.' : 'The danger of a mistake falls.'}`
    },
  },
  // ------------------------------------------------- blocs and influence
  {
    kind: 'influence', category: 'diplomacy', prompt: 'influence|investment, military, politics, media or pressure (target = country): a campaign for influence there',
    parse: (t, h) => { if (!/\binfluence\b/i.test(t) || /\bsphere of influence\b/i.test(t) || !/\b(?:expand|increase|extend|gain|grow|build|win|strengthen|raise|buy|spread|more)\b/i.test(t)) return null; const id = other(t, h); return id ? { target: id, detail: pick(WAY_WORD, t.replace(/\binfluence\b/i, '')) ?? 'investment' } : null },
    label: (p, w) => `Win influence in ${nameOf(w, p.target)} through ${WAY[p.detail as InfluenceWay]?.name ?? 'investment and loans'}`,
    apply: (d, id, p, turn) => {
      const T = need(d, p.target, id, 'In which country?')
      const way = (p.detail in WAY ? p.detail : 'investment') as InfluenceWay
      const n = d.sim!.nations[id]
      const key = `turn_inf_${T}`
      if (n.bonuses[key] != null && turn - n.bonuses[key] < 10) refuse(`Our last campaign in ${nameOf(d, T)} has only just begun. Give it a month.`)
      const cost = influenceCost(d, T, way)
      pay(d, id, cost)
      const won = campaign(d, id, T, way, turn)
      n.bonuses[key] = turn
      const l = Object.entries(orderOf(d).influence[T]).sort((a, b) => b[1] - a[1])
      const top = l[0][0] === id
      return say(`Our country ${WAY[way].does}, for ${usdText(cost)}. Influence +${won.toFixed(1)}, now ${Math.round(orderOf(d).influence[T][id])} of 100. ${top ? `Nobody has more influence in ${nameOf(d, T)}.` : `${nameOf(d, l[0][0])} still has more (${Math.round(l[0][1])}).`}`)
    },
  },
  {
    kind: 'neutrality', category: 'diplomacy', importance: 'critical', prompt: 'neutrality|declare or end',
    parse: (t, h) => { if (!/\bneutral(?:ity)?\b/i.test(t) || /\bcarbon|climate|net\b/i.test(t) || other(t, h)) return null; return { detail: /\b(?:end|abandon|give up|abolish|leave|renounce|drop|no longer|stop)\b/i.test(t) ? 'end' : 'declare' } },
    label: (p) => (p.detail === 'end' ? 'Give up our neutrality' : 'Declare neutrality'),
    headline: (p, _w, A) => (p.detail === 'end' ? `${A} Gives Up Its Neutrality` : `${A} Declares Neutrality`),
    apply: (d, id, p, turn) => {
      const e = d.entities[id]
      const on = p.detail !== 'end'
      if (isNeutral(e) === on) refuse(on ? 'Our country already is neutral.' : 'Our country is not neutral.')
      if (on && e.allianceIds.some((t) => d.treaties[t]?.active)) refuse('We are bound by a defence alliance. Leave it first; a country cannot be both allied and neutral.')
      if (on && Object.values(d.wars).some((w) => w.active && (w.attackerIds.includes(id) || w.defenderIds.includes(id)))) refuse('A country at war cannot declare itself neutral.')
      e.stance = on ? 'neutral' : 'engaged'
      const pw = powerOf(d, id)
      if (on && pw) { pw.bloc = null; pw.blocSince = turn }
      changeConduct(d, id, on ? { aggression: -8, prestige: 3 } : { prestige: -2 })
      for (const x of orderOf(d).poles) if (x.id !== id) adjustOpinion(d, x.id, id, on ? (pw && (pw.ties[x.id] ?? 0) > 50 ? -5 : 3) : 0)
      return on ? 'We will join no alliance and take no side between the great powers. Rivals have less reason to fear us, and partners less reason to count on us.' : 'From now on we choose our friends. We can join alliances again, and may be asked to take sides.'
    },
  },
  {
    kind: 'align', category: 'diplomacy', importance: 'major', prompt: 'align (target = great power): declare for its bloc',
    parse: (t, h) => {
      if (!/^(?:align|side|join|move|lean|declare)\b/i.test(t) || !/\b(?:align|bloc|camp|side with|orbit)\b/i.test(t)) return null
      const id = /\bwestern\b/i.test(t) ? 'USA' : /\bchinese\b/i.test(t) ? 'CHN' : /\brussian\b/i.test(t) ? 'RUS' : other(t, h)
      return id && id !== h.me.id && orderOf(h.world).poles.some((p) => p.id === id) ? { target: id } : null
    },
    label: (p, w) => `Align with ${nameOf(w, p.target)} (${blocName(w, p.target)})`,
    headline: (p, w, A) => `${A} Declares for the ${cap(blocName(w, p.target))}`,
    apply: (d, id, p, turn) => {
      const T = need(d, p.target, id, 'With which great power?')
      const pw = powerOf(d, id)!
      if (orderOf(d).poles.some((x) => x.id === id)) refuse('We are a great power ourselves; others align with us.')
      if (isNeutral(d.entities[id])) refuse('We are neutral. Give up neutrality first.')
      if (d.sim!.nations[id].bonuses.turn_align != null && turn - d.sim!.nations[id].bonuses.turn_align < 240) refuse('We changed our course less than two years ago. Nobody would take us seriously.')
      d.sim!.nations[id].bonuses.turn_align = turn
      pw.roots[T] = round((pw.roots[T] ?? 0) + 15, 1)
      pw.ties[T] = round(unit((pw.ties[T] ?? 25) + 10), 1)
      adjustOpinion(d, id, T, 8)
      const upset: string[] = []
      for (const x of orderOf(d).poles) if (x.id !== T && x.id !== id && heatBetween(d, T, x.id) > 20) { pw.roots[x.id] = round((pw.roots[x.id] ?? 0) * 0.5, 1); adjustOpinion(d, x.id, id, -8); upset.push(nameOf(d, x.id)) }
      return say(`${nameOf(d, T)} welcomes us with open arms: our ties are now ${Math.round(pw.ties[T])} of 100${pw.ties[T] < 52 ? '; at about 52 we count as part of its bloc' : ''}. ${upset.length ? `${listed(upset)} will remember it.` : ''}`)
    },
  },
  // -------------------------------------------------- secrets, ultimatums
  {
    kind: 'secret_pact', category: 'diplomacy', prompt: 'secret_pact|defence, intelligence or arms (target = country): negotiate it in secret; "end" to give it up',
    parse: (t, h) => { if (!/\bsecret(?:ly)?\b/i.test(t) || !/\b(?:pact|agreement|deal|treaty|alliance|talks|negotiat\w*)\b/i.test(t) || /\b(?:expose|reveal|publish|leak|uncover|find|look|discover)\b/i.test(t)) return null; const id = other(t, h); return id ? { target: id, detail: /\b(?:end|cancel|give up)\b/i.test(t) ? 'end' : /\bintelligence|spies|information\b/i.test(t) ? 'intelligence' : /\barms|weapons?\b/i.test(t) ? 'arms' : 'defence' } : null },
    label: (p, w) => (p.detail === 'end' ? `End the secret agreement with ${nameOf(w, p.target)}` : `Negotiate a ${PACT[p.detail as SecretPact['kind']]?.name ?? 'secret agreement'} with ${nameOf(w, p.target)}`),
    apply: (d, id, p, turn) => {
      const T = need(d, p.target, id, 'With which country?')
      const o = orderOf(d)
      if (p.detail === 'end') { const x = pactBetween(d, id, T) ?? refuse('We have no secret agreement with them.'); o.secrets = o.secrets.filter((s) => s !== x); return say(`The secret agreement with ${nameOf(d, T)} is over. Nobody outside will ever know, we hope.`) }
      const kind = (p.detail in PACT ? p.detail : 'defence') as SecretPact['kind']
      if (pactBetween(d, id, T, kind)) refuse('We already have such an agreement.')
      const s = secretStance(d, T, id, kind)
      if (!s.ok) return say(`Our envoys met those of ${nameOf(d, T)} behind closed doors, without result: ${s.why}.`)
      signSecret(d, id, T, kind, turn)
      return say(`Signed behind closed doors: ${nameOf(d, T)} agrees because ${s.why}. ${PACT[kind].does} If it ever comes to light, both of us will pay for it.`)
    },
  },
  {
    kind: 'expose', category: 'diplomacy', importance: 'major', prompt: 'expose (target = one of the two countries): publish a secret pact our agents found',
    parse: (t, h) => (/\b(?:expose|reveal|publish|leak|make public)\b/i.test(t) && /\b(?:pact|agreement|deal|treaty|alliance)\b/i.test(t) ? { target: between(t, h)?.[0] ?? other(t, h) } : null),
    label: (p, w) => `Expose the secret pact of ${nameOf(w, p.target)}`,
    apply: (d, id, p, turn) => {
      const x = knownPacts(d, id).find((s) => s.exposedTurn == null && s.aId !== id && s.bId !== id && (!p.target || s.aId === p.target || s.bId === p.target)) ?? refuse('We know of no secret pact we could publish.')
      expose(d, x, turn, id)
      for (const c of [x.aId, x.bId]) adjustOpinion(d, c, id, -10)
      return say(`We publish the documents. ${nameOf(d, x.aId)} and ${nameOf(d, x.bId)} are embarrassed before the world, furious with us, and their rivals are alarmed.`)
    },
  },
  {
    kind: 'ultimatum', category: 'diplomacy', importance: 'critical', prompt: 'ultimatum|lift_sanctions, end_nuclear, cut_ties <country id>, disarm or pay (target = country, quantity = dollars for pay)',
    parse: (t, h) => {
      const m = t.match(/^(?:give|send|issue|deliver)\s+(?:an?\s+)?ultimatum\s+to\s+(.+?)(?:\s+to\s+|\s*[:,]\s*|\s+that\s+)(.+)$/i) ?? t.match(/^(?:give|send)\s+(.+?)\s+an\s+ultimatum(?:\s+to\s+|\s*[:,]\s*)(.+)$/i) ?? t.match(/^demand\s+(?:that\s+)?(.+?)\s+((?:lifts?|ends?|cuts?|breaks?|stops?|disarms?|pays?|gives? up|withdraws?)\b.+)$/i)
      if (!m) return null
      const id = other(m[1], h)
      const d = pick(DEMAND_WORD, m[2])
      if (!id || !d) return null
      const about = d === 'cut_ties' ? h.country(m[2].replace(/^.*\b(?:with|to|from)\s+/i, '')) : null
      return { target: id, detail: about ? `${d} ${about}` : d, quantity: moneyIn(m[2]) }
    },
    label: (p, w) => { const [k, a] = p.detail.split(' '); return `Ultimatum to ${nameOf(w, p.target)}: ${demandText(w, { demand: k as Demand, aboutId: a ?? null, usd: p.quantity, fromId: w.playerEntityId })}` },
    apply: (d, id, p, turn) => {
      const T = need(d, p.target, id, 'To which country?')
      const [k, a] = p.detail.split(' ')
      const dem = k as Demand
      const usd = dem === 'pay' ? (p.quantity ?? Math.round((d.entities[T].economy.gdpUsd * 0.005) / 1e8) * 1e8) : null
      const no = demandProblem(d, id, T, dem, a ?? null)
      if (no) refuse(no)
      const u = issueUltimatum(d, id, T, dem, a ?? null, usd, turn)
      return say(`${nameOf(d, T)} has until ${formatGameDate(u.dueTurn)} to ${demandText(d, u)}. If it refuses and we do nothing, our word will count for less: be ready to impose sanctions or worse.`)
    },
  },
  {
    kind: 'ultimatum_answer', category: 'diplomacy', importance: 'critical', prompt: 'ultimatum_answer|accept or reject (target = country that gave it)',
    parse: (t, h) => { const m = t.match(/\b(accept|reject|refuse|agree to|give in to|ignore|yield to)\b.*\b(?:ultimatum|demands?)\b/i); if (!m) return null; const mine = openUltimatums(h.world).filter((u) => u.toId === h.me.id); const id = other(t, h) ?? mine[0]?.fromId; return id && mine.some((u) => u.fromId === id) ? { target: id, detail: /accept|agree|give in|yield/i.test(m[1]) ? 'accept' : 'reject' } : null },
    label: (p, w) => `${p.detail === 'accept' ? 'Accept' : 'Reject'} the ultimatum of ${nameOf(w, p.target)}`,
    headline: (p, w, A) => (p.detail === 'accept' ? `${A} Gives In to ${nameOf(w, p.target)}` : `${A} Rejects the Ultimatum of ${nameOf(w, p.target)}`),
    apply: (d, id, p, turn) => {
      const u = openUltimatums(d).find((x) => x.toId === id && x.fromId === p.target) ?? refuse('No ultimatum is waiting for an answer.')
      if (p.detail === 'accept') return say(`${yieldTo(d, u, turn)}. The danger is over for now, but people at home feel humiliated.`)
      const x = rivalryOf(d, id, u.fromId)
      if (x) x.heat = round(unit(x.heat + 10), 1)
      return say(`${refuseUltimatum(d, u, turn)}. People at home stand behind the government.`)
    },
  },
  // -------------------------------------------------- straits and supply
  {
    kind: 'strait', category: 'economy', importance: 'critical', prompt: 'strait|close, open or escort + one of suez, hormuz, malacca, panama, bab, bosporus, gibraltar, taiwan, danish',
    parse: (t) => { const s = straitIn(t); if (!s) return null; const v = /\b(?:escort|protect|secure|patrol|send (?:ships|warships|the navy|our navy))\b/i.test(t) ? 'escort' : /\b(?:re-?open|unblock|open|end the (?:closure|blockade))\b/i.test(t) ? 'open' : /\b(?:close|block(?:ade)?|shut|seal|mine)\b/i.test(t) ? 'close' : null; return v ? { detail: `${v} ${s.id}` } : null },
    label: (p) => { const [v, s] = p.detail.split(' '); return `${v === 'close' ? 'Close' : v === 'open' ? 'Reopen' : 'Escort ships through'} ${STRAIT[s]?.name ?? 'the strait'}` },
    apply: (d, id, p, turn) => {
      const [v, sid] = p.detail.split(' ')
      const s = STRAIT[sid] ?? refuse('Which strait or canal?')
      const o = orderOf(d)
      const mine = keepersOf(s.id).includes(id)
      const e = d.entities[id]
      if (v === 'close') {
        if (!mine && e.military.equipment.ships < 60) refuse(`${cap(s.name)} is controlled by ${listed(keepersOf(s.id).map((k) => nameOf(d, k)))}. Without a large navy we cannot close it.`)
        if (o.straits[s.id]?.byId === id) refuse('We have already closed it.')
        if (mine) return say(`${cap(s.name)} is closed. ${closeStrait(d, s, id, turn)} are hit hardest and demand that we reopen it. The closure lasts six months unless we end it.`)
        blockStrait(d, s.id, clamp(30 + e.military.equipment.ships / 12, 35, 75), `blockaded by the navy of ${nameOf(d, id)}`, id, turn + 60)
        for (const k of keepersOf(s.id)) { adjustOpinion(d, k, id, -20); remember(d, k, id, 'threat', -18, `Blockaded ${s.name}`, turn) }
        changeConduct(d, id, { aggression: 18, prestige: -6 })
        return say(`Our fleet blocks ${s.name}. About ${blockedNow(d, s.id)}% of the traffic is held up. The countries on its shores call it an act of aggression.`)
      }
      const x = o.straits[s.id]
      if (!x || !blockedNow(d, s.id)) refuse(`Ships pass through ${s.name} freely.`)
      if (v === 'open') {
        if (x.byId !== id && !mine) refuse(`We did not close ${s.name}. We could send warships to escort merchant ships, or go to the United Nations.`)
        if (x.byId && x.byId !== id) refuse(`${nameOf(d, x.byId)} keeps it closed.`)
        openStrait(d, s.id)
        if (x.byId === id) changeConduct(d, id, { aggression: -4 })
        return `${cap(s.name)} is open again. Trade recovers.`
      }
      if (x.byId === id) refuse('We are the ones blocking it.')
      if (x.escorts.includes(id)) refuse('Our warships are already there.')
      if (e.military.equipment.ships < 10) refuse('Our navy is too small for that.')
      const before = blockedNow(d, s.id)
      pay(d, id, 3e8)
      e.economy.treasuryUsd -= 3e8
      x.escorts.push(id)
      changeConduct(d, id, { prestige: 3 })
      if (x.byId) adjustOpinion(d, x.byId, id, -8)
      // The fleet nearest to the strait sails for it.
      const sea = SEAS.find((z) => z.straitId === s.id)
      const f = sea ? fleetsOf(d, id).filter((z) => !z.route.length && z.mission !== 'blockade').map((z) => ({ z, r: routeBetween(z.seaId, sea.id) })).filter((z) => z.r).sort((m, k) => m.r!.km - k.r!.km)[0] : null
      const days = f && sea && f.z.seaId !== sea.id ? sail(d, f.z, sea.id, 'escort', null, turn) : null
      if (f && sea && f.z.seaId === sea.id) f.z.mission = 'escort'
      return `Our warships accompany merchant ships through ${s.name}. Traffic held up falls from ${before}% to ${blockedNow(d, s.id)}%.${f ? ` The ${f.z.name} ${days ? `sails there and arrives in about ${days} days` : 'takes up the escort'}.` : ''} The mission costs $300 million.`
    },
  },
  {
    kind: 'secure_supply', category: 'economy', importance: 'medium', prompt: 'secure_supply|chips, food, energy, medicines, materials or machines: new production at home and larger stores',
    parse: (t) => { if (!/\bsuppl(?:y|ies)(?: chains?)?\b|\bdependen(?:ce|t)\b/i.test(t) || !/\b(?:secure|protect|diversify|reduce|strengthen|cut|less|lower)\b/i.test(t)) return null; const c = Object.entries(CHAINS).find(([, x]) => x.re.test(t)); return c ? { detail: c[0] } : null },
    label: (p) => `Secure our supply of ${(CHAINS[p.detail]?.name ?? 'goods').toLowerCase()}`,
    headline: (p, _w, A) => `${A} Moves to Secure Its Supply of ${CHAINS[p.detail]?.name ?? 'Goods'}`,
    apply: (d, id, p, turn) => {
      const c = CHAINS[p.detail] ?? refuse('Supply of what: chips, food, energy, medicines, materials or machines?')
      const last = d.sim!.nations[id].bonuses[`turn_secure_${p.detail}`]
      if (last != null && turn - last < 120) refuse('The last programme of this kind is less than a year old. New factories take time.')
      pay(d, id, d.entities[id].economy.gdpUsd * 0.003)
      const r = secureSupply(d, id, p.detail, turn)
      return `${usdText(r.usd)} goes into new production of ${c.name.toLowerCase()} at home and larger stores. We will need fewer imports and can hold out longer if they stop.`
    },
  },
  {
    kind: 'talent', category: 'economy', prompt: 'talent|start or stop: a programme to attract and keep skilled people',
    parse: (t) => (/\bbrain drain\b|\b(?:attract|recruit|keep|retain|bring (?:back|home))\b.*\b(?:talent\w*|skilled|scientists|engineers|experts|doctors)\b|\btalent programme?\b/i.test(t) ? { detail: /\b(?:end|stop|cancel)\b.*\bprogramme?\b/i.test(t) ? 'stop' : 'start' } : null),
    label: (p) => (p.detail === 'stop' ? 'End the talent programme' : 'A programme to attract and keep skilled people'),
    headline: (p, _w, A) => (p.detail === 'stop' ? null : `${A} Goes Looking for the World's Best Minds`),
    apply: (d, id, p) => {
      const t = powerOf(d, id)!.talent
      const on = p.detail !== 'stop'
      if (t.programme === on) refuse(on ? 'The programme is already running.' : 'No such programme is running.')
      t.programme = on
      return on ? `Fast visas, grants and tax breaks for researchers, engineers and doctors cost 0.08% of GDP a year. Skilled people: ${t.net >= 0 ? '+' : ''}${t.net} per 1,000 inhabitants a year now, about 0.35 more with the programme.` : 'The programme ends.'
    },
  },
  // ------------------------------------------------------ united nations
  {
    kind: 'un_propose', category: 'diplomacy', importance: 'major', prompt: 'un_propose|condemn, ceasefire, sanctions, peacekeepers, humanitarian, nonproliferation, health, talks, climate, development or passage + country ids: bring a draft before the UN',
    parse: (t, h) => {
      if (!/\b(?:un|united nations|security council|general assembly)\b/i.test(t) || !/\b(?:resolution|propose|draft|bring|call for|ask|table|submit)\b/i.test(t) || /\b(?:vote|lobby|persuade|seat)\b/i.test(t)) return null
      const k = pick(UN_WORD, t)
      if (!k) return null
      const b = between(t, h)
      const id = other(t.replace(/\b(?:the\s+)?(?:un|united nations|security council|general assembly)\b/gi, ' '), h)
      const s = straitIn(t)
      return { quantity: /\bgeneral assembly\b/i.test(t) ? 0 : /\bsecurity council\b/i.test(t) ? 1 : null, detail: [k, ...(b ?? (id ? [id] : [])), ...(k === 'passage' && s ? [s.id] : [])].join(' ') }
    },
    label: (p, w) => { const [k, ...ids] = p.detail.split(' '); return `UN draft resolution: ${k}${ids.length ? ` (${listed(ids.map((i) => STRAIT[i]?.name ?? nameOf(w, i)))})` : ''}` },
    apply: (d, id, p, turn) => {
      const [k, ...rest] = p.detail.split(' ')
      const kind = k as UnKind
      if (!d.sim!.orgs.UN?.active || !d.sim!.orgs.UN.memberIds.includes(id)) refuse('Our country is not a member of the United Nations.')
      if (openDrafts(d).some((x) => x.proposerId === id)) refuse('Our last draft has not been voted on yet.')
      let ids = rest.filter((x) => d.entities[x])
      const wars = Object.values(d.wars).filter((w) => w.active && !w.isCivilWar)
      let why = `A proposal by ${nameOf(d, id)}`
      if (kind === 'ceasefire' || kind === 'peacekeepers') {
        const w = wars.find((x) => ids.length ? ids.every((i) => x.attackerIds.includes(i) || x.defenderIds.includes(i)) : true) ?? refuse('There is no such war.')
        ids = [w.attackerIds[0], w.defenderIds[0]]
        why = `The war between ${nameOf(d, ids[0])} and ${nameOf(d, ids[1])}`
      } else if (kind === 'passage') {
        const s = rest.find((x) => STRAIT[x]) ?? Object.keys(orderOf(d).straits).find((x) => blockedNow(d, x))
        if (!s || !blockedNow(d, s)) refuse('Shipping is free; there is nothing to demand.')
        ids = [orderOf(d).straits[s!].byId ?? '', s!]
        why = `Ships held up in ${STRAIT[s!].name}`
      } else if (kind === 'talks') {
        if (ids.length < 2) refuse('Which two countries should negotiate?')
        ids = ids.slice(0, 2)
        why = `The tension between ${nameOf(d, ids[0])} and ${nameOf(d, ids[1])}`
      } else if (kind === 'development') ids = ids.filter((i) => i !== id).slice(0, 1)
      else if (kind === 'health' || kind === 'climate') ids = []
      else if (!ids.length || (ids[0] === id && kind !== 'humanitarian')) refuse('Which country should the resolution be about?')
      if (kind === 'nonproliferation' && !d.sim!.nations[ids[0]]?.bonuses.nukeCost) refuse(`${nameOf(d, ids[0])} has no nuclear weapons programme we know of.`)
      const x = propose(d, kind, ids, id, why, turn, p.quantity === 1 ? true : p.quantity === 0 ? false : undefined)
      const c = countUp(d, x)
      return say(`Our draft is before the ${x.council ? 'Security Council' : 'General Assembly'}: "${x.title}". The vote is on ${formatGameDate(x.voteTurn)}. As things stand ${c.yes.length} would vote yes and ${c.no.length} no (${c.needed} needed)${c.veto.length ? `, and ${listed(c.veto.map((v) => nameOf(d, v)))} would use the veto` : ''}. We have two months to win others over.`)
    },
  },
  {
    kind: 'un_vote', category: 'diplomacy', prompt: 'un_vote|yes, no or abstain + draft id: how our country votes at the UN',
    parse: (t, h) => { const m = t.match(/\b(?:vote)\s+(yes|no|for|against|in favou?r)\b/i) ?? t.match(/\b(abstain)\b/i) ?? t.match(/\b(veto)\b/i); if (!m || /^(?:lobby|persuade|convince|ask|get|win)\b/i.test(t) || (!/\bUNR\w|\b(?:un|united nations|resolution|draft|security council)\b/i.test(t) && !/^veto\b/i.test(t))) return null; const id = draftIn(h.world, t, h); if (!id) return null; const v = /no|against|veto/i.test(m[1]) ? 'no' : /abstain/i.test(m[1]) ? 'abstain' : 'yes'; return { detail: `${v} ${id}` } },
    label: (p, w) => { const [v, id] = p.detail.split(' '); return `Vote ${v} at the UN: ${openDrafts(w).find((x) => x.id === id)?.title ?? 'the draft'}` },
    apply: (d, id, p) => {
      const [v, did] = p.detail.split(' ')
      const x = draft(d, did)
      if (!votersOf(d, x).includes(id)) refuse('Our country has no seat in the Security Council, so it has no vote on this one.')
      x.pledges[id] = v as UnVote
      const c = countUp(d, x)
      return say(`Our country will ${v === 'abstain' ? 'abstain' : `vote ${v}`} on "${x.title}".${c.veto.includes(id) ? ' As a permanent member, our no is a veto.' : ''} As things stand it ${c.passes ? 'passes' : 'fails'} with ${c.yes.length} yes, ${c.no.length} no and ${c.abstain.length} abstaining.`)
    },
  },
  {
    kind: 'un_lobby', category: 'diplomacy', prompt: 'un_lobby|yes, no or abstain + draft id (target = country): ask it for its vote',
    parse: (t, h) => { if (!/^(?:lobby|persuade|convince|ask|get|win)\b/i.test(t) || !/\bvotes?\b|\babstain\b/i.test(t) || !/\bUNR\w|\b(?:un|united nations|resolution|draft|vote (?:yes|no|for|against))\b/i.test(t)) return null; const id = other(t.replace(/\b(?:the\s+)?(?:un|united nations)\b/gi, ' ').split(/\bto (?:vote|abstain)\b/i)[0].replace(/^\w+\s+/, '').trim(), h); const x = draftIn(h.world, t, h); return id && x ? { target: id, detail: `${/\babstain\b/i.test(t) ? 'abstain' : /\b(?:no|against)\b/i.test(t) ? 'no' : 'yes'} ${x}` } : null },
    label: (p, w) => `Ask ${nameOf(w, p.target)} to ${p.detail.startsWith('abstain') ? 'abstain' : `vote ${p.detail.split(' ')[0]}`} at the UN`,
    apply: (d, id, p, turn) => {
      const T = need(d, p.target, id, 'Which country?')
      const [v, did] = p.detail.split(' ')
      const x = draft(d, did)
      if (!votersOf(d, x).includes(T)) refuse(`${nameOf(d, T)} has no vote on this draft.`)
      const r = lobby(d, x, id, T, v as UnVote, turn)
      const c = countUp(d, x)
      return say(`${r.text} The count now: ${c.yes.length} yes, ${c.no.length} no, ${c.abstain.length} abstaining (${c.needed} needed)${c.veto.length ? `; ${listed(c.veto.map((y) => nameOf(d, y)))} would veto` : ''}.`)
    },
  },
  {
    kind: 'un_council', category: 'diplomacy', prompt: 'un_council: campaign for an elected seat on the UN Security Council',
    parse: (t) => (/\bseat\b.*\bsecurity council\b|\bsecurity council\b.*\bseat\b/i.test(t) && /\b(?:campaign|run|apply|bid|candida\w*|want|win|get|seek)\b/i.test(t) ? {} : null),
    label: () => 'Campaign for a seat on the UN Security Council',
    apply: (d, id) => {
      const n = d.sim!.nations[id]
      if (councilOf(d).includes(id)) refuse('We already sit on the Security Council.')
      if (n.bonuses.unCampaign) refuse('Our campaign is already running.')
      const usd = 1.5e8
      pay(d, id, usd)
      d.entities[id].economy.treasuryUsd -= usd
      n.bonuses.unCampaign = 40
      return 'Our diplomats tour the capitals for votes ($150 million). Five members are elected each January, for two years.'
    },
  },
  // ---------------------------------------------------- nation and party
  {
    kind: 'ambition', category: 'government', importance: 'medium', prompt: 'ambition|regional_power, economy_rank, join_org <id>, trade_route <strait>, energy, prosperity, debt, culture, technology, military, stability, reunify <country> or drop: the ten-year national ambition',
    parse: (t, h) => {
      if (!/\b(?:national )?(?:ambition|long[- ]term goal|national goal)\b/i.test(t)) return null
      if (/^(?:drop|cancel|end|give up|abandon)\b/i.test(t)) return { detail: 'drop' }
      const k = pick(AMBITION_WORD, t.replace(/^.*?\b(?:ambition|goal)\b(?:\s+(?:to|is|be|of))?/i, ''))
      if (!k) return null
      const x = k === 'join_org' ? matchOrgName(t) : k === 'trade_route' ? straitIn(t)?.id : k === 'reunify' ? other(t, h) : ''
      return x == null ? null : { detail: x ? `${k} ${x}` : k }
    },
    label: (p) => (p.detail === 'drop' ? 'Give up our national ambition' : `National ambition: ${GOAL[p.detail.split(' ')[0] as AmbitionKind]?.label ?? p.detail}`),
    headline: (p, _w, A) => (p.detail === 'drop' ? null : `${A} Sets Itself a Ten-Year Goal`),
    apply: (d, id, p, turn) => {
      const pw = powerOf(d, id)!
      const [k, x] = p.detail.split(' ')
      if (k === 'drop') { if (!pw.ambition) refuse('We have no national ambition at the moment.'); const a = pw.ambition!; endAmbition(pw, a, 'dropped'); changeConduct(d, id, { prestige: -2 }); return `"${a.title}" is no longer our goal.` }
      if (pw.ambition) refuse(`Our ambition is "${pw.ambition.title}". Give it up first if you want another.`)
      if (!GOAL[k as AmbitionKind]) refuse('That is not a goal we can measure.')
      const target = k === 'join_org' ? (findOrg(d, x)?.id ?? refuse('Which organization?')) : x || null
      const a = makeAmbition(d, d.entities[id], k as AmbitionKind, target, turn) ?? refuse('That goal does not apply to our country.')
      const g = GOAL[a.kind]
      if (g.down ? a.now <= a.goal : a.now >= a.goal) refuse('We have already reached that.')
      pw.ambition = a
      return `Our goal for ${formatGameDate(a.dueTurn)}: ${a.title}. Today: ${g.fmt(a.now)}. Target: ${g.fmt(a.goal)}. Reaching it brings respect abroad and pride at home.`
    },
  },
  {
    kind: 'coalition', category: 'government', importance: 'major', prompt: 'coalition|C1, C2, C3 or M (minority government): choose the coalition after an election',
    parse: (t, h) => {
      const o = talksOpen(h.world)
      if (!o || !/\bcoalition\b|\bgovern with\b|\bminority government\b/i.test(t)) return null
      const code = t.match(/\bC[1-3]\b/)?.[0]
      if (code || /\bminority\b/i.test(t)) return { detail: code ?? 'M' }
      const low = t.toLowerCase()
      const hits = h.me.parties.filter((p) => p.id !== o.leadId && low.includes(p.name.replace(/\s*\(.*\)/, '').toLowerCase())).map((p) => p.id)
      const best = o.options.find((x) => x.partners.length && hits.length && hits.every((i) => x.partners.includes(i)))
      return best ? { detail: best.id } : null
    },
    label: (p) => (p.detail === 'M' ? 'Form a minority government' : 'Form the coalition'),
    apply: (d, id, p, turn) => { const o = talksOpen(d) ?? refuse('No coalition talks are under way.'); if (!o.options.some((x) => x.id === p.detail)) refuse('That combination has no majority.'); return chooseCoalition(d, id, p.detail, turn) },
  },
)
