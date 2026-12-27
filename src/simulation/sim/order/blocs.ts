import type { Rivalry, WorldEntity, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { defenceBudgetUsd, forcesOf, militaryStrength } from '../../modules/military'
import { adjustOpinion } from '../../modules/diplomacy'
import { clamp, round } from '../ids'
import { opinionOf } from '../negotiation'
import { areAllied, atWarTogether, changeConduct, conductOf, remember, threatOf, treatiesBetween } from '../relations'
import { adjectiveless, living, nameOf, op, orderOf, powerOf, report, unit, type Round } from './base'
import { rapport } from './leaders'

/**
 * Power blocs, spheres of influence, regional leaders, rivalries and
 * neutrality. Nothing here is scripted: a country leans towards the great
 * power it trades with, buys arms from, is allied to and gets help from.
 */

// ------------------------------------------------------ who leans to whom
/** Security and history ties the data do not show, in points (mid-2020s). */
const ROOTS: Record<string, Record<string, number>> = {
  USA: { JPN: 45, KOR: 45, AUS: 45, NZL: 38, ISR: 42, TWN: 45, PHL: 36, UKR: 30, SAU: 22, ARE: 18, QAT: 24, KWT: 26, BHR: 28, JOR: 26, EGY: 14, MAR: 22, COL: 22, PAN: 24, CRI: 22, ARG: 20, MEX: 18, SGP: 24, THA: 14, MDA: 18, GEO: 14, KEN: 16, XKX: 34, IRL: 24, AUT: 22, CHE: 18, MLT: 22, CYP: 22, IRQ: 10, IND: 10, MHL: 36, FSM: 36, PLW: 36, DOM: 20, GTM: 18, SLV: 18, HND: 14, ECU: 16, PER: 12, CHL: 14, PRY: 18, LBR: 18 },
  CHN: { PRK: 26, PAK: 38, KHM: 34, LAO: 34, MMR: 24, RUS: 16, IRN: 18, LKA: 14, ZWE: 24, ETH: 16, DJI: 14, AGO: 12, VEN: 14, CUB: 20, SRB: 14, KAZ: 14, KGZ: 16, TJK: 18, TKM: 12, NPL: 12, ERI: 22, SDN: 12, COG: 12, ZMB: 14, TZA: 14, SLB: 18, KIR: 12, BLR: 14, HUN: 4, BOL: 12, MDV: 10, UGA: 10 },
  RUS: { BLR: 52, PRK: 26, KAZ: 20, KGZ: 28, TJK: 28, ARM: 14, CUB: 20, NIC: 24, VEN: 18, IRN: 20, MLI: 34, BFA: 30, NER: 26, CAF: 34, ERI: 16, SRB: 18, DZA: 16, UZB: 14, TKM: 10, SYR: 6, GIN: 8, LBY: 8 },
  IND: { BTN: 42, NPL: 16, MUS: 26, BGD: 12, MDV: 10, LKA: 14 },
}
/** Countries that could be the centre of a bloc of their own. */
const POLE_IN = 3
const POLE_OUT = 1.6

export const blocName = (state: WorldState, pole: string | null): string => (!pole ? 'Non-aligned' : pole === 'USA' ? 'Western bloc' : pole === 'CHN' ? 'Chinese-led bloc' : pole === 'RUS' ? 'Russian-led bloc' : `${adjectiveless(nameOf(state, pole))} bloc`)

/** Share of world power: output counts for more than arms. */
function shares(r: Round): { id: string; share: number }[] {
  let gdp = 0
  let arms = 0
  for (const e of r.alive) { gdp += e.economy.gdpUsd; arms += r.strength.get(e.id) ?? 0 }
  return r.alive.map((e) => ({ id: e.id, share: round((e.economy.gdpUsd / Math.max(1, gdp)) * 60 + ((r.strength.get(e.id) ?? 0) / Math.max(1, arms)) * 40, 2) })).sort((a, b) => b.share - a.share)
}

function updatePoles(r: Round): void {
  const was = new Set(r.order.poles.map((p) => p.id))
  const list: { id: string; share: number }[] = []
  for (const s of shares(r)) {
    if (list.length >= 5 || s.share < POLE_OUT) break
    if (!was.has(s.id) && s.share < POLE_IN) continue
    // A power that stands with a stronger one is part of that bloc.
    const pw = powerOf(r.state, s.id)
    // One that has gone its own way gives that up only for a real alliance.
    const limit = was.has(s.id) ? 78 : 58
    const under = list.some((p) => (pw?.ties[p.id] ?? 0) >= limit || (!pw && areAllied(r.state, s.id, p.id)) || (ROOTS[p.id]?.[s.id] ?? 0) >= 40)
    if (!under) list.push(s)
  }
  if (was.size) for (const p of list) if (!was.has(p.id)) report(r, `${nameOf(r.state, p.id)} Emerges as a Great Power`, `With ${p.share.toFixed(1)}% of the world's economic and military weight and no stronger power to follow, ${nameOf(r.state, p.id)} has become a centre of world politics in its own right. Smaller countries are weighing what it can offer them.`, [p.id], { category: 'diplomacy', importance: 'major', historyCategory: 'diplomacy', causes: ['Years of growth in its economy and armed forces'], consequences: ['A new pole in world politics'] })
  r.order.poles = list
}

/** How close a country should be to a great power, 0-100, with the reasons. */
export function tieParts(state: WorldState, e: WorldEntity, pole: string): [number, string][] {
  const n = state.sim!.nations[e.id]
  const pw = n?.power
  const P = state.entities[pole]
  if (!n || !P) return []
  const out: [number, string][] = []
  const add = (v: number, why: string) => { if (Math.abs(v) >= 0.5) out.push([round(v, 1), why]) }
  add(opinionOf(state, e.id, pole) * 0.35, 'what it thinks of the other')
  if (areAllied(state, e.id, pole)) add(24, 'military alliance')
  const signed = treatiesBetween(state, e.id, pole)
  if (signed.some((t) => t.type === 'military_base')) add(8, 'military base')
  if (signed.some((t) => t.type === 'guarantee')) add(10, 'security guarantee')
  const i = n.trade.importPartners.indexOf(pole)
  const x = n.trade.exportPartners.indexOf(pole)
  add((i >= 0 ? 5 - i * 0.8 : 0) + (x >= 0 ? 6 - x : 0), 'trade')
  add((pw?.arms.from[pole] ?? 0) * 16, 'weapons it supplies')
  const invest = n.investment?.from.findIndex(([id]) => id === pole) ?? -1
  if (invest >= 0) add(4 - invest * 0.7, 'investment')
  add((state.sim!.order?.influence[e.id]?.[pole] ?? 0) * 0.12, 'influence at work')
  add(pw?.roots[pole] ?? 0, 'old ties')
  const same = P.government.type === e.government.type
  add(same ? 5 : e.government.type === 'democracy' || P.government.type === 'democracy' ? -4 : 1, same ? 'the same form of government' : e.government.type === 'democracy' || P.government.type === 'democracy' ? 'a different form of government' : 'neither is a democracy')
  if (atWarTogether(state, e.id, pole)) add(-50, 'war')
  if (state.sanctions[`SANC-${pole}-${e.id}`] || state.sanctions[`SANC-${e.id}-${pole}`]) add(-14, 'sanctions')
  return out
}
const tieGoal = (state: WorldState, e: WorldEntity, pole: string): number => unit(22 + tieParts(state, e, pole).reduce((a, [v]) => a + v, 0))
/** Closeness at which a country counts as part of a bloc, and drops out. */
const JOIN = 52
const LEAVE = 44
const LEAD = 6

function choose(pw: { ties: Record<string, number>; bloc: string | null }, poles: string[]): string | null {
  const l = poles.map((p) => ({ p, v: pw.ties[p] ?? 0 })).sort((a, b) => b.v - a.v)
  if (!l.length) return null
  const cur = l.find((x) => x.p === pw.bloc)
  if (cur && cur.v >= LEAVE && l[0].v - cur.v < LEAD) return cur.p
  return l[0].v >= JOIN && l[0].v - (l[1]?.v ?? 0) >= LEAD ? l[0].p : null
}

/** Starting point: everybody where the world of 2027 puts them. */
export function seedAlignment(r: Round): void {
  for (const e of r.alive) {
    const pw = powerOf(r.state, e.id)
    if (pw) for (const [p, l] of Object.entries(ROOTS)) if (l[e.id] && p !== e.id) pw.roots[p] = l[e.id]
  }
  updatePoles(r)
  // Once more, now that it is known who stands with whom.
  const first = r.order.poles.map((p) => p.id)
  for (const id of first) { const pw = powerOf(r.state, id); if (pw) pw.ties = Object.fromEntries(first.filter((p) => p !== id).map((p) => [p, round(tieGoal(r.state, r.state.entities[id], p), 1)])) }
  r.order.poles = []
  updatePoles(r)
  const poles = r.order.poles.map((p) => p.id)
  for (const e of r.alive) {
    const pw = powerOf(r.state, e.id)
    if (!pw) continue
    pw.ties = Object.fromEntries(poles.filter((p) => p !== e.id).map((p) => [p, round(tieGoal(r.state, e, p), 1)]))
    pw.bloc = poles.includes(e.id) ? e.id : doctrineFor(e).neutral ? null : choose(pw, poles)
    pw.blocSince = r.turn
  }
  // Countries on good terms with a power already owe it something.
  for (const e of r.alive) for (const p of poles) {
    const t = powerOf(r.state, e.id)?.ties[p] ?? 0
    if (p !== e.id && t > 45) (r.order.influence[e.id] ??= {})[p] = Math.round((t - 35) * 0.8)
  }
}

export function advanceBlocs(r: Round): void {
  if (r.turn % 60 < 10 || !r.order.poles.length) updatePoles(r)

  const poles = r.order.poles.map((p) => p.id).filter((p) => living(r.state, p))
  // A third of the countries each month: ties move slowly.
  const third = Math.floor(r.turn / 10) % 3
  for (const [i, e] of r.alive.entries()) {
    const pw = powerOf(r.state, e.id)
    if (!pw || i % 3 !== third) continue
    for (const p of Object.keys(pw.roots)) pw.roots[p] = round(pw.roots[p] * 0.9925, 2)
    const ties: Record<string, number> = {}
    for (const p of poles) if (p !== e.id) {
      const goal = tieGoal(r.state, e, p)
      const now = pw.ties[p] ?? goal
      ties[p] = round(now + (goal - now) * 0.22, 1)
    }
    pw.ties = ties
    const next = poles.includes(e.id) ? e.id : doctrineFor(e).neutral ? null : choose(pw, poles)
    if (next === pw.bloc) continue
    const old = pw.bloc
    pw.bloc = next
    const long = r.turn - pw.blocSince > 120
    pw.blocSince = r.turn
    if (poles.includes(e.id) || (old && !poles.includes(old))) continue
    if (old && living(r.state, old)) adjustOpinion(r.state, e.id, old, -5)
    if (next) adjustOpinion(r.state, e.id, next, 4)
    if (e.economy.gdpUsd < 4e10 && !e.isPlayerControlled) continue
    if (!long && !e.isPlayerControlled) continue
    const why = next ? tieParts(r.state, e, next).filter(([v]) => v > 3).sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, w]) => w) : ['weaker ties to every great power']
    report(r, next ? `${e.name} Moves Into the ${blocName(r.state, next).replace(/\bbloc\b/, 'Bloc')}` : `${e.name} Drifts Away From ${nameOf(r.state, old)}`, next ? `${e.name} is now counted among the partners of ${nameOf(r.state, next)}${old ? ` after years on the side of ${nameOf(r.state, old)}` : ', having belonged to no bloc before'}. What brought them together: ${why.join(', ')}.` : `${e.name} no longer follows the lead of ${nameOf(r.state, old)} and belongs to no bloc.`, [e.id, ...(next ? [next] : []), ...(old ? [old] : [])], { category: 'diplomacy', importance: e.economy.gdpUsd > 6e11 ? 'major' : 'medium', historyCategory: 'diplomacy', causes: why, consequences: [next ? `It will tend to vote and act with ${nameOf(r.state, next)}` : 'It will decide case by case'] })
  }
}

