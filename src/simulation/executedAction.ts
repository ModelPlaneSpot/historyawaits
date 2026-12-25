import type { ActionType, ExecutedAction, StatChange, StructuredAction, WorldEntity, WorldState } from '@/domain/schemas'
import { budgetBalancePct } from './modules/economy'
import { civicOf } from './sim/civicOrders'
import { PROJECTS, projectLabel } from './modules/projects'
import { formatGameDate } from './gameDate'

/** Turns one validated step into the structured record the chat report,
 *  action history and saves use. Everything in it is measured from the
 *  simulation -- the before/after values are read from the world state on
 *  either side of the step -- so nothing reported can be invented. */

export const ACTION_CATEGORY: Record<ActionType, ExecutedAction['category']> = {
  declare_war: 'military',
  launch_offensive: 'military',
  propose_peace: 'diplomacy',
  mobilize: 'military',
  demobilize: 'military',
  set_readiness: 'military',
  build_units: 'military',
  set_military_spending: 'military',
  annex: 'territory',
  cede_territory: 'territory',
  grant_independence: 'territory',
  sign_treaty: 'diplomacy',
  form_alliance: 'diplomacy',
  break_alliance: 'diplomacy',
  recognize: 'diplomacy',
  withdraw_recognition: 'diplomacy',
  improve_relations: 'diplomacy',
  sanction: 'diplomacy',
  lift_sanction: 'diplomacy',
  send_aid: 'diplomacy',
  transfer_equipment: 'military',
  request_assistance: 'military',
  downgrade_relations: 'diplomacy',
  declare_emergency: 'government',
  martial_law: 'government',
  reshuffle_cabinet: 'government',
  reform_program: 'economy',
  military_exercise: 'military',
  set_tax_rate: 'economy',
  invest_abroad: 'economy',
  provide_loan: 'economy',
  request_loan: 'economy',
  nationalize: 'economy',
  privatize: 'economy',
  enact_policy: 'government',
  start_project: 'economy',
  cancel_project: 'economy',
  repeal_policy: 'government',
  revoke_emergency: 'government',
  research_tech: 'military',
  dissolve_organization: 'territory',
  call_election: 'government',
  set_tariff: 'economy',
  impose_embargo: 'economy',
  lift_embargo: 'economy',
  release_reserves: 'economy',
  stockpile_reserves: 'economy',
  start_research: 'economy',
  set_research_budget: 'economy',
  appoint_minister: 'government',
  dismiss_minister: 'government',
  constitutional_reform: 'government',
  found_space_agency: 'economy',
  launch_space_mission: 'economy',
  set_space_budget: 'economy',
  organize_conference: 'diplomacy',
  join_organization: 'diplomacy',
  leave_organization: 'diplomacy',
  found_organization: 'diplomacy',
  found_intel_agency: 'government',
  set_intel_budget: 'government',
  intel_operation: 'government',
  crisis_response: 'diplomacy',
  set_budget_line: 'economy',
  set_interest_rate: 'economy',
  set_bank_independence: 'economy',
  set_immigration_policy: 'government',
  set_retirement_age: 'government',
  set_tax_type: 'economy',
  nationalize_company: 'economy',
  privatize_company: 'economy',
  bail_out_company: 'economy',
  subsidize_industry: 'economy',
  civic_order: 'government', // refined per order below
  end_turn: 'meta',
  unsupported: 'meta',
  unknown: 'meta',
}

type Unit = StatChange['unit']
interface StatDef {
  stat: string
  label: string
  group: StatChange['group']
  unit: Unit
  get: (e: WorldEntity) => number
  /** Smallest change worth reporting. */
  eps: number
}

const ruling = (e: WorldEntity) => e.parties.find((p) => p.ruling)?.approval ?? NaN

