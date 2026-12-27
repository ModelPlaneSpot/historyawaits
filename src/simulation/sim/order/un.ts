import type { UnKind, UnResolution, UnVote, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { adjustOpinion, applySanction, isSanctioning } from '../../modules/diplomacy'
import { possessive } from '../../modules/dispatch'
import { clamp, hash01, nextSimId, round } from '../ids'
import { opinionOf } from '../negotiation'
import { areAllied, changeConduct, conductOf } from '../relations'
import { heatBetween, sameBloc } from './blocs'
import { listed, living, nameOf, orderOf, report, tell, unit, type Round } from './base'
import { rapport } from './leaders'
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
const membersOf = (state: WorldState): string[] => (unOf(state)?.memberIds ?? []).filter((id) => living(state, id))
export const votersOf = (state: WorldState, x: UnResolution): string[] => (x.council ? councilOf(state) : membersOf(state))
/** Months between a draft and its vote: time to find a majority. */
const TIME = 20

const QUOTA: [string, number][] = [['Africa', 3], ['Asia', 3], ['Americas', 2], ['Europe', 2]]
export function electSeats(state: WorldState, turn: number): string[] {
  const o = orderOf(state)
  const perm = new Set(permanent(state))
  const old = new Set(o.un.seats)
  const seats: string[] = []
  for (const [reg, n] of QUOTA) {
    const l = membersOf(state).filter((id) => !perm.has(id) && !old.has(id) && (state.entities[id] as { region?: string }).region === reg)
      .map((id) => ({ id, v: conductOf(state, id).prestige * 0.4 - conductOf(state, id).aggression * 0.4 + Math.log10(Math.max(1e8, state.entities[id].economy.gdpUsd)) * 6 + hash01(`${id}|${turn}|seat`) * 45 + (state.sim!.nations[id]?.bonuses.unCampaign ?? 0) }))
      .sort((a, b) => b.v - a.v)
    seats.push(...l.slice(0, n).map((x) => x.id))
  }
  for (const n of Object.values(state.sim!.nations)) delete n.bonuses.unCampaign
  o.un.seats = seats
  return seats
}

/** What a government feels about another, in votes. */
function feel(state: WorldState, a: string, b: string): number {
  if (a === b) return 1.2
  return clamp(opinionOf(state, a, b) / 100 + (sameBloc(state, a, b) ? 0.28 : 0) + (areAllied(state, a, b) ? 0.25 : 0) - heatBetween(state, a, b) / 160 + rapport(state, a, b) / 900 + (state.sim!.order?.influence[a]?.[b] ?? 0) / 260, -1.2, 1.2)
}
export interface Position { score: number; vote: UnVote; why: string }
export function positionOn(state: WorldState, x: UnResolution, id: string): Position {
  const [s, s2] = x.subjectIds
  const d = doctrineFor(state.entities[id])
  const p = feel(state, id, x.proposerId)
  const S = s ? feel(state, id, s) : 0
  const luck = (hash01(`${x.id}|${id}`) - 0.5) * 0.24
  let v = p * 0.35 + luck
  let why: string
  const free = state.entities[id].government.type === 'democracy'
  if (x.kind === 'condemn') { v += -S * 1.1 + (free ? 0.12 : -0.12) + 0.08; why = s === id ? 'it is about itself' : S > 0.25 ? `a partner of ${nameOf(state, s)}` : S < -0.2 ? `at odds with ${nameOf(state, s)}` : free ? 'wants rules upheld' : 'does not like interference' }
  else if (x.kind === 'sanctions') {
    const trade = state.sim!.nations[id]?.trade
    const dep = trade?.importPartners.slice(0, 3).includes(s) || trade?.exportPartners.slice(0, 3).includes(s)
    v += -S * 1.2 - (dep ? 0.3 : 0) + (d.sanctionsUse - 0.45) * 0.5 - 0.08
    why = s === id ? 'it is the target' : dep && S > -0.4 ? 'its trade would suffer' : S > 0.2 ? `a partner of ${nameOf(state, s)}` : S < -0.2 ? `wants pressure on ${nameOf(state, s)}` : 'doubts that sanctions work'
  } else if (x.kind === 'ceasefire' || x.kind === 'peacekeepers') {
    const w = Object.values(state.wars).find((z) => z.active && x.subjectIds.every((i) => z.attackerIds.includes(i) || z.defenderIds.includes(i)))
    const side = w ? (w.attackerIds.includes(id) ? w.warScore : w.defenderIds.includes(id) ? -w.warScore : null) : null
    v += side != null ? 0.3 - side / 45 : 0.4 + (d.diplomacy - 0.5) * 0.5 - (s2 ? Math.max(0, Math.abs(S - feel(state, id, s2)) - 0.5) * 0.7 : 0)
    why = side != null ? (side > 15 ? 'is winning and wants to go on' : 'needs a pause') : 'wants the fighting to stop'
  } else if (x.kind === 'nonproliferation') { v += 0.38 - S * 0.75; why = s === id ? 'will not give up its programme' : S > 0.4 ? `a partner of ${nameOf(state, s)}` : 'fears the spread of nuclear weapons' }
  else if (x.kind === 'passage') { const e = exposure(STRAIT[x.subjectIds[1]] ?? STRAIT.suez, state.entities[id]); v += e * 0.8 - (s ? S * 0.8 : 0); why = e > 0.4 ? 'its trade depends on the passage' : 'supports free shipping' }
  else { v += 0.62; why = x.kind === 'health' ? 'diseases know no borders' : 'supports help for people in need' }
  if (s === id && x.kind !== 'humanitarian' && x.kind !== 'health') v = x.kind === 'ceasefire' || x.kind === 'peacekeepers' ? v : -1
  return { score: round(v, 2), vote: v > 0.1 ? 'yes' : v < -0.12 ? 'no' : 'abstain', why }
}
/** How a country will vote as things stand: promises count. */
export const leaning = (state: WorldState, x: UnResolution, id: string): Position => {
  const p = positionOn(state, x, id)
  const promised = x.pledges[id]
  return promised ? { ...p, vote: promised, why: id === state.playerEntityId ? 'your decision' : 'has given its word' } : id === state.playerEntityId ? { ...p, vote: 'abstain', why: 'you have not decided' } : p
}
export interface Count { yes: string[]; no: string[]; abstain: string[]; veto: string[]; needed: number; passes: boolean }
export function countUp(state: WorldState, x: UnResolution): Count {
  const c: Count = { yes: [], no: [], abstain: [], veto: [], needed: 0, passes: false }
  const perm = permanent(state)
  for (const id of votersOf(state, x)) {
    const l = leaning(state, x, id)
    c[l.vote].push(id)
    if (x.council && l.vote === 'no' && perm.includes(id)) c.veto.push(id)
  }
  const cast = c.yes.length + c.no.length
  c.needed = x.council ? 9 : x.kind === 'health' || x.kind === 'humanitarian' || x.kind === 'passage' ? Math.floor(cast / 2) + 1 : Math.ceil((cast * 2) / 3)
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
  passage: (_s, [, b]) => `Free passage through ${STRAIT[b]?.name ?? 'the straits'}`,
}
const BINDING = new Set<UnKind>(['ceasefire', 'sanctions', 'peacekeepers', 'nonproliferation'])

export function propose(state: WorldState, kind: UnKind, subjectIds: string[], proposerId: string, why: string, turn: number, council = BINDING.has(kind)): UnResolution {
  const o = orderOf(state)
  const x: UnResolution = { id: nextSimId(state, 'UNR'), no: 0, kind, council, proposerId, subjectIds, title: KIND_TITLE[kind](state, subjectIds), why, turn, voteTurn: turn + TIME, pledges: { [proposerId]: 'yes' }, votes: {}, passed: null, vetoedBy: [], effect: null }
  o.un.resolutions.push(x)
  if (o.un.resolutions.length > 80) o.un.resolutions.splice(0, o.un.resolutions.length - 80)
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

function carryOut(r: Round, x: UnResolution): string {
  const { state, turn } = r
  const [a, b] = x.subjectIds
  const war = Object.values(state.wars).find((w) => w.active && x.subjectIds.every((i) => w.attackerIds.includes(i) || w.defenderIds.includes(i)))
  switch (x.kind) {
    case 'condemn': changeConduct(state, a, { prestige: -8, credibility: -4 }); return `${nameOf(state, a)} loses standing in the world`
    case 'sanctions': {
      const l = votersOf(state, x).concat(membersOf(state)).filter((id, i, all) => all.indexOf(id) === i && id !== a && !state.entities[id].isPlayerControlled && !sameBloc(state, id, a) && !areAllied(state, id, a) && opinionOf(state, id, a) < 5 && !isSanctioning(state, id, a)).sort((p, q) => state.entities[q].economy.gdpUsd - state.entities[p].economy.gdpUsd).slice(0, 6)
      for (const id of l) applySanction(state, id, a)
      changeConduct(state, a, { prestige: -10 })
      return l.length ? `${listed(l.slice(0, 4).map((i) => nameOf(state, i)))}${l.length > 4 ? ' and others' : ''} impose sanctions on ${nameOf(state, a)}` : `few countries follow the call for sanctions on ${nameOf(state, a)}`
    }
    case 'ceasefire': {
      if (!war) return 'the war was already over'
      const heed = Math.abs(war.warScore) < 45 || r.rng() < 0.35
      if (heed) { war.ceasefireUntil = turn + 40; war.offensive = null }
      return heed ? 'the guns fall silent for four months, time for talks' : 'the side that is winning ignores the call'
    }
    case 'peacekeepers': {
      if (!war) return 'the war was already over'
      war.ceasefireUntil = turn + 90
      war.offensive = null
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
      if (state.entities[a].isPlayerControlled || r.rng() > 0.45) return `${nameOf(state, a)} refuses to comply and faces growing isolation`
      delete n.bonuses.nukeCost
      n.bonuses.nukeProgress = round((n.bonuses.nukeProgress ?? 0) * 0.5, 3)
      return `${nameOf(state, a)} halts its programme and lets inspectors in`
    }
    case 'health': {
      for (const ep of state.sim!.epidemics ?? []) if (ep.endTurn == null) ep.vaccine = Math.min(1, round(ep.vaccine + 0.15, 3))
      return 'laboratories share their results and a vaccine comes closer'
    }
    case 'passage': {
      const s = b
      if (!blockedNow(state, s)) return 'ships were passing again already'
      if (a && r.rng() > 0.5) return `${nameOf(state, a)} ignores the demand`
      openStrait(state, s)
      return `${STRAIT[s]?.name ?? 'the strait'} is open again`
    }
  }
}

function hold(r: Round, x: UnResolution): void {
  const { state, turn } = r
  const c = countUp(state, x)
  for (const v of ['yes', 'no', 'abstain'] as const) for (const id of c[v]) x.votes[id] = v
  x.vetoedBy = c.veto
  x.passed = c.passes
  x.voteTurn = turn
  // Governments notice who voted against them.
  for (const s of x.subjectIds) if (living(state, s) && (x.kind === 'condemn' || x.kind === 'sanctions' || x.kind === 'nonproliferation')) for (const v of votersOf(state, x)) if (v !== s && (x.council || state.entities[v].isPlayerControlled || r.order.poles.some((p) => p.id === v))) adjustOpinion(state, s, v, x.votes[v] === 'yes' ? -2.5 : x.votes[v] === 'no' ? 3 : 0)
  const body = x.council ? 'Security Council' : 'General Assembly'
  const tally = `${c.yes.length} in favour, ${c.no.length} against, ${c.abstain.length} abstaining`
  const ids = [x.proposerId, ...x.subjectIds.filter((s) => state.entities[s]), ...c.veto].filter((v, i, l) => l.indexOf(v) === i)
  const mine = votersOf(state, x).includes(state.playerEntityId) && (x.pledges[state.playerEntityId] || ids.includes(state.playerEntityId))
  if (c.passes) {
    x.no = r.order.un.nextNo++
    x.effect = carryOut(r, x)
    const o = { category: 'diplomacy' as const, importance: x.council ? ('major' as const) : ('medium' as const), historyCategory: 'organization' as const, causes: [x.why], consequences: [x.effect[0].toUpperCase() + x.effect.slice(1)] }
    const text = `By ${tally}, the UN ${body} has adopted a resolution brought by ${nameOf(state, x.proposerId)}: ${x.title.toLowerCase().startsWith('an ') || x.title.startsWith('A ') ? x.title[0].toLowerCase() + x.title.slice(1) : x.title}. The result: ${x.effect}.`
    if (mine) tell(state, turn, `UN ${body} Adopts Resolution ${x.no}: ${x.title}`, text, ids, o)
    else report(r, `UN ${body} Adopts Resolution ${x.no}: ${x.title}`, text, ids, o)
  } else {
    x.effect = c.veto.length ? `vetoed by ${listed(c.veto.map((v) => nameOf(state, v)))}` : 'no majority'
    const o = { category: 'diplomacy' as const, importance: 'medium' as const, historyCategory: 'organization' as const, causes: c.veto.length ? c.veto.map((v) => `${nameOf(state, v)} ${positionOn(state, x, v).why}`) : ['Too few governments agreed'], consequences: ['The United Nations takes no action'] }
    const head = c.veto.length ? `${nameOf(state, c.veto[0])} Vetoes UN Resolution: ${x.title}` : `UN Resolution Fails: ${x.title}`
    const text = `The draft brought by ${nameOf(state, x.proposerId)} received ${tally}${c.veto.length ? `, but ${listed(c.veto.map((v) => nameOf(state, v)))} used ${c.veto.length > 1 ? 'their' : 'its'} veto` : ''}.`
    if (mine) tell(state, turn, head, text, ids, o)
    else if (x.council) report(r, head, text, ids, o)
  }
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
  if (x.council && countUp(state, x).veto.length && r.rng() < 0.45 && c.kind !== 'peacekeepers') x.council = false
  if (votersOf(state, x).includes(state.playerEntityId) && (x.council || x.subjectIds.includes(state.playerEntityId))) tell(state, turn, `The UN Will Vote on ${x.title}`, `${nameOf(state, x.proposerId)} has brought a draft before the UN ${x.council ? 'Security Council' : 'General Assembly'}: ${x.title}. Your country has a vote. You can decide on the United Nations page, and try to win others over.`, [x.proposerId, state.playerEntityId], { category: 'diplomacy', importance: 'medium', causes: [x.why] })
}

export function advanceUn(r: Round): void {
  if (!unOf(r.state)?.active) return
  if (!r.order.un.seats.length || r.turn % 122 < 10) {
    const first = !r.order.un.seats.length
    const seats = electSeats(r.state, r.turn)
    if (!first && seats.includes(r.state.playerEntityId)) tell(r.state, r.turn, `${nameOf(r.state, r.state.playerEntityId)} Wins a Seat on the UN Security Council`, `For the next year your country votes on war, peace and sanctions together with the five permanent members.`, [r.state.playerEntityId], { category: 'diplomacy', importance: 'major', historyCategory: 'organization', causes: ['The yearly election of members'], consequences: ['A vote on binding resolutions'] })
  }
  for (const x of openDrafts(r.state)) if (x.voteTurn <= r.turn) hold(r, x)
  newDraft(r)
}
export const influenceAtUn = (state: WorldState, id: string): number => Math.round(unit((conductOf(state, id).prestige - 30) * 0.7 + Math.log10(Math.max(1e8, state.entities[id].economy.gdpUsd) / 1e9) * 9 + (permanent(state).includes(id) ? 18 : councilOf(state).includes(id) ? 8 : 0) + Object.values(state.sim?.order?.influence ?? {}).filter((x) => (x[id] ?? 0) >= 30).length * 0.8))
export const votedTogether = (state: WorldState, a: string, b: string): number | null => {
  const l = (state.sim?.order?.un.resolutions ?? []).filter((x) => x.votes[a] && x.votes[b])
  return l.length >= 2 ? Math.round((l.filter((x) => x.votes[a] === x.votes[b]).length / l.length) * 100) : null
}
