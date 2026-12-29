import type { ExecutedAction, StatChange, WorldEntity, WorldState } from '@/domain/schemas'
import { formatGameDate } from '../gameDate'
import { POLICIES } from './policies'
import { PROJECTS, projectLabel } from './projects'
import { withArticles } from './news'

/** The news-style write-up of a player order, in the manner of a wire
 *  report: headline, dateline, then paragraphs. Every sentence is built from
 *  what the simulation recorded for the order -- its outcome, the measured
 *  before/after values, the facts that came into force, the other
 *  governments' reactions and the state of any war -- so the prose can be
 *  vivid without ever reporting something that did not happen. */
export interface Dispatch {
  headline: string
  dateline: string
  paragraphs: string[]
}

const name = (s: WorldState, id: string | null | undefined) => (id ? (s.entities[id]?.name ?? s.regions[id]?.name ?? id) : '')

/** Small, stable variety: the same order always reads the same way. */
function pick<T>(seed: string, options: T[]): T {
  let h = 0
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) | 0
  return options[Math.abs(h) % options.length]
}

/** "Prime Minister Gadi Eisenkot", "Chancellor Friedrich Merz", "President Donald Trump". */
export function leaderOf(e: WorldEntity | undefined): string {
  if (!e) return 'the government'
  const g = e.government
  const useHog = !!g.headOfGovernment && (g.headOfGovernmentRole === 'power' || (g.headOfStateRole !== 'power' && g.headOfStateRole !== 'shared'))
  const title = (useHog ? g.headOfGovernmentTitle : g.headOfStateTitle) ?? ''
  const person = useHog ? g.headOfGovernment : g.headOfState
  if (!person || /council|junta|vacant/i.test(person)) return `the government of ${e.name}`
  const short = title
    .replace(/\s+of\s+(?:the\s+)?.+$/i, '')
    .replace(/^Federal\s+/i, '')
    .trim()
  return short ? `${short} ${person}` : person
}

const usd = (n: number) => {
  const a = Math.abs(n)
  return a >= 1e12 ? `$${(a / 1e12).toFixed(2)} trillion` : a >= 1e9 ? `$${(a / 1e9).toFixed(1)} billion` : a >= 1e6 ? `$${(a / 1e6).toFixed(0)} million` : `$${Math.round(a).toLocaleString()}`
}
const num = (n: number) => Math.round(n).toLocaleString()
const pct = (n: number) => `${n.toFixed(1)}%`
/** "Israel" -> "Israel's", "United States" -> "United States'". */
export const possessive = (n: string) => (n.endsWith('s') ? `${n}'` : `${n}'s`)
const lcFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1)
const ucFirst = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)

function change(a: ExecutedAction, entityId: string, stat: string): StatChange | undefined {
  return a.changes.find((c) => c.entityId === entityId && c.stat === stat)
}

/** The war between two countries, if any, and where it stands. */
function warStanding(s: WorldState, me: string, them: string | null): string | null {
  if (!them) return null
  const w = Object.values(s.wars).find((x) => (x.attackerIds.includes(me) && x.defenderIds.includes(them)) || (x.attackerIds.includes(them) && x.defenderIds.includes(me)))
  if (!w) return null
  const mine = w.attackerIds.includes(me) ? w.attackerIds : w.defenderIds
  if (!w.active) return `The war between ${name(s, me)} and ${name(s, them)} is over.`
  const theirs = Object.values(s.regions).filter((r) => r.countryId === them)
  const held = theirs.filter((r) => mine.includes(r.controllerId)).length
  const lost = Object.values(s.regions).filter((r) => r.countryId === me && !mine.includes(r.controllerId)).length
  const fighting = Object.entries(w.front?.progress ?? {}).filter(([, p]) => mine.includes(p.by)).length
  const score = w.attackerIds.includes(me) ? w.warScore : -w.warScore
  const trend = score > 20 ? 'has the upper hand' : score < -20 ? 'is on the back foot' : 'is locked in a contest that could still go either way'
  const losses = w.front?.losses[me]?.personnel ?? 0
  return `${name(s, me)} holds ${held} of ${name(s, them)}'s ${theirs.length} regions${lost ? ` and has lost ${lost} of its own` : ''}${fighting ? `, with assaults under way on ${fighting} more` : ''}, and ${trend}${losses ? `; about ${Math.round(losses).toLocaleString()} of its troops have been killed or wounded so far` : ''}.`
}

