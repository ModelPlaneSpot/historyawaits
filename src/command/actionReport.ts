import type { ExecutedAction, StatChange, StructuredAction, WorldState } from '@/domain/schemas'
import { describeAction } from './describePlan'

/** The detailed report for one executed step, assembled ONLY from what the
 *  simulation recorded (ExecutedAction: status, measured before/after
 *  changes, outcome facts, other governments' reactions). Sections without
 *  any recorded content are left out; the narrative lines name the part of
 *  government carrying the order out but never add numbers of their own. */

export interface ReportSection {
  id: 'implementation' | 'economy' | 'military' | 'political' | 'international'
  title: string
  paragraphs: string[]
  bullets: string[]
  changes: StatChange[]
}

export interface ActionReport {
  id: string
  status: ExecutedAction['status']
  title: string
  summary: string
  message: string
  costUsd: number
  sections: ReportSection[]
}

const STATUS_WORD: Record<ExecutedAction['status'], string> = {
  executed: 'carried out',
  refused: 'refused by the other side',
  invalid: 'not possible',
  unsupported: 'not simulated yet',
}

/** Who carries an order out -- flavour, no figures. */
const IMPLEMENTER: Partial<Record<string, string>> = {
  mobilize: 'The defence ministry has issued call-up notices to reservists.',
  demobilize: 'The defence ministry is releasing personnel back to the reserves.',
  set_readiness: 'The general staff has changed the alert status of the armed forces.',
  set_military_spending: 'The finance and defence ministries have revised the defence budget.',
  build_units: 'Orders have been placed with the defence industry and training commands.',
  military_exercise: 'The general staff is running the exercise across the armed forces.',
  research_tech: 'Funding has been released to military research institutes.',
  transfer_equipment: 'The defence ministry has released the equipment from its stocks for shipment.',
  request_assistance: 'The request went through the foreign and defence ministries.',
  declare_war: 'The head of government has issued the declaration; the armed forces are moving to a war footing.',
  propose_peace: 'Diplomats from both sides negotiated the end of hostilities.',
  sanction: 'The foreign and finance ministries have put the sanctions into force.',
  lift_sanction: 'The foreign and finance ministries have revoked the sanctions.',
  form_alliance: 'The foreign ministry negotiated the alliance terms.',
  sign_treaty: 'The foreign ministry negotiated and signed the agreement.',
  improve_relations: 'The foreign ministry has opened a diplomatic initiative.',
  downgrade_relations: 'The foreign ministry has carried out the diplomatic measures.',
  recognize: 'The foreign ministry has formally established relations.',
  send_aid: 'The funds are being transferred through the foreign aid budget.',
  invest_abroad: 'The finance ministry has transferred the investment funds.',
  provide_loan: 'The finance ministry has disbursed the loan.',
  request_loan: 'The finance ministry negotiated with international lenders.',
  reform_program: 'The finance ministry has released the funds and the program is under way.',
  start_project: 'The relevant ministries have signed the construction contracts and paid for them.',
  cancel_project: 'The construction contracts have been terminated.',
  set_tax_rate: 'The finance ministry has changed the tax code.',
  enact_policy: 'Parliament and the ministries responsible have put the policy into effect.',
  repeal_policy: 'The policy has been wound down.',
  declare_emergency: 'The government has invoked emergency powers.',
  martial_law: 'Military authorities have taken over public order.',
  revoke_emergency: 'Ordinary civilian rule has been restored.',
  reshuffle_cabinet: 'The head of government has made the cabinet changes.',
  call_election: 'The electoral commission has run the election.',
  nationalize: 'The state has taken ownership through the economy ministry.',
  privatize: 'The economy ministry is selling the state holdings.',
}

const SECTION_TITLES: Record<ReportSection['id'], string> = {
  implementation: 'Implementation',
  economy: 'Economic consequences',
  military: 'Military consequences',
  political: 'Political consequences',
  international: 'International consequences',
}

const fmtUsd = (n: number) => {
  const a = Math.abs(n)
  const s = a >= 1e12 ? `$${(a / 1e12).toFixed(2)}T` : a >= 1e9 ? `$${(a / 1e9).toFixed(1)}B` : a >= 1e6 ? `$${(a / 1e6).toFixed(1)}M` : `$${Math.round(a).toLocaleString()}`
  return n < 0 ? `-${s}` : s
}

function toAction(e: ExecutedAction): StructuredAction {
  return {
    actor: e.actorId,
    action: e.action as StructuredAction['action'],
    target: e.targetId,
    organization: null,
    treatyType: (e.params.treatyType as StructuredAction['treatyType']) ?? null,
    quantity: e.params.quantity,
    unit: (e.params.unit as StructuredAction['unit']) ?? null,
    percent: e.params.percent,
    note: e.params.note,
  }
}

export function buildReport(e: ExecutedAction, state: WorldState): ActionReport {
  const actor = state.entities[e.actorId]?.name ?? e.actorId
  const ordered = describeAction(toAction(e), state)
  const sections: ReportSection[] = []
  const add = (id: ReportSection['id'], s: Partial<ReportSection>) => {
    const sec: ReportSection = { id, title: SECTION_TITLES[id], paragraphs: s.paragraphs ?? [], bullets: s.bullets ?? [], changes: s.changes ?? [] }
    if (sec.paragraphs.length || sec.bullets.length || sec.changes.length) sections.push(sec)
  }

  if (e.status === 'executed') {
    const implBullets = [...(e.facts ?? [])]
    if (e.costUsd > 0) implBullets.unshift(`Cost: ${fmtUsd(e.costUsd)} from the national treasury`)
    add('implementation', { paragraphs: IMPLEMENTER[e.action] ? [IMPLEMENTER[e.action]!] : [], bullets: implBullets })
    for (const group of ['economy', 'military', 'political'] as const) add(group, { changes: e.changes.filter((c) => c.group === group) })
    add('international', {
      changes: e.changes.filter((c) => c.group === 'diplomatic'),
      bullets: (e.reactions ?? []).map((r) => `${state.entities[r.entityId]?.name ?? r.entityId}: ${r.text}`),
    })
  } else if (e.reactions?.length) {
    add('international', { bullets: e.reactions.map((r) => `${state.entities[r.entityId]?.name ?? r.entityId}: ${r.text}`) })
  }

  return {
    id: e.id,
    status: e.status,
    title: ordered,
    summary: `${actor} -- ${ordered}: ${STATUS_WORD[e.status]}.`,
    message: e.message,
    costUsd: e.costUsd,
    sections,
  }
}