const STATS: StatDef[] = [
  { stat: 'treasury', label: 'Treasury', group: 'economy', unit: 'usd', get: (e) => e.economy.treasuryUsd, eps: 1e6 },
  { stat: 'gdp', label: 'GDP', group: 'economy', unit: 'usd', get: (e) => e.economy.gdpUsd, eps: 1e6 },
  { stat: 'growth', label: 'Economic growth', group: 'economy', unit: 'pct', get: (e) => e.economy.growthRatePct, eps: 0.005 },
  { stat: 'debt', label: 'National debt', group: 'economy', unit: 'pct_gdp', get: (e) => e.economy.debtToGdpPct, eps: 0.01 },
  { stat: 'budget', label: 'Budget balance', group: 'economy', unit: 'pct_gdp', get: (e) => budgetBalancePct(e), eps: 0.01 },
  { stat: 'tax', label: 'Tax rate', group: 'economy', unit: 'pct', get: (e) => e.economy.taxRatePct, eps: 0.01 },
  { stat: 'unemployment', label: 'Unemployment', group: 'economy', unit: 'pct', get: (e) => e.economy.unemploymentRatePct, eps: 0.01 },
  { stat: 'defence', label: 'Defence spending', group: 'military', unit: 'pct_gdp', get: (e) => e.economy.militarySpendingPctOfGdp, eps: 0.01 },
  { stat: 'personnel', label: 'Active personnel', group: 'military', unit: 'count', get: (e) => e.military.personnelActive, eps: 0.5 },
  { stat: 'reserve', label: 'Reserves', group: 'military', unit: 'count', get: (e) => e.military.personnelReserve, eps: 0.5 },
  { stat: 'tanks', label: 'Tanks', group: 'military', unit: 'count', get: (e) => e.military.equipment.tanks, eps: 0.5 },
  { stat: 'aircraft', label: 'Aircraft', group: 'military', unit: 'count', get: (e) => e.military.equipment.aircraft, eps: 0.5 },
  { stat: 'ships', label: 'Ships', group: 'military', unit: 'count', get: (e) => e.military.equipment.ships, eps: 0.5 },
  { stat: 'artillery', label: 'Artillery', group: 'military', unit: 'count', get: (e) => e.military.equipment.artillery, eps: 0.5 },
  { stat: 'readiness', label: 'Readiness', group: 'military', unit: 'pct', get: (e) => e.military.mobilizationLevel, eps: 0.05 },
  { stat: 'morale', label: 'Morale', group: 'military', unit: 'score', get: (e) => e.military.morale, eps: 0.05 },
  { stat: 'tech', label: 'Military technology', group: 'military', unit: 'score', get: (e) => e.military.techLevel, eps: 0.01 },
  { stat: 'stability', label: 'Stability', group: 'political', unit: 'pct', get: (e) => e.government.stability, eps: 0.05 },
  { stat: 'unrest', label: 'Unrest', group: 'political', unit: 'pct', get: (e) => e.population.unrest, eps: 0.05 },
  { stat: 'approval', label: 'Governing party support', group: 'political', unit: 'pct', get: ruling, eps: 0.05 },
]

function entityChanges(before: WorldEntity | undefined, after: WorldEntity | undefined): StatChange[] {
  if (!before || !after) return []
  const out: StatChange[] = []
  for (const s of STATS) {
    const a = s.get(before)
    const b = s.get(after)
    if (Number.isFinite(a) && Number.isFinite(b) && Math.abs(b - a) >= s.eps) out.push({ entityId: after.id, stat: s.stat, label: s.label, group: s.group, unit: s.unit, before: a, after: b })
  }
  return out
}

function opinionOf(state: WorldState, of: string, about: string): number {
  return state.entities[of]?.relations.find((r) => r.otherEntityId === about)?.opinion ?? 0
}

/** Everything that changed for the countries a step touched. */
export function measureChanges(before: WorldState, after: WorldState, actorId: string, targetId: string | null): StatChange[] {
  const ids = [actorId, ...(targetId && targetId !== actorId && after.entities[targetId] ? [targetId] : [])]
  const changes = ids.flatMap((id) => entityChanges(before.entities[id], after.entities[id]))
  if (targetId && after.entities[targetId] && targetId !== actorId) {
    const a = opinionOf(before, targetId, actorId)
    const b = opinionOf(after, targetId, actorId)
    if (Math.abs(b - a) >= 0.5) changes.push({ entityId: targetId, stat: 'opinion', label: `Opinion of ${after.entities[actorId]?.name ?? actorId}`, group: 'diplomatic', unit: 'score', before: a, after: b })
  }
  return changes
}

const nameOf = (s: WorldState, id: string) => s.entities[id]?.name ?? s.regions[id]?.name ?? s.organizations[id]?.name ?? id
const TREATY_NAMES: Record<string, string> = { defense_pact: 'Defence pact', trade_agreement: 'Trade agreement', non_aggression: 'Non-aggression pact', peace_treaty: 'Peace treaty' }

