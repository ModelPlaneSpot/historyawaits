import type { Operation, OpKind, WorldState } from '@/domain/schemas'
import { adjustOpinion } from '../../modules/diplomacy'
import { withArticles } from '../../modules/news'
import { transferRegion } from '../../modules/territory'
import { demilitarized } from '../../modules/peace'
import { refuse, registerOrders, usdText, type OrderParams, type ParseHelp } from '../civicOrders'
import { coastsOf, hasCoast, SEA, seaIn } from '../navy/seas'
import { opinionOf } from '../negotiation'
import { areAllied, changeConduct, remember } from '../relations'
import { aboutFormations } from '../mil/formations'
import { activeOps, available, daysTo, endOp, note, running, startOp, tellOp } from './core'
import { SUB_NAVIES } from './data'
import { borderRegions, capitalPoint, capitalRegion, neighboursOf, pointOf } from './geo'
import { GROUP_LABEL, KIND, opTitle, whereText } from './kinds'
import { upkeepOf } from './month'
import { fighting, goHome } from './sync'

/**
 * The player's orders for operations: "deploy 20,000 troops to the border
 * with X", "send military advisers to X", "establish a no-fly zone over
 * X"... Each is checked, then becomes an operation; nothing is only told.
 * An order is 'operation' with detail "kind;region;sea;foe;partner".
 */
const nm = (s: WorldState, id: string | null | undefined) => (id ? (s.entities[id]?.name ?? id) : '')
const say = (n: number) => n.toLocaleString('en-US')
const SEND = /^(?:send|deploy|move|station|mass|position|place|put|rush|redeploy|dispatch|transfer|concentrate|gather|build\s+up|commit|order|bring|sail|fly)\b/i
const START = /^(?:establish|create|set\s+up|declare|impose|enforce|start|begin|launch|open|conduct|carry\s+out|organi[sz]e|run|fly|send|deploy|hold|build|put|introduce|proclaim|provide|offer|station|make|place|form|appoint|install|undertake|run|propose)\b/i
const TROOPS = /\b(?:troops?|soldiers|forces?|army|divisions?|brigades?|battalions?|regiments?|units?|men|marines|tanks|infantry|paratroopers|special\s+forces)\b/i
const NUM: Record<string, number> = { hundred: 100, k: 1000, thousand: 1000, m: 1e6, million: 1e6 }

/** "20,000", "20k", "five" is not read: only figures. */
function numberIn(t: string): number | null {
  const m = t.match(/\b(\d[\d,]*(?:\.\d+)?)\s*(hundred|thousand|million|k|m)?\b(?!\s*(?:%|percent|st\b|nd\b|rd\b|th\b|days?|weeks?|months?|years?|km|dollars|usd|billion))/i)
  if (!m) return null
  const v = Math.round(Number(m[1].replace(/,/g, '')) * (NUM[(m[2] ?? '').toLowerCase()] ?? 1))
  return v > 0 ? v : null
}
/** A region named in the text: ours first, then the enemy's, then any. */
function regionIn(w: WorldState, me: string, t: string): string | null {
  const low = ` ${t.toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ')} `
  const plain = low.normalize('NFD').replace(/\p{M}/gu, '')
  let best: { id: string; v: number } | null = null
  for (const r of Object.values(w.regions)) {
    const n = r.name.toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    if (n.length < 4 || (!low.includes(` ${n} `) && !plain.includes(` ${n.normalize('NFD').replace(/\p{M}/gu, '')} `))) continue
    if (n === nm(w, r.countryId).toLowerCase() && r.countryId !== me) continue
    const v = n.length + (r.controllerId === me ? 40 : fighting(w, me, r.controllerId) ? 30 : 0)
    if (!best || v > best.v) best = { id: r.id, v }
  }
  return best?.id ?? null
}
const pack = (kind: OpKind, x: { region?: string | null; sea?: string | null; foe?: string | null; with?: string | null } = {}) => [kind, x.region ?? '', x.sea ?? '', x.foe ?? '', x.with ?? ''].join(';')
interface Wish { detail: string; target: string | null; quantity: number | null }

/** What kind of operation words name, for ending one. */
const WORDS: [RegExp, OpKind[]][] = [
  [/\bno[- ]?fly\b/i, ['no_fly']], [/\bexclusion zone\b/i, ['exclusion']], [/\b(?:demilitari[sz]ed? zone|dmz)\b/i, ['dmz']], [/\bpeace ?keep\w*|blue helmets/i, ['peacekeeping']],
  [/\btraining (?:mission|programme|program)\b|\btrainers\b|\binstructors\b/i, ['training']], [/\badvis[eo]rs?\b|\badvisory\b/i, ['advisory']], [/\bobservers?\b|\bmonitors?\b|\bmonitoring\b/i, ['observers', 'monitoring', 'withdrawal_watch']],
  [/\bhumanitarian\b/i, ['corridor']], [/\bair patrols?\b/i, ['air_patrol']], [/\brecon\w*\b|\bsurveillance flights?\b/i, ['recon']], [/\bsubmarines?\b/i, ['sub_patrol']],
  [/\bair (?:strikes?|campaign|operation)s?\b|\bbombing\b/i, ['air_campaign']], [/\bair defen[cs]es?\b|\banti-?air/i, ['air_defence']], [/\b(?:fighters?|jets|aircraft|planes|warplanes)\b/i, ['air_deploy', 'air_patrol']],
  [/\bjoint operation\b/i, ['joint']], [/\bstaging area\b/i, ['staging']], [/\bUN administration\b|\binternational administration\b/i, ['un_admin']], [/\bborder\b/i, ['border']],
]
const MARCH: OpKind[] = ['border', 'staging', 'reinforcement', 'coalition', 'peacekeeping', 'advisory', 'training', 'observers', 'monitoring', 'corridor', 'joint', 'air_defence', 'air_deploy']

