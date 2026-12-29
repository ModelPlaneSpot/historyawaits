import type { UnKind, UnResolution, UnVote, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { adjustOpinion, applySanction, isSanctioning } from '../../modules/diplomacy'
import { possessive } from '../../modules/dispatch'
import { clamp, hash01, nextSimId, round } from '../ids'
import { opinionOf } from '../negotiation'
import { areAllied, changeConduct, conductOf } from '../relations'
import { heat, heatBetween, sameBloc } from './blocs'
import { setCarbon } from '../climate'
import { GOOD_INDEX } from '../goods'
import { yearOf } from '../people'
import { advanceOffices, advanceSessions, announce, debate, moveDebate } from './assembly'
import { listed, living, nameOf, orderOf, tell, unit, type Round } from './base'
import { rapport } from './leaders'
import { unForce } from '../ops/un'
import { jot } from '../diary/store'
import { blockedNow, exposure, openStrait, STRAIT } from './supply'

/**
 * The United Nations. Draft resolutions come from what is happening in the
 * world. The Security Council (five permanent members with a veto and ten
 * elected ones) can bind countries; the General Assembly can only add its
 * voice. Every government votes on its own interests, and can be lobbied.
 */
export const PERMANENT = ['USA', 'GBR', 'FRA', 'RUS', 'CHN']
export const unOf = (state: WorldState) => state.sim?.orgs.UN
export const permanent = (state: WorldState): string[] => (unOf(state)?.vetoIds ?? PERMANENT).filter((id) => living(state, id))
export const councilOf = (state: WorldState): string[] => [...permanent(state), ...orderOf(state).un.seats.filter((id) => living(state, id))]
export const membersOf = (state: WorldState): string[] => (unOf(state)?.memberIds ?? []).filter((id) => living(state, id))
export const votersOf = (state: WorldState, x: UnResolution): string[] => (x.council ? councilOf(state) : membersOf(state))
/** Ticks between a draft and its vote: time to find a majority. */
const TIME = 20

export type UnGroup = 'African' | 'Asia-Pacific' | 'Eastern European' | 'Latin American and Caribbean' | 'Western European and other'
const EAST = new Set('ALB ARM AZE BLR BIH BGR HRV CZE EST GEO HUN LVA LTU MNE MKD POL MDA ROU RUS SRB SVK SVN UKR XKX'.split(' '))
const WEST = new Set('USA CAN AUS NZL ISR TUR'.split(' '))
/** The regional group a country belongs to when seats are shared out. */
export function unGroup(state: WorldState, id: string): UnGroup {
  const reg = (state.entities[id] as { region?: string } | undefined)?.region
  if (EAST.has(id)) return 'Eastern European'
  if (WEST.has(id) || (reg === 'Europe' && id !== 'CYP' && id !== 'CYN')) return 'Western European and other'
  return reg === 'Africa' ? 'African' : reg === 'Americas' ? 'Latin American and Caribbean' : 'Asia-Pacific'
}
const QUOTA: [UnGroup, number][] = [['African', 3], ['Asia-Pacific', 2], ['Eastern European', 1], ['Latin American and Caribbean', 2], ['Western European and other', 2]]
/** Elected members in January 2026 and 2027, with the last year of their term. */
const REAL_SEATS: Record<string, [number, number]> = { DNK: [2025, 2026], GRC: [2025, 2026], PAK: [2025, 2026], PAN: [2025, 2026], SOM: [2025, 2026], BHR: [2026, 2027], COL: [2026, 2027], COD: [2026, 2027], LVA: [2026, 2027], LBR: [2026, 2027], AUT: [2027, 2028], KGZ: [2027, 2028], PRT: [2027, 2028], TTO: [2027, 2028], ZWE: [2027, 2028] }
export function realSeats(state: WorldState, year: number): boolean {
  const l = Object.entries(REAL_SEATS).filter(([id, [a, b]]) => a <= year && year <= b && living(state, id))
  if (l.length !== 10) return false
  const u = orderOf(state).un
  u.seats = l.map(([id]) => id)
  u.terms = Object.fromEntries(l.map(([id, [, b]]) => [id, b]))
  u.seatYear = year
  return true
}
/** Every January five of the ten elected members leave after two years; the
 *  Assembly elects their successors from the same regional groups. */
export function electSeats(state: WorldState, turn: number): string[] {
  const o = orderOf(state)
  const year = yearOf(turn)
  const terms = (o.un.terms ??= {})
  const perm = new Set(permanent(state))
  const old = new Set(o.un.seats)
  const seats = o.un.seats.filter((id) => living(state, id) && !perm.has(id) && (terms[id] ?? year - 1) >= year)
  for (const [group, n] of QUOTA) {
    const open = Math.min(n - seats.filter((id) => unGroup(state, id) === group).length, 10 - seats.length)
    if (open <= 0) continue
    const l = membersOf(state).filter((id) => !perm.has(id) && !old.has(id) && unGroup(state, id) === group)
      .map((id) => ({ id, v: conductOf(state, id).prestige * 0.4 - conductOf(state, id).aggression * 0.4 + Math.log10(Math.max(1e8, state.entities[id].economy.gdpUsd)) * 6 + hash01(`${id}|${turn}|seat`) * 45 + (state.sim!.nations[id]?.bonuses.unCampaign ?? 0) }))
      .sort((a, b) => b.v - a.v)
    // An empty record (the first election) gives half of them one year only.
    for (const x of l.slice(0, open)) { seats.push(x.id); terms[x.id] = old.size ? year + 1 : year + (seats.length % 2) }
  }
  for (const n of Object.values(state.sim!.nations)) delete n.bonuses.unCampaign
  for (const id of Object.keys(terms)) if (!seats.includes(id)) delete terms[id]
  o.un.seats = seats
  o.un.seatYear = year
  return seats
}

/** What a government feels about another, in votes. */
export function feel(state: WorldState, a: string, b: string): number {
  if (a === b) return 1.2
  return clamp(opinionOf(state, a, b) / 100 + (sameBloc(state, a, b) ? 0.28 : 0) + (areAllied(state, a, b) ? 0.25 : 0) - heatBetween(state, a, b) / 160 + rapport(state, a, b) / 900 + (state.sim!.order?.influence[a]?.[b] ?? 0) / 260, -1.2, 1.2)
}
export interface Position { score: number; vote: UnVote; why: string; /** What it weighed, in votes. */ parts: [number, string][] }
/** Net sales of oil and gas as a share of the economy. */
export function fuelShare(state: WorldState, id: string): number {
  const t = state.sim!.nations[id]?.trade
  if (!t) return 0
  const net = (g: 'oil' | 'gas') => t.exports[GOOD_INDEX[g]] - t.imports[GOOD_INDEX[g]]
  return (net('oil') + net('gas')) / Math.max(0.05, state.entities[id].economy.gdpUsd / 1e9)
}
/** How it voted on the same question before. */
const precedent = (state: WorldState, x: UnResolution, id: string): UnVote | null => {
  const l = state.sim?.order?.un.resolutions ?? []
  for (let i = l.length - 1; i >= 0; i--) { const y = l[i]; if (y.passed !== null && y.kind === x.kind && y.subjectIds[0] === x.subjectIds[0] && y.votes[id]) return y.votes[id] }
  return null
}
/** How a government sees a draft, from its own interests: whom it helps and
 *  hurts, who brings it, what it costs, and what it said before. */
export function positionOn(state: WorldState, x: UnResolution, id: string): Position {
  const [s, s2] = x.subjectIds
  const e = state.entities[id]
  const d = doctrineFor(e)
  const p = feel(state, id, x.proposerId)
  const S = s && state.entities[s] ? feel(state, id, s) : 0
  const parts: [number, string][] = [[p * 0.35, id === x.proposerId ? 'its own proposal' : `its relations with ${nameOf(state, x.proposerId)}, which brings the draft`], [(hash01(`${x.id}|${id}`) - 0.5) * 0.24, 'instructions from the capital']]
  const add = (v: number, t: string) => { if (v) parts.push([v, t]) }
  const pc = e.economy.gdpPerCapitaUsd
  let why: string
  const free = e.government.type === 'democracy'
  const about = s ? `its relations with ${nameOf(state, s)}` : ''
  if (x.kind === 'condemn') { add(-S * 1.1, about); add((free ? 0.12 : -0.12) + 0.08, free ? 'as a democracy it wants rules upheld' : 'it does not like outside interference'); why = s === id ? 'it is about itself' : S > 0.25 ? `a partner of ${nameOf(state, s)}` : S < -0.2 ? `at odds with ${nameOf(state, s)}` : free ? 'wants rules upheld' : 'does not like interference' }
  else if (x.kind === 'sanctions') {
    const trade = state.sim!.nations[id]?.trade
    const dep = trade?.importPartners.slice(0, 3).includes(s) || trade?.exportPartners.slice(0, 3).includes(s)
    add(-S * 1.2, about); if (dep) add(-0.3, `its trade with ${nameOf(state, s)}`); add((d.sanctionsUse - 0.45) * 0.5 - 0.08, 'its view of sanctions in general')
    why = s === id ? 'it is the target' : dep && S > -0.4 ? 'its trade would suffer' : S > 0.2 ? `a partner of ${nameOf(state, s)}` : S < -0.2 ? `wants pressure on ${nameOf(state, s)}` : 'doubts that sanctions work'
  } else if (x.kind === 'ceasefire' || x.kind === 'peacekeepers') {
    const w = Object.values(state.wars).find((z) => z.active && x.subjectIds.every((i) => z.attackerIds.includes(i) || z.defenderIds.includes(i)))
    const side = w ? (w.attackerIds.includes(id) ? w.warScore : w.defenderIds.includes(id) ? -w.warScore : null) : null
    if (side != null) add(0.3 - side / 45, side > 15 ? 'its army is winning' : 'its army needs a pause')
    else { add(0.4 + (d.diplomacy - 0.5) * 0.5, 'its wish to see the war end'); if (s2) add(-Math.max(0, Math.abs(S - feel(state, id, s2)) - 0.5) * 0.7, 'its sympathy for one side') }
    why = side != null ? (side > 15 ? 'is winning and wants to go on' : 'needs a pause') : 'wants the fighting to stop'
  } else if (x.kind === 'nonproliferation') { add(0.38, 'its fear of more nuclear weapons'); add(-S * 0.75, about); why = s === id ? 'will not give up its programme' : S > 0.4 ? `a partner of ${nameOf(state, s)}` : 'fears the spread of nuclear weapons' }
  else if (x.kind === 'passage') { const v = exposure(STRAIT[x.subjectIds[1]] ?? STRAIT.suez, e); add(v * 0.8, 'its trade through the passage'); if (s) add(-S * 0.8, about); why = v > 0.4 ? 'its trade depends on the passage' : 'supports free shipping' }
  else if (x.kind === 'talks') {
    add(0.34 + (d.diplomacy - 0.5) * 0.6, 'its trust in diplomacy')
    const party = id === s || id === s2
    if (party) add(-0.35 - (d.aggression - 0.4) * 0.5, 'it would have to sit at the table itself')
    else if (s && s2) add(-Math.max(0, Math.abs(S - feel(state, id, s2)) - 0.7) * 0.5, 'its sympathy for one side')
    why = party ? (d.diplomacy > 0.55 ? 'is ready to talk' : 'does not want to be told whom to talk to') : 'wants the dispute settled by talks'
  } else if (x.kind === 'climate') {
    const fuel = fuelShare(state, id)
    const seller = fuel > 0.05
    const heat = state.sim!.nations[id]?.climate?.exposure ?? 1
    add(0.32 + (heat - 0.8) * 0.3, 'the damage the climate does to it'); if (seller) add(-Math.min(0.85, 0.3 + fuel * 2), 'its income from oil and gas'); else if (pc > 20000) add(d.economicFocus > 0.6 ? -0.08 : 0.1, 'what it would cost its industry')
    why = seller ? 'lives from oil and gas' : heat > 1.2 ? 'already suffers from the heat' : 'wants common targets'
  } else if (x.kind === 'development') {
    const poor = pc < 12000
    add(poor ? 0.62 : 0.02 + (d.diplomacy - 0.45) * 0.7, poor ? 'the help it could receive' : 'what it would have to pay'); if (!poor && e.economy.debtToGdpPct > 90) add(-0.14, 'its own debt')
    why = poor ? 'would gain from it' : d.diplomacy > 0.5 ? 'sees development as an investment' : 'would have to pay for it'
  } else { add(0.62, 'its wish to help'); why = x.kind === 'health' ? 'diseases know no borders' : 'supports help for people in need' }
  const last = precedent(state, x, id)
  if (last && last !== 'abstain') add(last === 'yes' ? 0.12 : -0.12, 'how it voted last time')
  if (x.mood && !x.subjectIds.includes(id)) add(x.mood, 'the debate in the hall')
  let v = parts.reduce((a, [n]) => a + n, 0)
  for (const a of x.amendments ?? []) {
    if (!a.accepted) continue
    const n = a.kind === 'soften' ? (v < 0.3 ? 0.16 : v > 0.6 ? -0.05 : 0) : a.kind === 'strengthen' ? (v < 0.25 ? -0.16 : 0.05) : pc < 15000 ? 0.12 : -0.03
    add(n, a.kind === 'soften' ? 'the milder wording' : a.kind === 'strengthen' ? 'the stricter wording' : 'the aid clause')
    v += n
  }
  if (s === id && ['condemn', 'sanctions', 'nonproliferation', 'passage'].includes(x.kind)) { v = -1; parts.push([-1, 'it is aimed at itself']) }
  return { score: round(v, 2), vote: v > 0.1 ? 'yes' : v < -0.12 ? 'no' : 'abstain', why, parts }
}
/** Small, poor or troubled countries sometimes have nobody in the room. In
 *  the Security Council and where its own cause is at stake, everyone comes. */
export function isAbsent(state: WorldState, x: UnResolution, id: string): boolean {
  if (x.absent && x.passed !== null) return x.absent.includes(id)
  if (x.council || id === state.playerEntityId || x.pledges[id] || x.subjectIds.includes(id)) return false
  const e = state.entities[id]
  const chance = 0.015 + (e.economy.gdpPerCapitaUsd < 3000 ? 0.05 : 0) + (e.population.total < 3e5 ? 0.04 : 0) + (e.government.type === 'failed_state' ? 0.2 : 0) + (e.population.unrest > 70 ? 0.05 : 0)
  return hash01(`${x.id}|${id}|desk`) < chance
}
/** How a country will vote as things stand: promises count. */
export const leaning = (state: WorldState, x: UnResolution, id: string): Position => {
  const p = positionOn(state, x, id)
  const promised = x.pledges[id]
  return promised ? { ...p, vote: promised, why: id === state.playerEntityId ? 'your decision' : 'has given its word' } : id === state.playerEntityId ? { ...p, vote: 'abstain', why: 'you have not decided' } : p
}
export interface Count { yes: string[]; no: string[]; abstain: string[]; absent: string[]; veto: string[]; needed: number; passes: boolean }
/** Peace, security and sanctions need two thirds in the Assembly. */
const SIMPLE = new Set<UnKind>(['health', 'humanitarian', 'passage', 'talks', 'climate', 'development'])
export const neededFor = (x: UnResolution, cast: number): number => (x.council ? 9 : SIMPLE.has(x.kind) ? Math.floor(cast / 2) + 1 : Math.ceil((cast * 2) / 3))
export function countUp(state: WorldState, x: UnResolution): Count {
  const c: Count = { yes: [], no: [], abstain: [], absent: [], veto: [], needed: 0, passes: false }
  const perm = permanent(state)
  for (const id of votersOf(state, x)) {
    if (isAbsent(state, x, id)) { c.absent.push(id); continue }
    const l = leaning(state, x, id)
    c[l.vote].push(id)
    if (x.council && l.vote === 'no' && perm.includes(id)) c.veto.push(id)
  }
  c.needed = neededFor(x, c.yes.length + c.no.length)
  c.passes = c.yes.length >= c.needed && !c.veto.length && c.yes.length > 0
  return c
}

export const KIND_TITLE: Record<UnKind, (state: WorldState, ids: string[]) => string> = {
  condemn: (s, [a]) => `Condemning the actions of ${nameOf(s, a)}`,
  ceasefire: (s, [a, b]) => `An immediate ceasefire between ${nameOf(s, a)} and ${nameOf(s, b)}`,
  sanctions: (s, [a]) => `Sanctions against ${nameOf(s, a)}`,
  peacekeepers: (s, [a, b]) => `A peacekeeping force between ${nameOf(s, a)} and ${nameOf(s, b)}`,
  humanitarian: (s, [a]) => `Emergency aid for the people of ${nameOf(s, a)}`,
  nonproliferation: (s, [a]) => `An end to the nuclear weapons programme of ${nameOf(s, a)}`,
  health: () => 'A worldwide effort against the epidemic',
  talks: (s, [a, b]) => `Negotiations between ${nameOf(s, a)} and ${nameOf(s, b)}`,
  climate: () => 'Common action against climate change',
  development: (s, [a]) => (a ? `Development aid for ${nameOf(s, a)}` : 'A development fund for the poorest countries'),
  passage: (_s, [, b]) => `Free passage through ${STRAIT[b]?.name ?? 'the straits'}`,
}
const BINDING = new Set<UnKind>(['ceasefire', 'sanctions', 'peacekeepers', 'nonproliferation'])
/** Only the Security Council can bind countries; everything else is advice. */
export const isBinding = (x: UnResolution): boolean => x.council && BINDING.has(x.kind)

export function propose(state: WorldState, kind: UnKind, subjectIds: string[], proposerId: string, why: string, turn: number, council = BINDING.has(kind)): UnResolution {
  const o = orderOf(state)
  const x: UnResolution = { id: nextSimId(state, 'UNR'), no: 0, kind, council, proposerId, subjectIds, title: KIND_TITLE[kind](state, subjectIds), why, turn, voteTurn: turn + TIME, pledges: { [proposerId]: 'yes' }, votes: {}, passed: null, vetoedBy: [], effect: null }
  o.un.resolutions.push(x)
  if (o.un.resolutions.length > 80) o.un.resolutions.splice(0, o.un.resolutions.length - 80)
  debate(state, x, turn)
  return x
}
export const openDrafts = (state: WorldState): UnResolution[] => (state.sim?.order?.un.resolutions ?? []).filter((x) => x.passed === null)

/** Asks a government for its vote. Friends agree, others want something. */
export function lobby(state: WorldState, x: UnResolution, by: string, id: string, want: UnVote, turn: number): { won: boolean; text: string; usd: number } {
  const T = state.entities[id]
  const p = positionOn(state, x, id)
  const sign = want === 'yes' ? 1 : want === 'no' ? -1 : 0
  const away = sign === 0 ? Math.abs(p.score) - 0.1 : 0.12 - p.score * sign
  const pull = feel(state, id, by) * 0.45 + (state.sim!.nations[by]?.conduct?.prestige ?? 50) / 400
  if (away <= 0 && p.vote === want) { x.pledges[id] = want; return { won: true, text: `${T.name} was going to vote that way and now gives its word.`, usd: 0 } }
  if (away > 0.95 || (x.subjectIds.includes(id) && x.kind !== 'ceasefire')) return { won: false, text: `${T.name} will not change its mind: it ${p.why}.`, usd: 0 }
  // What friendship does not cover costs money, if the country needs it.
  const gap = away - pull
  const price = gap <= 0 ? 0 : Math.round(Math.max(2e7, T.economy.gdpUsd * 0.002 * gap) / 1e6) * 1e6
  const B = state.entities[by]
  if (gap > 0 && (T.economy.gdpPerCapitaUsd > 25000 || price > B.economy.treasuryUsd * 0.05 || gap > 0.6)) { adjustOpinion(state, id, by, -1); return { won: false, text: `${T.name} listened politely but will not promise its vote: it ${p.why}.`, usd: 0 } }
  if (price) { B.economy.treasuryUsd -= price; T.economy.treasuryUsd += price }
  x.pledges[id] = want
  void turn
  return { won: true, text: `${T.name} promises to ${want === 'abstain' ? 'abstain' : `vote ${want}`}${price ? ` in return for $${Math.round(price / 1e6)} million in aid` : ''}.`, usd: price }
}

export const poorest = (state: WorldState): string[] => membersOf(state).filter((id) => state.entities[id].economy.gdpPerCapitaUsd < 2500 && !state.entities[id].isPlayerControlled).sort((a, b) => state.entities[a].economy.gdpPerCapitaUsd - state.entities[b].economy.gdpPerCapitaUsd).slice(0, 12)
/** Rich countries that voted for it pay a small share of GDP; it reaches the others. */
export function fund(state: WorldState, from: string[], to: string[], share: number): string {
  let usd = 0
  for (const id of from) { const e = state.entities[id]; if (e.economy.gdpPerCapitaUsd < 20000 || to.includes(id)) continue; const v = Math.min(e.economy.gdpUsd * share, Math.max(0, e.economy.treasuryUsd * 0.05)); e.economy.treasuryUsd -= v; usd += v }
  if (!usd || !to.length) return 'no government has offered money yet'
  for (const id of to) { const e = state.entities[id]; e.economy.treasuryUsd += usd / to.length; e.population.unrest = clamp(e.population.unrest - 1.5, 0, 100) }
  const t = usd >= 1e9 ? `$${(usd / 1e9).toFixed(1)} billion` : `$${Math.max(1, Math.round(usd / 1e6))} million`
  return `${t} goes to ${to.length === 1 ? nameOf(state, to[0]) : `${to.length} of the poorest countries`}`
}

function carryOut(r: Round, x: UnResolution, c: Count): string {
  const { state, turn } = r
  const [a, b] = x.subjectIds
  /** Softened texts do less, sharper ones more. */
  const f = (x.amendments ?? []).filter((z) => z.accepted).reduce((v, z) => v * (z.kind === 'soften' ? 0.6 : z.kind === 'strengthen' ? 1.4 : 1), 1)
  const must = isBinding(x)
  const war = Object.values(state.wars).find((w) => w.active && x.subjectIds.every((i) => w.attackerIds.includes(i) || w.defenderIds.includes(i)))
  switch (x.kind) {
    case 'condemn': changeConduct(state, a, { prestige: -8 * f, credibility: -4 * f }); return `${nameOf(state, a)} loses standing in the world`
    case 'sanctions': {
      const l = votersOf(state, x).concat(membersOf(state)).filter((id, i, all) => all.indexOf(id) === i && id !== a && !state.entities[id].isPlayerControlled && !sameBloc(state, id, a) && !areAllied(state, id, a) && opinionOf(state, id, a) < (must ? 5 : -15) && (must || x.votes[id] === 'yes') && !isSanctioning(state, id, a)).sort((p, q) => state.entities[q].economy.gdpUsd - state.entities[p].economy.gdpUsd).slice(0, Math.round((must ? 6 : 3) * f))
      for (const id of l) applySanction(state, id, a)
      changeConduct(state, a, { prestige: -10 * f })
      return l.length ? `${listed(l.slice(0, 4).map((i) => nameOf(state, i)))}${l.length > 4 ? ' and others' : ''} impose sanctions on ${nameOf(state, a)}` : `few countries follow the call for sanctions on ${nameOf(state, a)}`
    }
    case 'ceasefire': {
      if (!war) return 'the war was already over'
      const heed = must ? Math.abs(war.warScore) < 45 || r.rng() < 0.35 : Math.abs(war.warScore) < 25 && r.rng() < 0.5
      if (heed) { war.ceasefireUntil = turn + 40; war.offensive = null }
      return heed ? 'the guns fall silent for four months, time for talks' : must ? 'the side that is winning ignores the call' : 'the call has moral weight only, and the fighting goes on'
    }
    case 'peacekeepers': {
      if (!war) return 'the war was already over'
      if (!must && Math.abs(war.warScore) > 15) return 'the armies do not agree to a peace force, and the Assembly cannot impose one'
      war.ceasefireUntil = turn + 90
      war.offensive = null
      unForce(state, war, turn)
      return 'blue helmets take up positions between the armies; the front stays quiet for nine months'
    }
    case 'humanitarian': {
      const e = state.entities[a]
      e.population.unrest = clamp(e.population.unrest - 5, 0, 100)
      e.government.stability = clamp(e.government.stability + 2, 0, 100)
      const usd = Math.max(2e8, e.population.total * 12)
      e.economy.treasuryUsd += usd
      return `$${(usd / 1e9).toFixed(1)} billion in food, tents and medicine reach ${e.name}`
    }
    case 'nonproliferation': {
      const n = state.sim!.nations[a]
      if (!n?.bonuses.nukeCost) return `${nameOf(state, a)} had already stopped`
      changeConduct(state, a, { prestige: -6 })
      if (state.entities[a].isPlayerControlled || r.rng() > (must ? 0.45 : 0.15)) return `${nameOf(state, a)} refuses to comply and faces growing isolation`
      delete n.bonuses.nukeCost
      n.bonuses.nukeProgress = round((n.bonuses.nukeProgress ?? 0) * 0.5, 3)
      return `${nameOf(state, a)} halts its programme and lets inspectors in`
    }
    case 'health': {
      for (const ep of state.sim!.epidemics ?? []) if (ep.endTurn == null) ep.vaccine = Math.min(1, round(ep.vaccine + 0.15, 3))
      return 'laboratories share their results and a vaccine comes closer'
    }
    case 'talks': {
      for (const [p, q] of [[a, b], [b, a]]) adjustOpinion(state, p, q, 6 * f)
      heat(r, a, b, -9 * f)
      return `envoys of ${nameOf(state, a)} and ${nameOf(state, b)} meet, and the tone between them improves`
    }
    case 'climate': {
      let n = 0
      for (const id of c.yes) { const z = state.sim!.nations[id]; const e = state.entities[id]; if (z?.climate && !e.isPlayerControlled && e.economy.gdpPerCapitaUsd > 12000) { setCarbon(z, z.climate, round(z.climate.carbonPrice + 3 * f, 1)); n++ } }
      return `${n} governments raise the price of carbon`
    }
    case 'development': return fund(state, c.yes, a ? [a] : poorest(state), 0.0004 * f)
    case 'passage': {
      const s = b
      if (!blockedNow(state, s)) return 'ships were passing again already'
      if (a && r.rng() > 0.5) return `${nameOf(state, a)} ignores the demand`
      openStrait(state, s)
      return `${STRAIT[s]?.name ?? 'the strait'} is open again`
    }
  }
}

export function hold(r: Round, x: UnResolution): void {
  const { state, turn } = r
  const c = countUp(state, x)
  for (const v of ['yes', 'no', 'abstain'] as const) for (const id of c[v]) x.votes[id] = v
  x.absent = c.absent
  x.vetoedBy = c.veto
  x.passed = c.passes
  x.voteTurn = turn
  // Governments notice who voted against them.
  for (const s of x.subjectIds) if (living(state, s) && (x.kind === 'condemn' || x.kind === 'sanctions' || x.kind === 'nonproliferation')) for (const v of votersOf(state, x)) if (v !== s && (x.council || state.entities[v].isPlayerControlled || r.order.poles.some((p) => p.id === v))) adjustOpinion(state, s, v, x.votes[v] === 'yes' ? -2.5 : x.votes[v] === 'no' ? 3 : 0)
  const body = x.council ? 'Security Council' : 'General Assembly'
  const named = (l: string[]) => { const s = [...l].sort((a, b) => state.entities[b].economy.gdpUsd - state.entities[a].economy.gdpUsd); return l.length ? ` (${listed([...s.slice(0, 5).map((v) => nameOf(state, v)), ...(s.length > 5 ? [`${s.length - 5} more`] : [])])})` : '' }
  /** After every vote: how many were for, against and abstained, and who. */
  const counted = `The vote: ${c.yes.length} for${named(c.yes)}; ${c.no.length} against${named(c.no)}; ${c.abstain.length} abstained${named(c.abstain)}${c.absent.length ? `; ${c.absent.length} absent` : ''}. It needed ${c.needed} votes in favour.`
  const tally = `${c.yes.length} in favour, ${c.no.length} against, ${c.abstain.length} abstaining`
  const ids = [x.proposerId, ...x.subjectIds.filter((s) => state.entities[s]), ...c.veto].filter((v, i, l) => l.indexOf(v) === i)
  jot(state, 'voting', ids, `${c.passes ? 'Adopted' : c.veto.length ? 'Vetoed' : 'Rejected'}: ${x.title}`, `UN ${body}. ${counted}`, turn)
  if (c.passes) {
    x.no = r.order.un.nextNo++
    x.effect = carryOut(r, x, c)
    if (x.amendments?.some((z) => z.accepted && z.kind === 'aid')) x.effect += `; ${fund(state, c.yes, x.subjectIds.filter((i) => state.entities[i]).slice(0, 1).concat(x.subjectIds.length ? [] : poorest(state)), 0.0001)}`
    const o = { category: 'diplomacy' as const, importance: x.council ? ('major' as const) : ('medium' as const), historyCategory: 'organization' as const, causes: [x.why], consequences: [x.effect[0].toUpperCase() + x.effect.slice(1)] }
    const text = `By ${tally}, the UN ${body} has adopted a resolution brought by ${nameOf(state, x.proposerId)}: ${x.title.toLowerCase().startsWith('an ') || x.title.startsWith('A ') ? x.title[0].toLowerCase() + x.title.slice(1) : x.title}. ${isBinding(x) ? 'It is binding on all members.' : 'It is a recommendation: no country can be forced to follow it.'} The result: ${x.effect}. ${counted}`
    tell(state, turn, `UN ${body} Adopts Resolution ${x.no}: ${x.title}`, text, ids, o)
  } else {
    x.effect = c.veto.length ? `vetoed by ${listed(c.veto.map((v) => nameOf(state, v)))}` : 'no majority'
    const o = { category: 'diplomacy' as const, importance: 'medium' as const, historyCategory: 'organization' as const, causes: c.veto.length ? c.veto.map((v) => `${nameOf(state, v)} ${positionOn(state, x, v).why}`) : ['Too few governments agreed'], consequences: ['The United Nations takes no action'] }
    const head = c.veto.length ? `${nameOf(state, c.veto[0])} Vetoes UN Resolution: ${x.title}` : `UN Resolution Fails: ${x.title}`
    const text = `The draft brought by ${nameOf(state, x.proposerId)} received ${tally}${c.veto.length ? `, but ${listed(c.veto.map((v) => nameOf(state, v)))} used ${c.veto.length > 1 ? 'their' : 'its'} veto` : ''}. ${counted}`
    tell(state, turn, head, text, ids, o)
  }
  announce(state, x, c, turn)
}

/** Who would bring it up: a friend of the harmed, or a rival of the culprit. */
function sponsor(r: Round, against: string | null, forId: string | null): string | null {
  const l = councilOf(r.state).filter((id) => id !== against && !r.state.entities[id].isPlayerControlled).map((id) => ({ id, v: (forId ? feel(r.state, id, forId) : 0.2) - (against ? feel(r.state, id, against) : 0) + r.rng() * 0.5 })).sort((a, b) => b.v - a.v)
  return l[0] && l[0].v > 0 ? l[0].id : null
}
function newDraft(r: Round): void {
  const { state, turn } = r
  if (openDrafts(state).length >= 3 || r.rng() > 0.4) return
  const recent = (kind: UnKind, a: string | undefined, ticks: number) => r.order.un.resolutions.some((x) => x.kind === kind && x.subjectIds[0] === a && turn - x.turn < ticks)
  const list: { kind: UnKind; ids: string[]; by: string | null; why: string; w: number }[] = []
  for (const w of Object.values(state.wars)) {
    if (!w.active || w.isCivilWar) continue
    const [a, d] = [w.attackerIds[0], w.defenderIds[0]]
    if (!living(state, a) || !living(state, d)) continue
    if (turn - w.startTurn < 80 && !recent('condemn', a, 240)) list.push({ kind: 'condemn', ids: [a], by: sponsor(r, a, d), why: `${possessive(nameOf(state, a))} attack on ${nameOf(state, d)}`, w: 1.4 })
    if (turn - w.startTurn > 10 && !recent('ceasefire', a, 180) && (w.ceasefireUntil ?? -1) <= turn) list.push({ kind: 'ceasefire', ids: [a, d], by: sponsor(r, null, null), why: `The war between ${nameOf(state, a)} and ${nameOf(state, d)}`, w: 1.2 })
    if (turn - w.startTurn > 60 && Math.abs(w.warScore) < 30 && !recent('peacekeepers', a, 480) && (w.ceasefireUntil ?? -1) <= turn) list.push({ kind: 'peacekeepers', ids: [a, d], by: sponsor(r, null, d), why: `A war without a winner between ${nameOf(state, a)} and ${nameOf(state, d)}`, w: 0.6 })
    if (!recent('sanctions', a, 480) && conductOf(state, a).aggression > 35) list.push({ kind: 'sanctions', ids: [a], by: sponsor(r, a, d), why: `The war started by ${nameOf(state, a)}`, w: 0.7 })
  }
  for (const e of r.alive) {
    const n = state.sim!.nations[e.id]
    if (n?.bonuses.nukeCost && (n.bonuses.nukeProgress ?? 0) < 1 && !recent('nonproliferation', e.id, 480)) list.push({ kind: 'nonproliferation', ids: [e.id], by: sponsor(r, e.id, null), why: `${possessive(e.name)} nuclear weapons programme`, w: 1.3 })
    if (e.kind === 'country' && ((r.atWar.has(e.id) && e.economy.gdpPerCapitaUsd < 12000) || e.government.type === 'failed_state' || e.population.unrest > 78) && !recent('humanitarian', e.id, 720)) list.push({ kind: 'humanitarian', ids: [e.id], by: sponsor(r, null, e.id), why: r.atWar.has(e.id) ? `Millions in need because of the war in ${e.name}` : `The collapse of public services in ${e.name}`, w: 0.3 })
  }
  if ((state.sim!.epidemics ?? []).some((x) => x.endTurn == null && x.declaredPandemic) && !r.order.un.resolutions.some((x) => x.kind === 'health' && turn - x.turn < 480)) list.push({ kind: 'health', ids: [], by: sponsor(r, null, null), why: 'A pandemic', w: 1.2 })
  for (const [id, x] of Object.entries(r.order.straits)) if (blockedNow(state, id) >= 30 && !r.order.un.resolutions.some((z) => z.kind === 'passage' && turn - z.turn < 180)) list.push({ kind: 'passage', ids: [x.byId ?? '', id], by: sponsor(r, x.byId, null), why: `Ships held up in ${STRAIT[id].name}`, w: 1.2 })
  const ok = list.filter((x) => x.by)
  if (!ok.length) return
  let pick = r.rng() * ok.reduce((a, x) => a + x.w, 0)
  const c = ok.find((x) => (pick -= x.w) <= 0) ?? ok[0]
  // Knowing a permanent member would block it, some go to the Assembly.
  const x = propose(state, c.kind, c.ids, c.by!, c.why, turn)
  if (x.council && countUp(state, x).veto.length && r.rng() < 0.45 && c.kind !== 'peacekeepers') { x.council = false; moveDebate(state, x, turn) }
  if (votersOf(state, x).includes(state.playerEntityId) && (x.council || x.subjectIds.includes(state.playerEntityId))) tell(state, turn, `The UN Will Vote on ${x.title}`, `${nameOf(state, x.proposerId)} has brought a draft before the UN ${x.council ? 'Security Council' : 'General Assembly'}: ${x.title}. Your country has a vote. You can decide on the United Nations page, and try to win others over.`, [x.proposerId, state.playerEntityId], { category: 'diplomacy', importance: 'medium', causes: [x.why] })
}

export function advanceUn(r: Round): void {
  if (!unOf(r.state)?.active) return
  if (!r.order.un.seats.length || (r.order.un.seatYear ?? 0) < yearOf(r.turn)) {
    const first = !r.order.un.seats.length
    const had = r.order.un.seats.includes(r.state.playerEntityId)
    const seats = electSeats(r.state, r.turn)
    if (!first && !had && seats.includes(r.state.playerEntityId)) tell(r.state, r.turn, `${nameOf(r.state, r.state.playerEntityId)} Wins a Seat on the UN Security Council`, `For the next two years your country votes on war, peace and sanctions together with the five permanent members.`, [r.state.playerEntityId], { category: 'diplomacy', importance: 'major', historyCategory: 'organization', causes: ['The yearly election of members'], consequences: ['A vote on binding resolutions'] })
  }
  advanceOffices(r)
  for (const x of openDrafts(r.state)) if (x.voteTurn <= r.turn) hold(r, x)
  newDraft(r)
  advanceSessions(r)
}
export const influenceAtUn = (state: WorldState, id: string): number => Math.round(unit((conductOf(state, id).prestige - 30) * 0.7 + Math.log10(Math.max(1e8, state.entities[id].economy.gdpUsd) / 1e9) * 9 + (permanent(state).includes(id) ? 18 : councilOf(state).includes(id) ? 8 : 0) + Object.values(state.sim?.order?.influence ?? {}).filter((x) => (x[id] ?? 0) >= 30).length * 0.8))
export const votedTogether = (state: WorldState, a: string, b: string): number | null => {
  const l = (state.sim?.order?.un.resolutions ?? []).filter((x) => x.votes[a] && x.votes[b])
  return l.length >= 2 ? Math.round((l.filter((x) => x.votes[a] === x.votes[b]).length / l.length) * 100) : null
}