/** Opening sentence for one step: who did what, in the newsroom's voice. */
function lead(s: WorldState, a: ExecutedAction): string {
  const me = s.entities[a.actorId]
  const C = me?.name ?? a.actorId
  const L = leaderOf(me)
  const T = name(s, a.targetId)
  const q = a.params.quantity ?? 0
  const verb = pick(a.id, ['announced', 'ordered', 'unveiled', 'confirmed'])
  switch (a.action) {
    case 'declare_war':
      return `${C} is at war with ${T}. ${ucFirst(L)} ${pick(a.id, ['signed the declaration', 'announced the decision in a televised address', 'informed the legislature of the declaration'])}, and the armed forces have been ordered onto a war footing.`
    case 'launch_offensive': {
      const p = a.params.percent ?? 50
      if (/presses on/.test(a.message)) return `${C}'s forces pressed on with their offensive against ${T}, with ${p}% of the armed forces committed. ${ucFirst(L)} ${pick(a.id, ['ordered commanders to keep up the pressure', 'said the advance would continue', 'called for the push to go deeper'])}.`
      return `${C} has opened a new offensive against ${T}, committing ${p}% of its armed forces to the push. ${ucFirst(L)} ${pick(a.id, ['said the operation would continue until its objectives were met', 'described the offensive as decisive', 'told commanders to press the advance'])}.`
    }
    case 'annex':
      return `${C} has formally annexed ${T}, ${pick(a.id, ['raising its flag over the territory', 'bringing the territory under its administration', 'declaring the territory part of the state'])}.`
    case 'join_organization':
    case 'leave_organization':
    case 'found_organization':
    case 'organize_conference':
    case 'crisis_response':
    case 'intel_operation':
    case 'found_intel_agency':
    case 'set_intel_budget':
      return a.message
    case 'propose_peace':
      return `The guns have fallen silent between ${C} and ${T} after both sides agreed to end the war.`
    case 'sanction':
      return `${C} has imposed economic sanctions on ${T}. ${ucFirst(L)} ${verb} the measures, which restrict trade and financial dealings with the country.`
    case 'lift_sanction':
      return `${C} has lifted its sanctions on ${T}, ${pick(a.id, ['reopening trade between the two countries', 'signalling a thaw in relations'])}.`
    case 'form_alliance':
      return `${C} and ${T} have agreed a military alliance, pledging to come to each other's defence if either is attacked.`
    case 'sign_treaty':
      return `${C} and ${T} have signed a ${(a.params.treatyType ?? 'treaty').replace(/_/g, ' ').replace('defense pact', 'defence pact')}, ${pick(a.id, ['formalising closer ties', 'following talks between their governments'])}.`
    case 'mobilize':
      return `${ucFirst(L)} has ordered the mobilization of ${num(q)} reservists, ${pick(a.id, ['the defence ministry said', 'according to the general staff', 'with call-up notices already going out'])}.`
    case 'set_military_spending':
      return `${C} is changing its defence budget: ${L} ${verb} that military spending will be set at ${a.params.percent}% of GDP.`
    case 'set_readiness':
      return `${C}'s armed forces have moved to a readiness level of ${a.params.percent}% on the orders of ${L}.`
    case 'build_units':
      return `${C} is expanding its armed forces with ${num(q)} new ${a.params.unit ?? 'units'}, ${pick(a.id, ['according to the defence ministry', 'the government said'])}.`
    case 'start_project': {
      const def = a.params.note ? PROJECTS[a.params.note as keyof typeof PROJECTS] : undefined
      return def ? `${C} has begun construction of ${projectLabel(def, q || 1)}, ${pick(a.id, ['the government said', 'in a program ordered by ' + L, 'according to the ministries in charge'])}.` : `${C} has launched a construction program.`
    }
    case 'reform_program':
      return `${ucFirst(L)} has launched ${a.params.note ?? 'a reform program'} worth ${usd(q)}.`
    case 'enact_policy':
      return `${C} is introducing ${lcFirst(POLICIES[a.params.note as keyof typeof POLICIES]?.name ?? 'a new policy')}, ${L} ${verb}.`
    case 'repeal_policy':
      return `${C} is scrapping ${lcFirst(POLICIES[a.params.note as keyof typeof POLICIES]?.name ?? 'a policy')}, ${L} ${verb}.`
    case 'declare_emergency':
      return `${ucFirst(L)} has declared a state of national emergency, granting the government sweeping powers.`
    case 'martial_law':
      return `${C} has been placed under martial law, with the army taking charge of public order.`
    case 'revoke_emergency':
      return `${C} has lifted emergency rule and returned to ordinary civilian government.`
    case 'invest_abroad':
      return `${C} is investing ${usd(q)} in ${T}, ${pick(a.id, ['the finance ministry said', 'a sign of deepening economic ties'])}.`
    case 'provide_loan':
      return `${C} has lent ${usd(q)} to the government of ${T}.`
    case 'request_loan':
      return `${C} has secured ${usd(q)} from international lenders.`
    case 'send_aid':
      return `${C} is sending aid to ${T}.`
    case 'transfer_equipment':
      return `${C} is sending ${num(q)} ${a.params.unit ?? 'pieces of equipment'} from its own stocks to ${T}.`
    case 'downgrade_relations':
      return (a.params.percent ?? 15) >= 25 ? `${C} has ordered ${T}'s diplomats to leave the country.` : `${C} has recalled its ambassador from ${T} in protest.`
    case 'military_exercise':
      return `${C}'s armed forces have staged a national military exercise ordered by ${L}.`
    case 'call_election':
      return `Voters in ${C} have gone to the polls in a snap election called by ${L}.`
    case 'reshuffle_cabinet':
      return `${ucFirst(L)} has ${(a.params.percent ?? 2) <= 1 ? 'appointed a new minister' : 'reshuffled the cabinet'}.`
    // These answer the player in whole sentences, so they are quoted.
    case 'civic_order':
      return `${pick(a.id, ['In a statement', 'In a message to the press', 'In a short statement'])}, the government of ${C} said: “${a.message}”`
    case 'recognize':
      return `${C} has formally recognized ${T}. ${ucFirst(L)} ${pick(a.id, ['signed the declaration', 'announced the decision'])}.`
    case 'set_tax_rate':
      return `${C} will set its tax rate at ${a.params.percent}%, ${L} ${verb}.`
    case 'nationalize':
      return `${C} is bringing its strategic industries under state ownership.`
    case 'privatize':
      return `${C} is selling off state-owned industries to private investors.`
    default:
      return `${ucFirst(L)} ${verb} that ${C} will ${lcFirst(a.message.replace(/\.$/, ''))}.`
  }
}