function ending(t: string, h: ParseHelp): { detail: string; target: string | null } | null {
  if (!/^(?:withdraw|pull|bring|call|recall|end|stop|cancel|lift|close|terminate|remove|disband|finish|retreat|send\s+home|take)\b/i.test(t) || /\b(?:blockade|fleets?|navy|warships|offensive|war)\b/i.test(t)) return null
  const mine = activeOps(h.world).filter((o) => o.ownerId === h.me.id && running(o) && !['invasion', 'offensive', 'civil_war', 'fleet', 'occupation', 'withdrawal'].includes(o.kind))
  const place = h.country(t.replace(/^\w+\s+/, ''))
  const region = regionIn(h.world, h.me.id, t)
  // Leaving occupied land: it goes back to its own country.
  const held = /^(?:withdraw|pull|bring|retreat|end)\b/i.test(t) ? activeOps(h.world).find((o) => o.kind === 'occupation' && o.ownerId === h.me.id && running(o) && (region ? o.regionIds.includes(region) : place === o.hostId || (/\boccup/i.test(t) && !place))) : null
  const kinds = WORDS.find(([re]) => re.test(t))?.[1] ?? null
  if (held && !kinds) return { detail: held.id, target: null }
  if (!kinds && !TROOPS.test(t)) return null
  const there = (o: Operation) => (place && place !== h.me.id ? o.hostId === place || o.foeId === place : region ? o.regionIds.includes(region) : true)
  const l = mine.filter((o) => (kinds ? kinds.includes(o.kind) : MARCH.includes(o.kind)) && there(o))
  // Naming a zone or a mission is enough; "withdraw our troops" falls back
  // to the rules for occupied land when no operation fits.
  if (!l.length && !kinds && place && place !== h.me.id && !fighting(h.world, h.me.id, place) && /^(?:withdraw|pull|bring|recall)\b/i.test(t)) return { detail: 'none:coalition', target: place }
  if (!l.length) return kinds && !/\b(?:fighters?|jets|aircraft|planes|border)\b/i.test(t) && !/^(?:close|remove|take|call)\b/i.test(t) ? { detail: `none:${kinds[0]}`, target: null } : null
  return { detail: l.slice(0, 12).map((o) => o.id).join(','), target: null }
}

const DIRS: Record<string, [number, number]> = { northern: [0, 1], north: [0, 1], southern: [0, -1], south: [0, -1], eastern: [1, 0], east: [1, 0], western: [-1, 0], west: [-1, 0] }
/** "The northern border": the neighbour that lies most that way. */
function neighbourTo(w: WorldState, me: string, t: string): string | null {
  const d = t.match(/\b(northern|southern|eastern|western|north|south|east|west)\s+(?:border|frontier)\b/i)?.[1].toLowerCase()
  if (!d) return null
  const c = capitalPoint(w, me)
  let best: { id: string; v: number } | null = null
  for (const n of neighboursOf(w, me)) {
    const p = pointOf(w, borderRegions(w, me, n)[0] ?? '')
    if (!p) continue
    const v = (p[0] - c[0]) * DIRS[d][0] * Math.cos((c[1] * Math.PI) / 180) + (p[1] - c[1]) * DIRS[d][1]
    if (v > 0 && (!best || v > best.v)) best = { id: n, v }
  }
  return best?.id ?? null
}