export interface Bloc { pole: string | null; name: string; members: string[]; gdpShare: number; armsShare: number }
export function blocsOf(state: WorldState): Bloc[] {
  const alive = Object.values(state.entities).filter((e) => living(state, e.id))
  const gdp = alive.reduce((a, e) => a + e.economy.gdpUsd, 0)
  const str = new Map(alive.map((e) => [e.id, militaryStrength(e)]))
  const arms = [...str.values()].reduce((a, v) => a + v, 0)
  const make = (pole: string | null, l: WorldEntity[]): Bloc => ({ pole, name: blocName(state, pole), members: l.sort((a, b) => b.economy.gdpUsd - a.economy.gdpUsd).map((e) => e.id), gdpShare: round((l.reduce((a, e) => a + e.economy.gdpUsd, 0) / Math.max(1, gdp)) * 100, 1), armsShare: round((l.reduce((a, e) => a + (str.get(e.id) ?? 0), 0) / Math.max(1, arms)) * 100, 1) })
  return [...(state.sim?.order?.poles ?? []).map((p) => make(p.id, alive.filter((e) => powerOf(state, e.id)?.bloc === p.id))), make(null, alive.filter((e) => !powerOf(state, e.id)?.bloc))]
}
export const sameBloc = (state: WorldState, a: string, b: string): boolean => { const x = powerOf(state, a)?.bloc; return !!x && x === powerOf(state, b)?.bloc }