/** What actually changed, told as prose (only measured changes). */
function consequences(s: WorldState, a: ExecutedAction): string[] {
  const me = a.actorId
  const out: string[] = []
  const t = change(a, me, 'treasury')
  if (t && t.after < t.before) out.push(`The order draws ${usd(t.before - t.after)} from the national treasury, which now holds ${usd(t.after)}.`)
  else if (t && t.after > t.before) out.push(`It brings ${usd(t.after - t.before)} into the treasury, which now holds ${usd(t.after)}.`)
  const p = change(a, me, 'personnel')
  if (p) out.push(`The active armed forces ${p.after > p.before ? 'grow' : 'shrink'} from ${num(p.before)} to ${num(p.after)} personnel.`)
  const d = change(a, me, 'defence')
  const b = change(a, me, 'budget')
  if (d) out.push(`Defence spending moves from ${pct(d.before)} to ${pct(d.after)} of GDP${b ? `, taking the budget balance to ${b.after.toFixed(1)}% of GDP` : ''}.`)
  else if (b) out.push(`The budget balance shifts from ${b.before.toFixed(1)}% to ${b.after.toFixed(1)}% of GDP.`)
  const r = change(a, me, 'readiness')
  if (r) out.push(`Military readiness stands at ${r.after.toFixed(0)}%, up from ${r.before.toFixed(0)}%.`)
  const g = change(a, me, 'growth')
  if (g) out.push(`Economists ${g.after > g.before ? 'now see faster' : 'warn of slower'} growth: ${g.before.toFixed(1)}% a year before the decision, ${g.after.toFixed(1)}% after it.`)
  const tg = a.targetId ? change(a, a.targetId, 'growth') : undefined
  if (tg) out.push(`${name(s, a.targetId)}'s growth outlook ${tg.after > tg.before ? 'improves' : 'worsens'} from ${tg.before.toFixed(1)}% to ${tg.after.toFixed(1)}%.`)
  const eq = ['tanks', 'aircraft', 'ships', 'artillery'].map((k) => ({ k, mine: change(a, me, k), theirs: a.targetId ? change(a, a.targetId, k) : undefined })).filter((x) => x.mine || x.theirs)
  for (const x of eq) {
    if (x.mine && x.theirs) out.push(`${name(s, me)}'s ${x.k} fall to ${num(x.mine.after)} as ${name(s, a.targetId)}'s rise to ${num(x.theirs.after)}.`)
    else if (x.mine) out.push(`Its inventory of ${x.k} goes from ${num(x.mine.before)} to ${num(x.mine.after)}.`)
  }
  for (const f of a.facts ?? []) {
    if (/^Under construction: (.+), due (.+)$/.test(f)) {
      const m = f.match(/^Under construction: (.+), due (.+)$/)!
      out.push(`Work on the ${m[1].replace(/^an? /, '')} is due to be completed by ${m[2]}.`)
    } else if (/now controlled by/.test(f)) out.push(`${f.replace(/\(was (.+)\)/, '(previously held by $1)')}.`)
  }
  return out
}