/** Reads an order for an operation, or null when it is something else. */
export function readOperation(t: string, h: ParseHelp): { kind: 'operation' | 'end_operation'; wish: Wish } | null {
  if (/[?]|:/.test(t) || /\b(?:UN draft|resolution|elections?|embass|ambassador)\b/i.test(t)) return null
  // "Send the 2nd Armoured Brigade to..." is an order to that formation (sim/mil).
  if (aboutFormations(h.world, h.me.id, t)) return null
  const end = ending(t, h)
  if (end) return { kind: 'end_operation', wish: { ...end, quantity: null } }
  const w = h.world
  const me = h.me.id
  const country = h.country(t)
  const C = country && country !== me ? country : null
  const sea = seaIn(t)?.id ?? null
  const n = numberIn(t)
  const go = (kind: OpKind, target: string | null, x: Parameters<typeof pack>[1] = {}): { kind: 'operation'; wish: Wish } => ({ kind: 'operation', wish: { detail: pack(kind, x), target, quantity: n } })
  const region = () => regionIn(w, me, t)
  const starts = START.test(t) || SEND.test(t)

  if (/\b(?:UN|united nations|international)\s+(?:administration|trusteeship|control|mandate)\b/i.test(t) && starts) {
    const r = region()
    const owner = r ? w.regions[r].countryId : C
    return owner ? go('un_admin', owner, { region: r }) : null
  }
  if ((/\b(?:demilitari[sz]ed? zone|dmz|buffer zone)\b/i.test(t) && (starts || /^(?:an?\s+)?(?:demil|dmz|buffer)/i.test(t))) || /^demilitari[sz]e\b/i.test(t)) {
    const pair = t.match(/\bbetween\s+(.+?)\s+and\s+(.+)$/i)
    const [a, b] = pair ? [h.country(pair[1]), h.country(pair[2])] : [me, C]
    const r = region()
    if (a && b && a !== b) return go('dmz', a === me ? b : a, { region: r, foe: a === me ? me : b })
    return r ? go('dmz', w.regions[r].countryId, { region: r }) : null
  }
  if (/\bno[- ]?fly[- ]zone\b/i.test(t) && starts) {
    const r = region()
    const over = C ?? (r ? w.regions[r].controllerId : me)
    return go('no_fly', over, { region: r })
  }
  if (/\bexclusion zone\b/i.test(t) && starts) {
    const s = sea ?? coastsOf(w, C ?? me)[0] ?? null
    return s ? go('exclusion', null, { sea: s, foe: C }) : null
  }
  if (/\b(?:peace ?keep\w*|blue helmets|peace force)\b/i.test(t)) return null // opsOrder, below
  if (C && starts && (/\b(?:military |ceasefire |truce |peace )?(?:observers|monitors)\b/i.test(t))) return go(/\bwithdraw/i.test(t) ? 'withdrawal_watch' : /ceasefire|truce|monitor/i.test(t) ? 'monitoring' : 'observers', C)
  if (C && /^(?:monitor|watch|observe|supervise|verify)\b.*\b(?:ceasefire|truce|withdrawal|armistice)\b/i.test(t)) return go(/withdrawal/i.test(t) ? 'withdrawal_watch' : 'monitoring', C)
  if (starts && /\bhumanitarian\s+(?:\w+\s+)?(?:corridor|zone|area|mission|operation)s?\b|\bsafe\s+(?:zone|area)\b/i.test(t)) { const r = region(); const on = C ?? (r ? w.regions[r].controllerId : null); return on ? go('corridor', on, { region: r }) : null }
  if (C && starts && /\b(?:military|army|defen[cs]e)\s+(?:advis[eo]rs?|advisory)\b|\b(?:send|deploy)\b.*\badvis[eo]rs\b/i.test(t)) return go('advisory', C)
  if (C && starts && /\btraining mission\b|\b(?:military|army)\s+(?:trainers|instructors)\b/i.test(t)) return go('training', C)
  if (C && /^train\s+(?:the\s+)?(?:.+?\s+)?(?:army|soldiers|troops|forces|military)\b/i.test(t) && !/\bour\b/i.test(t)) return go('training', C)
  if (/\bcheck ?points?\b/i.test(t) && starts) { const r = region(); const o = C ?? (r ? w.regions[r].countryId : null); return { kind: 'operation', wish: { detail: `${pack('occupation', { region: r })};2`, target: o, quantity: n } } }
  if (/\b(?:occupation|military)\s+(?:administration|authority|government)\b|\badministration\b.*\boccupied\b/i.test(t) && starts) { const r = region(); const o = r ? w.regions[r].countryId : C; return { kind: 'operation', wish: { detail: `${pack('occupation', { region: r })};1`, target: o, quantity: n } } }
  if (/\bair patrols?\b|\bpatrol\b.*\b(?:skies|sky|airspace|air)\b/i.test(t)) return go('air_patrol', C ?? me, { sea, region: region() })
  if (/\b(?:reconnaissance|recon|surveillance flights?|spy planes?)\b/i.test(t) && (starts || /^(?:scout|recon)/i.test(t))) return C || sea ? go('recon', null, { sea, foe: C }) : null
  if (/\bsubmarines?\b/i.test(t) && (SEND.test(t) || /^patrol\b/i.test(t)) && !/\b(?:build|buy|sell|give)\b/i.test(t) && (sea || C)) return go('sub_patrol', null, { sea: sea ?? coastsOf(w, C!)[0], foe: C })
  if (/\b(?:air[- ]defen[cs]es?|anti-?air\w*|patriots?|missile defen[cs]es?|air[- ]defen[cs]e (?:systems?|batter\w+))\b/i.test(t) && /^(?:send|deploy|move|station|place|put|set\s+up|position)\b/i.test(t) && /\b(?:to|in|at|around|near)\b/i.test(t)) { const r = region(); return C || r ? go('air_defence', C ?? w.regions[r!].controllerId, { region: r }) : null }
  if (/\b(?:fighters?|jets|aircraft|warplanes|planes|bombers|air force|squadrons?)\b/i.test(t) && /^(?:deploy|station|base|move|position)\b/i.test(t) && C && !/\b(?:against|attack|bomb|strike)\b/i.test(t)) return go('air_deploy', C)
  const joint = t.match(/\b(?:joint|coalition|combined)\s+(?:military\s+)?(?:operation|force|mission)\s+with\s+(.+?)(?:\s+(?:in|against|near|at)\s+(.+))?$/i)
  if (joint && starts) { const p = h.country(joint[1]); const at = joint[2] ? h.country(joint[2]) : null; return p && p !== me ? go('joint', at ?? p, { with: p }) : null }
  if (/\b(?:borders?|frontier)\b/i.test(t) && (SEND.test(t) || /^(?:defend|guard|protect|secure|fortify|reinforce|strengthen|man)\b/i.test(t))) {
    const b = C ?? neighbourTo(w, me, t)
    if (b && !(SEND.test(t) && !TROOPS.test(t) && !n && !/\b(?:them|more)\b/i.test(t))) return go('border', me, { foe: b })
    return null
  }
  if (/\b(?:reinforcements?|reserves)\b/i.test(t) && SEND.test(t) || /^reinforce\s+(?:the\s+|our\s+)?(?:front|positions|lines?|defen[cs]es|troops|.+)$/i.test(t)) { const r = region(); return r || Object.values(w.wars).some((x) => x.active && [...x.attackerIds, ...x.defenderIds].includes(me)) ? go('reinforcement', C ?? me, { region: r }) : null }
  if (SEND.test(t) && TROOPS.test(t) && !/\b(?:into|across)\b/i.test(t) && /\b(?:to|in|at|near|towards?)\b/i.test(t) && !/\b(?:attack|invade|conquer|occupy|capture|take|against|fight|%|percent|home|war|alert|readiness|un|weapons|equipment)\b/i.test(t)) {
    if (/\b(?:the\s+)?front(?:\s*line)?\b/i.test(t)) return go('reinforcement', C ?? me)
    const r = region()
    const holder = r ? w.regions[r].controllerId : null
    if (holder && (holder === me || !C)) return holder === me ? go('staging', me, { region: r }) : fighting(w, me, holder) ? null : go('coalition', holder, { region: r })
    if (!C || fighting(w, me, C)) return null
    // Sending tanks as a gift is another order.
    if (/\btanks\b/i.test(t) && !/\b(?:troops|soldiers|forces|army)\b/i.test(t) && /^send\b/i.test(t)) return null
    return go('coalition', C, { region: r })
  }
  return null
}
/** For command/plainWords.ts, ahead of its own rules. */
export function opsOrder(t: string, h: ParseHelp): { note: string; target?: string | null; quantity?: number | null } | null {
  if (/^(?:send|deploy)\b.*\b(?:peace ?keep\w*|blue helmets)\b.*\b(?:to|in)\b/i.test(t) && !/\b(?:resolution|propose|UN)\b/i.test(t)) { const c = h.country(t); if (c && c !== h.me.id) return { note: 'peacekeepers', target: c, quantity: numberIn(t) } }
  const x = readOperation(t, h)
  return x ? { note: `${x.kind}|${x.wish.detail}`, target: x.wish.target, quantity: x.wish.quantity } : null
}

/** Whether a government lets our soldiers in, and if not, why. */
function welcome(s: WorldState, host: string, me: string, min: number, what: string): void {
  const E = s.entities[host] ?? refuse('In which country?')
  if (!E.territoryRegionIds.length) refuse(`${E.name} no longer exists as a state.`)
  if (fighting(s, me, host)) refuse(`We are at war with ${E.name}. To send troops there, order an attack: "attack ${E.name}".`)
  const op = opinionOf(s, host, me)
  const friend = areAllied(s, host, me)
  const need = Object.values(s.wars).some((w) => w.active && w.defenderIds.includes(host)) ? min - 20 : min
  if (!friend && op < need) refuse(`${E.name} does not agree to ${what} (its opinion of us is ${Math.round(op)}, and it would take about ${need}). Improve relations first; sending them uninvited would be an invasion.`)
}
/** The number of soldiers to send, checked against what there is. */
function troops(s: WorldState, me: string, asked: number | null, usual: number, least: number): number {
  const free = available(s, me).personnel
  const total = s.entities[me].military.personnelActive
  if (asked && asked > total) refuse(`Our armed forces have ${say(total)} soldiers in all.`)
  if (asked && asked > free) refuse(`We can spare ${say(free)} soldiers at most: no more than 60% of the armed forces can be away from their garrisons, and some already are.`)
  const v = asked ?? Math.min(free, Math.max(least, Math.round(usual / 100) * 100))
  if (v < least || free < least) refuse(asked && free >= least ? `That is too few for this task: it takes at least ${say(least)} soldiers.` : `We have too few free soldiers for this: it takes at least ${say(least)}, and we can spare ${say(free)}.`)
  return v
}
function planes(s: WorldState, me: string, asked: number | null, usual: number, least: number): number {
  const free = available(s, me).aircraft
  const v = asked ?? Math.min(free, Math.max(least, usual))
  if (v > free || free < least) refuse(`This takes ${say(Math.max(v, least))} combat aircraft, and we can spare ${say(free)}.`)
  return v
}
const already = (s: WorldState, me: string, kind: OpKind, ok: (o: Operation) => boolean) => activeOps(s).find((o) => o.kind === kind && o.ownerId === me && running(o) && ok(o))
/** More soldiers for an operation that already runs. */
function enlarge(o: Operation, by: number, turn: number): string {
  o.personnel += by
  note(o, turn, `${say(by)} more soldiers join; there are now ${say(o.personnel)}.`)
  return `${say(by)} more soldiers join the operation, which now has ${say(o.personnel)}.`
}

