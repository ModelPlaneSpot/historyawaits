import type { ConferenceKind, IntlOrgKind, StructuredAction, WorldState } from '@/domain/schemas'
import { adjustOpinion } from '../modules/diplomacy'
import { pushNews } from '../modules/news'
import { CONFERENCE_LABEL, conferenceKindFrom, defaultInvitees, organizeConference } from '../sim/conferences'
import { hash01 } from '../sim/ids'
import { opinionOf } from '../sim/negotiation'
import { ORG_DEFS, ORG_POLICY_LABEL, admitMember, duesOf, findOrg, foundOrganization, removeMember, theOrg, voteOnAdmission } from '../sim/organizations'
import type { ValidationResult } from './actionValidator'
import { noteBallot } from '../sim/affairs/store'
import { withSim } from './simActions'

/** Orders of the diplomacy system: organizations and conferences. */
export function validateDiplomacyAction(state: WorldState, a: StructuredAction, turn: number): ValidationResult | null {
  switch (a.action) {
    case 'join_organization':
      return validateJoin(state, a.actor, a.note ?? a.organization, turn)
    case 'leave_organization':
      return validateLeave(state, a.actor, a.note ?? a.organization, turn)
    case 'found_organization':
      return validateFound(state, a.actor, a.note, turn)
    case 'organize_conference':
      return validateConference(state, a.actor, a.note, a.target, turn)
    default:
      return null
  }
}

/** A deterministic random stream for votes decided during an order. */
function orderRng(actorId: string, turn: number, salt: string): () => number {
  let i = 0
  return () => hash01(`${actorId}|${turn}|${salt}|${i++}`)
}

const usd = (v: number) => (v >= 1e9 ? `$${(v / 1e9).toFixed(1)} billion` : `$${Math.max(1, Math.round(v / 1e6))} million`)
const names = (state: WorldState, ids: string[], max = 5) => {
  const n = ids.slice(0, max).map((id) => state.entities[id]?.name ?? id)
  const more = ids.length - n.length
  return n.length ? `${n.join(', ')}${more > 0 ? ` and ${more} more` : ''}` : 'none'
}

const COUNTRY_ALIASES: Record<string, string> = { us: 'USA', usa: 'USA', america: 'USA', 'the us': 'USA', uk: 'GBR', britain: 'GBR', 'great britain': 'GBR', uae: 'ARE', emirates: 'ARE', drc: 'COD', 'south korea': 'KOR', 'north korea': 'PRK', turkey: 'TUR', 'ivory coast': 'CIV', czech: 'CZE', 'czech republic': 'CZE', holland: 'NLD', palestine: 'PSE' }

/** Countries named in free text, or a "kind|ID,ID" parameter list. */
export function countriesIn(state: WorldState, text: string | null | undefined): string[] {
  if (!text) return []
  const piped = text.split('|')[1]
  if (piped != null) return piped.split(',').map((x) => x.trim()).filter((x) => state.entities[x])
  let t = ` ${text.toLowerCase().replace(/[^a-z\u00c0-\u017f ]/g, ' ').replace(/\s+/g, ' ')} `
  const found: { id: string; at: number }[] = []
  const cands: [string, string][] = [
    ...Object.values(state.entities).filter((e) => e.kind === 'country').map((e) => [e.name.toLowerCase().replace(/[^a-z\u00c0-\u017f ]/g, ' ').replace(/\s+/g, ' '), e.id] as [string, string]),
    ...Object.entries(COUNTRY_ALIASES).filter(([, id]) => state.entities[id]),
  ].sort((x, y) => y[0].length - x[0].length)
  for (const [n, id] of cands) {
    const at = t.indexOf(` ${n} `)
    if (at < 0) continue
    if (!found.some((f) => f.id === id)) found.push({ id, at })
    t = t.slice(0, at) + ' '.repeat(n.length + 1) + t.slice(at + n.length + 1)
  }
  return found.sort((x, y) => x.at - y.at).map((f) => f.id)
}

function orgList(state: WorldState): string {
  return Object.values(state.sim?.orgs ?? {}).filter((o) => o.active).map((o) => o.abbrev).join(', ')
}

