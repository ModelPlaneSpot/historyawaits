import type { Delivery, WorldEntity, WorldState } from '@/domain/schemas'
import { adjustOpinion } from '../../modules/diplomacy'
import { defenceBudgetUsd, forcesOf } from '../../modules/military'
import { LANDLOCKED } from '../../modules/projects'
import { usdText } from '../civicOrders'
import { clamp, round } from '../ids'
import { appointMinister } from '../people'
import { areAllied, changeConduct, nearness } from '../relations'
import { lifeOf } from '../life/store'
import { adjectiveless as of, living, nameOf } from '../order/base'
import { exposure, STRAITS } from '../order/supply'
import { add, cap, foes, headline, minister, partner, recently, someone, weighted, type Day } from './base'
import { BASES } from './data'
import { diaryOf } from './store'
import { addUnits } from '../mil/branches'

/** Entries 11-18: what armies receive, retire, test and announce. */
export const ITEM_NAME: Record<Delivery['item'], [string, string]> = { fighters: ['fighter aircraft', 'fighter aircraft'], tanks: ['tank', 'tanks'], frigates: ['frigate', 'frigates'], submarines: ['submarine', 'submarines'], air_defence: ['air defence system', 'air defence systems'] }
export const countOf = (item: Delivery['item'], n: number): string => `${n.toLocaleString('en-US')} ${ITEM_NAME[item][n === 1 ? 0 : 1]}`

export function deliveries(r: Day): void {
  const d = diaryOf(r.state)
  for (const x of d.deliveries) {
    const B = r.state.entities[x.buyerId]
    const S = r.state.entities[x.sellerId]
    if (!B || !living(r.state, x.buyerId)) { x.left = 0; continue }
    if (!S || !living(r.state, x.sellerId) || foes(r.state, x.buyerId, x.sellerId)) {
      // What was not delivered is paid back, as far as it was paid.
      const back = Math.round((x.usd * x.left) / x.total)
      B.economy.treasuryUsd += back
      if (S && living(r.state, x.sellerId)) S.economy.treasuryUsd -= back
      add(r, 'delivery', [x.buyerId, x.sellerId], `${B.name} Will Not Receive Its ${cap(ITEM_NAME[x.item][1])}`, `${nameOf(r.state, x.sellerId)} no longer delivers. Missing from the order: ${countOf(x.item, x.left)}; ${usdText(back)} goes back to the buyer.`, 2)
      x.left = 0
      continue
    }
    if (x.nextTurn > r.turn) continue
    const n = Math.min(x.left, x.batch)
    const f = (B.military.forces ??= forcesOf(B))
    if (x.item === 'fighters') addUnits(B, 'air', 'multirole', n)
    else if (x.item === 'tanks') B.military.equipment.tanks += n
    else if (x.item === 'air_defence') f.airDefence += n
    else addUnits(B, 'sea', x.item === 'submarines' ? 'submarine' : 'frigate', n)
    x.left -= n
    x.nextTurn = r.turn + 15
    add(r, 'delivery', [x.buyerId, x.sellerId], `${B.name} Receives ${headline(countOf(x.item, n))} From ${S.name}`, x.left ? `Still to come from the order: ${countOf(x.item, x.left)}.` : 'With this the order is complete.', x.left ? 1 : 2)
  }
  d.deliveries = d.deliveries.filter((x) => x.left > 0)
}