function launch(d: WorldState, me: string, p: OrderParams, turn: number): string {
  const [k, region0, sea0, foe0, with0, stage0] = p.detail.split(';')
  const kind = k as OpKind
  if (!KIND[kind]) refuse('What kind of operation?')
  const region = region0 && d.regions[region0] ? region0 : null
  const sea = sea0 && SEA[sea0] ? sea0 : null
  const foe = foe0 && d.entities[foe0] ? foe0 : null
  const T = p.target && d.entities[p.target] ? p.target : null
  const A = d.entities[me]
  const begin = (n: Parameters<typeof startOp>[1], headline: string, body: string, opts: { travel?: boolean; loud?: 'major' | 'medium' } = {}) => {
    const o = startOp(d, n, turn, opts.travel !== false && !!n.regionIds?.length)
    tellOp(d, o, turn, headline, body, opts.loud ?? 'major')
    const days = daysTo(o, turn)
    const cost = upkeepOf(o)
    return `${body}${o.status === 'moving' ? ` They travel by ${o.move!.mode === 'land' ? 'road and rail' : o.move!.mode} and arrive in about ${days} days.` : ''}${cost > 5e5 ? ` The operation costs about ${usdText(cost)} a month.` : ''} It is on the map and in Military Operations (${GROUP_LABEL[KIND[o.kind].group].toLowerCase()}).`
  }

  switch (kind) {
    case 'border': {
      const F = foe ?? refuse('On the border with which country?')
      if (fighting(d, me, F)) refuse(`We are at war with ${nm(d, F)}: the border is the front. Order "reinforce the front" or "attack ${nm(d, F)}".`)
      const r = borderRegions(d, me, F).filter((x) => !demilitarized(d, x))[0]
      if (!r) refuse(borderRegions(d, me, F).length ? `The border with ${nm(d, F)} is a demilitarized zone; troops may not go there.` : `We have no land border with ${nm(d, F)}.`)
      const n = troops(d, me, p.quantity, Math.min(30000, A.military.personnelActive * 0.08), 500)
      const old = already(d, me, 'border', (o) => o.foeId === F)
      const weight = Math.min(1, n / Math.max(5000, d.entities[F].military.personnelActive * 0.25))
      adjustOpinion(d, F, me, -Math.round(3 + 7 * weight))
      if (weight > 0.3) remember(d, F, me, 'threat', -Math.round(6 + 8 * weight), 'Massed troops on our border', turn)
      changeConduct(d, me, { aggression: 1 + 2 * weight })
      const mood = ` ${nm(d, F)} takes it as a ${weight > 0.3 ? 'threat' : 'warning'}.`
      if (old) return enlarge(old, n, turn) + mood
      return begin({ kind, ownerId: me, hostId: me, foeId: F, regionIds: [r], personnel: n, objective: `Guard the border with ${nm(d, F)}`, reason: 'Ordered by the government.' }, `${A.name} Deploys ${say(n)} Troops to the Border With ${nm(d, F)}`, `${say(n)} soldiers go to ${d.regions[r].name}, on the border with ${nm(d, F)}. Defences there will be stronger if we are attacked.${mood}`)
    }
    case 'staging': {
      const r = region ?? capitalRegion(d, me)!
      if (d.regions[r].controllerId !== me) refuse(`${d.regions[r].name} is not in our hands.`)
      if (demilitarized(d, r)) refuse(`${d.regions[r].name} is a demilitarized zone; troops may not go there.`)
      const n = troops(d, me, p.quantity, Math.min(20000, A.military.personnelActive * 0.05), 200)
      const old = already(d, me, 'staging', (o) => o.regionIds[0] === r)
      if (old) return enlarge(old, n, turn)
      return begin({ kind, ownerId: me, hostId: me, regionIds: [r], personnel: n, objective: `Be ready in ${d.regions[r].name}`, reason: 'Ordered by the government.' }, `${A.name} Gathers Troops in ${d.regions[r].name}`, `${say(n)} soldiers gather in ${d.regions[r].name}. They strengthen its defence and are ready to move.`, { loud: 'medium' })
    }
    case 'reinforcement': {
      const w = Object.values(d.wars).find((x) => x.active && [...x.attackerIds, ...x.defenderIds].includes(me)) ?? refuse('We are not at war, so there is no front to reinforce. Troops can go to a border or a region: "deploy 10,000 troops to the border with ...".')
      const side = w.attackerIds.includes(me) ? w.attackerIds : w.defenderIds
      const danger = Object.entries(w.front?.progress ?? {}).filter(([r, x]) => side.includes(d.regions[r]?.controllerId ?? '') && !side.includes(x.by)).sort((a, b) => b[1].pct - a[1].pct)[0]?.[0]
      const push = Object.entries(w.front?.progress ?? {}).filter(([, x]) => side.includes(x.by)).sort((a, b) => b[1].pct - a[1].pct)[0]?.[0]
      const enemy = (side === w.attackerIds ? w.defenderIds : w.attackerIds).find((x) => d.entities[x])!
      const r = region ?? danger ?? push ?? borderRegions(d, me, enemy)[0] ?? capitalRegion(d, me)!
      const n = troops(d, me, p.quantity, Math.min(20000, A.military.personnelActive * 0.06), 300)
      const old = already(d, me, 'reinforcement', (o) => o.regionIds[0] === r)
      if (old) return enlarge(old, n, turn)
      return begin({ kind, ownerId: me, hostId: d.regions[r].controllerId, foeId: enemy, regionIds: [r], personnel: n, refId: w.id, untilTurn: turn + 60, objective: d.regions[r].controllerId === me ? `Hold ${d.regions[r].name}` : `Help take ${d.regions[r].name}`, reason: 'Ordered by the government.' }, `${A.name} Sends Reinforcements to ${d.regions[r].name}`, `${say(n)} fresh soldiers go to ${d.regions[r].name}, at the front against ${nm(d, enemy)}. When they arrive the line there moves in our favour.`)
    }
    case 'coalition': {
      const H = T ?? refuse('To which country?')
      welcome(d, H, me, 25, 'having our troops on its soil')
      const r = region && d.regions[region].controllerId === H ? region : capitalRegion(d, H)!
      const n = troops(d, me, p.quantity, Math.min(5000, A.military.personnelActive * 0.02), 50)
      const old = already(d, me, 'coalition', (o) => o.hostId === H)
      const w = Object.values(d.wars).find((x) => x.active && !x.isCivilWar && [...x.attackerIds, ...x.defenderIds].includes(H))
      const enemy = w ? (w.attackerIds.includes(H) ? w.defenderIds : w.attackerIds).find((x) => d.entities[x]) ?? null : null
      if (enemy) { adjustOpinion(d, enemy, me, -14); remember(d, enemy, me, 'threat', -14, `Sent troops to ${nm(d, H)} during our war`, turn) }
      adjustOpinion(d, H, me, 6)
      const tail = enemy ? ` They guard the rear and do not fight ${nm(d, enemy)}, which is furious. To enter the war itself, declare war on ${nm(d, enemy)}.` : ''
      if (old) return enlarge(old, n, turn) + tail
      return begin({ kind, ownerId: me, hostId: H, regionIds: [r], personnel: n, objective: `Help defend ${nm(d, H)}`, reason: `At the invitation of ${nm(d, H)}.` }, `${A.name} Sends ${say(n)} Troops to ${nm(d, H)}`, `${nm(d, H)} agrees, and ${say(n)} of our soldiers go to ${d.regions[r].name}.${tail}`)
    }
    case 'joint': {
      const P = with0 && d.entities[with0] ? with0 : refuse('Together with which country?')
      if (opinionOf(d, P, me) < 25 && !areAllied(d, P, me)) refuse(`${nm(d, P)} is not close enough to us for a joint operation (its opinion of us is ${Math.round(opinionOf(d, P, me))}).`)
      const H = T ?? P
      if (H !== P) welcome(d, H, me, 20, 'a joint operation on its soil')
      const r = region && d.regions[region].controllerId === H ? region : capitalRegion(d, H)!
      const n = troops(d, me, p.quantity, Math.min(4000, A.military.personnelActive * 0.02), 100)
      adjustOpinion(d, P, me, 4)
      return begin({ kind, ownerId: me, partnerIds: [P], hostId: H, regionIds: [r], personnel: n, untilTurn: turn + 60, objective: 'Act side by side under one plan', reason: `Agreed with ${nm(d, P)}.` }, `${A.name} and ${nm(d, P)} Begin a Joint Operation`, `${say(n)} of our soldiers join forces of ${nm(d, P)} in ${d.regions[r].name}, ${nm(d, H)}, for six months.`)
    }
    case 'advisory': case 'training': {
      const H = T ?? refuse('To which country?')
      const train = kind === 'training'
      welcome(d, H, me, 5, train ? 'a training mission' : 'our military advisers')
      const n = troops(d, me, p.quantity, train ? 300 : 150, 10)
      if (n > 3000) refuse(`${say(n)} is not an advisory mission but an army. Send up to 3,000, or order "send ${say(n)} troops to ${nm(d, H)}".`)
      const old = already(d, me, kind, (o) => o.hostId === H)
      if (old) return enlarge(old, n, turn)
      const w = Object.values(d.wars).find((x) => x.active && !x.isCivilWar && [...x.attackerIds, ...x.defenderIds].includes(H))
      const enemy = w ? (w.attackerIds.includes(H) ? w.defenderIds : w.attackerIds).find((x) => d.entities[x]) ?? null : null
      if (enemy) adjustOpinion(d, enemy, me, -5)
      adjustOpinion(d, H, me, 5)
      return begin({ kind, ownerId: me, hostId: H, regionIds: [capitalRegion(d, H)!], personnel: n, untilTurn: turn + 240, objective: train ? `Train the soldiers of ${nm(d, H)}` : `Advise the army of ${nm(d, H)}; not take part in any fighting`, reason: `At the invitation of ${nm(d, H)}.` }, train ? `${A.name} Starts a Training Mission in ${nm(d, H)}` : `${A.name} Sends Military Advisers to ${nm(d, H)}`, `${say(n)} ${train ? 'instructors' : 'military advisers'} go to ${nm(d, H)} for two years. ${train ? 'The training of its army will improve month by month.' : 'Its command will improve month by month; they do not fight.'}${enemy ? ` ${nm(d, enemy)} protests.` : ''}`)
    }
    case 'observers': case 'monitoring': case 'withdrawal_watch': {
      const H = T ?? refuse('In which country?')
      const w = Object.values(d.wars).filter((x) => [...x.attackerIds, ...x.defenderIds].includes(H) && (x.active || (x.endTurn != null && turn - x.endTurn < 240))).at(-1)
      const other = w ? (w.attackerIds.includes(H) ? w.defenderIds : w.attackerIds).find((x) => d.entities[x]) ?? null : null
      if (kind === 'monitoring' && (!w || (w.active && !((w.ceasefireUntil ?? -1) > turn)))) refuse(w ? `There is no ceasefire to monitor: ${nm(d, H)} and ${nm(d, other)} are still fighting. Offer to mediate, or propose a ceasefire at the UN.` : `${nm(d, H)} is not in a conflict with a ceasefire.`)
      if (w && (w.attackerIds.includes(me) || w.defenderIds.includes(me))) refuse('We are a party to that war, so nobody would trust our observers. Ask the UN for them instead.')
      welcome(d, H, me, -25, 'our observers')
      const n = troops(d, me, p.quantity, 150, 10)
      if (n > 2000) refuse('An observer mission is small and lightly armed: at most 2,000 people.')
      const r = (other && borderRegions(d, H, other)[0]) || capitalRegion(d, H)!
      if (already(d, me, kind, (o) => o.hostId === H)) refuse(`Our observers are already in ${nm(d, H)}.`)
      adjustOpinion(d, H, me, 3)
      changeConduct(d, me, { prestige: 1 })
      return begin({ kind, ownerId: me, hostId: H, foeId: other, regionIds: [r], personnel: n, untilTurn: turn + 240, objective: kind === 'withdrawal_watch' ? 'Confirm that the foreign troops leave' : kind === 'monitoring' ? `Watch the line between ${nm(d, H)} and ${nm(d, other)}` : `Observe and report on the situation in ${nm(d, H)}`, reason: `With the consent of ${nm(d, H)}.` }, `${A.name} Sends ${kind === 'monitoring' ? 'Ceasefire Monitors' : 'Observers'} to ${nm(d, H)}`, `${say(n)} unarmed ${kind === 'monitoring' ? 'monitors' : 'observers'} go to ${d.regions[r].name}, ${nm(d, H)}, for two years.`)
    }
    case 'corridor': {
      const H = T ?? refuse('In which country?')
      const w = Object.values(d.wars).find((x) => x.active && [...x.attackerIds, ...x.defenderIds].includes(H))
      if (H !== me && !w && d.entities[H].population.unrest < 40) refuse(`${nm(d, H)} is at peace; no protected zone is needed there.`)
      const occupied = region && d.regions[region].controllerId === me
      if (H !== me && !occupied && !fighting(d, me, H)) welcome(d, H, me, -20, 'a humanitarian zone')
      const r = region ?? Object.keys(w?.front?.progress ?? {}).find((x) => d.regions[x]?.countryId === H) ?? capitalRegion(d, H)!
      const n = troops(d, me, p.quantity, 400, 50)
      if (already(d, me, 'corridor', (o) => o.regionIds[0] === r)) refuse(`There is already such a zone in ${d.regions[r].name}.`)
      adjustOpinion(d, H, me, 5)
      changeConduct(d, me, { prestige: 2 })
      return begin({ kind, ownerId: me, hostId: H, regionIds: [r], personnel: n, untilTurn: turn + 120, objective: 'Let food, medicine and civilians through', reason: w ? 'Civilians are caught in the war.' : 'The people there need help.' }, `${A.name} Opens a Humanitarian Zone in ${nm(d, H)}`, `A protected zone opens around ${d.regions[r].name}, ${nm(d, H)}, guarded by ${say(n)} soldiers. Unrest there will fall as help arrives.`)
    }
    case 'no_fly': {
      const H = T ?? me
      const w = Object.values(d.wars).find((x) => x.active && !x.isCivilWar && [...x.attackerIds, ...x.defenderIds].includes(H))
      const enemy = w ? (w.attackerIds.includes(H) ? w.defenderIds : w.attackerIds).find((x) => d.entities[x]) ?? null : null
      const hostile = !!fighting(d, me, H)
      if (H !== me && !hostile) {
        if (opinionOf(d, H, me) < (enemy ? 0 : 20) && !areAllied(d, H, me)) refuse(`${nm(d, H)} does not agree to our aircraft over its territory. Without its consent, a war or a UN mandate, a no-fly zone would be an act of war.`)
      }
      if (already(d, me, 'no_fly', (o) => o.hostId === H)) refuse(`Our no-fly zone over ${nm(d, H)} is already in force.`)
      const n = planes(d, me, p.quantity, 60, 30)
      const against = hostile ? H : enemy && enemy !== me ? enemy : null
      if (against && !hostile) { adjustOpinion(d, against, me, -25); remember(d, against, me, 'threat', -20, `Closed the sky over ${nm(d, H)} to us`, turn); changeConduct(d, me, { aggression: 3 }) }
      const r = region ?? capitalRegion(d, H)!
      return begin({ kind, ownerId: me, hostId: H, foeId: against, regionIds: [r], aircraft: n, objective: `Keep ${against ? `aircraft of ${nm(d, against)}` : 'foreign military aircraft'} out of the sky over ${nm(d, H)}`, reason: 'Ordered by the government.' }, `${A.name} Declares a No-Fly Zone Over ${nm(d, H)}`, `${n} of our combat aircraft patrol the sky over ${nm(d, H)}.${against ? ` It is aimed at ${nm(d, against)}: its aircraft lose freedom of action in the war, and some may be shot down.${hostile ? '' : ` ${nm(d, against)} calls it a hostile act.`}` : ''}`)
    }
    case 'air_patrol': {
      const over = T ?? me
      if (over !== me && !sea) welcome(d, over, me, 20, 'our air patrols')
      const n = planes(d, me, p.quantity, 12, 4)
      const at = sea ? { seaId: sea, at: [SEA[sea].lon, SEA[sea].lat] as [number, number] } : { regionIds: [region ?? capitalRegion(d, over)!] }
      if (already(d, me, kind, (o) => (sea ? o.seaId === sea : o.regionIds[0] === at.regionIds?.[0]))) refuse('Our aircraft already patrol there.')
      const place = sea ? SEA[sea].name : d.regions[at.regionIds![0]].name
      return begin({ kind, ownerId: me, hostId: sea ? null : over, ...at, aircraft: n, objective: `Watch the sky over ${place}`, reason: 'Ordered by the government.' }, `${A.name} Begins Air Patrols Over ${place}`, `${n} fighter aircraft take turns in the sky over ${place}, day and night.`, { loud: 'medium' })
    }
    case 'recon': {
      const s = sea ?? (foe ? coastsOf(d, foe)[0] : null)
      const n = planes(d, me, p.quantity, 6, 2)
      const near = foe && !s ? neighboursOf(d, foe).find((x) => x === me || opinionOf(d, x, me) > 20) : null
      const r = near && foe ? borderRegions(d, near, foe)[0] : null
      if (!s && !r) refuse(foe ? `Our aircraft cannot get near ${nm(d, foe)}: it has no coast, and no neighbour lets us use its airspace.` : 'Where should the aircraft go?')
      if (already(d, me, kind, (o) => o.foeId === foe && o.seaId === s)) refuse('Our reconnaissance aircraft are already there.')
      if (foe) {
        adjustOpinion(d, foe, me, -2)
        const cov = d.sim!.nations[me].intel.coverage
        cov[foe] = Math.min(100, (cov[foe] ?? 0) + 6)
      }
      const place = s ? SEA[s].name : d.regions[r!].name
      return begin({ kind, ownerId: me, hostId: near ?? null, foeId: foe, seaId: s, regionIds: r ? [r] : [], ...(s ? { at: [SEA[s].lon, SEA[s].lat] as [number, number] } : {}), aircraft: n, untilTurn: turn + 120, objective: foe ? `Watch the movements of ${nm(d, foe)}` : `Watch ${place}`, reason: 'Ordered by the government.' }, `${A.name} Starts Reconnaissance Flights${foe ? ` Near ${nm(d, foe)}` : ''}`, `${n} aircraft fly over ${place}, in international airspace.${foe ? ` We know more about ${nm(d, foe)} than before.` : ''}`, { loud: 'medium', travel: false })
    }
    case 'air_deploy': case 'air_defence': {
      const H = T ?? me
      const shield = kind === 'air_defence'
      if (H !== me) welcome(d, H, me, 20, shield ? 'our air defence units' : 'our combat aircraft')
      const r = region && d.regions[region].controllerId === H ? region : capitalRegion(d, H)!
      const old = already(d, me, kind, (o) => o.regionIds[0] === r)
      if (old) refuse(`Our ${shield ? 'air defences' : 'aircraft'} are already in ${d.regions[r].name}.`)
      const w = Object.values(d.wars).find((x) => x.active && !x.isCivilWar && [...x.attackerIds, ...x.defenderIds].includes(H))
      const enemy = w ? (w.attackerIds.includes(H) ? w.defenderIds : w.attackerIds).find((x) => d.entities[x]) ?? null : null
      if (enemy && H !== me) adjustOpinion(d, enemy, me, -8)
      if (H !== me) adjustOpinion(d, H, me, 5)
      const n = shield ? troops(d, me, p.quantity, 600, 50) : 0
      const a = shield ? 0 : planes(d, me, p.quantity, 18, 4)
      return begin({ kind, ownerId: me, hostId: H, foeId: enemy, regionIds: [r], personnel: shield ? n : Math.min(a * 20, available(d, me).personnel), aircraft: a, objective: `Protect the airspace of ${H === me ? d.regions[r].name : nm(d, H)}`, reason: 'Ordered by the government.' }, `${A.name} Deploys ${shield ? 'Air Defences' : `${a} Combat Aircraft`} to ${H === me ? d.regions[r].name : nm(d, H)}`, shield ? `Air defence units with ${say(n)} soldiers go to ${d.regions[r].name}${H === me ? '' : `, ${nm(d, H)}`}.` : `${a} combat aircraft and their crews go to ${d.regions[r].name}, ${nm(d, H)}.`)
    }
    case 'exclusion': {
      const S = sea ?? refuse('In which sea?')
      if (!hasCoast(A) || A.military.equipment.ships < 10) refuse('An exclusion zone needs a navy that can guard it, and ours is too small.')
      const near = coastsOf(d, me).includes(S)
      const there = (d.sim!.navy?.fleets ?? []).some((f) => f.ownerId === me && !f.route.length && f.seaId === S)
      if (!near && !there) refuse(`We have no fleet in ${SEA[S].name} to guard such a zone. Send one first: "send a fleet to ${SEA[S].name}".`)
      if (already(d, me, kind, (o) => o.seaId === S)) refuse(`Our exclusion zone in ${SEA[S].name} is already in force.`)
      const war = Object.values(d.wars).some((w) => w.active && [...w.attackerIds, ...w.defenderIds].includes(me))
      if (!war) changeConduct(d, me, { aggression: 3, prestige: -2 })
      if (foe) adjustOpinion(d, foe, me, -10)
      return begin({ kind, ownerId: me, foeId: foe, seaId: S, at: [SEA[S].lon, SEA[S].lat], objective: foe ? `Keep the ships of ${nm(d, foe)} out` : 'Keep foreign ships out', reason: war ? 'We are at war.' : 'Ordered by the government.' }, `${A.name} Declares an Exclusion Zone in ${SEA[S].name}`, `Ships ${foe ? `of ${nm(d, foe)} ` : ''}that enter the zone in ${SEA[S].name} without permission risk being stopped or fired on.${war ? '' : ' As we are not at war, other governments see it as a breach of the freedom of the seas.'}`)
    }
    case 'sub_patrol': {
      const S = sea ?? refuse('To which sea?')
      if (!SUB_NAVIES.has(me) && !(A.built?.submarine ?? 0)) refuse('Our navy has no submarines. They can be built: "build 2 submarines".')
      if (already(d, me, kind, (o) => o.seaId === S)) refuse(`Our submarines are already in ${SEA[S].name}.`)
      return begin({ kind, ownerId: me, foeId: foe, seaId: S, at: [SEA[S].lon, SEA[S].lat], untilTurn: turn + 90, objective: foe ? `Watch the navy of ${nm(d, foe)}` : `Watch ${SEA[S].name} unseen`, reason: 'Ordered by the government.' }, `Submarines of ${A.name} Reported in ${SEA[S].name}`, `Our submarines patrol ${SEA[S].name} for about nine months. Other governments only see a rough area on their maps.`, { loud: 'medium' })
    }
    case 'dmz': {
      const other = T ?? me
      const pair = foe && foe !== other ? foe : null
      const mine = [other, pair].includes(me)
      const regions = region ? [region] : pair ? [...borderRegions(d, other, pair).slice(0, 6), ...borderRegions(d, pair, other).slice(0, 6)] : []
      if (!regions.length) refuse(pair ? `${nm(d, other)} and ${nm(d, pair)} have no common land border.` : 'Which region?')
      const w = pair ? fighting(d, other, pair) : null
      if (w && !((w.ceasefireUntil ?? -1) > turn)) refuse(`${nm(d, other)} and ${nm(d, pair)} are fighting. A demilitarized zone needs a ceasefire first.`)
      for (const x of [other, pair]) {
        if (!x || x === me) continue
        const op = opinionOf(d, x, me)
        if (op < (mine ? -15 : 10)) refuse(`${nm(d, x)} does not agree (its opinion of us is ${Math.round(op)}). Such a zone needs the consent of ${mine ? 'both sides' : 'both countries, who must trust us as the mediator'}.`)
      }
      if (activeOps(d).some((o) => o.kind === 'dmz' && o.regionIds.some((r) => regions.includes(r)))) refuse('That area is already demilitarized.')
      // Troops standing there leave.
      for (const o of [...activeOps(d)]) if (['border', 'staging'].includes(o.kind) && o.regionIds.some((r) => regions.includes(r))) endOp(d, o, turn, 'The area became a demilitarized zone.')
      if (pair) { adjustOpinion(d, other, pair, 6); adjustOpinion(d, pair, other, 6) }
      changeConduct(d, me, { prestige: 2 })
      const place = pair ? `along the border between ${nm(d, other)} and ${nm(d, pair)}` : `in ${d.regions[regions[0]].name}`
      return begin({ kind, ownerId: me, hostId: other, foeId: pair, regionIds: regions, objective: 'Keep armed forces and fortifications out of the area', reason: pair ? 'Both sides agreed.' : 'Ordered by the government.' }, `Demilitarized Zone ${pair ? `Between ${nm(d, other)} and ${nm(d, pair)}` : `in ${d.regions[regions[0]].name}`}`, `A demilitarized zone is set up ${place}: ${regions.length} region${regions.length > 1 ? 's' : ''} without troops or fortifications.`, { travel: false })
    }
    case 'un_admin': {
      const owner = T ?? refuse('Which territory?')
      const regions = (region ? [region] : Object.values(d.regions).filter((r) => r.countryId === owner && (r.controllerId === me || owner === me)).map((r) => r.id)).filter((r) => d.regions[r].controllerId === me)
      if (!regions.length) refuse(`We do not hold ${region ? d.regions[region].name : `any land of ${nm(d, owner)}`}, so we cannot hand it to the UN. Another way is a resolution: "propose a UN resolution for peacekeepers in ${nm(d, owner)}".`)
      if (!region && owner === me) refuse('Which region of ours should the UN administer?')
      if (regions.some((r) => d.regions[r].isCapitalRegion) && owner === me) refuse('Not our own capital.')
      if (owner !== me && fighting(d, me, owner)) refuse(`We are at war with ${nm(d, owner)}. The UN takes over an area only after the fighting has stopped.`)
      const l = activeOps(d).find((o) => o.kind === 'un_admin' && o.regionIds.some((r) => regions.includes(r)))
      if (l) refuse('The UN already administers that area.')
      const body = `The United Nations takes over the administration of ${regions.slice(0, 3).map((r) => d.regions[r].name).join(', ')}${regions.length > 3 ? ` and ${regions.length - 3} more regions` : ''}.${owner !== me ? ` Our troops leave, and the land remains part of ${nm(d, owner)}.` : ' It remains part of our country.'}`
      const out = begin({ kind, org: 'UN', ownerId: me, hostId: owner, regionIds: regions, untilTurn: turn + 360, objective: 'Govern the area until its people can do so themselves', reason: `Agreed between ${A.name} and the United Nations.` }, `UN to Administer ${regions.length === 1 ? d.regions[regions[0]].name : `Parts of ${nm(d, owner)}`}`, body, { travel: false })
      if (owner !== me) for (const r of regions) transferRegion(d, r, owner, turn)
      changeConduct(d, me, { prestige: 4, aggression: -4 })
      return out
    }
    case 'occupation': {
      const stage = Number(stage0 ?? 1)
      const owner = T && T !== me ? T : null
      const o = activeOps(d).find((x) => x.kind === 'occupation' && x.ownerId === me && (region ? x.regionIds.includes(region) : !owner || x.hostId === owner))
      if (!o) refuse(owner || region ? `We do not occupy ${region ? d.regions[region].name : `any land of ${nm(d, owner)}`}. ${stage === 2 ? 'Checkpoints' : 'An administration'} can only be set up on land our army controls.` : 'We do not occupy any foreign land.')
      if ((o.stage ?? 0) >= stage) refuse(stage === 2 ? 'Our checkpoints are already there.' : 'Our administration is already in place.')
      if (stage === 2 && (o.stage ?? 0) < 1) note(o, turn, 'An administration runs the occupied land.')
      o.stage = stage
      const text = stage === 2 ? 'Checkpoints control the roads.' : 'An occupation administration runs courts, supplies and services.'
      note(o, turn, text)
      const cost = Math.round(o.regionIds.length * 4e7)
      A.economy.treasuryUsd -= cost
      for (const r of o.regionIds) d.regions[r].unrest = Math.max(0, d.regions[r].unrest - (stage === 2 ? 3 : 6))
      tellOp(d, o, turn, stage === 2 ? `${A.name} Sets Up Checkpoints in Occupied ${nm(d, o.hostId)}` : `${A.name} Sets Up an Administration in Occupied ${nm(d, o.hostId)}`, `${text} The land still belongs to ${nm(d, o.hostId)} under international law.`, 'medium')
      return `${text} This covers ${whereText(d, o)}, and cost ${usdText(cost)}. Unrest there falls. The land still belongs to ${nm(d, o.hostId)}: only an annexation or a treaty can change that.`
    }
    default: return refuse('That operation starts by another order, such as "declare war" or "send a fleet".')
  }
}