// -------------------------------------------------------------- influence
export type InfluenceWay = 'investment' | 'military' | 'politics' | 'pressure' | 'media'
export const WAY: Record<InfluenceWay, { name: string; does: string; gain: number; cost: number; opinion: number }> = {
  investment: { name: 'investment and loans', does: 'builds roads, ports and factories there', gain: 9, cost: 1, opinion: 4 },
  military: { name: 'military assistance', does: 'trains and equips its armed forces', gain: 8, cost: 0.6, opinion: 3 },
  politics: { name: 'support for friendly politicians', does: 'pays allied parties and groups there', gain: 7, cost: 0.25, opinion: -1 },
  media: { name: 'media and culture', does: 'pays for broadcasters, schools and scholarships there', gain: 5, cost: 0.2, opinion: 2 },
  pressure: { name: 'pressure', does: 'uses trade, energy and threats', gain: 8, cost: 0.05, opinion: -9 },
}
/** What a campaign costs: grows with the size of the country courted. */
export const influenceCost = (state: WorldState, target: string, way: InfluenceWay): number => Math.max(3e7, state.entities[target].economy.gdpUsd * 0.0025) * WAY[way].cost
export const influenceIn = (state: WorldState, target: string): [string, number][] => Object.entries(state.sim?.order?.influence[target] ?? {}).filter(([, v]) => v >= 3).sort((a, b) => b[1] - a[1])

