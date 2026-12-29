import type { Portfolio, ProjectType, WorldEntity, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { adjustOpinion } from '../../modules/diplomacy'
import { applyStartProject, projectLabel, projectProblem, PROJECTS } from '../../modules/projects'
import { formatDate, turnToDate } from '../../gameDate'
import { usdText } from '../civicOrders'
import { ratingLabel } from '../finance'
import { clamp, round } from '../ids'
import { appointMinister, portfolioTitle } from '../people'
import { nudgeMood } from '../politics'
import { areAllied, changeConduct, nearness } from '../relations'
import { adjectiveless as of, listed, nameOf, report, tell, type Round } from '../order/base'
import { leaderOf } from '../order/leaders'
import { BY_DAY, NATIONAL_DAY, type NationalDay } from './days'
import { keep, lifeOf } from './store'

/** National days, parades, mourning, public works, cabinet changes, and the
 *  monthly marks behind approval and credit outlook. */

// ------------------------------------------------------------ national days
const DAY = 86400000
const md = (d: Date) => d.toISOString().slice(5, 10)
/** Countries whose national day falls in this round. */
export function celebrating(turn: number): string[] {
  const end = turnToDate(turn).getTime()
  return [0, 1, 2].flatMap((i) => BY_DAY[md(new Date(end - i * DAY))] ?? [])
}
/** The round in which a country next celebrates. */
export function nextNationalDay(id: string, turn: number): { turn: number; date: string; day: NationalDay } | null {
  const day = NATIONAL_DAY[id]
  if (!day) return null
  const now = turnToDate(turn)
  for (const y of [0, 1]) {
    const at = Date.UTC(now.getUTCFullYear() + y, Number(day.md.slice(0, 2)) - 1, Number(day.md.slice(3)))
    if (at > now.getTime() - 3 * DAY) return { turn: turn + Math.max(0, Math.ceil((at - now.getTime()) / DAY / 3)), date: formatDate(new Date(at)), day }
  }
  return null
}
export const isMourning = (state: WorldState, id: string): boolean => (state.sim?.life?.mourning ?? []).some((m) => m.countryId === id && m.untilTurn > state.turn)

export function advanceDays(r: Round): void {
  for (const id of celebrating(r.turn)) {
    const e = r.state.entities[id]
    if (!e || !r.alive.includes(e)) continue
    const day = NATIONAL_DAY[id]
    const years = day.year ? turnToDate(r.turn).getUTCFullYear() - day.year : 0
    const big = years > 0 && years % 25 === 0
    const mine = e.isPlayerControlled
    const imp = { category: 'politics' as const, importance: 'minor' as const }
    if (isMourning(r.state, id)) { if (mine) report(r, `${e.name} Marks ${day.name} in Silence`, `Because of the national mourning there are no celebrations this year.`, [id], imp); continue }
    const angry = r.state.sim!.nations[id].politics.approval < 28 || e.population.unrest > 55
    nudgeMood(r.state, id, angry ? -0.4 : big ? 1.2 : 0.5)
    const parade = !mine && !r.atWar.has(id) && (big || doctrineFor(e).militaryFocus > 0.6 || ['authoritarian', 'military_junta', 'communist_state'].includes(e.government.type) || ['FRA', 'IND'].includes(id)) && e.military.personnelActive > 5000
    const worried = parade ? holdParade(r.state, id, day.name, r.turn) : []
    if (!mine && e.economy.gdpUsd < (big ? 3e11 : 2e12) && !(worried.includes(r.state.playerEntityId))) continue
    report(r, `${e.name} Celebrates ${day.name}`, `${years > 0 ? `${big ? 'A round anniversary: it' : 'It'} is ${years} years since ${day.year}. ` : ''}${angry ? 'Protesters used the festivities to show their anger at the government.' : `Flags, music and fireworks in ${e.capital}${e.capital.endsWith('.') ? '' : '.'}`}${parade ? ` Troops and tanks paraded through the capital${worried.length ? `; ${listed(worried.slice(0, 3).map((x) => nameOf(r.state, x)))} watched with concern` : ''}.` : ''}${mine ? ' You can hold a military parade for the occasion.' : ''}`, [id], imp)
  }
}

// ----------------------------------------------------------------- parades
/** Shows strength: pride at home, worry among rivals. Returns the worried. */
export function holdParade(state: WorldState, id: string, why: string, turn: number): string[] {
  const e = state.entities[id]
  e.economy.treasuryUsd -= paradeCost(e)
  e.military.morale = clamp(e.military.morale + 1, 0, 100)
  nudgeMood(state, id, 0.4)
  const worried = Object.values(state.entities).filter((x) => x.id !== id && x.territoryRegionIds.length && !areAllied(state, x.id, id) && nearness(x, e) >= 0.75 && (x.relations.find((y) => y.otherEntityId === id)?.opinion ?? 0) < -25)
  for (const x of worried) adjustOpinion(state, x.id, id, -1)
  changeConduct(state, id, { prestige: 0.4, aggression: worried.length ? 0.3 : 0 })
  keep(lifeOf(state).parades, { countryId: id, turn, why, worried: worried.map((x) => x.id) }, 60)
  return worried.map((x) => x.id)
}
export const paradeCost = (e: WorldEntity): number => clamp(e.economy.gdpUsd * 8e-6, 5e5, 6e7)

// ---------------------------------------------------------------- mourning
export const unmourned = (state: WorldState, id: string) => (state.sim?.life?.tragedies ?? []).filter((t) => t.countryId === id && !t.mourned && state.turn - t.turn <= 20)
export function declareMourning(state: WorldState, id: string, why: string, days: number, turn: number): string[] {
  const life = lifeOf(state)
  for (const t of life.tragedies) if (t.countryId === id) t.mourned = true
  keep(life.mourning, { countryId: id, turn, untilTurn: turn + Math.max(1, Math.round(days / 3)), why }, 60)
  nudgeMood(state, id, 0.8)
  const e = state.entities[id]
  e.population.unrest = clamp(e.population.unrest - 1, 0, 100)
  // Friends send their condolences.
  const friends = e.relations.filter((x) => x.opinion > 25 && state.entities[x.otherEntityId]?.territoryRegionIds.length).sort((a, b) => b.opinion - a.opinion).slice(0, 5).map((x) => x.otherEntityId)
  for (const f of friends) adjustOpinion(state, id, f, 0.5)
  return friends
}
export function advanceMourning(r: Round): void {
  for (const t of lifeOf(r.state).tragedies) {
    const e = r.state.entities[t.countryId]
    if (t.mourned || !e || e.isPlayerControlled || r.turn - t.turn > 6 || !r.alive.includes(e)) continue
    const days = t.deaths === 0 ? 7 : t.deaths > 2000 ? 7 : 3
    const friends = declareMourning(r.state, e.id, t.why, days, r.turn)
    if (e.economy.gdpUsd > 2e11 || friends.includes(r.state.playerEntityId)) report(r, `${e.name} Declares ${days} Days of National Mourning`, `Flags fly at half-mast after ${t.why}.${friends.length ? ` Condolences came from ${listed(friends.slice(0, 4).map((x) => nameOf(r.state, x)))}.` : ''}`, [e.id], { category: 'politics', importance: 'minor' })
  }
}

// ------------------------------------------------------------ public works
const WORKS: ProjectType[] = ['airport', 'highway', 'port', 'railway', 'high_speed_rail']
/** Governments with money to spare announce -- and really build -- works. */
export function advanceWorks(r: Round): void {
  let left = 2
  for (let i = 0; i < 12 && left > 0; i++) {
    const e = r.alive[Math.floor(r.rng() * r.alive.length)]
    const budget = Math.min(e.economy.treasuryUsd * 0.15, e.economy.gdpUsd * 0.004)
    if (e.isPlayerControlled || r.atWar.has(e.id) || budget < 1e8 || lifeOf(r.state).works.some((w) => w.countryId === e.id && r.turn - w.turn < 240)) continue
    const type = WORKS[Math.floor(r.rng() * WORKS.length)]
    const def = PROJECTS[type]
    const qty = Math.min(def.maxPerOrder, def.unit === 'km' ? Math.floor(Math.min(budget, 2.5e10) / def.costUsd / 10) * 10 : Math.min(2, Math.floor(budget / def.costUsd)))
    if (qty < 1 || (type === 'high_speed_rail' && e.economy.gdpPerCapitaUsd < 9000) || projectProblem(e, def, qty)) continue
    left -= 1
    const region = r.state.regions[e.territoryRegionIds[Math.floor(r.rng() * e.territoryRegionIds.length)]]
    const p = applyStartProject(e, type, qty, r.turn, region ? `in ${region.name}` : null)
    const title = `${projectLabel(def, qty)}${region ? ` in ${region.name}` : ''}`
    keep(lifeOf(r.state).works, { countryId: e.id, turn: r.turn, completeTurn: p.completeTurn, title, costUsd: p.costUsd })
    nudgeMood(r.state, e.id, 0.3)
    if (p.costUsd > 5e9 || e.economy.gdpUsd > 2e12) report(r, `${e.name} Announces ${title}`, `The government will spend ${usdText(p.costUsd)}. The work should be finished in ${turnToDate(p.completeTurn).getUTCFullYear()}.`, [e.id], { category: 'economy', importance: 'minor', historyCategory: 'infrastructure' })
  }
}

// ------------------------------------------------------- cabinet reshuffles
/** An unpopular government changes its weakest ministers. */
export function advanceReshuffles(r: Round): void {
  for (const e of r.alive) {
    const n = r.state.sim!.nations[e.id]
    if (e.isPlayerControlled || n.politics.approval > 38 || r.rng() > 0.025 || r.turn - (n.bonuses.turn_reshuffle ?? -999) < 240) continue
    const l = (Object.entries(n.cabinet) as [Portfolio, string | null][]).map(([pf, id]) => ({ pf, p: id ? r.state.sim!.people[id] : null })).filter((x) => x.p?.alive && x.p.status === 'active').sort((a, b) => (a.p!.perf?.score ?? a.p!.competence) - (b.p!.perf?.score ?? b.p!.competence)).slice(0, 2 + Math.floor(r.rng() * 3))
    if (l.length < 2) continue
    n.bonuses.turn_reshuffle = r.turn
    const why = `public approval of only ${Math.round(n.politics.approval)}%`
    for (const x of l) appointMinister(r.state, e, x.pf, r.turn, { reason: 'cabinet reshuffle', outgoingStatus: 'dismissed' })
    nudgeMood(r.state, e.id, 1.2)
    if (e.economy.gdpUsd > 4e11) report(r, `${leaderOf(r.state, e.id)?.name ?? e.name} Reshuffles the Government of ${e.name}`, `${l.length} ministers have to go: ${listed(l.map((x) => portfolioTitle(e.id, x.pf)))}. The reason is ${why}.`, [e.id], { category: 'politics', importance: 'minor', historyCategory: 'government' })
  }
}
export interface Reshuffle { countryId: string; turn: number; why: string; changes: { portfolio: Portfolio; out: string; in: string }[] }
/** Changes of the same day belong together. */
export function reshuffles(state: WorldState): Reshuffle[] {
  const out: Reshuffle[] = []
  for (const c of [...(state.sim?.life?.cabinet ?? [])].reverse()) {
    const g = out.find((x) => x.countryId === c.countryId && x.turn === c.turn && x.why === c.why)
    if (g) g.changes.push(c)
    else out.push({ countryId: c.countryId, turn: c.turn, why: c.why, changes: [c] })
  }
  return out
}

// ------------------------------------------------------ approval and credit
/** How many people approve of the leader: mostly how they see the
 *  government, one quarter the leader's own popularity. */
export function leaderApproval(state: WorldState, id: string): number | null {
  const p = leaderOf(state, id)
  const n = state.sim?.nations[id]
  return p && n ? Math.round(clamp(n.politics.approval * 0.75 + p.popularity * 0.25, 0, 100)) : null
}
export function approvalChange(state: WorldState, id: string): number | null {
  const m = state.sim?.life?.marks[id]?.approval
  const now = leaderApproval(state, id)
  return m && m.length > 1 && now != null ? now - m[0] : null
}
export type Outlook = 'positive' | 'stable' | 'negative'
export interface Credit { score: number; label: string; outlook: Outlook; why: string }
/** The rating and where it is heading, from the movement of the past year. */
export function creditOf(state: WorldState, id: string): Credit | null {
  const f = state.sim?.nations[id]?.finance
  if (!f) return null
  const m = state.sim?.life?.marks[id]?.credit ?? []
  const move = m.length > 2 ? f.rating - m[Math.max(0, m.length - 7)] : 0
  const outlook: Outlook = move >= 1 ? 'positive' : move <= -1 ? 'negative' : 'stable'
  const debt = Math.round(state.entities[id].economy.debtToGdpPct)
  return { score: round(f.rating, 1), label: ratingLabel(f.rating), outlook, why: m.length <= 2 ? 'No change on record yet' : `Score ${move >= 0 ? '+' : ''}${move.toFixed(1)} in half a year; public debt ${debt}% of GDP` }
}
export function takeMarks(r: Round): void {
  const life = lifeOf(r.state)
  const me = r.state.playerEntityId
  const before = creditOf(r.state, me)
  for (const id of Object.keys(life.marks)) if (!r.state.entities[id]?.territoryRegionIds.length) delete life.marks[id]
  for (const e of r.alive) {
    const m = (life.marks[e.id] ??= { credit: [], approval: [] })
    m.credit.push(round(r.state.sim!.nations[e.id].finance?.rating ?? 0, 1))
    m.approval.push(leaderApproval(r.state, e.id) ?? 0)
    if (m.credit.length > 13) m.credit.shift()
    if (m.approval.length > 13) m.approval.shift()
  }
  const now = creditOf(r.state, me)
  const b = r.state.sim!.nations[me]?.bonuses
  if (now && before && b && now.outlook !== before.outlook && now.outlook !== 'stable' && r.turn - (b.turn_outlook ?? -999) > 60) {
    b.turn_outlook = r.turn
    tell(r.state, r.turn, `Rating Agencies See ${of(nameOf(r.state, me))} Credit Outlook as ${now.outlook === 'positive' ? 'Positive' : 'Negative'}`, `Our rating stays at ${now.label} for now. ${now.why}. ${now.outlook === 'positive' ? 'An upgrade would make borrowing cheaper.' : 'A downgrade would make borrowing dearer.'}`, [me], { category: 'economy', importance: 'minor' })
  }
}