function validateJoin(state: WorldState, actorId: string, text: string | null, turn: number): ValidationResult {
  const sim = (state.sim ? state : withSim(state, () => {})).sim!
  const probe = { ...state, sim } as WorldState
  const org = findOrg(probe, text)
  const e = state.entities[actorId]
  if (!org) return { ok: false, message: `Join which organization? For example "join NATO" or "apply to join the EU". Organizations: ${orgList(probe)}.` }
  if (org.memberIds.includes(actorId)) return { ok: false, message: `${e.name} is already a member of ${theOrg(org)}.` }
  const def = ORG_DEFS.find((d) => d.id === org.id)
  if (def && !def.eligible(probe, actorId)) return { ok: false, message: `${e.name} cannot apply to ${theOrg(org)}: membership is open only to ${org.id === 'OPEC' ? 'major oil producers' : 'countries of its region'}.` }
  const rejected = sim.history.some((h) => h.turn > turn - 122 && h.category === 'organization' && h.title.includes(`Rejects ${e.name}'s Application`) && h.title.includes(org.abbrev))
  if (rejected) return { ok: false, message: `${theOrg(org, false, false)} turned down ${e.name}'s application less than a year ago; the members will not vote on it again so soon.` }
  const rng = orderRng(actorId, turn, org.id)
  let passed = false
  let summary = ''
  const out = withSim(state, (d) => {
    const o = d.sim!.orgs[org.id]
    const r = voteOnAdmission(d, o, actorId, rng)
    const yes = Object.keys(r.votes).filter((m) => r.votes[m] === 'yes')
    const no = Object.keys(r.votes).filter((m) => r.votes[m] === 'no')
    passed = r.passed
    noteBallot(d, o.id, actorId, r.votes, r.passed, turn)
    summary = `${yes.length} for, ${no.length} against, ${Object.keys(r.votes).length - yes.length - no.length} abstaining`
    if (r.passed) admitMember(d, o, actorId, turn)
    else {
      const against = r.vetoedBy.length ? r.vetoedBy : no
      summary += `. Opposed: ${against.slice(0, 4).map((m) => `${d.entities[m]?.name} (${r.reasons[m]})`).join('; ')}`
      for (const m of against) adjustOpinion(d, actorId, m, -3)
      pushNews(d, turn, `${theOrg(o, true, false)} Rejects ${d.entities[actorId].name}'s Application`, `${d.entities[actorId].name} applied to join ${theOrg(o)}, but the members voted it down (${summary}).`, [actorId, ...against.slice(0, 3)], { category: 'diplomacy', importance: 'medium', historyCategory: 'organization' })
    }
  })
  if (passed) {
    return { ok: true, state: out, message: `${e.name} has been admitted to ${theOrg(org)} (${summary}). Dues: about ${usd(duesOf(state, org, actorId))} a year. Membership brings: ${org.policies.map((p) => ORG_POLICY_LABEL[p]?.toLowerCase() ?? p).join('; ')}.` }
  }
  return { ok: true, state: out, message: `${theOrg(org, false, false)} rejected ${e.name}'s application: ${summary}. Better relations with those members would change their vote; you can apply again in a year.` }
}

function validateLeave(state: WorldState, actorId: string, text: string | null, turn: number): ValidationResult {
  const sim = (state.sim ? state : withSim(state, () => {})).sim!
  const probe = { ...state, sim } as WorldState
  const org = findOrg(probe, text)
  const e = state.entities[actorId]
  if (!org) return { ok: false, message: `Leave which organization? ${e.name} belongs to: ${Object.values(sim.orgs).filter((o) => o.active && o.memberIds.includes(actorId)).map((o) => o.abbrev).join(', ') || 'none'}.` }
  if (!org.memberIds.includes(actorId)) return { ok: false, message: `${e.name} is not a member of ${theOrg(org)}.` }
  const dues = duesOf(state, org, actorId)
  const out = withSim(state, (d) => removeMember(d, d.sim!.orgs[org.id], actorId, turn))
  const lost = [
    org.policies.includes('single_market') || org.policies.includes('free_trade') ? 'duty-free access to the members\' markets and the growth it brings' : null,
    org.policies.includes('collective_defense') ? 'the protection of its defense guarantee' : null,
    org.policies.includes('cohesion_funds') ? 'cohesion funds' : null,
  ].filter(Boolean)
  return { ok: true, state: out, message: `${e.name} has left ${theOrg(org)}. It saves about ${usd(dues)} a year in dues${lost.length ? ` but loses ${lost.join(', ')}` : ''}; relations with the ${org.memberIds.length - 1} remaining members suffer.` }
}

function orgKindFrom(text: string): IntlOrgKind {
  const t = text.toLowerCase()
  if (/defen[cs]e|military|alliance|pact/.test(t)) return 'defense'
  if (/oil|energy|gas|opec/.test(t)) return 'energy'
  if (/development bank|bank|fund/.test(t)) return 'development_bank'
  if (/union|single market|common market|economic/.test(t)) return 'economic_union'
  if (/trade|free.trade|customs/.test(t)) return 'trade'
  if (/security|terror/.test(t)) return 'security'
  return 'regional'
}
const KIND_NOUN: Record<IntlOrgKind, string> = { global: 'Organization', defense: 'Defense Alliance', economic_union: 'Economic Union', trade: 'Free Trade Area', development_bank: 'Development Bank', regional: 'Cooperation Council', energy: 'Energy Forum', security: 'Security Organization' }