/** A campaign for influence. Returns the points won. */
export function campaign(state: WorldState, by: string, target: string, way: InfluenceWay, turn: number): number {
  const w = WAY[way]
  const T = state.entities[target]
  const B = state.entities[by]
  const inf = (orderOf(state).influence[target] ??= {})
  const size = clamp(1.6 - Math.log10(Math.max(1e9, T.economy.gdpUsd) / 1e10) * 0.45, 0.25, 1.6)
  const heft = clamp(0.6 + Math.log10(Math.max(1, B.economy.gdpUsd / T.economy.gdpUsd)) * 0.35, 0.3, 1.5)
  const welcome = clamp(1 + opinionOf(state, target, by) / 120, 0.3, 1.6)
  const poor = way === 'investment' ? clamp(1.4 - T.economy.gdpPerCapitaUsd / 40000, 0.6, 1.4) : way === 'politics' ? clamp(1.4 - T.government.stability / 120, 0.6, 1.3) : 1
  const gain = round(w.gain * size * heft * (way === 'pressure' ? 1 : welcome) * poor * (1 - (inf[by] ?? 0) / 130), 1)
  B.economy.treasuryUsd -= influenceCost(state, target, way)
  inf[by] = round(unit((inf[by] ?? 0) + gain), 1)
  for (const o of Object.keys(inf)) if (o !== by) inf[o] = round(Math.max(0, inf[o] - gain * 0.25), 1)
  adjustOpinion(state, by, target, w.opinion)
  if (way === 'pressure') remember(state, target, by, 'threat', -5, 'Put us under economic and political pressure', turn)
  if (way === 'investment') T.economy.treasuryUsd += influenceCost(state, target, way) * 0.7
  if (way === 'military') T.military.techLevel = round(unit(T.military.techLevel + 0.3), 1)
  return gain
}