function politics(a: ExecutedAction): string | null {
  const me = a.actorId
  const parts: string[] = []
  const ap = change(a, me, 'approval')
  const un = change(a, me, 'unrest')
  const st = change(a, me, 'stability')
  if (ap) parts.push(`support for the governing party ${ap.after > ap.before ? 'rose' : 'slipped'} from ${pct(ap.before)} to ${pct(ap.after)}`)
  if (un) parts.push(`public unrest ${un.after > un.before ? 'climbed' : 'eased'} from ${un.before.toFixed(0)} to ${un.after.toFixed(0)}`)
  if (st) parts.push(`the government's stability ${st.after > st.before ? 'improved' : 'weakened'} to ${st.after.toFixed(0)}%`)
  if (!parts.length) return null
  return `At home, ${parts.join(', ')}.`
}

function reactionsParagraph(s: WorldState, a: ExecutedAction): string | null {
  const rs = (a.reactions ?? []).slice(0, 3)
  if (!rs.length) return null
  return rs
    .map((r, i) => {
      const cap = s.entities[r.entityId]?.capital
      const lead = i === 0 ? `In ${cap || name(s, r.entityId)}, ` : pick(r.text, [`Meanwhile in ${cap}, `, `In ${cap}, `, `From ${cap}, `])
      return lead + r.text.replace(/^The /, 'the ')
    })
    .join(' ')
}

