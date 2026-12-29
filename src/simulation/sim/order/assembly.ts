import type { UnKind, UnOfficer, UnResolution, UnSession, UnSessionKind, UnSpeech, UnStance, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { adjustOpinion } from '../../modules/diplomacy'
import { withArticles } from '../../modules/news'
import { turnToDate } from '../../gameDate'
import { registerUpgrade } from '../core'
import { clamp, hash01, nextSimId, round } from '../ids'
import { opinionOf } from '../negotiation'
import { generateName, leaderOffice, minister, yearOf } from '../people'
import { areAllied, changeConduct, conductOf, nearness } from '../relations'
import { heat, sameBloc } from './blocs'
import { listed, living, nameOf, orderOf, tell, type Round } from './base'
import { leaderOf } from './leaders'
import { compose, stanceOf } from './speech'
import { councilOf, feel, fund, isBinding, membersOf, permanent, poorest, positionOn, realSeats, unGroup, unOf, type Count, type UnGroup } from './un'

/**
 * Life inside the United Nations: who sits where, who represents whom, who
 * presides, and the meetings in which governments debate. A meeting costs
 * nothing until someone has a reason to speak: only then is one speech
 * written, from that government's own position (order/speech.ts).
 */

// ------------------------------------------------------------- delegations
/** May sit in the hall and speak, but not vote. */
export const OBSERVERS = ['VAT', 'PSE']
export type SeatStatus = 'member' | 'observer' | 'guest' | 'gone'
export const statusOf = (state: WorldState, id: string): SeatStatus => (!living(state, id) ? 'gone' : unOf(state)?.memberIds.includes(id) ? 'member' : OBSERVERS.includes(id) ? 'observer' : 'guest')
const RANK: Record<SeatStatus, number> = { member: 0, observer: 1, guest: 2, gone: 3 }
/** Everyone in the hall, front row first. Members sit in English alphabetical
 *  order, starting from a country drawn by lot each year, as in New York.
 *  Observers and guests without a vote sit behind them. */
export function seating(state: WorldState): { id: string; status: SeatStatus }[] {
  const all = Object.keys(state.entities).map((id) => ({ id, status: statusOf(state, id), name: state.entities[id].name })).sort((a, b) => RANK[a.status] - RANK[b.status] || a.name.localeCompare(b.name, 'en'))
  const n = all.filter((x) => x.status === 'member').length
  const first = Math.floor(hash01(`seat|${assemblyNo(state)}`) * n)
  return [...all.slice(first, n), ...all.slice(0, first), ...all.slice(n)].map(({ id, status }) => ({ id, status }))
}
export const assemblyNo = (state: WorldState): number => orderOf(state).un.assembly ?? sessionNo(state.turn)
/** The yearly session opens in September; the 81st did in 2026. */
function sessionNo(turn: number): number { const d = turnToDate(turn); return d.getUTCFullYear() - 1945 - (d.getUTCMonth() < 8 ? 1 : 0) }

export interface Delegate { name: string; title: string; gender: 'm' | 'f'; real: boolean }
/** Permanent representatives known to be in office at the end of 2026. */
const ENVOYS: Record<string, [string, 'm' | 'f']> = { USA: ['Mike Waltz', 'm'], RUS: ['Vassily Nebenzia', 'm'], CHN: ['Fu Cong', 'm'], FRA: ['Jérôme Bonnafont', 'm'], ISR: ['Danny Danon', 'm'], IND: ['Parvathaneni Harish', 'm'], PAK: ['Asim Iftikhar Ahmad', 'm'], UKR: ['Andrii Melnyk', 'm'], IRN: ['Amir Saeid Iravani', 'm'], JPN: ['Kazuyuki Yamazaki', 'm'], PSE: ['Riyad Mansour', 'm'] }
const known = new Map<string, Delegate>()
/** The ambassador to the UN. A posting lasts about four years. */
export function ambassadorOf(state: WorldState, id: string, turn = state.turn): Delegate {
  const post = Math.floor(turn / 487 + hash01(`${id}|posting`))
  const key = `${id}|${post}|${state.entities[id]?.name}`
  const hit = known.get(key)
  if (hit) return hit
  const title = OBSERVERS.includes(id) ? 'Permanent Observer to the UN' : unOf(state)?.memberIds.includes(id) ? 'Permanent Representative to the UN' : 'Envoy in New York'
  const real = post === 0 && yearOf(0) >= 2026 ? ENVOYS[id] : undefined
  const gender = real?.[1] ?? (hash01(`${key}|g`) < 0.32 ? 'f' : 'm')
  const d: Delegate = { name: real?.[0] ?? generateName(state, id, `un|${id}|${post}`, gender), title, gender, real: !!real }
  if (known.size > 1200) known.clear()
  known.set(key, d)
  return d
}
/** Who takes the floor: the leader in the general debate, the foreign
 *  minister when the own country is at stake, otherwise the ambassador. */
export function speakerFor(state: WorldState, id: string, x: UnSession | null): { name: string; role: string } {
  const e = state.entities[id]
  if (x?.kind === 'general') { const p = leaderOf(state, id); if (p) return { name: p.name, role: p.title }; const g = e.government; return leaderOffice(e) === 'hog' && g.headOfGovernment ? { name: g.headOfGovernment, role: g.headOfGovernmentTitle ?? 'Head of government' } : { name: g.headOfState, role: g.headOfStateTitle ?? 'Head of state' } }
  if (x?.aboutIds.includes(id)) { const m = minister(state, id, 'foreign'); if (m) return { name: m.name, role: m.title } }
  const a = ambassadorOf(state, id)
  return { name: a.name, role: a.title }
}

// ----------------------------------------------------------------- offices
const ROTATION: UnGroup[] = ['Asia-Pacific', 'Eastern European', 'Latin American and Caribbean', 'African', 'Western European and other']
const REAL_PRESIDENTS: Record<number, [string, string, 'm' | 'f']> = { 80: ['Annalena Baerbock', 'DEU', 'f'], 81: ['Khalilur Rahman', 'BGD', 'm'] }
/** The presidency goes round the five regional groups, a year each. */
function electPresident(state: WorldState, no: number, turn: number): UnOfficer {
  const r = REAL_PRESIDENTS[no]
  if (r && living(state, r[1])) return { name: r[0], countryId: r[1], gender: r[2], since: turn, real: true }
  const group = ROTATION[(((no - 81) % 5) + 5) % 5]
  const perm = permanent(state)
  const fit = (g: UnGroup | null) => membersOf(state).filter((id) => !perm.includes(id) && (!g || unGroup(state, id) === g)).map((id) => ({ id, v: conductOf(state, id).prestige * 0.3 + doctrineFor(state.entities[id]).diplomacy * 30 + hash01(`${id}|pga|${no}`) * 45 })).sort((a, b) => b.v - a.v)
  const id = (fit(group)[0] ?? fit(null)[0]).id
  const gender = hash01(`${id}|pga|${no}|g`) < 0.4 ? 'f' : 'm'
  return { name: generateName(state, id, `pga|${no}`, gender), countryId: id, gender, since: turn, real: false }
}
export const presidentTitle = (p: { gender: 'm' | 'f' } | undefined): string => (p?.gender === 'f' ? 'Madam President' : 'Mr President')
/** Candidates for Secretary-General at the end of 2026. */
const CANDIDATES: [string, string, 'm' | 'f'][] = [['Rebeca Grynspan', 'CRI', 'f'], ['Lana Nusseibeh', 'ARE', 'f'], ['Rafael Grossi', 'ARG', 'm'], ['Olara Otunnu', 'UGA', 'm'], ['Feridun Sinirlioğlu', 'TUR', 'm']]
/** The Council recommends whoever its permanent members mind least. */
function chooseChief(state: WorldState, turn: number): UnOfficer {
  const early = yearOf(turn) <= 2028
  const perm = permanent(state)
  const mind = (id: string) => Math.min(...perm.map((p) => feel(state, p, id)), 1) + hash01(`${id}|sg|${yearOf(turn)}`) * 0.25
  const list = early ? CANDIDATES.filter(([, id]) => living(state, id)) : []
  const no = assemblyNo(state)
  const ids = list.length ? list.map((x) => x[1]) : membersOf(state).filter((id) => !perm.includes(id) && doctrineFor(state.entities[id]).diplomacy > 0.5)
  const id = [...ids].sort((a, b) => mind(b) - mind(a))[0] ?? membersOf(state)[0]
  const real = list.find((x) => x[1] === id)
  const gender = real?.[2] ?? (hash01(`${id}|sg|${no}|g`) < 0.5 ? 'f' : 'm')
  return { name: real?.[0] ?? generateName(state, id, `sg|${no}`, gender), countryId: id, gender, since: turn, real: !!real, terms: 1 }
}
export function advanceOffices(r: Round): void {
  const { state, turn } = r
  const u = r.order.un
  const no = sessionNo(turn)
  if (!u.president || u.assembly !== no || !living(state, u.president.countryId)) {
    const first = !u.president
    const p = electPresident(state, no, turn)
    u.president = p
    const opened = u.assembly !== no
    u.assembly = no
    if (!first && opened) {
      openSession(state, 'general', [], p.countryId, turn)
      tell(state, turn, `${p.name} Opens the ${ordinal(no)} Session of the UN General Assembly`, `${p.name} of ${nameOf(state, p.countryId)} presides over the General Assembly for the next year. The general debate begins: heads of state and government speak about their worries and their neighbours.`, [p.countryId], { category: 'diplomacy', importance: 'medium', historyCategory: 'organization', causes: ['The yearly change of presidency'] })
    }
  }
  const c = u.chief
  const years = c ? (turn - c.since) / 121.75 : 0
  if (!c || (c.acting ? turnToDate(turn).getUTCMonth() >= 2 || years > 0.5 : years >= 5 * (c.terms ?? 1))) {
    if (c && !c.acting && (c.terms ?? 1) < 2 && permanent(state).every((p) => feel(state, p, c.countryId) > -0.5)) { c.terms = 2; return }
    const n = chooseChief(state, turn)
    u.chief = n
    tell(state, turn, `${n.name} Becomes Secretary-General of the United Nations`, `On the recommendation of the Security Council, the General Assembly has appointed ${n.name} of ${nameOf(state, n.countryId)} for five years.${c ? ` ${n.gender === 'f' ? 'She' : 'He'} takes over from ${c.name}.` : ''}`, [n.countryId], { category: 'diplomacy', importance: 'major', historyCategory: 'organization', causes: ['Agreement among the permanent members'] })
  }
}
export const ordinal = (n: number): string => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`

registerUpgrade(27, (state) => {
  const org = unOf(state)
  if (!org?.active) return
  // The Holy See is an observer, not a member.
  org.memberIds = org.memberIds.filter((id) => id !== 'VAT')
  const u = orderOf(state).un
  const year = yearOf(state.turn)
  if (state.turn === 0 && !u.resolutions.length) realSeats(state, year)
  if (!u.terms) { u.terms = Object.fromEntries(u.seats.map((id, i) => [id, year + (i % 2)])); u.seatYear = year }
  u.sessions ??= []
  u.assembly ??= sessionNo(state.turn)
  u.president ??= electPresident(state, u.assembly, state.turn)
  if (!u.chief) u.chief = year === 2027 && turnToDate(state.turn).getUTCMonth() < 2 ? { name: 'Catherine Pollard', countryId: 'GUY', gender: 'f', since: state.turn, real: true, acting: true } : year === 2026 ? { name: 'António Guterres', countryId: 'PRT', gender: 'm', since: state.turn - 1100, real: true, terms: 2 } : chooseChief(state, state.turn)
})

// ---------------------------------------------------------------- meetings
export interface SessionType { name: string; hint: string; council: boolean; /** Countries it must be about. */ min: 0 | 1 | 2; about: string; /** The question on which governments take sides. */ kind: UnKind }
export const SESSION: Record<UnSessionKind, SessionType> = {
  general: { name: 'General debate', hint: 'Leaders speak about whatever worries them most', council: false, min: 0, about: '', kind: 'development' },
  emergency: { name: 'Emergency meeting of the Security Council', hint: 'A crisis that cannot wait', council: true, min: 1, about: 'on', kind: 'condemn' },
  security: { name: 'International security', hint: 'Tension between countries, or one that worries its neighbours', council: false, min: 1, about: 'and', kind: 'condemn' },
  economy: { name: 'Conference on economic development', hint: 'Growth, debt and help for poor countries', council: false, min: 0, about: 'in', kind: 'development' },
  climate: { name: 'Climate change conference', hint: 'Common targets and who pays', council: false, min: 0, about: '', kind: 'climate' },
  humanitarian: { name: 'Humanitarian emergency session', hint: 'Help for people in need', council: false, min: 1, about: 'in', kind: 'humanitarian' },
  territory: { name: 'Territorial dispute', hint: 'Two countries that claim the same land or water', council: false, min: 2, about: 'between', kind: 'talks' },
  sanctions: { name: 'Meeting on sanctions', hint: 'Whether to put pressure on a country', council: true, min: 1, about: 'against', kind: 'sanctions' },
  nuclear: { name: 'Nuclear non-proliferation', hint: 'Who may have what, and how it is checked', council: false, min: 0, about: 'and', kind: 'nonproliferation' },
}
export const sessionsOf = (state: WorldState): UnSession[] => state.sim?.order?.un.sessions ?? []
export const openSessions = (state: WorldState): UnSession[] => sessionsOf(state).filter((x) => x.closedTurn === null)
export const draftsIn = (state: WorldState, x: UnSession): UnResolution[] => (state.sim?.order?.un.resolutions ?? []).filter((d) => d.sessionId === x.id)
/** Who may take part: members of the body, those it is about and guests. */
export const takesPart = (state: WorldState, x: UnSession): string[] => [...new Set([...(x.council ? councilOf(state) : [...membersOf(state), ...OBSERVERS.filter((id) => living(state, id))]), ...x.aboutIds, ...x.invited])].filter((id) => living(state, id))
const warOf = (state: WorldState, ids: string[]) => Object.values(state.wars).find((w) => w.active && ids.length > 1 && ids.every((i) => w.attackerIds.includes(i) || w.defenderIds.includes(i)))
/** The question a meeting is about, in the form governments can judge. */
export function question(state: WorldState, x: UnSession): UnResolution {
  const real = draftsIn(state, x).filter((d) => d.passed === null)
  if (real.length) return real[real.length - 1]
  const kind: UnKind = x.kind === 'emergency' || x.kind === 'security' ? (warOf(state, x.aboutIds) ? 'ceasefire' : x.aboutIds.length > 1 ? 'talks' : 'condemn') : SESSION[x.kind].kind
  return { id: x.id, no: 0, kind, council: x.council, proposerId: x.callerId, subjectIds: x.aboutIds, title: x.title, why: '', turn: x.turn, voteTurn: x.closesTurn, pledges: {}, votes: {}, passed: null, vetoedBy: [], effect: null }
}
/** What the president is called in this meeting, and who that is. */
export function chairOf(state: WorldState, council: boolean): { name: string; countryId: string; gender: 'm' | 'f' } {
  if (!council) { const p = orderOf(state).un.president; if (p) return p }
  // The Council's presidency changes every month, in alphabetical order.
  const l = councilOf(state).sort((a, b) => nameOf(state, a).localeCompare(nameOf(state, b)))
  const d = turnToDate(state.turn)
  const id = l[(d.getUTCFullYear() * 12 + d.getUTCMonth()) % Math.max(1, l.length)] ?? 'USA'
  const a = ambassadorOf(state, id)
  return { name: a.name, countryId: id, gender: a.gender }
}
const say = (x: UnSession, turn: number, text: string) => { x.chair.push({ turn, text: withArticles(text) }); if (x.chair.length > 24) x.chair.splice(1, x.chair.length - 24) }
const agendaFor = (state: WorldState, kind: UnSessionKind, ids: string[]): string[] => {
  const [A, B] = ids.map((i) => nameOf(state, i))
  const war = warOf(state, ids)
  const l: Record<UnSessionKind, string[]> = {
    general: ['Statements by heads of state and government', 'Report of the Secretary-General'],
    emergency: war ? [`The war between ${A} and ${B}`, 'Protection of civilians', 'Ways to a ceasefire'] : [`The situation in ${A}`, 'Threats to international peace', 'Possible measures of the Council'],
    security: B ? [`The tension between ${A} and ${B}`, 'Steps that build trust'] : [`The conduct of ${A}`, 'The concerns of its neighbours'],
    economy: ['The state of the world economy', A ? `Needs of ${A}` : 'Debt of the poorest countries', 'Who can contribute'],
    climate: ['Emissions and targets', 'Money for countries that already suffer', 'The future of oil and gas'],
    humanitarian: [`The need in ${A}`, 'Access for aid workers', 'Pledges'],
    territory: [`Claims of ${A} and ${B}`, 'International law', 'A place and a date for talks'],
    sanctions: [`The conduct of ${A}`, 'The effect of sanctions on its people', 'What it would take to lift them'],
    nuclear: [A ? `The programme of ${A}` : 'The state of the Non-Proliferation Treaty', 'Inspections', 'Duties of the nuclear powers'],
  }
  return l[kind]
}
export function openSession(state: WorldState, kind: UnSessionKind, aboutIds: string[], callerId: string, turn: number, council = SESSION[kind].council, title?: string): UnSession {
  const u = orderOf(state).un
  const list = (u.sessions ??= [])
  const t = SESSION[kind]
  const N = aboutIds.map((i) => nameOf(state, i))
  const name = kind === 'emergency' && !council ? 'Emergency session of the General Assembly' : kind === 'sanctions' && !council ? 'Debate on sanctions' : t.name
  const x: UnSession = {
    id: nextSimId(state, 'UNS'), no: list.reduce((a, s) => Math.max(a, s.no), 0) + 1, kind, council, aboutIds, callerId, turn, closedTurn: null, closesTurn: turn + (council ? 15 : 20),
    title: title ?? (kind === 'general' ? `General debate of the ${ordinal(assemblyNo(state))} session` : N.length ? `${name}${t.about === 'and' ? ':' : ` ${t.about}`} ${N.length > 1 ? listed(N) : N[0]}` : name),
    agenda: agendaFor(state, kind, aboutIds), invited: [], queue: [], speeches: [], chair: [], outcome: null,
  }
  say(x, turn, `${x.council ? 'The meeting of the Security Council' : 'The meeting'} is called to order. On the agenda: ${x.agenda[0][0].toLowerCase()}${x.agenda[0].slice(1)}.`)
  list.push(x)
  // Older meetings keep their record, but not every word.
  if (list.length > 40) list.splice(0, list.length - 40)
  for (const s of list.slice(0, -12)) if (s.closedTurn !== null) { if (s.speeches.length > 3) s.speeches = s.speeches.slice(0, 3); if (s.chair.length > 2) s.chair = s.chair.slice(-2) }
  return x
}
const TOPIC: Record<UnKind, UnSessionKind> = { condemn: 'security', ceasefire: 'emergency', sanctions: 'sanctions', peacekeepers: 'emergency', humanitarian: 'humanitarian', nonproliferation: 'nuclear', health: 'humanitarian', passage: 'security', talks: 'territory', climate: 'climate', development: 'economy' }
/** Every draft is debated: in a meeting already open on the matter, or a new one. */
export function debate(state: WorldState, x: UnResolution, turn: number): void {
  const about = x.subjectIds.filter((i) => state.entities[i])
  let s = openSessions(state).find((z) => z.council === x.council && z.kind !== 'general' && (about.length ? about.some((i) => z.aboutIds.includes(i)) : z.kind === TOPIC[x.kind]))
  s ??= openSession(state, TOPIC[x.kind], about, x.proposerId, turn, x.council, about.length && x.kind !== 'health' && x.kind !== 'passage' ? undefined : x.title)
  x.sessionId = s.id
  s.closesTurn = Math.max(s.closesTurn, x.voteTurn)
  say(s, turn, `${nameOf(state, x.proposerId)} has submitted a draft resolution: “${x.title}”.`)
}
export function moveDebate(state: WorldState, x: UnResolution, turn: number): void {
  const s = sessionsOf(state).find((z) => z.id === x.sessionId)
  if (s && !s.speeches.length && draftsIn(state, s).length === 1) orderOf(state).un.sessions = sessionsOf(state).filter((z) => z !== s)
  debate(state, x, turn)
}
const interestCache = (state: WorldState, x: UnSession) => {
  const q = question(state, x)
  return (id: string): { v: number; stance: UnStance } => {
    const e = state.entities[id]
    const p = positionOn(state, q, id)
    if (x.kind === 'general') { const w = Object.values(state.wars).some((z) => z.active && (z.attackerIds.includes(id) || z.defenderIds.includes(id))); return { v: Math.log10(Math.max(1e8, e.economy.gdpUsd)) - 9.6 + (w ? 1.6 : 0) + (permanent(state).includes(id) ? 0.8 : 0) + hash01(`${x.id}|${id}`) * 1.5, stance: 'neutral' } }
    const near = Math.max(0, ...x.aboutIds.map((a) => (a === id || !state.entities[a] ? 0 : nearness(e, state.entities[a]))))
    const trade = state.sim!.nations[id]?.trade
    const deals = x.aboutIds.some((a) => trade?.importPartners.slice(0, 3).includes(a))
    const v = (x.aboutIds.includes(id) ? 3.5 : 0) + (q.proposerId === id ? 2.5 : 0) + Math.abs(p.score) * 1.1 + near * 1.5 + (deals ? 0.5 : 0) + (x.aboutIds.some((a) => a !== id && areAllied(state, id, a)) ? 0.5 : 0) + (permanent(state).includes(id) ? (x.council ? 0.7 : 0.3) : 0) + clamp(Math.log10(Math.max(1e8, e.economy.gdpUsd)) - 11, -0.6, 1.4) * 0.5 + (x.invited.includes(id) ? 1.5 : 0)
    return { v, stance: stanceOf(p.score) }
  }
}
/** Who still has a reason to speak, most interested first. */
export function wantsFloor(state: WorldState, x: UnSession): { id: string; v: number; stance: UnStance }[] {
  const said = new Set(x.speeches.map((s) => s.countryId))
  const f = interestCache(state, x)
  const least = x.council ? 0.6 : 1.6
  const l = takesPart(state, x).filter((id) => !said.has(id) && id !== state.playerEntityId).map((id) => ({ id, ...f(id) })).sort((a, b) => b.v - a.v)
  // In a quiet debate the few who care most still open it.
  return l.filter((z, i) => z.v >= least || (i + said.size < 5 && z.v >= 0.8))
}
export const MAX_SPEECHES = 14
/** A government takes the floor. Its words move those who have not made up
 *  their minds, a little; how much depends on its standing. */
export function speak(state: WorldState, x: UnSession, id: string, turn: number, text: string | null = null, stance: UnStance | null = null): UnSpeech {
  const q = question(state, x)
  const own = positionOn(state, q, id)
  const st = stance ?? (x.kind === 'general' ? 'neutral' : stanceOf(own.score))
  const who = speakerFor(state, id, x)
  const s: UnSpeech = { id: nextSimId(state, 'UNT'), turn, countryId: id, speaker: who.name, role: who.role, stance: st, text: text ?? compose(state, x, q, id, st, own), draftId: q.id === x.id ? null : q.id }
  x.queue = x.queue.filter((z) => z.id !== id)
  x.speeches.push(s)
  const c = chairOf(state, x.council)
  say(x, turn, `${c.countryId === id ? 'I shall now make a statement in my national capacity.' : `I give the floor to the distinguished representative of ${nameOf(state, id)}.`}`)
  if (st !== 'neutral') {
    const sign = st === 'for' ? 1 : -1
    const first = x.speeches.filter((z) => z.countryId === id).length === 1
    if (first && q.id !== x.id) q.mood = round(clamp((q.mood ?? 0) + sign * 0.03 * (conductOf(state, id).prestige / 60), -0.12, 0.12), 3)
    const against = ['condemn', 'sanctions', 'nonproliferation'].includes(q.kind)
    if (first && against) for (const a of x.aboutIds) if (a !== id && living(state, a)) adjustOpinion(state, a, id, -sign * 1.5)
    if (first && q.kind === 'humanitarian' && st === 'for') for (const a of x.aboutIds) if (a !== id && living(state, a)) adjustOpinion(state, a, id, 1)
  }
  return s
}
/** The president calls the next speaker: the list first, then whoever has
 *  most at stake. Null when nobody wants to speak. */
export function nextSpeaker(state: WorldState, x: UnSession, turn: number): UnSpeech | null {
  while (x.queue.length) {
    const n = x.queue[0]
    if (!living(state, n.id)) { x.queue.shift(); continue }
    if (n.id === state.playerEntityId && !n.text) return null
    return speak(state, x, n.id, turn, n.text, n.stance)
  }
  if (x.speeches.length >= MAX_SPEECHES) return null
  const w = wantsFloor(state, x)
  // Not only one side: after two voices for one view, the other is heard.
  const last = x.speeches.slice(-2).map((s) => s.stance)
  const other = last.length === 2 && last[0] === last[1] ? w.find((z) => z.stance !== last[0] && z.v > (w[0]?.v ?? 0) * 0.45) : undefined
  const pick = other ?? w[0]
  return pick ? speak(state, x, pick.id, turn) : null
}
/** The result of a vote is read out in the hall. */
export function announce(state: WorldState, x: UnResolution, c: Count, turn: number): void {
  const s = sessionsOf(state).find((z) => z.id === x.sessionId)
  if (!s) return
  say(s, turn, `The result of the vote on “${x.title}”: ${c.yes.length} in favour, ${c.no.length} against, ${c.abstain.length} abstentions${c.absent.length ? `, ${c.absent.length} not present` : ''}. ${x.passed ? `The draft is adopted as resolution ${x.no}${isBinding(x) ? ' and binds all members' : '. It is a recommendation'}.` : c.veto.length ? `Owing to the negative vote of ${listed(c.veto.map((v) => nameOf(state, v)))}, a permanent member, the draft is not adopted.`.replace(/, a permanent member/, c.veto.length > 1 ? ', permanent members' : ', a permanent member') : 'The draft is not adopted.'}`)
}
/** The president sums up. Without a vote, a debate still leaves a mark. */
export function closeSession(state: WorldState, x: UnSession, turn: number, r: Round | null = null): string {
  const voted = draftsIn(state, x).filter((d) => d.passed !== null)
  const n = (s: UnStance) => x.speeches.filter((z) => z.stance === s)
  const [pro, con] = [n('for'), n('against')]
  const [a, b] = x.aboutIds
  let text: string
  if (voted.length) text = voted.length === 1 ? `${voted[0].passed ? 'Adopted' : 'Not adopted'}: ${voted[0].title}` : `${voted.filter((d) => d.passed).length} of ${voted.length} drafts adopted`
  else if (!x.speeches.length) text = 'Nobody asked for the floor'
  else if (x.kind === 'general') text = `${x.speeches.length} leaders spoke`
  else {
    const ahead = pro.length > con.length * 1.5
    const q = question(state, x).kind
    text = `${pro.length} spoke for and ${con.length} against`
    if (ahead && (q === 'condemn' || q === 'sanctions' || q === 'nonproliferation') && a && living(state, a)) { changeConduct(state, a, { prestige: -2 }); text += `; ${nameOf(state, a)} stands more alone than before` }
    else if (ahead && (q === 'talks' || q === 'ceasefire') && b && living(state, a) && living(state, b)) { adjustOpinion(state, a, b, 2); adjustOpinion(state, b, a, 2); if (r) heat(r, a, b, -3); text += `; ${nameOf(state, a)} and ${nameOf(state, b)} hear that the world wants them to talk` }
    else if (q === 'humanitarian' || q === 'development') text += `; ${fund(state, pro.map((s) => s.countryId), a ? [a] : poorest(state), q === 'humanitarian' ? 0.00015 : 0.0001)}`
    else if (ahead && q === 'climate') { for (const s of pro) changeConduct(state, s.countryId, { prestige: 0.4 }); text += '; those who offered targets gain respect' }
    if (living(state, x.callerId)) changeConduct(state, x.callerId, { prestige: ahead ? 1 : 0.3 })
  }
  x.closedTurn = turn
  x.queue = []
  x.outcome = text
  say(x, turn, `There are no further speakers. ${text}. The meeting is adjourned.`)
  return text
}
/** Monthly: the floor is given to those with a reason to speak. */
export function advanceSessions(r: Round): void {
  const { state, turn } = r
  for (const x of openSessions(state)) {
    // Speaking time that was not used passes to the next.
    x.queue = x.queue.filter((z) => z.id !== state.playerEntityId || z.text)
    for (let i = 0; i < (x.kind === 'general' ? 7 : x.council ? 4 : 3); i++) if (!nextSpeaker(state, x, turn)) break
    const waiting = draftsIn(state, x).filter((d) => d.passed === null)
    // Somebody offers a milder text when a draft is about to fail.
    for (const d of waiting) {
      if ((d.amendments ?? []).length || d.proposerId === state.playerEntityId || r.rng() > 0.3) continue
      const by = wantsFloor(state, x).find((z) => z.stance === 'neutral')?.id
      const score = by ? positionOn(state, d, by).score : 1
      if (by && score < 0.1 && score > -0.3) amend(state, d, by, 'soften', turn)
    }
    if (!waiting.length && (turn >= x.closesTurn || draftsIn(state, x).length > 0)) closeSession(state, x, turn, r)
  }
}

// -------------------------------------------------------------- amendments
export const AMENDMENT: Record<'soften' | 'strengthen' | 'aid', { name: string; hint: string }> = {
  soften: { name: 'Milder wording', hint: 'Wins over those who doubt; the resolution does less' },
  strengthen: { name: 'Stricter wording', hint: 'The resolution does more; those who doubt turn away' },
  aid: { name: 'Add an aid clause', hint: 'Rich countries that vote for it pay; poorer countries like it' },
}
export function amend(state: WorldState, x: UnResolution, by: string, kind: 'soften' | 'strengthen' | 'aid', turn: number): { accepted: boolean; text: string } {
  const list = (x.amendments ??= [])
  // The sponsor decides: a friend's idea, or a majority within reach.
  const s = x.proposerId
  const accepted = by === s || opinionOf(state, s, by) / 100 + (areAllied(state, s, by) || sameBloc(state, s, by) ? 0.25 : 0) + (kind === 'soften' ? 0.12 : kind === 'aid' ? 0.15 : -0.1) + (hash01(`${x.id}|${by}|${kind}`) - 0.5) * 0.3 > 0
  list.push({ byId: by, kind, turn, accepted })
  const text = accepted ? `${by === s ? `${nameOf(state, s)} changes its own draft` : `${nameOf(state, s)}, the sponsor, accepts the amendment of ${nameOf(state, by)}`}: ${AMENDMENT[kind].name.toLowerCase()}.` : `${nameOf(state, s)}, the sponsor, rejects the amendment of ${nameOf(state, by)} (${AMENDMENT[kind].name.toLowerCase()}).`
  const m = sessionsOf(state).find((z) => z.id === x.sessionId)
  if (m) say(m, turn, text)
  return { accepted, text }
}