/** Powers court countries that matter to them and are not yet taken. */
function compete(r: Round): void {
  const players = [...new Set([...r.order.poles.map((p) => p.id), ...Object.values(r.order.regional)])].filter((id) => living(r.state, id) && !r.state.entities[id].isPlayerControlled)
  for (const id of players) {
    const pole = r.order.poles.some((p) => p.id === id)
    if (r.rng() > (pole ? 0.7 : 0.2)) continue
    const me = r.state.entities[id]
    if (me.economy.treasuryUsd < me.economy.gdpUsd * 0.004) continue
    const sub = (me as { subregion?: string }).subregion
    const best = r.alive
      .filter((t) => t.id !== id && t.kind === 'country' && t.economy.gdpUsd < me.economy.gdpUsd * 0.25 && op(r, t.id, id) > -45 && (pole || (t as { subregion?: string }).subregion === sub))
      .map((t) => {
        const inf = r.order.influence[t.id] ?? {}
        const rival = Math.max(0, ...Object.entries(inf).filter(([o]) => o !== id).map(([o, v]) => (heatBetween(r.state, id, o) > 30 ? v : v * 0.3)))
        const own = inf[id] ?? 0
        const strait = Object.values(STRAIT_KEEPERS).some((l) => l.includes(t.id)) ? 12 : 0
        const near = (t as { subregion?: string }).subregion === sub ? 14 : 0
        return { t, s: near + strait + rival * 0.35 + Math.log10(Math.max(1e9, t.economy.gdpUsd) / 1e9) * 7 + op(r, t.id, id) * 0.15 - Math.max(0, own - 45) + r.rng() * 25 }
      })
      .sort((a, b) => b.s - a.s)[0]
    if (!best) continue
    const d = doctrineFor(me)
    const T = best.t
    const way: InfluenceWay = d.aggression > 0.55 && op(r, T.id, id) < 5 && r.rng() < 0.4 ? 'pressure' : r.atWar.has(T.id) || (d.militaryFocus > 0.6 && r.rng() < 0.45) ? 'military' : T.government.stability < 45 && r.rng() < 0.4 ? 'politics' : r.rng() < 0.75 ? 'investment' : 'media'
    const leaderWas = influenceIn(r.state, T.id)[0]?.[0]
    campaign(r.state, id, T.id, way, r.turn)
    const top = influenceIn(r.state, T.id)
    if (leaderWas && top[0]?.[0] === id && leaderWas !== id && top[0][1] >= 28 && heatBetween(r.state, id, leaderWas) > 25) {
      heat(r, id, leaderWas, 5, `Both compete for influence in ${T.name}`)
      report(r, `${me.name} Overtakes ${nameOf(r.state, leaderWas)} in ${T.name}`, `Through ${WAY[way].name}, ${me.name} has become the most influential outside power in ${T.name}, a place ${nameOf(r.state, leaderWas)} held until now.`, [T.id, id, leaderWas], { category: 'diplomacy', importance: T.economy.gdpUsd > 1e11 ? 'medium' : 'minor', historyCategory: 'diplomacy', causes: [`${me.name}: ${WAY[way].name}`], consequences: [`${T.name} moves closer to ${me.name}`, 'More rivalry between the two powers'] })
    }
  }
}
/** The countries on each strait (order/supply.ts); here to avoid a loop. */
export const STRAIT_KEEPERS: Record<string, string[]> = { suez: ['EGY'], hormuz: ['IRN', 'OMN'], malacca: ['MYS', 'SGP', 'IDN'], panama: ['PAN'], bab: ['YEM', 'DJI'], bosporus: ['TUR'], gibraltar: ['ESP', 'MAR', 'GBR'], taiwan: ['TWN', 'CHN'], danish: ['DNK', 'SWE'] }

function fadeInfluence(r: Round): void {
  for (const [t, inf] of Object.entries(r.order.influence)) {
    if (!living(r.state, t)) { delete r.order.influence[t]; continue }
    const pw = powerOf(r.state, t)
    for (const by of Object.keys(inf)) {
      // It settles at what lasting ties support.
      const base = clamp(((pw?.ties[by] ?? 25) - 35) * 0.8, 0, 60)
      inf[by] = round(inf[by] + (base - inf[by]) * 0.03, 1)
      if (inf[by] < 1 || !living(r.state, by)) delete inf[by]
    }
  }
}

// ------------------------------------------------------- regional leaders
export const regionOf = (e: WorldEntity): string => (e as { subregion?: string }).subregion ?? 'the world'
function regionalLeaders(r: Round): void {
  const groups = new Map<string, WorldEntity[]>()
  for (const e of r.alive) if (e.kind === 'country') groups.set(regionOf(e), [...(groups.get(regionOf(e)) ?? []), e])
  for (const [reg, l] of groups) {
    if (l.length < 3) continue
    const arms = l.reduce((a, e) => a + (r.strength.get(e.id) ?? 0), 0)
    const gdp = l.reduce((a, e) => a + e.economy.gdpUsd, 0)
    const weight = (e: WorldEntity) => ((r.strength.get(e.id) ?? 0) / Math.max(1, arms)) * 50 + (e.economy.gdpUsd / Math.max(1, gdp)) * 50
    const top = [...l].sort((a, b) => weight(b) - weight(a))[0]
    const was = r.order.regional[reg]
    if (was === top.id) continue
    if (was && living(r.state, was) && weight(top) < weight(r.state.entities[was]) * 1.2) continue
    r.order.regional[reg] = top.id
    if (!was) continue
    changeConduct(r.state, top.id, { prestige: 6 })
    if (living(r.state, was)) heat(r, top.id, was, 12, `Both want to lead ${reg}`)
    report(r, `${top.name} Becomes the Leading Power in ${reg}`, `${top.name} has overtaken ${nameOf(r.state, was)} as the strongest country in ${reg}, with ${Math.round(weight(top))}% of the region's economic and military weight.`, [top.id, was], { category: 'diplomacy', importance: 'medium', historyCategory: 'diplomacy', causes: ['A shift in economic and military strength'], consequences: ['Neighbours adjust to the new balance'] })
  }
}

