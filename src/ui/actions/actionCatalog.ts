import type { StructuredAction, UnitType, WorldEntity, WorldState } from '@/domain/schemas'
import { fmtUsd } from '../labels'
import { PROJECTS, projectProblem } from '@/simulation/modules/projects'
import type { ProjectType } from '@/domain/schemas'

/** The /starter action library: 50 national actions, each a small form that
 *  compiles to (a) a plain-English instruction for the command chat and (b)
 *  the exact simulation steps it stands for. Data-driven -- add an entry here
 *  and it appears in the library; no UI changes needed.
 *
 *  `support` is honest about what the simulation does:
 *   - full:    every effect described is simulated.
 *   - partial: the core effect is simulated; `supportNote` says what isn't.
 *   - none:    not simulated yet -- shown, but cannot be executed. */

export type ActionCategory = 'government' | 'military' | 'diplomacy' | 'international' | 'economy'
export const CATEGORIES: { id: ActionCategory; label: string }[] = [
  { id: 'government', label: 'Government' },
  { id: 'military', label: 'Military' },
  { id: 'diplomacy', label: 'Diplomacy' },
  { id: 'international', label: 'International Actions' },
  { id: 'economy', label: 'Economy' },
]

export type IconName =
  | 'alert' | 'shield' | 'gavel' | 'users' | 'scroll' | 'ballot' | 'sliders' | 'map' | 'coins' | 'radar' | 'target'
  | 'flask' | 'factory' | 'handshake' | 'envelope' | 'link' | 'ban' | 'swords' | 'dove' | 'crate' | 'heart'
  | 'building' | 'bank' | 'lock' | 'tag' | 'globe' | 'hourglass' | 'flag' | 'star'

export type FieldValue = string
export type Field =
  | { kind: 'number'; key: string; label: string; unit: 'usd_b' | 'people' | 'percent' | 'count'; optional?: boolean; help?: string; min?: number; max?: number; defaultValue?: (c: FormContext) => number }
  | { kind: 'select'; key: string; label: string; options: { value: string; label: string }[]; optional?: boolean; help?: string }
  | { kind: 'text'; key: string; label: string; placeholder?: string; optional?: boolean; help?: string }

export interface FormContext {
  state: WorldState
  player: WorldEntity
  targets: WorldEntity[]
  values: Record<string, FieldValue>
}

export type Step = Omit<StructuredAction, 'actor'>

export interface ActionDef {
  id: string
  name: string
  category: ActionCategory
  icon: IconName
  description: string
  consequences: string[]
  target: 'none' | 'single' | 'multi'
  targetLabel?: string
  /** Narrows the country picker (e.g. peace only with countries you fight). */
  targetFilter?: (candidate: WorldEntity, state: WorldState, player: WorldEntity) => boolean
  targetEmptyHint?: string
  fields: Field[]
  support: 'full' | 'partial' | 'none'
  supportNote?: string
  /** Needs an explicit second click before it runs. */
  consequential?: boolean
  /** Problems to show before executing (empty = ready). */
  check?: (c: FormContext) => string[]
  build: (c: FormContext) => { text: string; steps: Step[] }
}

// --- helpers ----------------------------------------------------------------