export interface Base { hostId: string; name: string }
export function basesOf(state: WorldState, id: string): Base[] {
  const ok = (h: string) => living(state, h) && !foes(state, id, h) && (state.entities[id].relations.find((x) => x.otherEntityId === h)?.opinion ?? 0) > -40
  const known = BASES.filter((b) => b[0] === id && ok(b[1])).map((b) => ({ hostId: b[1], name: b[2] }))
  const young = Object.values(state.treaties).filter((t) => t.active && t.base?.operatorId === id && ok(t.base.hostId)).map((t) => ({ hostId: t.base!.hostId, name: `the base in ${nameOf(state, t.base!.hostId)}` }))
  return [...known, ...young]
}
/** What the inspectors find depends on the money spent on upkeep. */
export function inspect(state: WorldState, id: string, b: Base): string {
  const m = state.entities[id].military
  const f = (m.forces ??= forcesOf(state.entities[id]))
  const upkeep = m.ready?.maintenance ?? 65
  f.training = round(clamp(f.training + 0.4, 0, 97), 1)
  m.morale = clamp(m.morale + (upkeep >= 60 ? 0.5 : -0.3), 0, 100)
  if (m.ready && upkeep < 60) m.ready.maintenance = round(clamp(m.ready.maintenance + 2, 0, 100), 1)
  return upkeep >= 75 ? `The inspectors found ${b.name} in excellent order.` : upkeep >= 60 ? `The inspectors found ${b.name} in good order, with small repairs needed.` : `The inspectors found worn-out equipment and buildings at ${b.name}. Repairs start at once.`
}
export function inspections(r: Day): void {
  if (r.rng() > 0.6) return
  const owners = r.alive.filter((e) => !e.isPlayerControlled && basesOf(r.state, e.id).length)
  const e = weighted(r, owners, (x) => Math.sqrt(basesOf(r.state, x.id).length))
  if (!e) return
  const l = basesOf(r.state, e.id)
  const b = l[Math.floor(r.rng() * l.length)]
  if (recently(r.state, 'inspection', [e.id, b.hostId], 120)) return
  add(r, 'inspection', [e.id, b.hostId], `${e.name} Inspects Its Base in ${nameOf(r.state, b.hostId)}`, `${inspect(r.state, e.id, b)} The visit was led by ${minister(r.state, e.id, 'defense')}.`, 1)
}

/** Reports real changes of the defence budget, never invented ones. */
export function defenceBudgets(r: Day): void {
  const last = diaryOf(r.state).defencePct
  const l = r.alive.map((e) => ({ e, was: (last[e.id] ??= round(e.economy.militarySpendingPctOfGdp, 2)), now: round(e.economy.militarySpendingPctOfGdp, 2) }))
    .filter((x) => Math.abs(x.now - x.was) >= Math.max(0.2, x.was * 0.15) && !recently(r.state, 'defence_budget', [x.e.id], 120)).sort((a, b) => b.e.economy.gdpUsd - a.e.economy.gdpUsd)
  for (const x of l.slice(0, 2)) {
    last[x.e.id] = x.now
    const up = x.now > x.was
    add(r, 'defence_budget', [x.e.id], `${x.e.name} ${up ? 'Raises' : 'Cuts'} Defence Spending to ${x.now}% of GDP`, `Until now it was ${x.was}%. The armed forces will have ${usdText(defenceBudgetUsd(x.e))} a year${up && r.atWar.has(x.e.id) ? ', as the country is at war' : ''}.`, x.e.economy.gdpUsd > 5e11 ? 2 : 1)
  }
}

export type Old = 'tanks' | 'aircraft' | 'ships' | 'artillery'
export const OLD: Record<Old, [string, string]> = { tanks: ['tank', 'tanks'], aircraft: ['aircraft', 'aircraft'], ships: ['warship', 'warships'], artillery: ['artillery piece', 'artillery pieces'] }
/** Old equipment goes; money and mechanics are free for the rest. */
export function retire(state: WorldState, id: string, unit: Old, n: number): number {
  const m = state.entities[id].military
  const share = n / Math.max(1, m.equipment[unit])
  m.equipment[unit] = Math.max(0, m.equipment[unit] - n)
  if (m.ready) { m.ready.maintenance = round(clamp(m.ready.maintenance + share * 60, 0, 100), 1); m.ready.equipment = round(clamp(m.ready.equipment + share * 60, 0, 100), 1) }
  m.techLevel = round(clamp(m.techLevel + share * 4, 0, 100), 2)
  const saved = Math.round(n * { tanks: 2.5e5, aircraft: 3e6, ships: 1.2e7, artillery: 8e4 }[unit])
  state.entities[id].economy.treasuryUsd += saved
  return saved
}
export function retirements(r: Day): void {
  if (r.rng() > 0.5) return
  const unit = (['tanks', 'aircraft', 'ships', 'artillery'] as Old[])[Math.floor(r.rng() * 4)]
  const e = someone(r, (x) => !r.atWar.has(x.id) && x.military.equipment[unit] >= (unit === 'ships' ? 60 : 250) && !recently(r.state, 'retirement', [x.id], 200))
  if (!e) return
  const n = Math.max(1, Math.round(e.military.equipment[unit] * (0.004 + r.rng() * 0.006)))
  const left = e.military.equipment[unit] - n
  retire(r.state, e.id, unit, n)
  add(r, 'retirement', [e.id], `${e.name} Retires ${n.toLocaleString('en-US')} Old ${cap(OLD[unit][n === 1 ? 0 : 1])}`, `They are at the end of their service life. ${left.toLocaleString('en-US')} remain in service, and more money is left to maintain them.`, 1)
}