registerOrders(
  {
    kind: 'operation', category: 'military', importance: 'major',
    prompt: 'operation|<kind>;<region id>;<sea id>;<opponent country id>;<partner country id> (target = host country, quantity = soldiers or aircraft; leave unknown parts empty; kinds: border, staging, reinforcement, coalition, joint, advisory, training, observers, monitoring, corridor, no_fly, air_patrol, recon, air_deploy, air_defence, exclusion, sub_patrol, dmz, un_admin, occupation): start a military operation',
    parse: (t, h) => { const x = readOperation(t, h); return x?.kind === 'operation' ? x.wish : null },
    label: (p, w) => {
      const [kind, region, sea, foe] = p.detail.split(';')
      const k = KIND[kind as OpKind]?.label ?? 'Operation'
      const place = sea ? SEA[sea]?.name : region ? w.regions[region]?.name : nm(w, p.target ?? foe)
      return withArticles(`${k}${kind === 'border' ? ` with ${nm(w, foe)}` : place ? `: ${place}` : ''}${p.quantity ? ` (${say(p.quantity)})` : ''}`)
    },
    headline: (_p, _w, A) => `${A} Orders a Military Operation`, // replaced by the operation's own (playerOrders.ts)
    apply: launch,
  },
  {
    kind: 'end_operation', category: 'military', importance: 'medium',
    prompt: 'end_operation|<operation id>: end one of our operations and bring the forces home',
    parse: (t, h) => { const x = readOperation(t, h); return x?.kind === 'end_operation' ? { detail: x.wish.detail, target: x.wish.target } : null },
    label: (p, w) => { const l = p.detail.split(',').map((id) => activeOps(w).find((o) => o.id === id)).filter((o): o is Operation => !!o); return l.length ? `End: ${l.map((o) => opTitle(w, o)).slice(0, 3).join('; ')}` : 'End an operation' },
    headline: (_p, _w, A) => `${A} Ends a Military Operation`,
    apply: (d, id, p, turn) => {
      if (p.detail === 'none:coalition') refuse(`We have no troops on a mission in ${nm(d, p.target)}. A permanent base there ends by cancelling the base agreement.`)
      if (p.detail.startsWith('none:')) refuse(`We have no such operation running (${KIND[p.detail.slice(5) as OpKind]?.label.toLowerCase() ?? 'operation'}).`)
      const l = p.detail.split(',').map((x) => activeOps(d).find((o) => o.id === x && o.ownerId === id && running(o))).filter((o): o is Operation => !!o)
      if (!l.length) refuse('That operation is already over.')
      const out = l.map((o) => {
        const title = opTitle(d, o)
        if (o.kind === 'occupation') {
          const back = o.regionIds.length
          const x = goHome(d, o, turn)
          endOp(d, o, turn, 'Ended by order of the government.', { home: false })
          for (const r of x.regionIds) if (d.regions[r]?.controllerId === id) transferRegion(d, r, o.hostId!, turn)
          if (o.hostId) adjustOpinion(d, o.hostId, id, 10)
          changeConduct(d, id, { aggression: -3, prestige: 2 })
          return `Our troops leave ${back} region${back === 1 ? '' : 's'}, which ${back === 1 ? 'returns' : 'return'} to ${nm(d, o.hostId)}. ${say(o.personnel)} soldiers are home in about ${daysTo(x, turn)} days`
        }
        if (o.kind === 'border' && o.foeId) adjustOpinion(d, o.foeId, id, 4)
        endOp(d, o, turn, 'Ended by order of the government.')
        const days = daysTo(o, turn)
        tellOp(d, o, turn, `${d.entities[id].name} Ends ${o.kind === 'dmz' || o.kind === 'no_fly' || o.kind === 'exclusion' ? `the ${title.replace(/^.*'s? /, '')}` : `Its ${KIND[o.kind].label.toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}${o.hostId && o.hostId !== id ? ` in ${nm(d, o.hostId)}` : ''}`}`, `${title}: ${o.status === 'returning' ? `the forces are going home and arrive in about ${days} days` : 'it has ended'}.`, 'medium')
        return `${title}: ${o.status === 'returning' ? `${o.personnel ? `${say(o.personnel)} soldiers` : `${o.aircraft} aircraft`} set out for home and arrive in about ${days} days` : 'ended'}`
      })
      return `${out.join('. ')}. The record is kept in the archive of Military Operations.`
    },
  },
)
export const orderFor = (o: Operation): string | null => (['invasion', 'offensive', 'civil_war', 'fleet', 'occupation', 'withdrawal'].includes(o.kind) || !running(o) ? null : `end_operation|${o.id}`)