function step(p: Partial<Step> & Pick<Step, 'action'>): Step {
  return { target: null, organization: null, treatyType: null, quantity: null, unit: null, percent: null, note: null, ...p }
}
const num = (c: FormContext, key: string): number | null => {
  const v = c.values[key]
  if (v === undefined || v.trim() === '') return null
  const n = Number(v.replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}
const txt = (c: FormContext, key: string): string | null => {
  const v = c.values[key]?.trim()
  return v ? v : null
}
const usd = (c: FormContext, key: string): number | null => {
  const b = num(c, key)
  return b === null ? null : b * 1e9
}
const names = (ts: WorldEntity[]) => (ts.length <= 1 ? (ts[0]?.name ?? '') : `${ts.slice(0, -1).map((t) => t.name).join(', ')} and ${ts[ts.length - 1].name}`)
const money = (n: number) => fmtUsd(n)
const gdpShare = (c: FormContext, share: number) => Math.max(0.1, Math.round((c.player.economy.gdpUsd * share) / 1e8) / 10)
const atWar = (s: WorldState, a: string, b: string) =>
  Object.values(s.wars).some((w) => w.active && ((w.attackerIds.includes(a) && w.defenderIds.includes(b)) || (w.attackerIds.includes(b) && w.defenderIds.includes(a))))
const allied = (s: WorldState, a: WorldEntity, b: string) => a.allianceIds.some((t) => s.treaties[t]?.active && s.treaties[t].memberIds.includes(b))
const sanctioning = (s: WorldState, a: string, b: string) => !!s.sanctions[`SANC-${a}-${b}`]

function needsTreasury(c: FormContext, amountUsd: number | null, what: string): string[] {
  if (amountUsd === null || amountUsd <= 0) return [`Enter an amount for ${what}.`]
  return c.player.economy.treasuryUsd < amountUsd ? [`Your treasury holds ${money(c.player.economy.treasuryUsd)} -- not enough for ${money(amountUsd)}.`] : []
}
const notAtWarWithTargets = (c: FormContext) => c.targets.filter((t) => atWar(c.state, c.player.id, t.id)).map((t) => `You are at war with ${t.name}.`)
const phrase = (parts: unknown[]) => parts.filter((p): p is string => typeof p === 'string' && p.length > 0).join('')

/** '90 days' / '6 months' / '1 year' -> days; 'indefinite' or empty -> until revoked. */
function durationDays(v: string | null): number | null {
  const m = v?.match(/^(\d+)\s+(day|month|year)s?$/)
  if (!m) return null
  return Number(m[1]) * (m[2] === 'year' ? 365 : m[2] === 'month' ? 30 : 1)
}

const DURATION = [
  { value: '30 days', label: '30 days' },
  { value: '90 days', label: '90 days' },
  { value: '6 months', label: '6 months' },
  { value: '1 year', label: '1 year' },
  { value: 'indefinite', label: 'Until revoked' },
]
const EQUIPMENT: { value: Exclude<UnitType, 'troops'>; label: string }[] = [
  { value: 'tanks', label: 'Tanks' },
  { value: 'aircraft', label: 'Aircraft' },
  { value: 'ships', label: 'Ships' },
  { value: 'artillery', label: 'Artillery' },
]
const SECTORS = ['Energy', 'Infrastructure', 'Manufacturing', 'Technology', 'Agriculture', 'Mining', 'Finance', 'Telecommunications'].map((s) => ({ value: s.toLowerCase(), label: s }))

const budgetField = (share: number, label = 'Budget', help?: string): Field => ({
  kind: 'number',
  key: 'budget',
  label: `${label} ($ billions)`,
  unit: 'usd_b',
  min: 0,
  defaultValue: (c) => gdpShare(c, share),
  help,
})

// --- the 50 actions -----------------------------------------------------------

export const ACTIONS: ActionDef[] = [
  // ===== A. Government & administration =====
  {
    id: 'national-emergency',
    name: 'Declare a National Emergency',
    category: 'government',
    icon: 'alert',
    description: 'Grant the government emergency powers to respond to a crisis.',
    consequences: ['Stability rises and unrest falls as the state takes control', 'Partial mobilization of the armed forces', 'The governing party loses some approval', 'Other democracies view it with concern'],
    target: 'none',
    fields: [
      { kind: 'text', key: 'reason', label: 'Reason', placeholder: 'e.g. severe flooding in the north', optional: true },
      { kind: 'select', key: 'duration', label: 'Duration', options: DURATION, optional: true },
      { kind: 'select', key: 'scope', label: 'Geographic scope', options: [{ value: 'nationwide', label: 'Nationwide' }, { value: 'regional', label: 'Affected regions only' }], optional: true },
      { kind: 'select', key: 'measures', label: 'Emergency measures', options: ['curfews', 'border controls', 'emergency spending', 'requisition of resources'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) })), optional: true },
    ],
    support: 'partial',
    supportNote: 'The emergency lasts for the chosen duration and then ends on its own; scope and measures are recorded in the order but not modelled separately.',
    consequential: true,
    build: (c) => ({
      text: phrase(['Declare a national emergency', txt(c, 'scope') === 'regional' ? ' in the affected regions' : '', txt(c, 'reason') && ` due to ${txt(c, 'reason')}`, txt(c, 'duration') && ` for ${txt(c, 'duration')}`, txt(c, 'measures') && `, with ${txt(c, 'measures')}`, '.']),
      steps: [step({ action: 'declare_emergency', note: txt(c, 'reason'), quantity: durationDays(txt(c, 'duration')) })],
    }),
  },
  {
    id: 'mobilize-armed-forces',
    name: 'Mobilize the Armed Forces',
    category: 'government',
    icon: 'shield',
    description: "Increase the readiness of the country's armed forces and prepare personnel and equipment for potential operations.",
    consequences: ['Increased military readiness', 'Higher military expenditure', 'Reservists are called up', 'Possible diplomatic reactions from neighbors', 'Potential increase in domestic political tension'],
    target: 'none',
    fields: [
      { kind: 'select', key: 'scale', label: 'Mobilization', options: [{ value: 'partial', label: 'Partial (readiness 60%)' }, { value: 'full', label: 'Full (readiness 90%)' }] },
      { kind: 'number', key: 'personnel', label: 'Personnel to mobilize', unit: 'people', min: 1, defaultValue: (c) => Math.round(c.player.military.personnelActive * 0.1) },
      { kind: 'select', key: 'branches', label: 'Branches involved', options: ['all branches', 'the army', 'the navy', 'the air force'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) })), optional: true },
      { kind: 'select', key: 'duration', label: 'Duration', options: DURATION, optional: true },
      { kind: 'number', key: 'extraSpending', label: 'Additional defence spending (% of GDP)', unit: 'percent', optional: true, min: 0, max: 20 },
      { kind: 'text', key: 'objective', label: 'Objective', optional: true, placeholder: 'e.g. deter aggression on the eastern border' },
    ],
    support: 'partial',
    supportNote: 'Troop numbers, readiness and spending are simulated; branches and duration are recorded only.',
    check: (c) => {
      const n = num(c, 'personnel')
      if (!n || n <= 0) return ['Enter how many personnel to mobilize.']
      return n > c.player.population.total * 0.08 ? ['Your population cannot sustain a mobilization that large.'] : []
    },
    build: (c) => {
      const n = num(c, 'personnel') ?? 0
      const full = txt(c, 'scale') === 'full'
      const extra = num(c, 'extraSpending')
      const steps = [step({ action: 'mobilize', quantity: n, unit: 'troops' }), step({ action: 'set_readiness', percent: full ? 90 : 60 })]
      if (extra && extra > 0) steps.push(step({ action: 'set_military_spending', percent: Math.round((c.player.economy.militarySpendingPctOfGdp + extra) * 10) / 10 }))
      return {
        text: phrase([`Mobilize ${n.toLocaleString()} troops and set readiness to ${full ? 90 : 60}%`, extra && extra > 0 ? ` and increase military spending by ${extra}% of GDP` : '', ` (${full ? 'full' : 'partial'} mobilization`, txt(c, 'branches') && ` across ${txt(c, 'branches')}`, txt(c, 'duration') && `, for ${txt(c, 'duration')}`, txt(c, 'objective') && `, to ${txt(c, 'objective')}`, ').']),
        steps,
      }
    },
  },
  {
    id: 'martial-law',
    name: 'Introduce Martial Law',
    category: 'government',
    icon: 'gavel',
    description: 'Place the country under military authority and suspend normal civil liberties.',
    consequences: ['Unrest is sharply suppressed', 'The army deploys domestically (mobilization rises)', 'The governing party loses significant approval', 'Democracies condemn the move'],
    target: 'none',
    fields: [
      { kind: 'text', key: 'reason', label: 'Justification', optional: true, placeholder: 'e.g. widespread riots' },
      { kind: 'select', key: 'duration', label: 'Duration', options: DURATION, optional: true },
    ],
    support: 'partial',
    supportNote: 'Martial law lasts for the chosen duration and then ends on its own; its effects are applied when it begins.',
    consequential: true,
    build: (c) => ({
      text: phrase(['Introduce martial law', txt(c, 'reason') && ` because of ${txt(c, 'reason')}`, txt(c, 'duration') && ` for ${txt(c, 'duration')}`, '.']),
      steps: [step({ action: 'martial_law', note: txt(c, 'reason'), quantity: durationDays(txt(c, 'duration')) })],
    }),
  },
  {
    id: 'reshuffle-cabinet',
    name: 'Reshuffle the Cabinet',
    category: 'government',
    icon: 'users',
    description: 'Replace several ministers to refresh the government and its priorities.',
    consequences: ['A modest boost to stability', 'The governing party gains some approval', 'Can only be done once per day'],
    target: 'none',
    fields: [{ kind: 'select', key: 'focus', label: 'Focus of the reshuffle', options: ['the economy', 'security', 'foreign affairs', 'social policy'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) })), optional: true }],
    support: 'full',
    build: (c) => ({ text: phrase(['Reshuffle the cabinet', txt(c, 'focus') && ` with a new focus on ${txt(c, 'focus')}`, '.']), steps: [step({ action: 'reshuffle_cabinet', percent: 3 })] }),
  },
  {
    id: 'appoint-minister',
    name: 'Appoint a New Minister',
    category: 'government',
    icon: 'users',
    description: 'Fill a cabinet post with a new appointee.',
    consequences: ['A small boost to stability and approval'],
    target: 'none',
    fields: [
      { kind: 'select', key: 'portfolio', label: 'Ministry', options: ['Defence', 'Finance', 'Foreign Affairs', 'Interior', 'Health', 'Education', 'Energy', 'Trade'].map((v) => ({ value: v, label: v })) },
      { kind: 'text', key: 'name', label: 'Appointee', optional: true, placeholder: 'Name (optional)' },
    ],
    support: 'partial',
    supportNote: 'Individual ministers are not tracked; the appointment is simulated as a small cabinet change.',
    build: (c) => ({
      text: phrase([`Appoint a new Minister of ${txt(c, 'portfolio') ?? 'Defence'}`, txt(c, 'name') && `: ${txt(c, 'name')}`, '.']),
      steps: [step({ action: 'reshuffle_cabinet', percent: 1, note: txt(c, 'portfolio') })],
    }),
  },
  {
    id: 'reform-program',
    name: 'Launch a National Reform Program',
    category: 'government',
    icon: 'scroll',
    description: 'Fund a program of structural reforms to modernize the state and economy.',
    consequences: ['Costs treasury now', 'Economic growth picks up, fading over a few years', 'Short-term disruption: a little unrest'],
    target: 'none',
    fields: [
      { kind: 'select', key: 'area', label: 'Reform area', options: ['economic', 'administrative', 'judicial', 'social', 'tax'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) })) },
      budgetField(0.005),
    ],
    support: 'full',
    check: (c) => needsTreasury(c, usd(c, 'budget'), 'the program'),
    build: (c) => {
      const b = usd(c, 'budget') ?? 0
      const area = txt(c, 'area') ?? 'economic'
      const program = `${/^[aeiou]/i.test(area) ? 'an' : 'a'} ${area} reform program`
      return { text: `Launch ${program} with a budget of ${money(b)}.`, steps: [step({ action: 'reform_program', quantity: b, note: program })] }
    },
  },
  {
    id: 'new-laws',
    name: 'Introduce New National Laws',
    category: 'government',
    icon: 'scroll',
    description: 'Pass new legislation in a policy area.',
    consequences: ['Small implementation cost', 'A slight lift to growth', 'Brief disruption while the law takes effect'],
    target: 'none',
    fields: [
      { kind: 'text', key: 'subject', label: 'What the law does', placeholder: 'e.g. streamline business licensing' },
      { kind: 'select', key: 'area', label: 'Area', options: ['economy', 'security', 'civil rights', 'environment', 'labour'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) })), optional: true },
    ],
    support: 'partial',
    supportNote: 'Individual laws are not tracked; each one is simulated as a small reform program.',
    check: (c) => needsTreasury(c, c.player.economy.gdpUsd * 0.001, 'implementing the law'),
    build: (c) => ({
      text: phrase(['Introduce a new national law', txt(c, 'subject') && ` to ${txt(c, 'subject')}`, '.']),
      steps: [step({ action: 'reform_program', quantity: c.player.economy.gdpUsd * 0.001, note: 'a new national law' })],
    }),
  },
  {
    id: 'hold-election',
    name: 'Hold a National Election',
    category: 'government',
    icon: 'ballot',
    description: 'Call a snap election and let the voters decide who governs.',
    consequences: ['Parties are re-ranked by current support', 'The governing party may lose power'],
    target: 'none',
    fields: [],
    support: 'full',
    consequential: true,
    check: (c) => (c.player.government.type === 'democracy' ? [] : [`Elections can only be called in a democracy -- your government is ${c.player.government.type.replace(/_/g, ' ')}.`]),
    build: () => ({ text: 'Call a snap election.', steps: [step({ action: 'call_election' })] }),
  },
  {
    id: 'change-policy',
    name: 'Change Government Policy',
    category: 'government',
    icon: 'sliders',
    description: 'Adjust a core fiscal policy: the tax rate or the defence budget.',
    consequences: ['Higher taxes raise revenue but slow growth and fuel unrest', 'Lower taxes do the opposite', 'Defence spending changes the military budget'],
    target: 'none',
    fields: [
      { kind: 'select', key: 'policy', label: 'Policy', options: [{ value: 'tax', label: 'Tax rate' }, { value: 'defence', label: 'Defence spending (% of GDP)' }] },
      { kind: 'number', key: 'value', label: 'New value (%)', unit: 'percent', min: 0, max: 80, defaultValue: (c) => Math.round(c.player.economy.taxRatePct) },
    ],
    support: 'full',
    check: (c) => {
      const v = num(c, 'value')
      if (v === null) return ['Enter the new value.']
      if (txt(c, 'policy') === 'defence' ? v > 60 : v > 80) return [txt(c, 'policy') === 'defence' ? 'Defence spending must be between 0% and 60% of GDP.' : 'The tax rate must be between 0% and 80%.']
      return []
    },
    build: (c) => {
      const v = num(c, 'value') ?? 0
      return txt(c, 'policy') === 'defence'
        ? { text: `Set military spending to ${v}% of GDP.`, steps: [step({ action: 'set_military_spending', percent: v })] }
        : { text: `Set the tax rate to ${v}%.`, steps: [step({ action: 'set_tax_rate', percent: v })] }
    },
  },
  {
    id: 'development-plan',
    name: 'Establish a National Development Plan',
    category: 'government',
    icon: 'map',
    description: 'Commit public money to a multi-year plan for the country’s development.',
    consequences: ['Costs treasury now', 'A sizeable lift to growth that fades over a few years', 'Brief disruption'],
    target: 'none',
    fields: [{ kind: 'select', key: 'sector', label: 'Priority sector', options: SECTORS }, budgetField(0.01), { kind: 'select', key: 'years', label: 'Plan length', options: ['3-year', '5-year', '10-year'].map((v) => ({ value: v, label: v })), optional: true }],
    support: 'full',
    check: (c) => needsTreasury(c, usd(c, 'budget'), 'the plan'),
    build: (c) => {
      const b = usd(c, 'budget') ?? 0
      return {
        text: phrase([`Establish a ${txt(c, 'years') ?? '5-year'} national development plan`, txt(c, 'sector') && ` focused on ${txt(c, 'sector')}`, `, with ${money(b)} in funding.`]),
        steps: [step({ action: 'reform_program', quantity: b, note: 'a national development plan' })],
      }
    },
  },

  // ===== B. Military & defence =====
  {
    id: 'increase-defence-spending',
    name: 'Increase Defence Spending',
    category: 'military',
    icon: 'coins',
    description: 'Raise the defence budget as a share of GDP.',
    consequences: ['More procurement and better upkeep of equipment', 'A larger budget deficit'],
    target: 'none',
    fields: [{ kind: 'number', key: 'value', label: 'New defence budget (% of GDP)', unit: 'percent', min: 0, max: 60, defaultValue: (c) => Math.round((c.player.economy.militarySpendingPctOfGdp + 1) * 10) / 10 }],
    support: 'full',
    check: (c) => {
      const v = num(c, 'value')
      if (v === null) return ['Enter the new budget.']
      if (v <= c.player.economy.militarySpendingPctOfGdp) return [`That is not an increase -- you spend ${c.player.economy.militarySpendingPctOfGdp.toFixed(1)}% of GDP today.`]
      return v > 60 ? ['Defence spending cannot exceed 60% of GDP.'] : []
    },
    build: (c) => ({ text: `Increase military spending to ${num(c, 'value')}% of GDP.`, steps: [step({ action: 'set_military_spending', percent: num(c, 'value') })] }),
  },
  {
    id: 'military-mobilization',
    name: 'Begin Military Mobilization',
    category: 'military',
    icon: 'shield',
    description: 'Call reservists to active duty.',
    consequences: ['More active personnel', 'Fewer workers in the economy'],
    target: 'none',
    fields: [{ kind: 'number', key: 'personnel', label: 'Reservists to call up', unit: 'people', min: 1, defaultValue: (c) => Math.round(c.player.military.personnelActive * 0.05) }],
    support: 'full',
    check: (c) => ((num(c, 'personnel') ?? 0) <= 0 ? ['Enter how many to call up.'] : (num(c, 'personnel') ?? 0) > c.player.population.total * 0.08 ? ['Your population cannot sustain a mobilization that large.'] : []),
    build: (c) => ({ text: `Mobilize ${(num(c, 'personnel') ?? 0).toLocaleString()} troops.`, steps: [step({ action: 'mobilize', quantity: num(c, 'personnel'), unit: 'troops' })] }),
  },
  {
    id: 'expand-recruitment',
    name: 'Expand Military Recruitment',
    category: 'military',
    icon: 'users',
    description: 'Recruit and train new soldiers (paid from the treasury).',
    consequences: ['More active personnel', 'Training costs come out of the treasury'],
    target: 'none',
    fields: [{ kind: 'number', key: 'count', label: 'New recruits', unit: 'people', min: 1, defaultValue: (c) => Math.max(100, Math.round(c.player.military.personnelActive * 0.03)) }],
    support: 'full',
    check: (c) => ((num(c, 'count') ?? 0) > 0 ? [] : ['Enter how many recruits.']),
    build: (c) => ({ text: `Train ${(num(c, 'count') ?? 0).toLocaleString()} new troops.`, steps: [step({ action: 'build_units', unit: 'troops', quantity: num(c, 'count') })] }),
  },
  {
    id: 'military-bases',
    name: 'Establish New Military Bases',
    category: 'military',
    icon: 'flag',
    description: 'Build new army, air or naval bases at home.',
    consequences: ['Paid from the treasury when ordered', 'Built over 18-24 months', 'On completion: higher readiness and morale, new jobs', 'Naval bases need a coastline'],
    target: 'none',
    fields: [
      { kind: 'select', key: 'type', label: 'Base type', options: [{ value: 'military_base', label: 'Army base ($1B, 18 months)' }, { value: 'air_base', label: 'Air base ($1.5B, 18 months)' }, { value: 'naval_base', label: 'Naval base ($2B, 24 months)' }] },
      { kind: 'number', key: 'count', label: 'Number of bases', unit: 'count', min: 1, max: 20, defaultValue: () => 1 },
      { kind: 'text', key: 'location', label: 'Location', optional: true, placeholder: 'e.g. on the northern coast' },
    ],
    support: 'partial',
    supportNote: 'Bases are built inside your own country; the location is recorded only (overseas bases are not simulated).',
    check: (c) => {
      const def = PROJECTS[(txt(c, 'type') ?? 'military_base') as ProjectType]
      const problem = projectProblem(c.player, def, num(c, 'count') ?? 1)
      return problem ? [problem] : []
    },
    build: (c) => {
      const type = (txt(c, 'type') ?? 'military_base') as ProjectType
      const n = num(c, 'count') ?? 1
      const def = PROJECTS[type]
      return {
        text: phrase([`Build ${n === 1 ? `a ${def.name}` : `${n} ${def.plural}`}`, txt(c, 'location') && ` (${txt(c, 'location')})`, '.']),
        steps: [step({ action: 'start_project', note: type, quantity: n })],
      }
    },
  },
  {
    id: 'modernization',
    name: 'Launch a Military Modernization Program',
    category: 'military',
    icon: 'radar',
    description: 'Invest in upgrading weapons systems and doctrine.',
    consequences: ['Raises military technology level', 'Costs treasury'],
    target: 'none',
    fields: [budgetField(0.003)],
    support: 'full',
    check: (c) => needsTreasury(c, usd(c, 'budget'), 'the program'),
    build: (c) => ({ text: `Fund a military modernization program with ${money(usd(c, 'budget') ?? 0)}.`, steps: [step({ action: 'research_tech', quantity: usd(c, 'budget'), note: 'military modernization' })] }),
  },
  {
    id: 'military-research',
    name: 'Begin Military Research',
    category: 'military',
    icon: 'flask',
    description: 'Fund research into new military technologies.',
    consequences: ['Raises military technology level over time', 'Costs treasury'],
    target: 'none',
    fields: [{ kind: 'select', key: 'field', label: 'Research field', options: ['missile defence', 'drones', 'cyber warfare', 'aerospace', 'naval systems', 'armour'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) })) }, budgetField(0.002)],
    support: 'partial',
    supportNote: 'Research raises a single technology level; individual fields are recorded only.',
    check: (c) => needsTreasury(c, usd(c, 'budget'), 'the research'),
    build: (c) => ({ text: `Research ${txt(c, 'field') ?? 'drones'} with a budget of ${money(usd(c, 'budget') ?? 0)}.`, steps: [step({ action: 'research_tech', quantity: usd(c, 'budget'), note: txt(c, 'field') })] }),
  },
  {
    id: 'arms-production',
    name: 'Expand Arms Production',
    category: 'military',
    icon: 'factory',
    description: 'Order new equipment from your arms industry.',
    consequences: ['More equipment in service', 'Costs treasury (priced per unit)'],
    target: 'none',
    fields: [
      { kind: 'select', key: 'unit', label: 'Equipment', options: EQUIPMENT },
      { kind: 'number', key: 'count', label: 'Quantity', unit: 'count', min: 1, defaultValue: () => 20 },
    ],
    support: 'full',
    check: (c) => ((num(c, 'count') ?? 0) > 0 ? [] : ['Enter a quantity.']),
    build: (c) => ({ text: `Build ${(num(c, 'count') ?? 0).toLocaleString()} ${txt(c, 'unit') ?? 'tanks'}.`, steps: [step({ action: 'build_units', unit: (txt(c, 'unit') ?? 'tanks') as UnitType, quantity: num(c, 'count') })] }),
  },
  {
    id: 'defence-industry',
    name: 'Establish a National Defence Industry',
    category: 'military',
    icon: 'factory',
    description: 'Build up domestic capacity to design and produce weapons.',
    consequences: ['A large boost to military technology', 'A major cost to the treasury'],
    target: 'none',
    fields: [budgetField(0.005)],
    support: 'partial',
    supportNote: 'Industrial capacity is not tracked separately; this is simulated as a large technology investment.',
    check: (c) => needsTreasury(c, usd(c, 'budget'), 'the program'),
    build: (c) => ({ text: `Establish a national defence industry with ${money(usd(c, 'budget') ?? 0)} of investment.`, steps: [step({ action: 'research_tech', quantity: usd(c, 'budget'), note: 'a national defence industry' })] }),
  },
  {
    id: 'high-alert',
    name: 'Put the Military on High Alert',
    category: 'military',
    icon: 'radar',
    description: 'Raise the readiness level of your forces without calling up reservists.',
    consequences: ['Forces respond faster in a conflict', 'Signals resolve to other countries'],
    target: 'none',
    fields: [{ kind: 'select', key: 'level', label: 'Alert level', options: [{ value: '70', label: 'Elevated (70%)' }, { value: '85', label: 'High (85%)' }, { value: '100', label: 'Maximum (100%)' }] }],
    support: 'full',
    build: (c) => ({ text: `Set military readiness to ${txt(c, 'level') ?? '70'}%.`, steps: [step({ action: 'set_readiness', percent: num(c, 'level') ?? 70 })] }),
  },
  {
    id: 'military-exercise',
    name: 'Conduct a National Military Exercise',
    category: 'military',
    icon: 'target',
    description: 'Run large-scale drills to test and train your forces.',
    consequences: ['Morale and readiness rise', 'Small cost to the treasury', 'Hostile neighbors grow warier'],
    target: 'none',
    fields: [
      { kind: 'text', key: 'name', label: 'Exercise name', optional: true, placeholder: 'e.g. Iron Shield' },
      { kind: 'select', key: 'branches', label: 'Branches', options: ['all branches', 'the army', 'the navy', 'the air force'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) })), optional: true },
    ],
    support: 'full',
    build: (c) => ({
      text: phrase(['Conduct a national military exercise', txt(c, 'name') && ` codenamed ${txt(c, 'name')}`, txt(c, 'branches') && ` involving ${txt(c, 'branches')}`, '.']),
      steps: [step({ action: 'military_exercise', note: txt(c, 'name') })],
    }),
  },

  // ===== C. Diplomacy =====
  {
    id: 'diplomatic-relations',
    name: 'Establish Diplomatic Relations',
    category: 'diplomacy',
    icon: 'handshake',
    description: 'Formally recognize a country and open (or restore) diplomatic ties.',
    consequences: ['Relations improve', 'For disputed territories: one more recognition'],
    target: 'single',
    fields: [],
    support: 'full',
    build: (c) => ({ text: `Establish diplomatic relations with ${c.targets[0]?.name}.`, steps: [step({ action: 'recognize', target: c.targets[0]?.id })] }),
  },
  {
    id: 'recall-ambassador',
    name: 'Recall an Ambassador',
    category: 'diplomacy',
    icon: 'envelope',
    description: 'Bring your ambassador home in protest.',
    consequences: ['Relations worsen moderately'],
    target: 'single',
    fields: [{ kind: 'text', key: 'reason', label: 'Reason', optional: true }],
    support: 'full',
    build: (c) => ({ text: phrase([`Recall our ambassador from ${c.targets[0]?.name}`, txt(c, 'reason') && ` in protest over ${txt(c, 'reason')}`, '.']), steps: [step({ action: 'downgrade_relations', target: c.targets[0]?.id, percent: 15 })] }),
  },
  {
    id: 'expel-diplomats',
    name: 'Expel Foreign Diplomats',
    category: 'diplomacy',
    icon: 'envelope',
    description: "Order a country's diplomats to leave.",
    consequences: ['Relations worsen sharply', 'May tip relations into hostility'],
    target: 'single',
    fields: [{ kind: 'text', key: 'reason', label: 'Reason', optional: true }],
    support: 'full',
    consequential: true,
    build: (c) => ({ text: phrase([`Expel ${c.targets[0]?.name}'s diplomats`, txt(c, 'reason') && ` over ${txt(c, 'reason')}`, '.']), steps: [step({ action: 'downgrade_relations', target: c.targets[0]?.id, percent: 30 })] }),
  },
  {
    id: 'bilateral-agreement',
    name: 'Sign a Bilateral Agreement',
    category: 'diplomacy',
    icon: 'handshake',
    description: 'Propose a formal agreement with one country.',
    consequences: ['If accepted: a treaty and better relations', 'They may decline -- acceptance depends on relations'],
    target: 'single',
    fields: [{ kind: 'select', key: 'kind', label: 'Agreement type', options: [{ value: 'non_aggression', label: 'Non-aggression pact' }, { value: 'trade_agreement', label: 'Trade agreement' }] }],
    support: 'full',
    check: notAtWarWithTargets,
    build: (c) => {
      const k = txt(c, 'kind') === 'trade_agreement' ? 'trade_agreement' : 'non_aggression'
      return { text: `Sign a ${k === 'trade_agreement' ? 'trade agreement' : 'non-aggression pact'} with ${c.targets[0]?.name}.`, steps: [step({ action: 'sign_treaty', target: c.targets[0]?.id, treatyType: k })] }
    },
  },
  {
    id: 'strategic-partnership',
    name: 'Establish a Strategic Partnership',
    category: 'diplomacy',
    icon: 'star',
    description: 'Deepen ties with a key partner through diplomacy, an agreement and (optionally) investment.',
    consequences: ['Relations improve', 'A non-aggression pact is proposed (may be declined)', 'Optional investment boosts their economy'],
    target: 'single',
    fields: [
      { kind: 'number', key: 'investment', label: 'Investment program ($ billions)', unit: 'usd_b', optional: true, min: 0 },
      { kind: 'text', key: 'objective', label: 'Objective', optional: true, placeholder: 'e.g. strengthen economic and military cooperation' },
    ],
    support: 'full',
    check: (c) => [...notAtWarWithTargets(c), ...((usd(c, 'investment') ?? 0) > 0 ? needsTreasury(c, usd(c, 'investment'), 'the investment') : [])],
    build: (c) => {
      const t = c.targets[0]
      const inv = usd(c, 'investment') ?? 0
      const steps = [step({ action: 'improve_relations', target: t?.id }), step({ action: 'sign_treaty', target: t?.id, treatyType: 'non_aggression' })]
      if (inv > 0) steps.push(step({ action: 'invest_abroad', target: t?.id, quantity: inv }))
      return { text: phrase([`Establish a strategic partnership with ${t?.name}`, inv > 0 && `, including a ${money(inv)} investment program`, txt(c, 'objective') && ` aimed at ${txt(c, 'objective')?.replace(/^to\s+/i, '')}`, '.']), steps }
    },
  },
  {
    id: 'military-alliance',
    name: 'Propose a Military Alliance',
    category: 'diplomacy',
    icon: 'link',
    description: 'Propose a mutual-defence alliance. Each country decides for itself.',
    consequences: ['If accepted: allies join each other’s defensive wars', 'Acceptance depends on relations and your strength', 'Rivals of your new allies will notice'],
    target: 'multi',
    fields: [
      { kind: 'text', key: 'name', label: 'Alliance name', optional: true, placeholder: 'e.g. Northern Defence Pact' },
      { kind: 'select', key: 'commitment', label: 'Defence commitment', options: [{ value: 'mutual defence', label: 'Mutual defence' }, { value: 'consultation', label: 'Consultation before action' }], optional: true },
    ],
    support: 'partial',
    supportNote: 'Every alliance is a mutual-defence pact in the simulation; the name and commitment are recorded only.',
    targetFilter: (e, s, p) => !allied(s, p, e.id),
    check: notAtWarWithTargets,
    build: (c) => ({
      text: phrase([`Form an alliance with ${names(c.targets)}`, (txt(c, 'name') || txt(c, 'commitment')) && ` (${[txt(c, 'name') && `the ${txt(c, 'name')}`, txt(c, 'commitment') && `based on ${txt(c, 'commitment')}`].filter(Boolean).join(', ')})`, '.']),
      steps: c.targets.map((t) => step({ action: 'form_alliance', target: t.id })),
    }),
  },
  {
    id: 'trade-agreement',
    name: 'Sign a Trade Agreement',
    category: 'diplomacy',
    icon: 'handshake',
    description: 'Propose a trade agreement. They may accept or decline.',
    consequences: ['If accepted: both economies grow slightly faster', 'Relations improve'],
    target: 'single',
    fields: [
      { kind: 'text', key: 'goods', label: 'Goods traded', optional: true, placeholder: 'e.g. machinery and agricultural products' },
      { kind: 'number', key: 'volume', label: 'Expected trade volume ($ billions / yr)', unit: 'usd_b', optional: true },
      { kind: 'select', key: 'tariffs', label: 'Tariffs', options: ['tariff-free trade', 'reduced tariffs', 'quotas'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) })), optional: true },
      { kind: 'select', key: 'duration', label: 'Duration', options: ['5 years', '10 years', 'indefinite'].map((v) => ({ value: v, label: v })), optional: true },
    ],
    support: 'partial',
    supportNote: 'Goods, volumes and tariffs are not modelled individually: an agreement gives both economies a small growth bonus while it lasts.',
    check: notAtWarWithTargets,
    build: (c) => ({
      text: phrase([`Sign a trade agreement with ${c.targets[0]?.name}`, txt(c, 'goods') && ` covering ${txt(c, 'goods')}`, num(c, 'volume') && ` worth about ${money(usd(c, 'volume') ?? 0)} a year`, txt(c, 'tariffs') && `, with ${txt(c, 'tariffs')}`, txt(c, 'duration') && `, for ${txt(c, 'duration')}`, '.']),
      steps: [step({ action: 'sign_treaty', target: c.targets[0]?.id, treatyType: 'trade_agreement' })],
    }),
  },
  {
    id: 'impose-sanctions',
    name: 'Impose Economic Sanctions',
    category: 'diplomacy',
    icon: 'ban',
    description: 'Restrict trade and finance with one or more countries.',
    consequences: ["Drags on the target's growth, scaled by your share of the world economy", 'A small cost to your own economy', 'Relations turn hostile'],
    target: 'multi',
    fields: [
      { kind: 'select', key: 'type', label: 'Sanction type', options: ['trade', 'financial', 'arms embargo', 'comprehensive'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) })), optional: true },
      { kind: 'text', key: 'industries', label: 'Industries affected', optional: true, placeholder: 'e.g. energy and banking' },
      { kind: 'select', key: 'severity', label: 'Severity', options: ['targeted', 'broad', 'maximum'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) })), optional: true },
      { kind: 'select', key: 'duration', label: 'Duration', options: DURATION, optional: true },
    ],
    support: 'partial',
    supportNote: 'All sanctions have the same simulated effect (scaled by your economy); type, industries and severity are recorded only.',
    targetFilter: (e, s, p) => !sanctioning(s, p.id, e.id),
    consequential: true,
    build: (c) => ({
      text: phrase([`Impose sanctions on ${names(c.targets)}`, (txt(c, 'type') || txt(c, 'severity') || txt(c, 'industries') || txt(c, 'duration')) && ` (${[txt(c, 'severity'), txt(c, 'type') && `${txt(c, 'type')} sanctions`, txt(c, 'industries') && `targeting ${txt(c, 'industries')}`, txt(c, 'duration') && `for ${txt(c, 'duration')}`].filter(Boolean).join(', ')})`, '.']),
      steps: c.targets.map((t) => step({ action: 'sanction', target: t.id })),
    }),
  },
  {
    id: 'lift-sanctions',
    name: 'Lift Economic Sanctions',
    category: 'diplomacy',
    icon: 'ban',
    description: 'End sanctions you have imposed.',
    consequences: ['Their economy recovers', 'Relations return to neutral'],
    target: 'multi',
    targetFilter: (e, s, p) => sanctioning(s, p.id, e.id),
    targetEmptyHint: 'You are not sanctioning any country.',
    fields: [],
    support: 'full',
    build: (c) => ({ text: `Lift sanctions on ${names(c.targets)}.`, steps: c.targets.map((t) => step({ action: 'lift_sanction', target: t.id })) }),
  },
  {
    id: 'ultimatum',
    name: 'Issue a Diplomatic Ultimatum',
    category: 'diplomacy',
    icon: 'hourglass',
    description: 'Demand that a country meets your terms by a deadline.',
    consequences: ['Not simulated yet'],
    target: 'single',
    fields: [{ kind: 'text', key: 'demand', label: 'Demand', optional: true }],
    support: 'none',
    supportNote: 'Ultimatums (demands with a deadline the other side responds to) are not simulated yet. Sanctions, recalling ambassadors or declaring war are the closest available actions.',
    build: (c) => ({ text: phrase([`Issue an ultimatum to ${c.targets[0]?.name}`, txt(c, 'demand') && `: ${txt(c, 'demand')}`, '.']), steps: [] }),
  },

  // ===== D. International & military actions =====
  {
    id: 'declare-war',
    name: 'Declare War',
    category: 'international',
    icon: 'swords',
    description: 'Formally go to war with another country.',
    consequences: ['A war begins; fronts and war score move each turn', "The target's allies may join against you", 'Large effects on stability, economy and relations'],
    target: 'single',
    targetFilter: (e, s, p) => !atWar(s, p.id, e.id),
    fields: [{ kind: 'select', key: 'goal', label: 'War goal', options: ['self-defence', 'territorial conquest', 'regime change', 'liberation'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) })), optional: true }],
    support: 'partial',
    supportNote: 'The war goal is recorded only; every war is fought the same way.',
    consequential: true,
    check: (c) => (c.player.military.personnelActive < 1000 ? ['Your military is too small to credibly declare war.'] : []),
    build: (c) => ({ text: phrase([`Declare war on ${c.targets[0]?.name}`, txt(c, 'goal') && ` (war goal: ${txt(c, 'goal')})`, '.']), steps: [step({ action: 'declare_war', target: c.targets[0]?.id })] }),
  },
  {
    id: 'peace-treaty',
    name: 'Propose a Peace Treaty',
    category: 'international',
    icon: 'dove',
    description: 'Offer to end a war. The other side decides based on how the war is going.',
    consequences: ['If accepted: the war ends', 'They are more likely to agree when they are losing'],
    target: 'single',
    targetFilter: (e, s, p) => atWar(s, p.id, e.id),
    targetEmptyHint: 'You are not at war with any country.',
    fields: [{ kind: 'text', key: 'terms', label: 'Proposed terms', optional: true }],
    support: 'partial',
    supportNote: 'Peace ends the war on the current lines; specific terms are recorded only.',
    build: (c) => ({ text: phrase([`Propose peace with ${c.targets[0]?.name}`, txt(c, 'terms') && ` on these terms: ${txt(c, 'terms')}`, '.']), steps: [step({ action: 'propose_peace', target: c.targets[0]?.id })] }),
  },
  {
    id: 'ceasefire',
    name: 'Request a Ceasefire',
    category: 'international',
    icon: 'dove',
    description: 'Ask the other side to stop fighting.',
    consequences: ['If accepted: hostilities end', 'They are more likely to agree when they are losing'],
    target: 'single',
    targetFilter: (e, s, p) => atWar(s, p.id, e.id),
    targetEmptyHint: 'You are not at war with any country.',
    fields: [],
    support: 'partial',
    supportNote: 'The simulation does not distinguish a ceasefire from peace: if accepted, the war ends.',
    build: (c) => ({ text: `Request a ceasefire with ${c.targets[0]?.name}.`, steps: [step({ action: 'propose_peace', target: c.targets[0]?.id })] }),
  },
  {
    id: 'military-aid',
    name: 'Send Military Aid',
    category: 'international',
    icon: 'crate',
    description: 'Transfer equipment from your own forces to another country.',
    consequences: ['Equipment leaves your inventory and joins theirs', 'They think much better of you'],
    target: 'single',
    fields: [
      { kind: 'select', key: 'unit', label: 'Equipment category', options: EQUIPMENT },
      { kind: 'number', key: 'count', label: 'Quantity', unit: 'count', min: 1, defaultValue: () => 10 },
      { kind: 'select', key: 'delivery', label: 'Delivery timeframe', options: ['immediately', 'within 30 days', 'within 90 days'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) })), optional: true },
    ],
    support: 'partial',
    supportNote: 'Delivery is immediate in the simulation; the timeframe is recorded only.',
    check: (c) => {
      const unit = (txt(c, 'unit') ?? 'tanks') as Exclude<UnitType, 'troops'>
      const n = num(c, 'count') ?? 0
      if (n <= 0) return ['Enter a quantity.']
      const have = c.player.military.equipment[unit]
      return [...notAtWarWithTargets(c), ...(have < n ? [`You only have ${have.toLocaleString()} ${unit}.`] : [])]
    },
    build: (c) => {
      const unit = (txt(c, 'unit') ?? 'tanks') as UnitType
      return { text: phrase([`Send ${(num(c, 'count') ?? 0).toLocaleString()} ${unit} to ${c.targets[0]?.name} as military aid`, txt(c, 'delivery') && ` (delivered ${txt(c, 'delivery')})`, '.']), steps: [step({ action: 'transfer_equipment', target: c.targets[0]?.id, unit, quantity: num(c, 'count') })] }
    },
  },
  {
    id: 'humanitarian-aid',
    name: 'Send Humanitarian Aid',
    category: 'international',
    icon: 'heart',
    description: 'Send funds for relief and reconstruction.',
    consequences: ['The money moves from your treasury to theirs'],
    target: 'single',
    fields: [{ kind: 'number', key: 'amount', label: 'Amount ($ billions)', unit: 'usd_b', min: 0, defaultValue: (c) => gdpShare(c, 0.0005) }],
    support: 'full',
    check: (c) => needsTreasury(c, usd(c, 'amount'), 'the aid'),
    build: (c) => ({ text: `Send ${money(usd(c, 'amount') ?? 0)} in humanitarian aid to ${c.targets[0]?.name}.`, steps: [step({ action: 'send_aid', target: c.targets[0]?.id, quantity: usd(c, 'amount') })] }),
  },
  {
    id: 'peacekeeping',
    name: 'Deploy Peacekeeping Forces',
    category: 'international',
    icon: 'shield',
    description: 'Send troops to keep the peace in a country at war or in turmoil. They appear on the map and never attack.',
    consequences: ['Less unrest and more stability there', 'Better relations with the country', 'A first cost, then upkeep every month'],
    target: 'single',
    fields: [{ kind: 'number', key: 'personnel', label: 'Peacekeepers', unit: 'people', min: 1, defaultValue: () => 500 }],
    support: 'full',
    build: (c) => ({ text: `Send ${num(c, 'personnel') ?? 500} peacekeepers to ${c.targets[0]?.name}.`, steps: [step({ action: 'civic_order', target: c.targets[0]?.id, quantity: num(c, 'personnel'), note: 'peacekeepers' })] }),
  },
  {
    id: 'military-coalition',
    name: 'Establish a Military Coalition',
    category: 'international',
    icon: 'link',
    description: 'Bring several countries together in a defensive coalition. Each decides for itself.',
    consequences: ['An alliance with every country that accepts', 'Refusals are reported individually'],
    target: 'multi',
    targetFilter: (e, s, p) => !allied(s, p, e.id),
    fields: [{ kind: 'text', key: 'name', label: 'Coalition name', optional: true }, { kind: 'text', key: 'purpose', label: 'Purpose', optional: true }],
    support: 'partial',
    supportNote: 'A coalition is a set of mutual-defence alliances; its name and purpose are recorded only.',
    check: (c) => [...notAtWarWithTargets(c), ...(c.targets.length < 2 ? ['A coalition needs at least two partners.'] : [])],
    build: (c) => ({
      text: phrase([`Form a military coalition with ${names(c.targets)}`, (txt(c, 'name') || txt(c, 'purpose')) && ` (${[txt(c, 'name') && `the ${txt(c, 'name')}`, txt(c, 'purpose') && `to ${txt(c, 'purpose')}`].filter(Boolean).join(', ')})`, '.']),
      steps: c.targets.map((t) => step({ action: 'form_alliance', target: t.id })),
    }),
  },
  {
    id: 'request-assistance',
    name: 'Request Military Assistance',
    category: 'international',
    icon: 'crate',
    description: 'Ask another country to send you equipment. They decide.',
    consequences: ['If they agree: equipment moves from their inventory to yours (at most a tenth of their stock)', 'Much likelier from allies'],
    target: 'single',
    fields: [
      { kind: 'select', key: 'unit', label: 'Equipment requested', options: EQUIPMENT },
      { kind: 'number', key: 'count', label: 'Quantity', unit: 'count', optional: true, help: 'Leave empty to let them decide.' },
    ],
    support: 'full',
    check: notAtWarWithTargets,
    build: (c) => ({
      text: phrase([`Request military assistance from ${c.targets[0]?.name}`, `: ${num(c, 'count') ? `${num(c, 'count')!.toLocaleString()} ` : ''}${txt(c, 'unit') ?? 'artillery'}`, '.']),
      steps: [step({ action: 'request_assistance', target: c.targets[0]?.id, unit: (txt(c, 'unit') ?? 'artillery') as UnitType, quantity: num(c, 'count') })],
    }),
  },
  {
    id: 'joint-command',
    name: 'Establish a Joint Military Command',
    category: 'international',
    icon: 'link',
    description: 'Integrate command structures with a close partner.',
    consequences: ['If accepted: a defence pact', 'Acceptance depends on relations and your strength'],
    target: 'single',
    fields: [],
    support: 'partial',
    supportNote: 'Simulated as a defence pact; integrated command structures are not modelled.',
    check: notAtWarWithTargets,
    build: (c) => ({ text: `Sign a defense pact with ${c.targets[0]?.name} establishing a joint military command.`, steps: [step({ action: 'sign_treaty', target: c.targets[0]?.id, treatyType: 'defense_pact' })] }),
  },
  {
    id: 'military-cooperation',
    name: 'Begin a Military Cooperation Program',
    category: 'international',
    icon: 'handshake',
    description: 'Joint training and technology sharing with a partner.',
    consequences: ['Relations improve', 'Your military technology advances (funded by you)'],
    target: 'single',
    fields: [budgetField(0.0005, 'Your contribution')],
    support: 'partial',
    supportNote: 'Simulated as improved relations plus your own technology investment; the partner’s military is unchanged.',
    check: (c) => [...notAtWarWithTargets(c), ...needsTreasury(c, usd(c, 'budget'), 'the program')],
    build: (c) => ({
      text: `Begin a military cooperation program with ${c.targets[0]?.name}, contributing ${money(usd(c, 'budget') ?? 0)} to joint research.`,
      steps: [step({ action: 'improve_relations', target: c.targets[0]?.id }), step({ action: 'research_tech', quantity: usd(c, 'budget'), note: `joint programs with ${c.targets[0]?.name}` })],
    }),
  },

  // ===== E. Economy, trade & development =====
  {
    id: 'invest-abroad',
    name: 'Invest in Another Country',
    category: 'economy',
    icon: 'building',
    description: 'Put public money into another economy.',
    consequences: ['Money leaves your treasury', 'Their growth picks up for a few years', 'Relations improve'],
    target: 'single',
    fields: [
      { kind: 'number', key: 'amount', label: 'Investment ($ billions)', unit: 'usd_b', min: 0, defaultValue: (c) => gdpShare(c, 0.001) },
      { kind: 'select', key: 'sector', label: 'Industry', options: SECTORS, optional: true },
      { kind: 'text', key: 'project', label: 'Project description', optional: true },
      { kind: 'select', key: 'completion', label: 'Expected completion', options: ['1 year', '3 years', '5 years'].map((v) => ({ value: v, label: v })), optional: true },
    ],
    support: 'partial',
    supportNote: 'The investment lifts their overall growth; individual sectors, projects and returns are not modelled.',
    check: (c) => [...notAtWarWithTargets(c), ...needsTreasury(c, usd(c, 'amount'), 'the investment')],
    build: (c) => ({
      text: phrase([`Invest ${money(usd(c, 'amount') ?? 0)} in ${c.targets[0]?.name}`, txt(c, 'sector') && `'s ${txt(c, 'sector')} sector`, txt(c, 'project') && ` (${txt(c, 'project')})`, txt(c, 'completion') && `, to be completed within ${txt(c, 'completion')}`, '.']),
      steps: [step({ action: 'invest_abroad', target: c.targets[0]?.id, quantity: usd(c, 'amount') })],
    }),
  },
  {
    id: 'infrastructure-project',
    name: 'Establish a Foreign Infrastructure Project',
    category: 'economy',
    icon: 'building',
    description: 'Fund ports, railways, power plants or roads abroad.',
    consequences: ['Money leaves your treasury', 'Their growth picks up', 'Relations improve'],
    target: 'single',
    fields: [
      { kind: 'select', key: 'type', label: 'Project', options: ['a port', 'a railway', 'a power plant', 'a highway', 'a telecom network'].map((v) => ({ value: v, label: v[2].toUpperCase() + v.slice(3) })) },
      { kind: 'number', key: 'amount', label: 'Funding ($ billions)', unit: 'usd_b', min: 0, defaultValue: (c) => gdpShare(c, 0.001) },
    ],
    support: 'partial',
    supportNote: 'Simulated as an investment in their economy; the specific project is recorded only.',
    check: (c) => [...notAtWarWithTargets(c), ...needsTreasury(c, usd(c, 'amount'), 'the project')],
    build: (c) => ({ text: `Invest ${money(usd(c, 'amount') ?? 0)} in ${c.targets[0]?.name} to build ${txt(c, 'type') ?? 'a railway'}.`, steps: [step({ action: 'invest_abroad', target: c.targets[0]?.id, quantity: usd(c, 'amount') })] }),
  },
  {
    id: 'purchase-resources',
    name: 'Purchase Natural Resources',
    category: 'economy',
    icon: 'globe',
    description: 'Buy oil, gas, minerals or food from another country.',
    consequences: ['Not simulated yet'],
    target: 'single',
    fields: [],
    support: 'none',
    supportNote: 'Resource stockpiles and commodity trade are not simulated yet. A trade agreement is the closest available action.',
    build: (c) => ({ text: `Purchase natural resources from ${c.targets[0]?.name}.`, steps: [] }),
  },
  {
    id: 'major-trade-deal',
    name: 'Negotiate a Major Trade Deal',
    category: 'economy',
    icon: 'handshake',
    description: 'Combine diplomacy with a trade agreement proposal.',
    consequences: ['Relations improve', 'A trade agreement is proposed (may be declined)', 'If accepted: both economies grow slightly faster'],
    target: 'single',
    fields: [{ kind: 'number', key: 'value', label: 'Deal value ($ billions)', unit: 'usd_b', optional: true }],
    support: 'partial',
    supportNote: 'The deal value is recorded only; the agreement itself has a fixed growth effect.',
    check: notAtWarWithTargets,
    build: (c) => ({
      text: phrase([`Negotiate a major trade deal with ${c.targets[0]?.name}`, num(c, 'value') && ` worth ${money(usd(c, 'value') ?? 0)}`, '.']),
      steps: [step({ action: 'improve_relations', target: c.targets[0]?.id }), step({ action: 'sign_treaty', target: c.targets[0]?.id, treatyType: 'trade_agreement' })],
    }),
  },
  {
    id: 'economic-partnership',
    name: 'Establish a Foreign Economic Partnership',
    category: 'economy',
    icon: 'handshake',
    description: 'A trade agreement backed by investment.',
    consequences: ['A trade agreement is proposed (may be declined)', 'Your investment lifts their growth'],
    target: 'single',
    fields: [{ kind: 'number', key: 'amount', label: 'Investment ($ billions)', unit: 'usd_b', min: 0, defaultValue: (c) => gdpShare(c, 0.001) }],
    support: 'full',
    check: (c) => [...notAtWarWithTargets(c), ...needsTreasury(c, usd(c, 'amount'), 'the investment')],
    build: (c) => ({
      text: `Establish an economic partnership with ${c.targets[0]?.name}, including a trade agreement and a ${money(usd(c, 'amount') ?? 0)} investment.`,
      steps: [step({ action: 'sign_treaty', target: c.targets[0]?.id, treatyType: 'trade_agreement' }), step({ action: 'invest_abroad', target: c.targets[0]?.id, quantity: usd(c, 'amount') })],
    }),
  },
  {
    id: 'foreign-loan',
    name: 'Provide a Foreign Loan',
    category: 'economy',
    icon: 'bank',
    description: 'Lend money to another government. They may decline.',
    consequences: ['Money leaves your treasury', 'Their treasury and their debt both grow', 'Relations improve'],
    target: 'single',
    fields: [
      { kind: 'number', key: 'amount', label: 'Loan ($ billions)', unit: 'usd_b', min: 0, defaultValue: (c) => gdpShare(c, 0.001) },
      { kind: 'select', key: 'term', label: 'Term', options: ['5 years', '10 years', '20 years'].map((v) => ({ value: v, label: v })), optional: true },
    ],
    support: 'partial',
    supportNote: 'Repayments are not simulated yet: you pay out now and gain goodwill, but the money does not come back.',
    check: (c) => [...notAtWarWithTargets(c), ...needsTreasury(c, usd(c, 'amount'), 'the loan')],
    build: (c) => ({ text: phrase([`Lend ${money(usd(c, 'amount') ?? 0)} to ${c.targets[0]?.name}`, txt(c, 'term') && ` over ${txt(c, 'term')}`, '.']), steps: [step({ action: 'provide_loan', target: c.targets[0]?.id, quantity: usd(c, 'amount') })] }),
  },
  {
    id: 'request-loan',
    name: 'Request an International Loan',
    category: 'economy',
    icon: 'bank',
    description: 'Borrow from international lenders.',
    consequences: ['Cash added to your treasury', 'National debt rises by the same amount', 'Lenders refuse heavily indebted or unstable countries'],
    target: 'none',
    fields: [{ kind: 'number', key: 'amount', label: 'Amount ($ billions)', unit: 'usd_b', min: 0, defaultValue: (c) => gdpShare(c, 0.01) }],
    support: 'full',
    check: (c) => {
      const a = usd(c, 'amount') ?? 0
      if (a <= 0) return ['Enter an amount.']
      return a > c.player.economy.gdpUsd * 0.15 ? ['Lenders will not consider a loan above 15% of your GDP.'] : []
    },
    build: (c) => ({ text: `Request an international loan of ${money(usd(c, 'amount') ?? 0)}.`, steps: [step({ action: 'request_loan', quantity: usd(c, 'amount') })] }),
  },
  {
    id: 'nationalize',
    name: 'Nationalize Strategic Industries',
    category: 'economy',
    icon: 'lock',
    description: 'Bring key industries under state ownership.',
    consequences: ['The state captures their revenue', 'Growth slows (less efficient)', 'Jobs protected for now', 'Democracies and investors disapprove'],
    target: 'none',
    fields: [{ kind: 'select', key: 'sector', label: 'Industries', options: SECTORS, optional: true }],
    support: 'partial',
    supportNote: 'Simulated economy-wide; the specific industries are recorded only.',
    consequential: true,
    build: (c) => ({ text: phrase(['Nationalize strategic industries', txt(c, 'sector') && `, starting with ${txt(c, 'sector')}`, '.']), steps: [step({ action: 'nationalize', note: txt(c, 'sector') })] }),
  },
  {
    id: 'privatize',
    name: 'Privatize State-Owned Industries',
    category: 'economy',
    icon: 'tag',
    description: 'Sell state companies to private investors.',
    consequences: ['A one-time windfall for the treasury', 'Growth improves', 'Layoffs: unemployment and unrest rise'],
    target: 'none',
    fields: [{ kind: 'select', key: 'sector', label: 'Industries', options: SECTORS, optional: true }],
    support: 'partial',
    supportNote: 'Simulated economy-wide; the specific industries are recorded only.',
    consequential: true,
    build: (c) => ({ text: phrase(['Privatize state-owned industries', txt(c, 'sector') && `, starting with ${txt(c, 'sector')}`, '.']), steps: [step({ action: 'privatize', note: txt(c, 'sector') })] }),
  },
  {
    id: 'industrial-expansion',
    name: 'Launch a National Industrial Expansion Program',
    category: 'economy',
    icon: 'factory',
    description: 'Public money to build new factories ($400M each, 18 months).',
    consequences: ['Paid from the treasury when ordered', 'New factories come online after 18 months', 'Each adds about $160M a year of output and 1,500 jobs'],
    target: 'none',
    fields: [{ kind: 'select', key: 'sector', label: 'Priority sector', options: SECTORS, optional: true }, budgetField(0.005)],
    support: 'partial',
    supportNote: 'Builds factories; the priority sector is recorded only (output is not tracked per sector).',
    check: (c) => {
      const n = Math.floor((usd(c, 'budget') ?? 0) / PROJECTS.factory.costUsd)
      if (n < 1) return [`A factory costs ${money(PROJECTS.factory.costUsd)}; the budget must cover at least one.`]
      const problem = projectProblem(c.player, PROJECTS.factory, n)
      return problem ? [problem] : []
    },
    build: (c) => {
      const n = Math.floor((usd(c, 'budget') ?? 0) / PROJECTS.factory.costUsd)
      return {
        text: phrase([`Construct ${n.toLocaleString()} new factories`, txt(c, 'sector') && ` (priority: ${txt(c, 'sector')})`, '.']),
        steps: [step({ action: 'start_project', note: 'factory', quantity: n })],
      }
    },
  },
]