// ------------------------------------------------------------- rivalries
export const rivalryOf = (state: WorldState, a: string, b: string): Rivalry | undefined => state.sim?.order?.rivalries.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a))
export const heatBetween = (state: WorldState, a: string, b: string): number => rivalryOf(state, a, b)?.heat ?? 0
export const rivalriesOf = (state: WorldState, id: string): Rivalry[] => (state.sim?.order?.rivalries ?? []).filter((x) => x.a === id || x.b === id).sort((a, b) => b.heat - a.heat)
const milPct = (e: WorldEntity) => e.economy.militarySpendingPctOfGdp

function addRivalry(r: Round, a: string, b: string, h: number, why: string): Rivalry {
  const x: Rivalry = { a, b, heat: h, since: r.turn, why, pctA: milPct(r.state.entities[a]), pctB: milPct(r.state.entities[b]), raceSince: null, calmYears: 0 }
  r.order.rivalries.push(x)
  return x
}
export function heat(r: Round, a: string, b: string, by: number, why?: string): void {
  const x = rivalryOf(r.state, a, b)
  if (!x) return
  x.heat = round(unit(x.heat + by), 1)
  if (why && by > 0) x.why = why
}
export function seedRivalries(r: Round): void {
  for (const e of r.alive) for (const o of doctrineFor(e).rivals ?? []) if (living(r.state, o) && !rivalryOf(r.state, e.id, o)) addRivalry(r, e.id, o, round(clamp(45 - (op(r, e.id, o) + op(r, o, e.id)) * 0.25, 25, 85), 0), 'A long history of conflict and competition')
}
const setRival = (e: WorldEntity, o: string, on: boolean) => {
  const now = doctrineFor(e).rivals ?? []
  if (now.includes(o) !== on) e.rivalIds = on ? [...now, o].slice(-6) : now.filter((x) => x !== o)
}
/** Large enough, or close enough, to matter to each other. */
const matter = (r: Round, a: WorldEntity, b: WorldEntity) => (r.strength.get(a.id) ?? 0) > (r.strength.get(b.id) ?? 0) * 0.12 && (r.strength.get(b.id) ?? 0) > (r.strength.get(a.id) ?? 0) * 0.12