export const canSail = (e: WorldEntity): boolean => !LANDLOCKED.has(e.id) && e.military.equipment.ships >= 12
/** The strait that matters most to both; blocked traffic moves a little. */
export function patrol(state: WorldState, a: string, b: string): { where: string; freed: boolean } {
  const A = state.entities[a]
  const B = state.entities[b]
  const straits = state.sim!.order?.straits ?? {}
  const s = [...STRAITS].sort((x, y) => (exposure(y, A) + exposure(y, B) + (straits[y.id]?.untilTurn > state.turn ? 2 : 0)) - (exposure(x, A) + exposure(x, B) + (straits[x.id]?.untilTurn > state.turn ? 2 : 0)))[0]
  const now = straits[s.id]
  const freed = !!now && now.untilTurn > state.turn && now.blocked > 5
  if (freed) now.blocked = Math.max(0, now.blocked - 5)
  adjustOpinion(state, a, b, 1)
  for (const x of [A, B]) { const f = (x.military.forces ??= forcesOf(x)); f.training = round(clamp(f.training + 0.3, 0, 97), 1) }
  return { where: s.name, freed }
}
export function patrols(r: Day): void {
  if (r.rng() > 0.55) return
  const a = someone(r, (e) => canSail(e))
  const b = a && partner(r, a, (e) => canSail(e) && areAllied(r.state, a.id, e.id) && !recently(r.state, 'patrol', [a.id, e.id], 120))
  if (!a || !b) return
  const p = patrol(r.state, a.id, b.id)
  add(r, 'patrol', [a.id, b.id], `Navies of ${a.name} and ${b.name} Patrol Together`, `Their ships are sailing near ${p.where}. ${p.freed ? 'Merchant ships can pass a little more easily.' : 'The aim is safe trade by sea.'}`, p.freed ? 2 : 1)
}

export const recruitingNow = (state: WorldState, id: string) => (state.sim?.diary?.recruiting ?? []).find((x) => x.countryId === id && x.untilTurn > state.turn)
/** Four months of advertising; how many sign up depends on the mood, the
 *  labour market and how the soldiers feel. */
export function recruit(state: WorldState, id: string, goal: number, turn: number): number {
  const e = state.entities[id]
  const cost = Math.round(goal * Math.min(9000, e.economy.gdpPerCapitaUsd * 0.2 + 300))
  e.economy.treasuryUsd -= cost
  diaryOf(state).recruiting.push({ countryId: id, turn, untilTurn: turn + 40, goal, got: 0 })
  return cost
}
export const response = (e: WorldEntity): number => clamp(0.45 + e.economy.unemploymentRatePct * 0.03 + (e.military.morale - 60) * 0.008 - e.population.unrest * 0.003, 0.2, 1.2)
export function recruitment(r: Day): void {
  const d = diaryOf(r.state)
  for (const x of d.recruiting) {
    const e = r.state.entities[x.countryId]
    if (!e || !living(r.state, x.countryId)) { x.untilTurn = -1; continue }
    const share = Math.min(1, (r.turn - r.from) / Math.max(1, x.untilTurn - r.from))
    const n = Math.max(0, Math.round((x.goal * response(e) - x.got) * share))
    x.got += n
    e.military.personnelActive += n
    if (r.turn < x.untilTurn) continue
    if (e.military.ready) e.military.ready.staffing = round(clamp(e.military.ready.staffing + 2, 0, 100), 1)
    add(r, 'recruitment', [e.id], `${of(e.name)} Recruitment Campaign Ends`, `${x.got.toLocaleString('en-US')} people signed up; the goal was ${x.goal.toLocaleString('en-US')}. ${x.got >= x.goal ? 'The campaign was a success.' : 'Many young people prefer other work.'}`, 1)
  }
  d.recruiting = d.recruiting.filter((x) => x.untilTurn > r.turn)
  if (r.rng() > 0.45) return
  const e = someone(r, (x) => x.military.personnelActive > 8000 && x.economy.treasuryUsd > 0 && ((x.military.ready?.staffing ?? 70) < 66 || r.atWar.has(x.id)) && !recently(r.state, 'recruitment', [x.id], 240) && !d.recruiting.some((y) => y.countryId === x.id))
  if (!e) return
  const goal = Math.max(200, Math.round((e.military.personnelActive * (r.atWar.has(e.id) ? 0.03 : 0.01)) / 100) * 100)
  recruit(r.state, e.id, goal, r.turn)
  add(r, 'recruitment', [e.id], `${e.name} Looks for ${goal.toLocaleString('en-US')} New Soldiers`, `The campaign promises better pay and training. ${r.atWar.has(e.id) ? 'The war has cost the forces many people.' : 'Many units are short of staff.'}`, 1)
}