export const ACTIONS_BY_ID: Record<string, ActionDef> = Object.fromEntries(ACTIONS.map((a) => [a.id, a]))

/** Initial form values: each field's default, or the first option of a
 *  required select. */
export function initialValues(def: ActionDef, state: WorldState, player: WorldEntity): Record<string, FieldValue> {
  const out: Record<string, FieldValue> = {}
  const ctx: FormContext = { state, player, targets: [], values: out }
  for (const f of def.fields) {
    if (f.kind === 'number' && f.defaultValue) out[f.key] = String(f.defaultValue(ctx))
    else if (f.kind === 'select' && !f.optional) out[f.key] = f.options[0].value
    else out[f.key] = ''
  }
  return out
}

/** Everything that blocks execution right now. */
export function problemsFor(def: ActionDef, c: FormContext): string[] {
  if (def.support === 'none') return [def.supportNote ?? 'Not simulated yet.']
  const out: string[] = []
  if (def.target !== 'none') {
    if (c.targets.length === 0) out.push(def.target === 'multi' ? 'Select at least one target country.' : 'Select a target country.')
    for (const t of c.targets) if (!c.state.entities[t.id]) out.push(`${t.name} no longer exists.`)
  }
  for (const f of def.fields) {
    if (f.kind === 'number') {
      const v = c.values[f.key]?.trim()
      if (!v) {
        if (!f.optional) out.push(`${f.label} is required.`)
        continue
      }
      const n = Number(v.replace(/,/g, ''))
      if (!Number.isFinite(n)) out.push(`${f.label} must be a number.`)
      else if (f.min !== undefined && n < f.min) out.push(`${f.label} must be at least ${f.min}.`)
      else if (f.max !== undefined && n > f.max) out.push(`${f.label} must be at most ${f.max}.`)
    }
  }
  if (out.length === 0 && def.check) out.push(...def.check(c))
  return out
}
