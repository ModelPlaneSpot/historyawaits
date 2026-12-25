import { civicOf } from '@/simulation/sim/civicOrders'
import { companyLabel } from '@/simulation/sim/companies'
import { BUDGET_LABEL } from '@/simulation/sim/finance'
import type { StructuredAction, StructuredPlan, WorldState } from '@/domain/schemas'
import { TECH_BY_ID } from '@/simulation/sim/techTree'
import { MISSION_BY_ID } from '@/simulation/sim/space'
import { CONFERENCE_LABEL } from '@/simulation/sim/conferences'
import { OPS } from '@/simulation/sim/intel'

function nameOf(worldState: WorldState, id: string | null): string {
  if (!id) return 'an unspecified target'
  return worldState.entities[id]?.name ?? worldState.regions[id]?.name ?? worldState.organizations[id]?.name ?? id
}

/** Is `a` already at war with `b`? (Attacking an enemy launches an offensive.) */
function atWarWith(ws: WorldState, a: string, b: string | null): boolean {
  if (!b) return false
  return Object.values(ws.wars).some((w) => w.active && ((w.attackerIds.includes(a) && w.defenderIds.includes(b)) || (w.attackerIds.includes(b) && w.defenderIds.includes(a))))
}

const PHRASES: Record<string, (a: StructuredAction, ws: WorldState) => string> = {
  declare_war: (a, ws) => {
    // The target can be a country or, in a war, one of its regions.
    const region = ws.regions[a.target ?? '']
    const holder = region ? region.controllerId : a.target
    const where = region ? `${region.name}, ${nameOf(ws, holder)}` : nameOf(ws, a.target)
    const force = `${a.percent ?? 50}% of the armed forces`
    if (a.note === 'air') return `Air strikes on ${where}`
    if (atWarWith(ws, a.actor, holder)) return `${region ? 'Advance on' : 'Launch an offensive against'} ${where} (${force})`
    if (a.note === 'invade') return `Invade ${nameOf(ws, holder)}${region ? `, aiming for ${region.name}` : ''} (declare war and attack with ${force})`
    return `Declare war on ${where}${a.percent ? ` and attack with ${a.percent}% of the armed forces` : ''}`
  },
  launch_offensive: (a, ws) => `Launch an offensive against ${nameOf(ws, a.target)} (${a.percent ?? 50}% of the armed forces)`,
  propose_peace: (a, ws) => `Propose peace with ${nameOf(ws, a.target)}`,
  mobilize: (a) => `Mobilize ${a.quantity?.toLocaleString() ?? 'additional'} troops`,
  demobilize: (a) => `Demobilize ${a.quantity?.toLocaleString() ?? ''} troops`,
  set_readiness: (a) => `Set military readiness to ${a.percent}%`,
  build_units: (a) => `Build ${a.quantity?.toLocaleString() ?? ''} ${a.unit ?? 'units'}`,
  set_military_spending: (a) => `Set military spending to ${a.percent}% of GDP`,
  annex: (a, ws) => `Annex ${nameOf(ws, a.target)}`,
  cede_territory: (a, ws) => `Cede ${nameOf(ws, a.target)} to ${nameOf(ws, a.organization)}`,
  grant_independence: (a, ws) => `Grant independence to ${nameOf(ws, a.target)}`,
  sign_treaty: (a, ws) => `Sign a ${a.treatyType?.replace(/_/g, ' ') ?? 'treaty'} with ${nameOf(ws, a.target)}`,
  form_alliance: (a, ws) => `Form an alliance with ${nameOf(ws, a.target)}`,
  break_alliance: (a, ws) => `Break the alliance with ${nameOf(ws, a.target)}`,
  recognize: (a, ws) => `Recognize ${nameOf(ws, a.target)}`,
  withdraw_recognition: (a, ws) => `Withdraw recognition of ${nameOf(ws, a.target)}`,
  improve_relations: (a, ws) => `Improve relations with ${nameOf(ws, a.target)}`,
  sanction: (a, ws) => `Impose sanctions on ${nameOf(ws, a.target)}`,
  lift_sanction: (a, ws) => `Lift sanctions on ${nameOf(ws, a.target)}`,
  send_aid: (a, ws) => `Send aid to ${nameOf(ws, a.target)}`,
  set_tax_rate: (a) => `Set tax rate to ${a.percent}%`,
  research_tech: (a) => `Fund research${a.note ? ` into ${a.note}` : ''}`,
  dissolve_organization: (a, ws) => `Dissolve ${nameOf(ws, a.organization)}`,
  call_election: () => 'Call a snap election',
  transfer_equipment: (a, ws) => `Send ${a.quantity?.toLocaleString() ?? ''} ${a.unit ?? 'units of equipment'} to ${nameOf(ws, a.target)}`,
  request_assistance: (a, ws) => `Request military assistance from ${nameOf(ws, a.target)}`,
  downgrade_relations: (a, ws) => ((a.percent ?? 15) >= 25 ? `Expel ${nameOf(ws, a.target)}'s diplomats` : `Recall the ambassador from ${nameOf(ws, a.target)}`),
  declare_emergency: () => 'Declare a national emergency',
  martial_law: () => 'Impose martial law',
  reshuffle_cabinet: (a) => ((a.percent ?? 2) <= 1 ? 'Appoint a new minister' : 'Reshuffle the cabinet'),
  reform_program: (a) => `Launch ${a.note ?? 'a reform program'}${a.quantity ? ` (${(a.quantity / 1e9).toFixed(1)}B)` : ''}`,
  military_exercise: () => 'Hold a national military exercise',
  invest_abroad: (a, ws) => `Invest ${a.quantity ? `${(a.quantity / 1e9).toFixed(1)}B` : ''} in ${nameOf(ws, a.target)}`,
  provide_loan: (a, ws) => `Lend ${a.quantity ? `${(a.quantity / 1e9).toFixed(1)}B` : 'money'} to ${nameOf(ws, a.target)}`,
  request_loan: (a) => `Request an international loan${a.quantity ? ` of ${(a.quantity / 1e9).toFixed(1)}B` : ''}`,
  nationalize: () => 'Nationalize strategic industries',
  privatize: () => 'Privatize state-owned industries',
  appoint_minister: (a) => `Appoint ${a.note?.includes('|') ? a.note.split('|')[1] + ' as ' : 'a new '}${(a.note ?? '').split('|')[0]} minister`,
  dismiss_minister: (a) => `Dismiss the ${a.note ?? ''} minister`,
  start_research: (a) => `Research ${TECH_BY_ID[a.note ?? '']?.name.toLowerCase() ?? a.note ?? 'a technology'}`,
  set_research_budget: (a) => (a.percent != null ? `Set research spending to ${a.percent}% of GDP` : `${a.note === 'halve' ? 'Halve' : 'Double'} research spending`),
  found_space_agency: (a) => (a.note ? `Found a space agency: ${a.note}` : 'Found a national space agency'),
  set_space_budget: (a) => (a.percent != null ? `Set the space budget to ${a.percent}% of GDP` : `${a.note === 'halve' ? 'Halve' : 'Double'} the space budget`),
  join_organization: (a, ws) => `Apply to join ${ws.sim?.orgs[a.note ?? '']?.name ?? a.note ?? 'an organization'}`,
  leave_organization: (a, ws) => `Leave ${ws.sim?.orgs[a.note ?? '']?.name ?? a.note ?? 'an organization'}`,
  found_organization: (a) => `Found a new organization: ${a.note ?? ''}`,
  organize_conference: (a, ws) => {
    const [kind, ids] = (a.note ?? '').split('|')
    const who = (ids ?? '').split(',').filter((x) => ws.entities[x]).map((x) => ws.entities[x].name)
    return `Host a ${kind && kind in CONFERENCE_LABEL ? CONFERENCE_LABEL[kind as keyof typeof CONFERENCE_LABEL].toLowerCase() : 'conference'}${who.length ? ` with ${who.slice(0, 5).join(', ')}${who.length > 5 ? ' and others' : ''}` : ''}`
  },
  found_intel_agency: (a) => (a.note ? `Found an intelligence agency: ${a.note}` : 'Found a national intelligence agency'),
  set_intel_budget: (a) => (a.percent != null ? `Set the intelligence budget to ${a.percent}% of GDP` : `${a.note === 'halve' ? 'Halve' : 'Double'} the intelligence budget`),
  intel_operation: (a, ws) => `Covert operation: ${OPS[a.note ?? '']?.name.toLowerCase() ?? 'intelligence'}${a.target ? ` against ${nameOf(ws, a.target)}` : ''}`,
  crisis_response: (a) => `Respond to the crisis: ${(a.note ?? '').split('|')[1]?.replace(/_/g, ' ') || 'a response'}`,
  launch_space_mission: (a) => `Launch: ${MISSION_BY_ID[a.note ?? '']?.name.toLowerCase() ?? 'a space mission'}`,
  constitutional_reform: (a) => (/restore/.test(a.note ?? '') ? 'Restore term limits' : 'Abolish term limits'),
  set_tariff: (a, ws) => (a.target ? `${a.percent ? `Impose a ${a.percent}% tariff on` : 'Remove tariffs on'} goods from ${nameOf(ws, a.target)}` : `Set the general import tariff to ${a.percent}%`),
  impose_embargo: (a, ws) => `Impose a trade embargo on ${nameOf(ws, a.target)}`,
  lift_embargo: (a, ws) => `Lift the trade embargo on ${nameOf(ws, a.target)}`,
  release_reserves: (a) => `Release strategic ${a.note ?? 'oil'} reserves`,
  stockpile_reserves: (a) => `Buy ${a.note ?? 'oil'} for the strategic reserve${a.quantity ? ` (${(a.quantity / 1e9).toFixed(1)}B)` : ''}`,
  set_budget_line: (a) => `Set ${(BUDGET_LABEL[a.note as keyof typeof BUDGET_LABEL] ?? 'budget').toLowerCase()} spending to ${a.percent}% of GDP`,
  set_interest_rate: (a) => `Set the central bank's interest rate to ${a.percent}%`,
  set_bank_independence: (a) => (a.note === 'restore' ? 'Make the central bank independent' : 'Take control of the central bank'),
  set_immigration_policy: (a) => `Set immigration openness to ${a.percent} out of 100`,
  set_tax_type: (a) => `Set the average rate of ${a.note === 'consumption' ? 'VAT and sales taxes' : a.note === 'payroll' ? 'social contributions' : `${a.note} tax`} to ${a.percent}%`,
  set_retirement_age: (a) => `Set the retirement age to ${a.quantity}`,
  nationalize_company: (a, ws) => `Nationalize ${companyLabel(ws, a.note)}`,
  privatize_company: (a, ws) => `Sell the state's shares in ${companyLabel(ws, a.note)}`,
  bail_out_company: (a, ws) => `Bail out ${companyLabel(ws, a.note)}`,
  subsidize_industry: (a, ws) => (a.percent === 0 ? `End subsidies for ${companyLabel(ws, a.note)}` : `Subsidize ${companyLabel(ws, a.note)} with ${a.percent}% of GDP a year`),
  civic_order: (a, ws) => { const c = civicOf(a); return c ? c.order.label(c.p, ws) : 'Unrecognized order' },
  end_turn: () => 'End the turn',
  unsupported: (a) => a.note ?? 'Acknowledge (no simulated effect)',
  unknown: () => 'Unrecognized action',
}

export function describeAction(a: StructuredAction, worldState: WorldState): string {
  const phrase = PHRASES[a.action]
  return phrase ? phrase(a, worldState) : a.action
}

export function describePlan(plan: StructuredPlan, worldState: WorldState): string {
  return plan.steps.map((s) => describeAction(s, worldState)).join('; ')
}
