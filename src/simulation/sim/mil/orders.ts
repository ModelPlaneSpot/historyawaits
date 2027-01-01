import type { Formation, LandBranch, WorldState } from '@/domain/schemas'

import { adjustOpinion } from '../../modules/diplomacy'
import { refuse, registerOrders, usdText, type OrderParams, type ParseHelp } from '../civicOrders'
import { clamp, round } from '../ids'
import { opinionOf } from '../negotiation'
import { borderRegions } from '../ops/geo'
import { powerOf } from '../order/base'
import { LAND, retrain } from './branches'
import { formationsOf, isLand, isStaff, menOf } from './field'
import { deploy, disband, frontRegions, mayEnter, milOf, namedIn, raise, raiseCost, RAISE_MEN, sendFormation } from './formations'
import { ARMS, armsWord, licenceFee, monthsFor, openProgrammes, pactBetween, partnerRefuses, programmeProblem, startProgramme, unitPrice, WAY_NAME, type Way } from './industry'
import { pushCost, supplyPush } from './logistics'
import { POSTURE, POSTURES, postureOf, setPosture, type Posture } from './posture'

/** The player's orders to the general staff and the ministry of defence. */
const nm = (s: WorldState, id: string | null | undefined): string => (id ? (s.entities[id]?.name ?? id) : '')
const other = (t: string, h: ParseHelp): string | null => { const id = h.country(t); return id && id !== h.me.id ? id : null }
const num = (t: string): number | null => { const m = t.match(/\b(\d[\d,]*)\b(?!(?:st|nd|rd|th)\b)/); return m ? Number(m[1].replace(/,/g, '')) : null }
const ITEM_WORD: [RegExp, string][] = [
  [/\baircraft carriers?\b|\bcarriers\b/i, 'carrier'], [/\b(?:infantry fighting vehicles?|ifvs?)\b/i, 'ifv'], [/\b(?:armou?red (?:personnel )?(?:carriers?|vehicles?)|apcs?)\b/i, 'apc'], [/\btanks?\b/i, 'tank'], [/\b(?:rocket launchers?|rocket artillery)\b/i, 'rockets'],
  [/\b(?:air[- ]defen[cs]e(?: systems?)?|missile defen[cs]e)\b/i, 'air_defence'], [/\b(?:artillery|howitzers?|guns)\b/i, 'artillery'], [/\b(?:ammunition|munitions|shells)\b/i, 'ammunition'], [/\bbombers?\b/i, 'bomber'], [/\b(?:transport|cargo) (?:aircraft|planes?)\b/i, 'transport'],
  [/\b(?:early[- ]warning|awacs|radar) ?(?:aircraft|planes?)?\b/i, 'awacs'], [/\b(?:reconnaissance|surveillance) (?:aircraft|planes?|drones?)\b/i, 'recon'], [/\bhelicopters?\b/i, 'helicopter'], [/\bfighters?\b/i, 'fighter'], [/\b(?:multirole|combat) ?(?:aircraft|jets?|planes?)?\b|\b(?:jets|warplanes)\b/i, 'multirole'],
  [/\bsubmarines?\b/i, 'submarine'], [/\bdestroyers?\b/i, 'destroyer'], [/\bfrigates?\b/i, 'frigate'], [/\bcorvettes?\b/i, 'corvette'], [/\bamphibious (?:assault )?ships?\b/i, 'amphibious'], [/\b(?:support|supply) (?:ships?|vessels?)\b/i, 'support'],
]
const BRANCH_WORD: [RegExp, LandBranch][] = [[/\bspecial[- ]forces\b|\bcommandos?\b/i, 'special'], [/\bmechani[sz]ed\b/i, 'mechanized'], [/\barmou?red\b|\btank\b/i, 'armoured'], [/\bartillery\b/i, 'artillery'], [/\bair[- ]defen[cs]e\b/i, 'air_defence'], [/\bengineers?(?:ing)?\b/i, 'engineers'], [/\binfantry\b/i, 'infantry']]
const pick = <T,>(l: [RegExp, T][], t: string): T | null => l.find(([re]) => re.test(t))?.[1] ?? null
const mine = (s: WorldState, id: string, f: string): Formation => formationsOf(s, id).find((x) => x.id === f) ?? refuse('We have no such formation.')
/** A formation named in the text, and the region. */
function formationIn(t: string, h: ParseHelp): Formation | null {
  return namedIn(h.world, h.me.id, t)
}
function regionIn(t: string, h: ParseHelp): string | null {
  const low = t.toLowerCase()
  let best: string | null = null
  let len = 3
  for (const r of Object.values(h.world.regions)) if (r.name.length > len && low.endsWith(r.name.toLowerCase()) && mayEnter(h.world, h.me.id, r.id)) { best = r.id; len = r.name.length }
  return best
}
/** Everyone under a headquarters, or the formation itself. */
const under = (l: Formation[], f: Formation): Formation[] => (isStaff(f) ? l.filter((x) => x.parentId === f.id).flatMap((x) => under(l, x)) : [f])
const arms = (p: OrderParams): { item: string; way: Way } => { const [item, way] = p.detail.split(';'); return { item, way: (way as Way) || 'domestic' } }