/** Changes of the defence minister that really happened, and now and then
 *  one because the forces are in poor shape. */
export function defenceMinisters(r: Day): void {
  if (r.rng() < 0.12) {
    const e = someone(r, (x) => (x.military.ready?.overall ?? 70) < 52 && !!r.state.sim!.nations[x.id].cabinet.defense && !recently(r.state, 'defence_minister', [x.id], 360))
    if (e) appointMinister(r.state, e, 'defense', r.turn, { reason: 'the poor state of the armed forces', outgoingStatus: 'dismissed' })
  }
  for (const c of lifeOf(r.state).cabinet) {
    if (c.portfolio !== 'defense' || c.turn <= r.from || c.turn > r.turn || !living(r.state, c.countryId)) continue
    const e = r.state.entities[c.countryId]
    if (e.economy.gdpUsd < 1.5e11 && !e.isPlayerControlled) continue
    add(r, 'defence_minister', [e.id], `${e.name} Has a New Defence Minister`, `${c.in} takes over from ${c.out}. Reason: ${c.why}.`, e.economy.gdpUsd > 5e11 ? 2 : 1)
  }
}

export const TESTS = ['an anti-ship missile', 'a long-range drone', 'an air defence system', 'a new radar', 'a guided rocket', 'an unmanned boat', 'an electronic jamming system', 'a new armoured vehicle', 'a laser weapon against drones', 'a military satellite link']
export const testChance = (e: WorldEntity): number => clamp(0.25 + e.military.techLevel * 0.006, 0.2, 0.9)
export function techTest(state: WorldState, id: string, ok: boolean, k = 1): string[] {
  const e = state.entities[id]
  e.military.techLevel = round(clamp(e.military.techLevel + (ok ? 0.4 : 0.1) * k, 0, 100), 2)
  e.military.morale = clamp(e.military.morale + (ok ? 0.5 : -0.5) * k, 0, 100)
  changeConduct(state, id, { prestige: (ok ? 0.4 : -0.4) * k })
  const worried = ok ? Object.values(state.entities).filter((x) => x.id !== id && x.territoryRegionIds.length && nearness(x, e) >= 0.75 && !areAllied(state, x.id, id) && (x.relations.find((y) => y.otherEntityId === id)?.opinion ?? 0) < -30) : []
  for (const x of worried) adjustOpinion(state, x.id, id, -0.5)
  return worried.map((x) => x.id)
}
export function techTests(r: Day): void {
  if (r.rng() > 0.6) return
  const e = someone(r, (x) => defenceBudgetUsd(x) > 3e9 && x.military.techLevel > 45 && !recently(r.state, 'tech_test', [x.id], 100))
  if (!e) return
  const what = TESTS[Math.floor(r.rng() * TESTS.length)]
  const ok = r.rng() < testChance(e)
  const worried = techTest(r.state, e.id, ok)
  add(r, 'tech_test', [e.id, ...worried.filter((x) => x === r.state.playerEntityId)], ok ? `${e.name} Successfully Tests ${headline(what)}` : `Test of ${headline(what)} Fails in ${e.name}`, ok ? `The defence ministry speaks of an important step.${worried.length ? ` ${nameOf(r.state, worried[0])} is watching with concern.` : ''}` : 'The engineers are looking for the cause. A new attempt will follow.', 1.5)
}