/** Records that appeared or ended because of the step, in plain words. */
export function measureFacts(before: WorldState, after: WorldState, actorId: string): string[] {
  const facts: string[] = []
  for (const [id, s] of Object.entries(after.sanctions)) if (!before.sanctions[id]) facts.push(`Sanctions by ${nameOf(after, s.actorId)} on ${nameOf(after, s.targetId)} are in force`)
  for (const [id, s] of Object.entries(before.sanctions)) if (!after.sanctions[id]) facts.push(`Sanctions by ${nameOf(after, s.actorId)} on ${nameOf(after, s.targetId)} lifted`)
  for (const [id, t] of Object.entries(after.treaties)) {
    const was = before.treaties[id]
    const members = t.memberIds.map((m) => nameOf(after, m)).join(' and ')
    if (t.active && !was?.active) facts.push(`${TREATY_NAMES[t.type] ?? 'Treaty'} between ${members} in force`)
    else if (!t.active && was?.active) facts.push(`${TREATY_NAMES[t.type] ?? 'Treaty'} between ${members} ended`)
  }
  for (const [id, w] of Object.entries(after.wars)) {
    const was = before.wars[id]
    const sides = `${w.attackerIds.map((x) => nameOf(after, x)).join(', ')} vs ${w.defenderIds.map((x) => nameOf(after, x)).join(', ')}`
    if (w.active && !was?.active) facts.push(`War begun: ${sides}`)
    else if (!w.active && was?.active) facts.push(`War ended: ${sides}`)
  }
  for (const [id, r] of Object.entries(after.regions)) {
    const was = before.regions[id]
    if (was && was.controllerId !== r.controllerId) facts.push(`${r.name} now controlled by ${nameOf(after, r.controllerId)} (was ${nameOf(after, was.controllerId)})`)
  }
  const a0 = before.entities[actorId]
  const a1 = after.entities[actorId]
  if (a0 && a1) {
    if (!a0.emergency && a1.emergency) facts.push(`${a1.emergency.kind === 'martial_law' ? 'Martial law' : 'State of emergency'} in force in ${a1.name}`)
    if (a0.emergency && !a1.emergency) facts.push(`${a0.emergency.kind === 'martial_law' ? 'Martial law' : 'State of emergency'} in ${a1.name} lifted`)
    const p0 = new Set((a0.policies ?? []).map((p) => p.id))
    const p1 = new Set((a1.policies ?? []).map((p) => p.id))
    for (const p of p1) if (!p0.has(p)) facts.push(`Policy enacted: ${p.replace(/_/g, ' ')}`)
    const was = new Map((a0.projects ?? []).map((p) => [p.id, p.status]))
    for (const p of a1.projects ?? []) {
      const label = projectLabel(PROJECTS[p.type], p.quantity)
      if (!was.has(p.id) && p.status === 'in_progress') facts.push(`Under construction: ${label}, due ${formatGameDate(p.completeTurn)}`)
      else if (was.get(p.id) === 'in_progress' && p.status === 'cancelled') facts.push(`Construction cancelled: ${label}`)
    }
    for (const p of p0) if (!p1.has(p)) facts.push(`Policy repealed: ${p.replace(/_/g, ' ')}`)
  }
  for (const [id, e] of Object.entries(after.entities)) if (!before.entities[id]) facts.push(`New state founded: ${e.name}`)
  return facts
}

let seq = 0

export function recordExecutedAction(
  before: WorldState,
  after: WorldState,
  step: StructuredAction,
  result: { ok: boolean; message: string },
  turn: number,
): ExecutedAction {
  seq += 1
  const status: ExecutedAction['status'] = result.ok
    ? 'executed'
    : step.action === 'unsupported' || step.action === 'unknown'
      ? 'unsupported'
      : /rejected|turned down|declined/i.test(result.message)
        ? 'refused'
        : 'invalid'
  const changes = result.ok ? measureChanges(before, after, step.actor, step.target) : []
  const treasury = changes.find((c) => c.entityId === step.actor && c.stat === 'treasury')
  return {
    id: `ACT-${turn}-${Date.now().toString(36)}-${seq}`,
    action: step.action === 'declare_war' && result.ok && /^(?:Offensive launched|The offensive against)/.test(result.message) ? 'launch_offensive' : step.action,
    category: civicOf(step)?.order.category ?? ACTION_CATEGORY[step.action] ?? 'meta',
    actorId: step.actor,
    targetId: step.target,
    params: { quantity: step.quantity, unit: step.unit, percent: step.percent, treatyType: step.treatyType, note: step.note },
    status,
    message: result.message,
    costUsd: treasury && treasury.after < treasury.before ? treasury.before - treasury.after : 0,
    changes,
    facts: result.ok ? measureFacts(before, after, step.actor) : [],
  }
}