function advanceRivalries(r: Round): void {
  const { state, turn } = r
  const year = turn % 122 < 10
  r.order.rivalries = r.order.rivalries.filter((x) => living(state, x.a) && living(state, x.b))
  for (const x of [...r.order.rivalries]) {
    const A = state.entities[x.a]
    const B = state.entities[x.b]
    const war = atWarTogether(state, x.a, x.b)
    const feel = (op(r, x.a, x.b) + op(r, x.b, x.a)) / 2
    const goal = unit(30 - feel * 0.6 + (war ? 40 : 0) + (x.raceSince != null ? 8 : 0) - rapport(state, x.a, x.b) * 0.1 + (conductOf(state, x.a).aggression + conductOf(state, x.b).aggression) * 0.1)
    x.heat = round(x.heat + (goal - x.heat) * 0.05, 1)
    if (!year) continue
    // The arms race: both spend a growing share of their income on arms.
    const [pa, pb] = [milPct(A), milPct(B)]
    const up = pa > x.pctA * 1.04 && pb > x.pctB * 1.04
    const down = pa < x.pctA * 0.99 && pb < x.pctB * 0.99
    if (x.raceSince == null && up && x.heat > 42 && !war && matter(r, A, B)) {
      x.raceSince = turn
      x.heat = unit(x.heat + 6)
      report(r, `${A.name} and ${B.name} Enter an Arms Race`, `Within a year ${A.name} has raised its defence budget from ${x.pctA.toFixed(1)}% to ${pa.toFixed(1)}% of GDP and ${B.name} from ${x.pctB.toFixed(1)}% to ${pb.toFixed(1)}%. Each points at the other.`, [x.a, x.b], { category: 'military', importance: 'major', historyCategory: 'military', causes: [x.why, 'Fear of falling behind'], consequences: ['More money for weapons on both sides', 'A greater risk that an incident gets out of hand'] })
    } else if (x.raceSince != null && (down || x.heat < 28)) {
      x.raceSince = null
      report(r, `The Arms Race Between ${A.name} and ${B.name} Slows Down`, `${A.name} and ${B.name} no longer raise their defence budgets in step.`, [x.a, x.b], { category: 'military', importance: 'medium', historyCategory: 'military', causes: ['Lower tension or empty treasuries'], consequences: ['Less pressure on both budgets'] })
    }
    x.pctA = round(pa, 2)
    x.pctB = round(pb, 2)
    x.calmYears = x.heat < 26 && feel > 0 ? x.calmYears + 1 : 0
    if (x.calmYears < 3) continue
    r.order.rivalries.splice(r.order.rivalries.indexOf(x), 1)
    setRival(A, x.b, false)
    setRival(B, x.a, false)
    report(r, `${A.name} and ${B.name} Put Their Rivalry Behind Them`, `After ${Math.max(3, Math.round((turn - x.since) / 122))} years as rivals, ${A.name} and ${B.name} have had friendly relations for three years running. Their planners no longer treat each other as opponents.`, [x.a, x.b], { category: 'diplomacy', importance: 'major', historyCategory: 'diplomacy', causes: ['Years of improving relations'], consequences: ['New room for agreements between them'] })
  }
  // New ones grow out of lasting hostility.
  if (turn % 30 >= 10) return
  let made = 0
  for (const e of r.alive) {
    if (made >= 1 || rivalriesOf(state, e.id).length >= 4) continue
    const rel = e.relations.filter((x) => x.opinion < -48 && op(r, x.otherEntityId, e.id) < -42 && living(state, x.otherEntityId) && !rivalryOf(state, e.id, x.otherEntityId) && matter(r, e, state.entities[x.otherEntityId])).sort((a, b) => a.opinion - b.opinion)[0]
    if (!rel || r.rng() > 0.15) continue
    const O = state.entities[rel.otherEntityId]
    if (rivalriesOf(state, O.id).length >= 5) continue
    const why = threatOf(state, e.id, O.id).why[0] ?? 'lasting hostility'
    addRivalry(r, e.id, O.id, 48, `Relations broke down: ${why}`)
    setRival(e, O.id, true)
    setRival(O, e.id, true)
    made += 1
    if (Math.max(e.economy.gdpUsd, O.economy.gdpUsd) > 1e11) report(r, `${e.name} and ${O.name} Become Strategic Rivals`, `Relations between ${e.name} and ${O.name} have been hostile for so long that each now plans its defence and diplomacy against the other.`, [e.id, O.id], { category: 'diplomacy', importance: 'medium', historyCategory: 'diplomacy', causes: [`For ${e.name}: ${why}`], consequences: ['Both look for allies and arms', 'Agreements between them become harder'] })
  }
}

// ------------------------------------------------------------- neutrality
export const isNeutral = (e: WorldEntity): boolean => !!doctrineFor(e).neutral
/** Frightened neutrals look for shelter; small threatened states and those
 *  who have had enough of war may choose neutrality. Once a decade or so. */
function reviewNeutrality(r: Round): void {
  for (const e of r.alive) {
    if (e.isPlayerControlled || e.kind !== 'country' || r.rng() > 0.012 || r.atWar.has(e.id)) continue
    const worst = rivalriesOf(r.state, e.id)[0]
    const foe = worst ? (worst.a === e.id ? worst.b : worst.a) : e.relations.filter((x) => x.opinion < -35 && living(r.state, x.otherEntityId)).sort((a, b) => a.opinion - b.opinion)[0]?.otherEntityId
    const fear = foe ? threatOf(r.state, e.id, foe).value : 0
    if (isNeutral(e)) {
      if (fear < 58) continue
      e.stance = 'engaged'
      report(r, `${e.name} Gives Up Its Neutrality`, `Facing a growing threat from ${nameOf(r.state, foe)}, ${e.name} has ended its policy of neutrality and is looking for partners in defence.`, [e.id, foe!], { category: 'diplomacy', importance: 'major', historyCategory: 'diplomacy', causes: [`Fear of ${nameOf(r.state, foe)}`], consequences: ['It may now join alliances'] })
    } else if (!e.allianceIds.length && fear < 40 && e.population.total < 3e7 && doctrineFor(e).aggression < 0.25 && !powerOf(r.state, e.id)?.bloc && r.rng() < 0.25) {
      e.stance = 'neutral'
      if (e.economy.gdpUsd > 3e10) report(r, `${e.name} Declares Neutrality`, `${e.name} has declared that it will join no alliance and take no side in the disputes of the great powers.`, [e.id], { category: 'diplomacy', importance: 'medium', historyCategory: 'diplomacy', causes: ['No wish to be drawn into the quarrels of others'], consequences: ['It stays out of alliances and wars of choice'] })
    }
  }
}