const SMALL_WORDS = new Set(['a', 'an', 'and', 'the', 'of', 'in', 'on', 'to', 'with', 'for', 'at', 'by', 'from', 'as', 'or'])
/** "Israel Signs trade agreement With India" -> "Israel Signs Trade Agreement with India". */
export function titleCase(t: string): string {
  return t
    .split(' ')
    .map((w, i) => (i > 0 && SMALL_WORDS.has(w.toLowerCase()) ? w.toLowerCase() : /^[a-z]/.test(w) ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ')
}

/** Headlines for orders whose world news comes from the war/territory modules. */
function fallbackHeadline(s: WorldState, a: ExecutedAction): string {
  const A = name(s, a.actorId)
  const T = name(s, a.targetId)
  switch (a.action) {
    case 'declare_war':
      return `${A} Declares War on ${T}`
    case 'annex':
      return `${A} Annexes ${T}`
    case 'propose_peace':
      return `${A} and ${T} End Their War`
    case 'intel_operation':
      return `${A} Orders a Covert Operation`
    // The organization and conference modules report these themselves:
    // reuse the headline of their article.
    case 'join_organization':
    case 'leave_organization':
    case 'found_organization':
    case 'organize_conference':
    case 'crisis_response': {
      for (let i = s.news.length - 1; i >= 0 && s.news[i].turn === s.turn; i--) if (s.news[i].entityIds.includes(a.actorId)) return s.news[i].headline
      return `${A}: ${a.message.replace(/\.$/, '')}`
    }
    default:
      return `${A}: ${a.message.replace(/\.$/, '')}`
  }
}

/** The write-up for a whole order (one or more steps). */
export function buildDispatch(s: WorldState, steps: ExecutedAction[], headline: string | null, turn: number): Dispatch {
  const actorId = steps[0]?.actorId ?? s.playerEntityId
  const actor = s.entities[actorId]
  const date = formatGameDate(turn)
  const done = steps.filter((x) => x.status === 'executed')
  const refused = steps.find((x) => x.status === 'refused')
  const invalid = steps.find((x) => x.status === 'invalid' || x.status === 'unsupported')

  if (!done.length) {
    if (refused) {
      const target = s.entities[refused.targetId ?? '']
      return {
        headline: titleCase(`${target?.name ?? 'Partner'} Rejects ${possessive(actor?.name ?? 'the')} Proposal`),
        dateline: `${(target?.capital ?? target?.name ?? '').toUpperCase()}, ${date}`,
        paragraphs: [`${target?.name ?? 'The other government'} has turned down a proposal from ${actor?.name}. ${refused.message.replace(/^[^ ]+ rejected your /, 'It rejected the ')}`],
      }
    }
    return {
      headline: `${possessive(actor?.name ?? 'Government')} Order Cannot Go Ahead`,
      dateline: `${(actor?.capital ?? '').toUpperCase()}, ${date}`,
      paragraphs: [`Officials in ${actor?.capital ?? actor?.name} said the government's latest order could not be carried out. ${invalid?.message ?? ''}`.trim()],
    }
  }

  const paragraphs: string[] = []
  const leads = done.slice(0, 3).map((a) => lead(s, a))
  paragraphs.push(leads.join(' '))
  const cons = done.flatMap((a) => consequences(s, a)).slice(0, 6)
  if (cons.length) paragraphs.push(cons.join(' '))
  const pol = done.map(politics).filter((x): x is string => !!x)[0]
  if (pol) paragraphs.push(pol)
  for (const a of done) {
    const r = reactionsParagraph(s, a)
    if (r) paragraphs.push(r)
  }
  const warLine = done.map((a) => (['declare_war', 'launch_offensive', 'annex', 'propose_peace'].includes(a.action) ? warStanding(s, actorId, a.targetId ?? null) : null)).find(Boolean)
  if (warLine) paragraphs.push(warLine)
  if (refused) paragraphs.push(`Not every part of the plan went ahead: ${refused.message}`)
  else if (invalid && done.length) paragraphs.push(`One part of the order could not be carried out: ${invalid.message}`)

  return {
    headline: titleCase(headline ?? fallbackHeadline(s, done[0])),
    dateline: `${(actor?.capital ?? actor?.name ?? '').toUpperCase()}, ${date}`,
    paragraphs: paragraphs.map(withArticles),
  }
}

export function dispatchText(d: Dispatch): string {
  return `${d.dateline} — ${d.paragraphs.join('\n\n')}`
}