registerOrders(
  {
    kind: 'formation_move', category: 'military', prompt: 'formation_move|formation id;region id: send a division, corps or air wing somewhere',
    parse: (t, h) => {
      if (!/^(?:send|move|deploy|redeploy|transfer|march|bring)\b/i.test(t)) return null
      const f = formationIn(t, h)
      if (!f) return null
      if (/\b(?:home|back|to (?:its|the) (?:base|garrison))\s*$/i.test(t)) return { detail: `${f.id};${f.homeRegionId}` }
      const r = regionIn(t, h)
      return r ? { detail: `${f.id};${r}` } : null
    },
    label: (p, w) => { const [f, r] = p.detail.split(';'); return `Send the ${formationsOf(w, w.playerEntityId).find((x) => x.id === f)?.name ?? 'formation'} to ${w.regions[r]?.name ?? 'its post'}` },
    apply: (d, id, p, turn) => {
      const [fid, r] = p.detail.split(';')
      const f = mine(d, id, fid)
      if (!d.regions[r]) refuse('Say which region to send it to.')
      if (!mayEnter(d, id, r)) refuse(`Our troops may only be stationed on our own ground, with allies and at our bases abroad, not in ${d.regions[r].name}.`)
      const l = under(formationsOf(d, id), f)
      const host = d.regions[r].controllerId
      const front = frontRegions(d, id).find((x) => x.regionId === r)
      const sent = l.filter((x) => sendFormation(d, x, r, front ? 'front' : r === x.homeRegionId ? 'garrison' : host !== id ? 'abroad' : 'border', front?.foeId ?? null, turn))
      if (!sent.length) refuse(`The ${f.name} is already in ${d.regions[r].name}.`)
      const days = Math.max(...sent.map((x) => (x.move ? x.move.arrive - turn : 0))) * 3
      return `The ${f.name} sets out for ${d.regions[r].name} and should arrive in about ${days} days.`
    },
  },
  {
    kind: 'formations', category: 'military', prompt: 'formations|front, border or home (target = country for border): move the divisions there together',
    parse: (t, h) => {
      if (!/\b(?:divisions|brigades|formations)\b/i.test(t) || !/^(?:send|move|deploy|bring|return|call|mass|concentrate)\b/i.test(t) || formationIn(t, h)) return null
      if (/\b(?:home|back|barracks|garrisons?)\b/i.test(t)) return { detail: 'home' }
      if (/\bfront\b/i.test(t)) return { detail: 'front' }
      const c = other(t, h)
      return /\bborder\b/i.test(t) && c ? { detail: 'border', target: c } : null
    },
    label: (p, w) => (p.detail === 'home' ? 'Bring our divisions back to their garrisons' : p.detail === 'front' ? 'Send our divisions to the front' : `Move divisions to the border with ${nm(w, p.target)}`),
    headline: (p, w, A) => (p.detail === 'border' ? `${A} Moves Divisions to the Border With ${nm(w, p.target)}` : p.detail === 'front' ? `${A} Sends Its Divisions to the Front` : null),
    apply: (d, id, p, turn) => {
      const l = formationsOf(d, id).filter(isLand)
      if (!l.length) refuse('We have no divisions or brigades.')
      if (p.detail === 'home') {
        const n = formationsOf(d, id).filter((f) => !isStaff(f) && (f.task !== 'garrison' || f.regionId !== f.homeRegionId)).filter((f) => sendFormation(d, f, f.homeRegionId, 'garrison', null, turn)).length
        return n ? `${n} ${n === 1 ? 'formation goes' : 'formations go'} back to barracks.` : refuse('All formations are at their garrisons already.')
      }
      const where = p.detail === 'front' ? frontRegions(d, id) : p.target ? borderRegions(d, id, p.target).slice(0, 6).map((regionId) => ({ regionId, foeId: p.target! })) : []
      if (!where.length) refuse(p.detail === 'front' ? 'There is no front on our borders at the moment.' : `We have no land border with ${nm(d, p.target) || 'that country'}.`)
      const go = l.filter((f) => !f.move && !where.some((x) => x.regionId === f.regionId)).sort((a, b) => b.supply + b.experience - a.supply - a.experience).slice(0, Math.ceil(l.length * (p.detail === 'front' ? 0.7 : 0.35)))
      const n = deploy(d, go, where, p.detail === 'front' ? 'front' : 'border', turn)
      if (!n) refuse('The divisions are already there or on their way.')
      if (p.detail === 'border' && p.target) adjustOpinion(d, p.target, id, -6)
      const men = go.reduce((a, f) => a + menOf(d.entities[id], f), 0)
      return `${n} ${n === 1 ? 'formation' : 'formations'} with about ${men.toLocaleString('en-US')} soldiers set out. ${p.detail === 'front' ? 'Troops at the front make its regions harder to take and support our attacks.' : `${nm(d, p.target)} will notice.`}`
    },
  },
  {
    kind: 'army_exercise', category: 'military', prompt: 'army_exercise (target = neighbour, if near its border): large exercises of our own divisions',
    parse: (t, h) => (/^(?:hold|stage|conduct|organi[sz]e|start|order)\b.*\b(?:army|division|large[- ]scale|national) (?:exercises?|manoeuvres|maneuvers)\b/i.test(t) && !/\bwith\b/i.test(t.replace(/\bborder with\b/i, 'border')) ? { target: /\bborder\b/i.test(t) ? other(t, h) : null } : null),
    label: (p, w) => `Hold large army exercises${p.target ? ` near the border with ${nm(w, p.target)}` : ''}`,
    headline: (p, w, A) => `${A} Holds Large Army Exercises${p.target ? ` Near ${nm(w, p.target)}` : ''}`,
    apply: (d, id, p, turn) => {
      const l = formationsOf(d, id).filter((f) => !isStaff(f) && f.task === 'garrison' && !f.move).slice(0, 4)
      if (!l.length) refuse('No formation is free to train at the moment.')
      const e = d.entities[id]
      const usd = Math.round(Math.max(5e6, (e.economy.gdpUsd * e.economy.militarySpendingPctOfGdp) / 100 * 0.004))
      if (e.economy.treasuryUsd < usd) refuse(`Exercises cost ${usdText(usd)}, more than the treasury holds.`)
      const where = p.target ? borderRegions(d, id, p.target).slice(0, 2) : [l[0].homeRegionId]
      if (!where.length) refuse(`We have no land border with ${nm(d, p.target)}.`)
      e.economy.treasuryUsd -= usd
      l.forEach((f, i) => { if (!sendFormation(d, f, where[i % where.length], 'exercise', p.target, turn)) { f.task = 'exercise'; f.sinceTurn = turn } f.foeId = p.target; f.experience = round(clamp(f.experience + 6, 0, 100), 1) })
      if (e.military.forces) e.military.forces.training = round(clamp(e.military.forces.training + 1, 0, 100), 1)
      if (p.target) adjustOpinion(d, p.target, id, -4)
      return `${l.map((f) => `the ${f.name}`).join(', ').replace(/^t/, 'T')} train for about a month. It costs ${usdText(usd)} and makes them more experienced.${p.target ? ` ${nm(d, p.target)} sees it as a warning.` : ''}`
    },
  },
  {
    kind: 'raise_brigade', category: 'military', prompt: `raise_brigade|${Object.keys(LAND).join(', ')}: a new brigade from the reserve`,
    parse: (t) => { if (!/^(?:raise|form|create|set up|establish)\b.*\b(?:brigade|division)\b/i.test(t)) return null; const b = pick(BRANCH_WORD, t); return b ? { detail: b } : null },
    label: (p) => `Raise a new ${(LAND[p.detail as LandBranch]?.one ?? '').toLowerCase()} brigade`,
    headline: (p, _w, A) => `${A} Raises a New ${LAND[p.detail as LandBranch]?.one ?? ''} Brigade`,
    apply: (d, id, p, turn) => {
      const b = p.detail as LandBranch
      if (!LAND[b]) refuse('Say what kind: infantry, mechanized, armoured, artillery, air defence, engineer or special forces.')
      const e = d.entities[id]
      if (formationsOf(d, id).filter((f) => !isStaff(f)).length >= 40) refuse('The general staff cannot lead more than 40 formations. Disband one first.')
      if (e.military.personnelReserve < RAISE_MEN) refuse(`A brigade needs ${RAISE_MEN.toLocaleString('en-US')} people from the reserve; we have ${Math.round(e.military.personnelReserve).toLocaleString('en-US')}.`)
      if (e.economy.treasuryUsd < raiseCost(b)) refuse(`This costs ${usdText(raiseCost(b))}, more than the treasury holds.`)
      e.economy.treasuryUsd -= raiseCost(b)
      const f = raise(d, e, b, turn)
      if (b !== 'infantry') retrain(e, b, RAISE_MEN)
      return `The ${f.name} is formed near the capital with ${RAISE_MEN.toLocaleString('en-US')} soldiers from the reserve, under ${f.commander}. It cost ${usdText(raiseCost(b))} and is still inexperienced.`
    },
  },
  {
    kind: 'disband_formation', category: 'military', prompt: 'disband_formation|formation id: its soldiers go to the reserve',
    parse: (t, h) => { if (!/^(?:disband|dissolve)\b/i.test(t)) return null; const f = formationIn(t, h); return f && !isStaff(f) ? { detail: f.id } : null },
    label: (p, w) => `Disband the ${formationsOf(w, w.playerEntityId).find((x) => x.id === p.detail)?.name ?? 'formation'}`,
    apply: (d, id, p) => {
      const f = mine(d, id, p.detail)
      if (isStaff(f)) refuse('A headquarters has no troops of its own to disband.')
      const men = disband(d, d.entities[id], f)
      return men ? `The ${f.name} is disbanded; ${men.toLocaleString('en-US')} soldiers go to the reserve.` : `The ${f.name} is disbanded; its aircraft go to other units.`
    },
  },
  {
    kind: 'retrain', category: 'military', prompt: 'retrain|branch (quantity = soldiers): move infantry into mechanized, armoured, artillery, air_defence, engineers or special',
    parse: (t) => { if (!/^(?:re-?train|convert|transfer|train)\b.*\b(?:infantry|soldiers|troops)\b.*\b(?:as|to|into|for)\b/i.test(t)) return null; const b = pick(BRANCH_WORD, t.replace(/^.*?\b(?:as|to|into|for)\b/i, '')); const n = num(t); return b && b !== 'infantry' && n ? { detail: b, quantity: n } : null },
    label: (p) => `Retrain ${(p.quantity ?? 2000).toLocaleString('en-US')} soldiers for ${(LAND[p.detail as LandBranch]?.name ?? '').toLowerCase()}`,
    apply: (d, id, p) => {
      const b = p.detail as LandBranch
      const q = Math.round(p.quantity ?? 2000)
      if (!LAND[b] || b === 'infantry' || q < 100) refuse('Say how many soldiers (at least 100) and for which branch.')
      const e = d.entities[id]
      const unit = LAND[b].usd * 0.6
      if (e.economy.treasuryUsd < q * unit) refuse(`This costs ${usdText(q * unit)}, more than the treasury holds.`)
      const n = retrain(e, b, q)
      if (n < 1) refuse('There is no infantry left to retrain.')
      e.economy.treasuryUsd -= n * unit
      return `${n.toLocaleString('en-US')} infantry soldiers are retrained for ${LAND[b].name.toLowerCase()}, for ${usdText(n * unit)}.`
    },
  },
  {
    kind: 'posture', category: 'military', importance: 'major', prompt: 'posture|peaceful, normal, elevated, high or wartime: how ready the forces are kept',
    parse: (t, h) => {
      if (other(t, h) || !/\b(?:readiness level|posture|wartime mobili[sz]ation|(?:peaceful|normal|elevated) readiness)\b/i.test(t) || /\bdoctrine\b/i.test(t)) return null
      const p: Posture | null = /\bwartime\b/i.test(t) ? 'wartime' : /\bhigh\b/i.test(t) ? 'high' : /\belevated|raised\b/i.test(t) ? 'elevated' : /\bpeaceful|peacetime\b/i.test(t) ? 'peaceful' : /\bnormal\b/i.test(t) ? 'normal' : null
      return p ? { detail: p } : null
    },
    label: (p) => `Readiness level: ${POSTURE[p.detail as Posture]?.name ?? p.detail}`,
    headline: (p, _w, A) => (p.detail === 'wartime' ? `${A} Orders Wartime Mobilization` : p.detail === 'high' ? `${A} Puts Its Forces on High Alert` : p.detail === 'elevated' ? `${A} Raises the Readiness of Its Forces` : `${A} Returns Its Forces to ${p.detail === 'peaceful' ? 'a Peacetime Routine' : 'Normal Readiness'}`),
    mood: (p, s, id) => (p.detail === 'wartime' && !Object.values(s.wars).some((w) => w.active && [...w.attackerIds, ...w.defenderIds].includes(id)) ? -3 : 0),
    apply: (d, id, p, turn) => {
      const k = p.detail as Posture
      if (!POSTURES.includes(k)) refuse('Choose one: peaceful, normal, elevated, high or wartime.')
      if (postureOf(d, id) === k) refuse(`That already is our readiness level: ${POSTURE[k].name.toLowerCase()}.`)
      const near = setPosture(d, id, k, 'an order of the government', turn)
      return `The forces go to: ${POSTURE[k].name.toLowerCase()}. ${POSTURE[k].text}${near.length ? ` Watching us closely: ${near.slice(0, 4).map((x) => nm(d, x)).join(', ')}.` : ''}`
    },
  },
  {
    kind: 'arms_programme', category: 'military', importance: 'major', prompt: `arms_programme|item;way (quantity = number, target = partner): item one of ${Object.keys(ARMS).join(', ')}; way domestic, import, joint or licence`,
    parse: (t, h) => {
      if (!/\b(?:under licen[cs]e|licen[cs]ed production|jointly|joint (?:production|programme|program)|together with|arms (?:programme|program)|(?:production|procurement) (?:programme|program)|co-?produce)\b/i.test(t) || /\b(?:readiness|nuclear|space)\b/i.test(t)) return null
      const item = pick(ITEM_WORD, t)
      if (!item) return null
      const target = other(t, h)
      const way: Way = /\blicen[cs]ed?\b/i.test(t) ? 'licence' : /\b(?:joint(?:ly)?|together|co-?produce)\b/i.test(t) ? 'joint' : target ? 'import' : 'domestic'
      return way !== 'domestic' && !target ? null : { detail: `${item};${way}`, quantity: num(t) ?? ARMS[item].lot, target }
    },
    label: (p, w) => { const { item, way } = arms(p); const a = ARMS[item]; return a ? `Arms programme: ${p.quantity ?? a.lot} ${armsWord(item, p.quantity ?? a.lot)}, ${WAY_NAME[way].toLowerCase()}${p.target ? ` (${nm(w, p.target)})` : ''}` : 'Arms programme' },
    headline: (p, w, A) => { const { item, way } = arms(p); const a = ARMS[item]; if (!a) return null; const q = `${p.quantity ?? a.lot} ${armsWord(item, p.quantity ?? a.lot).replace(/(^| )([a-z])/g, (_m, x: string, y: string) => x + y.toUpperCase())}`; return way === 'import' ? `${A} Orders ${q} From ${nm(w, p.target)}` : way === 'joint' ? `${A} and ${nm(w, p.target)} to Build ${q} Together` : way === 'licence' ? `${A} to Build ${q} Under Licence From ${nm(w, p.target)}` : `${A} Orders ${q} From Its Own Industry` },
    apply: (d, id, p, turn) => {
      const { item, way } = arms(p)
      const q = Math.round(p.quantity ?? ARMS[item]?.lot ?? 0)
      const no = programmeProblem(d, id, item, way, p.target, q)
      if (no) refuse(no)
      const unit = unitPrice(d, id, item, way, p.target)
      const months = monthsFor(d, id, item, way, p.target, q)
      startProgramme(d, id, item, way, p.target, q, turn)
      return `The programme for ${q} ${armsWord(item, q)} begins (${WAY_NAME[way].toLowerCase()}${p.target ? `, ${nm(d, p.target)}` : ''}). It costs about ${usdText(q * unit)}, paid as the work is done${way === 'licence' ? `, and ${usdText(licenceFee(q * unit))} for the licence now` : ''}. At the present capacity it takes about ${months} months.`
    },
  },
  {
    kind: 'arms_cancel', category: 'military', prompt: 'arms_cancel|programme id: end an arms programme',
    parse: (t, h) => { if (!/^(?:cancel|end|stop|abandon)\b.*\b(?:arms )?(?:programme|program|production)\b/i.test(t)) return null; const item = pick(ITEM_WORD, t); const p = item ? openProgrammes(h.world, h.me.id).find((x) => x.item === item) : null; return p ? { detail: p.id } : null },
    label: (p, w) => { const x = w.sim?.mil?.programmes.find((y) => y.id === p.detail); return x ? `End the programme for ${x.quantity} ${armsWord(x.item, x.quantity)}` : 'End an arms programme' },
    apply: (d, id, p, turn) => {
      const x = openProgrammes(d, id).find((y) => y.id === p.detail) ?? refuse('That programme is not running.')
      x.status = 'cancelled'
      x.endTurn = turn
      if (x.partnerId) adjustOpinion(d, x.partnerId, id, -5)
      return `The programme ends after ${x.done} of ${x.quantity} ${ARMS[x.item].many}. The ${usdText(x.paidUsd)} already paid is not returned${x.partnerId ? `, and ${nm(d, x.partnerId)} is disappointed` : ''}.`
    },
  },
  {
    kind: 'arms_pact', category: 'military', importance: 'major', prompt: 'arms_pact|buy or sell (target = country): a standing agreement on arms exports',
    parse: (t, h) => { if (!/\b(?:arms|military|weapons) export agreement\b/i.test(t)) return null; const c = other(t, h); return c ? { detail: /\b(?:sell|our (?:arms|weapons)|supply)\b/i.test(t) ? 'sell' : 'buy', target: c } : null },
    label: (p, w) => `Arms export agreement with ${nm(w, p.target)}, ${p.detail === 'sell' ? 'as the seller' : 'as the buyer'}`,
    headline: (p, w, A) => `${A} and ${nm(w, p.target)} Sign an Arms Export Agreement`,
    apply: (d, id, p, turn) => {
      const c = p.target
      if (!c || !d.entities[c] || c === id) refuse('Say with which country.')
      const [seller, buyer] = p.detail === 'sell' ? [id, c!] : [c!, id]
      if (pactBetween(d, seller, buyer)) refuse(`We already have such an agreement with ${nm(d, c)}.`)
      if (opinionOf(d, c!, id) < 20) refuse(`${nm(d, c)} declines: its opinion of us is ${Math.round(opinionOf(d, c!, id))}, and it asks for at least 20.`)
      const no = p.detail === 'buy' ? partnerRefuses(d, id, c!, 'apc', 'import') : null
      if (no) refuse(no)
      if ((powerOf(d, seller)?.arms.home ?? 0) < 0.15) refuse(`${seller === id ? 'Our' : 'Their'} arms industry is too small to supply others.`)
      milOf(d).pacts.push({ sellerId: seller, buyerId: buyer, turn })
      const a = powerOf(d, buyer)?.arms
      if (a) { for (const k of Object.keys(a.from)) a.from[k] = round(a.from[k] * 0.95, 3); a.from[seller] = round((a.from[seller] ?? 0) + 0.05, 3) }
      adjustOpinion(d, c!, id, 4)
      adjustOpinion(d, id, c!, 4)
      return `${nm(d, seller)} will supply ${nm(d, buyer)} with weapons at a lower price and before other customers.`
    },
  },
  {
    kind: 'supply_push', category: 'military', prompt: 'supply_push: extra convoys, fuel and ammunition for the troops',
    parse: (t, h) => (!other(t, h) && /^(?:send|organi[sz]e|rush|increase|improve|give)\b.*\b(?:supplies|supply convoys?|military logistics|logistics)\b.*\b(?:troops|divisions|forces|army|front)\b/i.test(t) ? {} : null),
    label: () => 'Extra supplies for the troops',
    apply: (d, id, _p, turn) => {
      const n = d.sim!.nations[id]
      const usd = pushCost(d, id)
      if (d.entities[id].economy.treasuryUsd < usd) refuse(`This costs ${usdText(usd)}, more than the treasury holds.`)
      if (turn - (n.bonuses.turn_supply ?? -9999) < 10) refuse('Every truck is on the road already. Wait a month before sending more.')
      n.bonuses.turn_supply = turn
      supplyPush(d, id)
      return `Extra convoys with fuel, ammunition and spare parts leave for ${usdText(usd)}. The troops are better supplied at once.`
    },
  },
)