function validateFound(state: WorldState, actorId: string, text: string | null, turn: number): ValidationResult {
  const sim = (state.sim ? state : withSim(state, () => {})).sim!
  const e = state.entities[actorId]
  const t = text ?? ''
  const kind = orgKindFrom(t)
  let invitees = countriesIn(state, t).filter((id) => id !== actorId)
  if (!invitees.length) {
    const sub = (e as { subregion?: string }).subregion
    invitees = Object.values(state.entities).filter((x) => x.kind === 'country' && x.id !== actorId && (x as { subregion?: string }).subregion === sub && opinionOf(state, x.id, actorId) > 15).map((x) => x.id)
  }
  if (!invitees.length) return { ok: false, message: `Found it with whom? Name the countries, for example "found a trade bloc with Chile, Peru and Colombia".` }
  const named = t.match(/(?:called|named)\s+(?:the\s+)?["']?([^"',;]+?)["']?(?:\s+(?:with|including|for|between)\b|$)/i)?.[1]?.trim()
  const name = named ? named.replace(/\b\w/g, (c) => c.toUpperCase()) : `${(e as { subregion?: string }).subregion ?? e.name} ${KIND_NOUN[kind]}`
  if (Object.values(sim.orgs).some((o) => o.active && o.name.toLowerCase() === name.toLowerCase())) return { ok: false, message: `An organization called ${name} already exists.` }
  let result: ReturnType<typeof foundOrganization> | null = null
  const out = withSim(state, (d) => { result = foundOrganization(d, actorId, name, kind, invitees, turn, orderRng(actorId, turn, name)) })
  const r = result as unknown as ReturnType<typeof foundOrganization>
  if (!r.org) return { ok: false, message: `No one agreed to found ${name} with ${e.name}: ${r.declined.slice(0, 5).map((x) => `${state.entities[x.id]?.name} (${x.reason})`).join('; ')}. Improve relations first, or invite other countries.` }
  return { ok: true, state: out, message: `${e.name} founded the ${name} with ${names(state, r.joined.filter((x) => x !== actorId))}.${r.declined.length ? ` Declined: ${r.declined.slice(0, 4).map((x) => `${state.entities[x.id]?.name} (${x.reason})`).join('; ')}.` : ''} Its policies: ${r.org.policies.map((p) => ORG_POLICY_LABEL[p]?.toLowerCase() ?? p).join('; ')}.` }
}

function validateConference(state: WorldState, actorId: string, text: string | null, target: string | null, turn: number): ValidationResult {
  const sim = (state.sim ? state : withSim(state, () => {})).sim!
  const e = state.entities[actorId]
  const piped = (text ?? '').includes('|') ? (text ?? '').split('|')[0] : null
  const kind: ConferenceKind = (piped && piped in CONFERENCE_LABEL ? piped : conferenceKindFrom(text)) as ConferenceKind
  if (Object.values(sim.conferences).some((c) => c.status === 'scheduled' && c.hostId === actorId)) return { ok: false, message: `${e.name} already has a conference scheduled; it meets within the month.` }
  let invitees = countriesIn(state, text).filter((id) => id !== actorId)
  if (target && state.entities[target] && !invitees.includes(target) && target !== actorId) invitees.unshift(target)
  if (!invitees.length) invitees = defaultInvitees(state, actorId, kind)
  if (kind === 'peace' && !Object.values(state.wars).some((w) => w.active && [...w.attackerIds, ...w.defenderIds].some((x) => invitees.includes(x) || x === actorId)))
    return { ok: false, message: `There is no war between the countries invited to make peace over. Invite the warring parties, for example "host peace talks between Russia and Ukraine".` }
  let conf: ReturnType<typeof organizeConference> | null = null
  const out = withSim(state, (d) => { conf = organizeConference(d, actorId, kind, invitees, turn, orderRng(actorId, turn, kind)) })
  const c = conf as unknown as ReturnType<typeof organizeConference>
  return {
    ok: true,
    state: out,
    message: `${e.name} will host the ${c.title} in ${c.city} next month. Accepted: ${names(state, c.participantIds.filter((x) => x !== actorId), 8)}.${c.declinedIds.length ? ` Declined: ${c.declinedIds.slice(0, 5).map((x) => `${state.entities[x]?.name} (${c.positions[x]})`).join('; ')}.` : ''} On the agenda: ${c.agenda.join('; ').toLowerCase()}. Each resolution is put to a vote and binds only the countries that vote for it.`,
  }
}
