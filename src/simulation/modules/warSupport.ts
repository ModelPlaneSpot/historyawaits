import { secretAllies } from '../sim/order/pacts'
import { sameBloc } from '../sim/order/blocs'
import type { War, WarPhase, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { isAlive } from '@/igpt/context'
import { WEEK_FRACTION } from '../gameDate'
import { usdText } from '../sim/civicOrders'
import { clamp, round } from '../sim/ids'
import { opinionOf } from '../sim/negotiation'
import { adjustOpinion } from './diplomacy'
import { areAllied, conductOf, nearness, remember, threatOf } from '../sim/relations'
import { logFront, sideForce } from './front'
import { advantageOf, airPower, forcesOf, militaryStrength } from './military'
import { pushNews, withArticles } from './news'

/**
 * Everything in a war that is not the front line: the struggle for the
 * air, ammunition, who comes to help and why, and which phase the war is
 * in. Allies and guarantors weigh each call for help by their own
 * interests; countries without friends get none.
 */
export const PHASE_LABEL: Record<WarPhase, string> = {
  crisis: 'Diplomatic crisis', mobilisation: 'Mobilisation', initial: 'Initial military operations', air: 'Struggle for air superiority', ground: 'Major ground operations',
  advance: 'Territorial advances', supply: 'Supply and logistics strain', intervention: 'International intervention', negotiation: 'Negotiations', peace: 'Ceasefire or peace treaty',
}

/** Air control moves towards what the two air forces can hold. */
export function advanceAir(state: WorldState, war: War): void {
  const p = (ids: string[]) => ids.reduce((a, id) => a + (state.entities[id] ? airPower(state.entities[id]) : 0), 0)
  const a = p(war.attackerIds)
  const d = p(war.defenderIds)
  const goal = a + d > 0 ? (a - d) / (a + d) : 0
  war.air = round((war.air ?? 0) + (goal - (war.air ?? 0)) * 0.12, 3)
}
export const airText = (air: number): string => (Math.abs(air) < 0.2 ? 'The skies are contested' : `${air > 0 ? 'The attackers' : 'The defenders'} ${Math.abs(air) > 0.6 ? 'control the skies' : 'have the advantage in the air'}`)

/** Fighting uses ammunition: a full offensive about 6 points of stock a
 *  month, defending against one about 4, a quiet front almost none. */
export function spendMunitions(state: WorldState, war: War, turn: number): void {
  const o = war.offensive && war.offensive.untilTurn >= turn ? war.offensive : null
  for (const id of [...war.attackerIds, ...war.defenderIds]) {
    const f = state.entities[id]?.military.forces
    if (!f) continue
    const mine = war.attackerIds.includes(id) ? war.attackerIds : war.defenderIds
    const use = !o ? 0.06 : mine.includes(o.byId) ? 0.2 + 0.5 * (o.commitmentPct / 100) : 0.4
    f.munitions = round(clamp(f.munitions - use, 0, 100), 2)
  }
}

/** Whether a country bound to a victim of attack goes to war for it. */
export function willIntervene(state: WorldState, id: string, war: War): number {
  const e = state.entities[id]
  const d = doctrineFor(e)
  const victim = war.defenderIds[0]
  const aggressor = war.attackerIds[0]
  if (!state.entities[victim] || !state.entities[aggressor]) return 0
  let w = 0.7 + opinionOf(state, id, victim) / 100 - Math.max(0, opinionOf(state, id, aggressor)) / 120
  w += nearness(e, state.entities[victim]) * 0.5 + d.aggression * 0.4 - (d.neutral ? 0.7 : 0) - (1 - d.riskTolerance) * 0.3
  if ((d.rivals ?? []).includes(aggressor)) w += 0.4
  if ((d.protects ?? []).includes(victim)) w += 0.4
  // Secret promises, the same camp, and whether the army could go at all.
  if (secretAllies(state, id).includes(victim)) w += 0.35
  if (sameBloc(state, id, victim)) w += 0.1
  w += Math.min(0, ((e.military.ready?.overall ?? 65) - 58) * 0.012)
  // Would it make a difference, and what would it risk?
  const ours = sideForce(state, war, war.defenderIds) + militaryStrength(e)
  const odds = ours / Math.max(1, sideForce(state, war, war.attackerIds))
  w += clamp(Math.log10(odds) * 0.8, -0.8, 0.3)
  // Fighting a nuclear power is a different matter from helping its victim
  // with money and weapons (foreignAid below).
  if (forcesOf(state.entities[aggressor]).warheads > 0) w -= forcesOf(e).warheads ? 0.8 : 1.3
  if (e.population.unrest > 60 || e.government.stability < 30) w -= 0.5
  if (conductOf(state, victim).credibility < 45) w -= 0.4
  return clamp(w, 0, 2.5)
}

export interface Joining { id: string; will: number }
/** Allies and guarantors that enter the war this tick. The player is asked
 *  instead (an obligation with a deadline). */
export function interventions(state: WorldState, war: War, partners: Map<string, Set<string>>, turn: number, rng: () => number): Joining[] {
  if (war.isCivilWar) return []
  const inWar = new Set([...war.attackerIds, ...war.defenderIds])
  const out: Joining[] = []
  for (const [id, allies] of partners) {
    const e = state.entities[id]
    if (inWar.has(id) || !e || !isAlive(e)) continue
    // The promise is to the country attacked, not to everyone who joined it.
    if (!allies.has(war.defenderIds[0]) || war.attackerIds.some((m) => allies.has(m))) continue
    if (e.isPlayerControlled) {
      const list = (state.sim!.obligations ??= [])
      const victim = war.defenderIds[0]
      if (list.some((o) => o.warId === war.id)) continue
      list.push({ warId: war.id, allyId: victim, dueTurn: turn + 20 })
      const V = state.entities[victim].name
      const A = state.entities[war.attackerIds[0]]?.name ?? 'the attacker'
      pushNews(state, turn, withArticles(`${V} Calls on ${e.name} to Honour Their Pact`), withArticles(`${V} is under attack by ${A} and has formally asked ${e.name} for the help it promised. The answer is expected within two months ("declare war on ${A}" joins the defence).`), [victim, id], { category: 'war', importance: 'critical', locationEntityId: victim })
      continue
    }
    if (rng() >= 0.1 * WEEK_FRACTION) continue
    const will = willIntervene(state, id, war)
    if (rng() * 1.6 < will) out.push({ id, will })
  }
  return out
}

/** Promises the player did not keep. */
export function dueObligations(state: WorldState, turn: number, broke: (allyId: string) => void): void {
  const sim = state.sim!
  sim.obligations = (sim.obligations ?? []).filter((o) => {
    const w = state.wars[o.warId]
    if (!w?.active || w.defenderIds.includes(state.playerEntityId)) return false
    if (o.dueTurn > turn) return true
    broke(o.allyId)
    return false
  })
}

/** Every two months: friends of either side send what they can spare. */
export function foreignAid(state: WorldState, war: War, turn: number): void {
  if (war.isCivilWar || (turn - war.startTurn) % 20 !== 10) return
  const inWar = new Set([...war.attackerIds, ...war.defenderIds])
  for (const [victim, foe] of [[war.defenderIds[0], war.attackerIds[0]], [war.attackerIds[0], war.defenderIds[0]]]) {
    const V = state.entities[victim]
    const F = state.entities[foe]
    if (!V || !F || !isAlive(V)) continue
    const n = state.sim?.nations[victim]
    const attacked = war.defenderIds.includes(victim)
    const donors = Object.values(state.entities)
      .filter((e) => isAlive(e) && !inWar.has(e.id) && !e.isPlayerControlled && e.economy.gdpUsd > 5e10)
      .map((e) => {
        const trade = !!n && (n.trade.exportPartners.includes(e.id) || n.trade.importPartners.includes(e.id))
        const s = (opinionOf(state, e.id, victim) - Math.max(-60, opinionOf(state, e.id, foe))) / 100 + (trade ? 0.3 : 0) + (areAllied(state, e.id, victim) ? 0.4 : 0) + ((doctrineFor(e).protects ?? []).includes(victim) ? 0.5 : 0) + (attacked ? 0.1 : -0.8) + threatOf(state, e.id, foe).value / 250
        return { e, s, trade }
      })
      .filter((x) => x.s > 0.85)
      .sort((a, b) => b.s * Math.sqrt(b.e.economy.gdpUsd) - a.s * Math.sqrt(a.e.economy.gdpUsd))
      .slice(0, 3)
    for (const { e, trade } of donors) {
      const usd = Math.round(Math.min(e.economy.gdpUsd * 0.0002, V.economy.gdpUsd * 0.01, Math.max(0, e.economy.treasuryUsd * 0.05)))
      if (usd < 5e6) continue
      e.economy.treasuryUsd -= usd
      const cash = trade ? 0.6 : 0.3
      V.economy.treasuryUsd += usd * cash
      const f = V.military.forces
      const perPoint = Math.max(2e7, V.military.personnelActive * 4000)
      if (f) f.munitions = round(clamp(f.munitions + (usd * (1 - cash)) / perPoint, 0, 100), 1)
      const guns = Math.min(Math.floor(e.military.equipment.artillery * 0.01), 20)
      e.military.equipment.artillery -= guns
      V.military.equipment.artillery += guns
      const first = !(war.aid ?? []).some((a) => a.fromId === e.id && a.toId === victim)
      const what = `${usdText(usd)} in ${trade ? 'emergency finance and' : ''} ammunition and equipment`.replace('  ', ' ')
      war.aid = [...(war.aid ?? []), { turn, fromId: e.id, toId: victim, usd, what }].slice(-60)
      remember(state, victim, e.id, 'support', 8, `Helped us in the war with ${F.name}`, turn)
      adjustOpinion(state, victim, e.id, 2)
      adjustOpinion(state, foe, e.id, -2)
      if (first) pushNews(state, turn, withArticles(`${e.name} Sends Help to ${V.name}`), withArticles(`${e.name} is sending ${what} to ${V.name}${trade ? ', one of its main trading partners' : ''}, in its war with ${F.name}.`), [e.id, victim, foe], { category: 'war', importance: 'medium', locationEntityId: victim })
    }
  }
}

/** Names the phase the war is in, from what is actually happening. */
export function updatePhase(state: WorldState, war: War, turn: number): void {
  const o = war.offensive && war.offensive.untilTurn >= turn ? war.offensive : null
  const low = [...war.attackerIds.slice(0, 1), ...war.defenderIds.slice(0, 1)].find((id) => (state.entities[id]?.military.forces?.munitions ?? 100) < 25)
  let p: WarPhase
  if (war.lastTalksTurn != null && turn - war.lastTalksTurn <= 6) p = 'negotiation'
  else if (war.lastInterventionTurn != null && turn - war.lastInterventionTurn <= 8) p = 'intervention'
  else if (turn - war.startTurn < 2) p = 'mobilisation'
  else if (war.lastCaptureTurn != null && turn - war.lastCaptureTurn <= 5) p = 'advance'
  else if (low && turn - war.startTurn > 10) p = 'supply'
  else if (o && turn - war.startTurn < 8 && Math.abs(war.air ?? 0) < 0.45) p = 'air'
  else if (o) p = 'ground'
  else p = turn - war.startTurn < 10 ? 'initial' : (war.phase === 'advance' || war.phase === 'ground' ? 'ground' : (war.phase ?? 'initial'))
  if (p === war.phase) return
  const before = war.phase
  war.phase = p
  war.phaseLog = [...(war.phaseLog ?? []), { phase: p, turn }].slice(-24)
  if (p === 'supply' && low && before !== 'supply') logFront(war, turn, `${state.entities[low].name} is running short of ammunition.`)
  if (before === 'air') logFront(war, turn, `${airText(war.air ?? 0)}.`)
}

/** Strength of one side over the other, as the staff would brief it. */
export function balance(state: WorldState, war: War, forId: string): { ratio: number; label: ReturnType<typeof advantageOf> } {
  const mine = war.attackerIds.includes(forId) ? war.attackerIds : war.defenderIds
  const theirs = mine === war.attackerIds ? war.defenderIds : war.attackerIds
  const ratio = sideForce(state, war, mine) / Math.max(1, sideForce(state, war, theirs))
  return { ratio, label: advantageOf(ratio) }
}