export function advancePowers(r: Round): void {
  advanceBlocs(r)
  if (r.turn % 60 < 10) regionalLeaders(r)
  fadeInfluence(r)
  compete(r)
  advanceRivalries(r)
  reviewNeutrality(r)
}
export { regionalLeaders }

// ------------------------------------------- the relationship in full
export interface Relationship { opinion: number; trust: number; hostility: number; cooperation: number; alignment: number; leaders: number; why: string[] }
/** Four sides of a relationship, 0-100, as country a sees it. */
export function relationship(state: WorldState, a: string, b: string): Relationship {
  const opinion = opinionOf(state, a, b)
  const list = treatiesBetween(state, a, b)
  const c = conductOf(state, b)
  const broken = (state.sim?.memories ?? []).filter((m) => m.holderId === a && m.aboutId === b && (m.kind === 'broken_treaty' || m.kind === 'broken_promise')).length
  const war = atWarTogether(state, a, b)
  const na = state.sim!.nations[a]
  const trade = na.trade.importPartners.includes(b) || na.trade.exportPartners.includes(b)
  const x = powerOf(state, a)?.ties ?? {}
  const y = powerOf(state, b)?.ties ?? {}
  const poles = Object.keys(x).filter((p) => p in y)
  const gap = poles.length ? poles.reduce((s, p) => s + Math.abs(x[p] - y[p]), 0) / poles.length : 25
  const direct = x[b] ?? y[a]
  const r = rapport(state, a, b)
  const threat = threatOf(state, a, b).value
  return {
    opinion: Math.round(opinion),
    trust: Math.round(unit(c.credibility * 0.6 + opinion * 0.3 + list.length * 4 - broken * 18 + r * 0.08 - (war ? 40 : 0))),
    hostility: Math.round(unit(-opinion * 0.6 + threat * 0.35 + heatBetween(state, a, b) * 0.35 + (war ? 50 : 0) - 8)),
    cooperation: Math.round(unit(list.length * 13 + (trade ? 18 : 0) + (areAllied(state, a, b) ? 22 : 0) + opinion * 0.35 - (state.sanctions[`SANC-${a}-${b}`] || state.sanctions[`SANC-${b}-${a}`] ? 35 : 0))),
    alignment: Math.round(unit(direct != null ? direct : 88 - gap * 2 + (sameBloc(state, a, b) ? 12 : 0) + (state.entities[a].government.type === state.entities[b].government.type ? 5 : -8))),
    leaders: r,
    why: [`It ${c.credibility >= 65 ? 'keeps its word' : c.credibility >= 45 ? 'has bent its word before' : 'is known for breaking its word'}`, ...(broken ? ['It has broken an agreement with us'] : []), ...(heatBetween(state, a, b) > 25 ? [`Rivals: ${rivalryOf(state, a, b)!.why.toLowerCase()}`] : []), ...(threat >= 40 ? [`It worries us: ${threatOf(state, a, b).why[0]}`] : [])],
  }
}

/** Reputation abroad: four sides, 0-100. */
export function reputation(state: WorldState, id: string): { label: string; value: number; note: string }[] {
  const c = conductOf(state, id)
  const e = state.entities[id]
  const f = state.sim?.nations[id]?.finance
  const money = Math.round(f?.rating ?? unit(100 - e.economy.debtToGdpPct * 0.4))
  return [
    { label: 'Reliability', value: Math.round(c.credibility), note: 'keeps its agreements' },
    { label: 'Peacefulness', value: Math.round(100 - c.aggression), note: 'no invasions, annexations or threats' },
    { label: 'Economic standing', value: money, note: 'lenders and investors trust it' },
    { label: 'Prestige', value: Math.round(c.prestige), note: 'diplomatic weight and respect' },
  ]
}
export const warheadsOf = (e: WorldEntity): number => forcesOf(e).warheads
export { defenceBudgetUsd }
