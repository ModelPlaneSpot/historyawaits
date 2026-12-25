import type { IntelConfidence, IntelReport, NationIntel, NationSim, WorldEntity, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { adjustOpinion } from '../modules/diplomacy'
import { pushNews, withArticles } from '../modules/news'
import { clamp, hash01, nextSimId, round } from './ids'
import { TECH_BY_ID } from './techTree'
import { startCrisis } from './crises'
import { registerUpgrade } from './core'

/**
 * Intelligence (spec part 10). Each agency's budget is split across
 * branches; together with reconnaissance satellites it decides how much a
 * country knows about each other country (coverage, 0-100). Coverage sets
 * the confidence of what its analysts report -- confirmed, credible,
 * unverified or speculation -- and how far off the estimates can be: the
 * player sees foreign figures through that fog. Reports can be wrong; the
 * Intelligence tab shows in hindsight which were.
 *
 * Covert operations (gather, cyber attack, sabotage, influence, steal
 * technology, counter-intelligence sweep) take months, can fail, and can
 * be discovered -- a discovered operation is a diplomatic incident.
 */

export const OPS: Record<string, { name: string; months: number; costPct: number; hostile: boolean; description: string }> = {
  gather: { name: 'Intelligence gathering', months: 2, costPct: 0.08, hostile: false, description: 'Agents and intercepts build a fuller picture of the target.' },
  cyber_attack: { name: 'Cyber attack', months: 2, costPct: 0.12, hostile: true, description: 'Attacks the target\'s networks: costs it money and slows its economy for a while.' },
  sabotage: { name: 'Sabotage', months: 3, costPct: 0.15, hostile: true, description: 'Damages military equipment and lowers readiness.' },
  influence: { name: 'Influence campaign', months: 3, costPct: 0.1, hostile: true, description: 'Propaganda and covert funding that erode support for the target\'s government.' },
  steal_tech: { name: 'Technology theft', months: 4, costPct: 0.15, hostile: true, description: 'Steals research the target has and you are working on.' },
  counterintel: { name: 'Counter-intelligence sweep', months: 1, costPct: 0.05, hostile: false, description: 'Hunts foreign agents at home: exposes operations against you.' },
}

/** Ordered list of free-text names for each operation. */
export function findOp(text: string | null | undefined): string | null {
  const t = (text ?? '').toLowerCase()
  if (OPS[t]) return t
  if (/counter|mole|foreign agents|spy hunt|sweep/.test(t)) return 'counterintel'
  if (/cyber|hack/.test(t)) return 'cyber_attack'
  if (/sabotag/.test(t)) return 'sabotage'
  if (/steal|theft|industrial espionage/.test(t)) return 'steal_tech'
  if (/influence|propaganda|disinformation|interfere|meddl|destabili/.test(t)) return 'influence'
  if (/spy|gather|intel|surveil|reconnaissance|monitor|espionage|watch/.test(t)) return 'gather'
  return null
}

export const CONFIDENCE_LABEL: Record<IntelConfidence, string> = { confirmed: 'Confirmed', credible: 'Credible', unverified: 'Unverified', speculation: 'Speculation' }

export function confidenceOf(coverage: number): IntelConfidence {
  return coverage >= 80 ? 'confirmed' : coverage >= 55 ? 'credible' : coverage >= 30 ? 'unverified' : 'speculation'
}

const log10 = (v: number) => Math.log10(Math.max(1, v))

/** Offensive reach of an agency (about 0..3.5). */
export function capability(n: NationSim): number {
  const i = n.intel
  if (!i.agency) return 0
  const reach = i.budgetUsd * ((i.alloc.foreign ?? 0) + (i.alloc.analysis ?? 0) * 0.6 + (i.alloc.satellite ?? 0) + (i.alloc.cyber ?? 0) * 0.5)
  return clamp(log10(reach) - 6.5, 0, 4) + Math.min(1, n.space.satellites.recon / 12)
}

/** Defensive strength against foreign agencies (about 0..3.5). */
export function counterStrength(n: NationSim): number {
  const i = n.intel
  return i.agency ? clamp(log10(i.budgetUsd * ((i.alloc.counter ?? 0) + (i.alloc.cyber ?? 0) * 0.4)) - 6.3, 0, 4) : 0
}

/** What a country can know about a target at best. */
function coverageCap(state: WorldState, viewer: string, target: string): number {
  const a = state.sim!.nations[viewer]
  const b = state.sim!.nations[target]
  if (!a || !b) return 0
  const neighbor = (state.entities[viewer] as { subregion?: string }).subregion === (state.entities[target] as { subregion?: string }).subregion ? 10 : 0
  return clamp(15 + (capability(a) - counterStrength(b) * 0.7) * 22 + neighbor, 5, 95)
}

/** Who an agency watches: enemies, rivals, neighbours, the great powers. */
export function watchList(state: WorldState, id: string): string[] {
  const e = state.entities[id]
  if (!e) return []
  const d = doctrineFor(e)
  const out: string[] = []
  const push = (x: string) => { if (x !== id && state.entities[x] && !out.includes(x)) out.push(x) }
  if (id === state.playerEntityId) for (const x of Object.keys(state.sim?.nations[id]?.intel.coverage ?? {})) push(x)
  for (const w of Object.values(state.wars)) if (w.active) {
    if (w.attackerIds.includes(id)) w.defenderIds.forEach(push)
    if (w.defenderIds.includes(id)) w.attackerIds.forEach(push)
  }
  ;(d.rivals ?? []).forEach(push)
  ;(d.claims ?? []).forEach(push)
  const sub = (e as { subregion?: string }).subregion
  Object.values(state.entities).filter((x) => x.kind === 'country' && (x as { subregion?: string }).subregion === sub).sort((a, b) => b.economy.gdpUsd - a.economy.gdpUsd).slice(0, 4).forEach((x) => push(x.id))
  for (const p of ['USA', 'CHN', 'RUS']) push(p)
  return out.slice(0, 12)
}

/** A figure as a country's analysts believe it to be. */
export interface Estimate {
  value: number
  low: number
  high: number
  confidence: IntelConfidence
  coverage: number
}

/** The viewer's estimate of a true figure: exact for itself, otherwise off
 *  by up to ±45% at no coverage, ±3% at full coverage. The error is stable
 *  for a quarter, so the number doesn't jump every turn. */
export function estimate(state: WorldState, viewerId: string, targetId: string, key: string, actual: number): Estimate {
  if (viewerId === targetId) return { value: actual, low: actual, high: actual, confidence: 'confirmed', coverage: 100 }
  const cov = state.sim?.nations[viewerId]?.intel.coverage[targetId] ?? 0
  const spread = 0.45 - (cov / 100) * 0.42
  const err = (hash01(`${viewerId}|${targetId}|${key}|${Math.floor(state.turn / 30)}`) * 2 - 1) * spread
  const value = actual * (1 + err)
  return { value, low: value * (1 - spread), high: value * (1 + spread), confidence: confidenceOf(cov), coverage: cov }
}

// Agencies start the game with an established picture of the countries
// they watch (most of what they can reach).
registerUpgrade(8, (state) => {
  for (const e of Object.values(state.entities)) {
    const i = state.sim!.nations[e.id]?.intel
    if (!i?.agency || Object.keys(i.coverage).length) continue
    for (const t of watchList(state, e.id)) i.coverage[t] = Math.round(coverageCap(state, e.id, t) * 0.8)
  }
})

// ------------------------------------------------------------------ monthly

const REPORTS_KEPT = 30

/** Monthly: coverage drifts toward what each agency can reach, operations
 *  complete, the player's analysts file reports, and the AI runs a few
 *  operations of its own. */
export function advanceIntel(state: WorldState, turn: number, rng: () => number): void {
  const sim = state.sim
  if (!sim) return
  for (const e of Object.values(state.entities)) {
    const n = sim.nations[e.id]
    if (!n) continue
    const i = n.intel
    if (!i.agency) { if (Object.keys(i.coverage).length) i.coverage = {}; continue }
    const watched = watchList(state, e.id)
    const next: Record<string, number> = {}
    for (const t of watched) {
      const cur = i.coverage[t] ?? 0
      const cap = coverageCap(state, e.id, t)
      next[t] = Math.round(cur + (cap - cur) * (cur < cap ? 0.25 : 0.1))
    }
    i.coverage = next
    for (const op of [...i.ops]) if (op.completeTurn <= turn) completeOp(state, e.id, op, turn, rng)
  }
  const player = state.playerEntityId
  if (sim.nations[player]?.intel.agency) fileReport(state, player, turn, rng)
  aiOperations(state, turn, rng)
}

function fileReport(state: WorldState, viewerId: string, turn: number, rng: () => number, forTarget?: string): IntelReport | null {
  const i = state.sim!.nations[viewerId].intel
  const targets = Object.entries(i.coverage).filter(([t]) => state.entities[t])
  if (!targets.length) return null
  const [t, cov] = forTarget ? [forTarget, i.coverage[forTarget] ?? 0] : targets[Math.floor(rng() * targets.length)]
  const e = state.entities[t]
  const n = state.sim!.nations[t]
  if (!e || !n) return null
  const accurate = rng() < 0.45 + cov / 180
  const topics = ['military', 'economy', 'politics', 'diplomacy'] as const
  const topic = topics[Math.floor(rng() * topics.length)]
  const off = accurate ? 1 + (rng() * 2 - 1) * (0.2 - cov / 600) : rng() < 0.5 ? 0.55 + rng() * 0.15 : 1.35 + rng() * 0.3
  let text: string
  let actual: number | null = null
  let est: number | null = null
  if (topic === 'military') {
    actual = e.military.personnelActive
    est = Math.round(actual * off)
    text = `${e.name} has about ${est.toLocaleString()} active troops; mobilization at ${Math.round(e.military.mobilizationLevel)}%.`
  } else if (topic === 'economy') {
    actual = e.economy.treasuryUsd
    est = actual * off
    text = `${e.name}'s treasury holds about $${(est / 1e9).toFixed(1)} billion; growth ${e.economy.growthRatePct.toFixed(1)}%.`
  } else if (topic === 'politics') {
    actual = n.politics.approval
    est = clamp(Math.round(actual * off), 0, 100)
    text = `Support for ${e.name}'s government is around ${est}%${est < 30 ? '; the leadership is under pressure' : ''}.`
  } else {
    const rel = [...e.relations].filter((r) => state.entities[r.otherEntityId]).sort((a, b) => a.opinion - b.opinion)
    const worst = accurate ? rel[0] : rel[Math.floor(rng() * rel.length)]
    text = worst ? `${e.name}'s leadership sees ${state.entities[worst.otherEntityId].name} as its main adversary.` : `${e.name} has no clear adversary.`
  }
  text = withArticles(text).replace(/s's\b/g, "s'")
  const rep: IntelReport = { id: nextSimId(state, 'IR'), turn, targetId: t, topic, confidence: confidenceOf(cov), text, accurate, estimate: est, actual }
  i.reports.push(rep)
  if (i.reports.length > REPORTS_KEPT) i.reports.splice(0, i.reports.length - REPORTS_KEPT)
  return rep
}

/** Can `actorId` start this operation? Null if yes, else the reason. */
export function opProblem(state: WorldState, actorId: string, kind: string, targetId: string | null): string | null {
  const n = state.sim?.nations[actorId]
  const e = state.entities[actorId]
  const op = OPS[kind]
  if (!n || !e || !op) return 'unknown operation'
  if (!n.intel.agency) return `${e.name} has no intelligence agency`
  if (kind !== 'counterintel' && (!targetId || !state.entities[targetId] || targetId === actorId)) return 'needs a foreign target'
  if (n.intel.ops.length >= maxOps(n)) return `${n.intel.agency} is already running ${n.intel.ops.length} operations, as many as its budget allows`
  if (n.intel.ops.some((o) => o.kind === kind && o.targetId === (targetId ?? actorId))) return 'that operation is already under way'
  if (kind === 'steal_tech' && targetId) {
    const cur = n.tech.current?.id
    if (!cur || !state.sim!.nations[targetId]?.tech.done.includes(cur)) return `the target does not have the technology ${e.name} is researching`
  }
  return null
}

export function maxOps(n: NationSim): number {
  return clamp(1 + Math.floor(log10(n.intel.budgetUsd) - 8), 1, 5)
}

export function opCost(n: NationSim, kind: string): number {
  return Math.max(2e6, n.intel.budgetUsd * (OPS[kind]?.costPct ?? 0.1))
}

/** Odds the operation succeeds / is discovered. */
export function opOdds(state: WorldState, actorId: string, kind: string, targetId: string): { success: number; discovery: number } {
  const a = state.sim!.nations[actorId]
  const b = state.sim!.nations[targetId]
  if (kind === 'counterintel') return { success: clamp(0.4 + counterStrength(a) * 0.15, 0.3, 0.95), discovery: 0 }
  const cov = a.intel.coverage[targetId] ?? 0
  const diff = capability(a) - counterStrength(b)
  const cyberTech = kind === 'cyber_attack' && a.tech.done.includes('cyber_weapons') ? 0.12 : 0
  return {
    success: clamp(0.45 + diff * 0.15 + cov / 400 + cyberTech, 0.1, 0.92),
    discovery: clamp(0.3 - diff * 0.1 + (OPS[kind].hostile ? 0.1 : -0.1), 0.05, 0.8),
  }
}

export function startOp(state: WorldState, actorId: string, kind: string, targetId: string | null, turn: number): NationIntel['ops'][number] {
  const n = state.sim!.nations[actorId]
  const cost = opCost(n, kind)
  state.entities[actorId].economy.treasuryUsd -= cost
  const op = { id: nextSimId(state, 'OP'), kind, targetId: targetId ?? actorId, startTurn: turn, completeTurn: turn + OPS[kind].months * 10 }
  n.intel.ops.push(op)
  return op
}

function completeOp(state: WorldState, actorId: string, op: NationIntel['ops'][number], turn: number, rng: () => number): void {
  const n = state.sim!.nations[actorId]
  n.intel.ops = n.intel.ops.filter((o) => o.id !== op.id)
  const actor = state.entities[actorId]
  const target = state.entities[op.targetId]
  if (!actor || !target) return
  const isPlayer = actorId === state.playerEntityId
  const def = OPS[op.kind]
  if (op.kind === 'counterintel') {
    const exposed: string[] = []
    for (const [fid, fn] of Object.entries(state.sim!.nations)) {
      if (fid === actorId) continue
      for (const fo of fn.intel.ops) if (fo.targetId === actorId && rng() < 0.35 + counterStrength(n) * 0.15) exposed.push(fid)
    }
    const names = [...new Set(exposed)].map((x) => state.entities[x]?.name ?? x)
    for (const x of new Set(exposed)) {
      adjustOpinion(state, actorId, x, -12)
      state.sim!.nations[x].intel.ops = state.sim!.nations[x].intel.ops.filter((o) => o.targetId !== actorId)
    }
    if (names.length) pushNews(state, turn, `${actor.name} Exposes Foreign Spy Network`, `${actor.name}'s ${n.intel.agency} has uncovered operations run by ${names.join(', ')} and expelled the officers involved. Relations with ${names.length === 1 ? 'that country' : 'those countries'} have suffered.`, [actorId, ...new Set(exposed)], { category: 'diplomacy', importance: 'medium', historyCategory: 'intelligence' })
    else if (isPlayer) addPlayerNote(state, actorId, op.targetId, turn, `Counter-intelligence sweep found no active foreign operations against ${actor.name}.`)
    return
  }
  const odds = opOdds(state, actorId, op.kind, op.targetId)
  const success = rng() < odds.success
  const discovered = rng() < odds.discovery * (success ? 1 : 1.4)
  const tn = state.sim!.nations[op.targetId]
  let effect = ''
  if (success) {
    if (op.kind === 'gather') {
      n.intel.coverage[op.targetId] = Math.min(98, (n.intel.coverage[op.targetId] ?? 0) + 30)
      effect = `a much fuller picture of ${target.name}`
      if (isPlayer) fileReport(state, actorId, turn, rng, op.targetId)
    } else if (op.kind === 'cyber_attack') {
      const loss = target.economy.gdpUsd * 0.0008
      target.economy.treasuryUsd -= loss
      if (tn) tn.bonuses.cyberDamage = round(Math.min(0.5, (tn.bonuses.cyberDamage ?? 0) + 0.15), 3)
      effect = `damage costing ${target.name} about $${(loss / 1e9).toFixed(1)} billion`
    } else if (op.kind === 'sabotage') {
      const eq = target.military.equipment
      eq.aircraft = Math.round(eq.aircraft * 0.97)
      eq.tanks = Math.round(eq.tanks * 0.97)
      target.military.mobilizationLevel = Math.max(0, target.military.mobilizationLevel - 5)
      effect = `damaged ${target.name}'s military equipment`
    } else if (op.kind === 'influence') {
      if (tn) tn.politics.approval = clamp(tn.politics.approval - 3, 0, 100)
      target.government.stability = clamp(target.government.stability - 2, 0, 100)
      effect = `eroded support for ${target.name}'s government`
    } else if (op.kind === 'steal_tech') {
      const cur = n.tech.current
      if (cur && TECH_BY_ID[cur.id]) cur.progress += 0.25 * (cur.progress + 50)
      effect = `stolen research on ${TECH_BY_ID[cur?.id ?? '']?.name.toLowerCase() ?? 'a technology'}`
    }
  }
  if (discovered) {
    adjustOpinion(state, op.targetId, actorId, def.hostile ? -18 : -8)
    pushNews(state, turn, `${target.name} Accuses ${actor.name} of ${def.hostile ? def.name.replace(/\b\w/g, (x) => x.toUpperCase()) : 'Espionage'}`, `${target.name} says it has caught agents of ${actor.name}'s ${n.intel.agency} ${def.hostile ? `carrying out ${def.name.toLowerCase()}` : 'spying on it'}${success && effect ? `; officials admit the operation ${effect}` : ', and that the operation was stopped'}. ${actor.name} denies it. Diplomats have been expelled.`, [op.targetId, actorId], {
      category: 'diplomacy', importance: def.hostile ? 'major' : 'medium', historyCategory: 'intelligence', consequences: [`Relations between ${target.name} and ${actor.name} fall`],
    })
    // An exposed attack is a diplomatic crisis between the two.
    if (def.hostile) startCrisis(state, op.kind === 'cyber_attack' ? 'cyber_incident' : 'diplomatic_confrontation', [op.targetId, actorId], turn, `${target.name} has caught ${actor.name}'s ${n.intel.agency} carrying out ${def.name.toLowerCase()} and is demanding answers.`, [`Exposed ${def.name.toLowerCase()}`], 30)
  } else if (success && op.kind === 'cyber_attack') {
    pushNews(state, turn, `Cyber Attack Hits ${target.name}`, `A major cyber attack has disrupted government and banking networks in ${target.name}. The attackers have not been identified.`, [op.targetId], { category: 'technology', importance: 'medium', historyCategory: 'intelligence' })
  }
  if (isPlayer) addPlayerNote(state, actorId, op.targetId, turn, `${def.name} against ${target.name}: ${success ? `succeeded -- ${effect}` : 'failed'}${discovered ? '; it was discovered' : '; it went undetected'}.`)
}

function addPlayerNote(state: WorldState, viewerId: string, targetId: string, turn: number, text: string): void {
  const i = state.sim!.nations[viewerId].intel
  i.reports.push({ id: nextSimId(state, 'IR'), turn, targetId, topic: 'espionage', confidence: 'confirmed', text, accurate: true, estimate: null, actual: null })
  if (i.reports.length > REPORTS_KEPT) i.reports.splice(0, i.reports.length - REPORTS_KEPT)
}

/** AI agencies run a handful of operations a month worldwide. */
function aiOperations(state: WorldState, turn: number, rng: () => number): void {
  const sim = state.sim!
  let budget = 4
  const agencies = Object.entries(sim.nations)
    .filter(([id, n]) => n.intel.agency && n.intel.budgetUsd > 3e8 && !state.entities[id]?.isPlayerControlled && state.entities[id])
    .sort((a, b) => b[1].intel.budgetUsd - a[1].intel.budgetUsd)
  for (const [id, n] of agencies) {
    if (budget <= 0) break
    if (rng() > 0.25) continue
    const e = state.entities[id] as WorldEntity
    const d = doctrineFor(e)
    const watch = watchList(state, id)
    const enemy = watch.find((t) => (d.rivals ?? []).includes(t) || Object.values(state.wars).some((w) => w.active && ((w.attackerIds.includes(id) && w.defenderIds.includes(t)) || (w.defenderIds.includes(id) && w.attackerIds.includes(t)))))
    const target = enemy ?? watch[Math.floor(rng() * watch.length)]
    if (!target) continue
    const atWar = Object.values(state.wars).some((w) => w.active && [...w.attackerIds, ...w.defenderIds].includes(id) && [...w.attackerIds, ...w.defenderIds].includes(target))
    const kind = enemy && d.aggression > 0.5 && rng() < 0.5 ? (atWar ? 'sabotage' : rng() < 0.6 ? 'cyber_attack' : 'influence') : (n.intel.coverage[target] ?? 0) < 50 ? 'gather' : rng() < 0.3 ? 'counterintel' : 'gather'
    if (opProblem(state, id, kind, kind === 'counterintel' ? null : target)) continue
    startOp(state, id, kind, kind === 'counterintel' ? null : target, turn)
    budget--
  }
}

export const opName = (kind: string) => OPS[kind]?.name ?? kind
