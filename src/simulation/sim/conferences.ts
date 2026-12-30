import type { Conference, ConferenceKind, Resolution, Vote, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { adjustOpinion, applySanction, isSanctioning } from '../modules/diplomacy'
import { pushNews } from '../modules/news'
import { applyProposePeace } from '../modules/war'
import { clamp, nextSimId, round } from './ids'
import { type Proposal, stanceOn } from './negotiation'
import { setBilateralTariff } from './tradePolicy'
import { advanceSummits } from './summits'

/** Region fields exist on countries only. */
const geo = (e: unknown) => (e ?? {}) as { region?: string; subregion?: string; unMember?: boolean }

/**
 * Conferences (spec part 4): a host invites countries to a summit of a
 * given kind; each invitee decides whether to come; a month later the
 * participants debate the agenda, vote on resolutions (negotiation.ts) and
 * sign a final declaration. Passed resolutions take effect for the
 * countries that voted for them -- a ceasefire ends a war only if every
 * warring participant agrees. Everything goes into the history.
 */

export const CONFERENCE_LABEL: Record<ConferenceKind, string> = {
  peace: 'Peace conference',
  economic: 'Economic summit',
  military: 'Military summit',
  trade: 'Trade summit',
  regional: 'Regional summit',
  climate: 'Climate summit',
  security: 'Security conference',
  disarmament: 'Disarmament conference',
  territorial: 'Border conference',
  development: 'Development summit',
}

export const RESOLUTION_LABEL: Record<string, string> = {
  ceasefire: 'Ceasefire',
  sanctions: 'Sanctions',
  tariff_cut: 'Tariff reductions',
  climate: 'Clean-energy pledge',
  arms_control: 'Arms-control pledge',
  security: 'Security cooperation',
  aid: 'Development fund',
  border: 'Border commission',
}

/** The conference kind named in free text. */
export function conferenceKindFrom(text: string | null | undefined): ConferenceKind {
  const t = (text ?? '').toLowerCase()
  if (/peace|ceasefire|cease-fire|end the war|armistice/.test(t)) return 'peace'
  if (/climate|emission|carbon|green|environment/.test(t)) return 'climate'
  if (/disarm|nuclear|arms control|non-proliferation/.test(t)) return 'disarmament'
  if (/border|territor|boundary/.test(t)) return 'territorial'
  if (/develop|aid|poverty/.test(t)) return 'development'
  if (/trade|tariff/.test(t)) return 'trade'
  if (/security|terror/.test(t)) return 'security'
  if (/military|defen[cs]e/.test(t)) return 'military'
  if (/regional|neighbou?r/.test(t)) return 'regional'
  return 'economic'
}

const bigEconomies = (state: WorldState, n: number, except: string[] = []) =>
  Object.values(state.entities)
    .filter((e) => e.kind === 'country' && !except.includes(e.id))
    .sort((a, b) => b.economy.gdpUsd - a.economy.gdpUsd)
    .slice(0, n)
    .map((e) => e.id)

function activeWarsAmong(state: WorldState, ids: string[]) {
  const set = new Set(ids)
  return Object.values(state.wars).filter((w) => w.active && (w.attackerIds.some((a) => set.has(a)) || w.defenderIds.some((d) => set.has(d))))
}

/** Who gets invited when the order names no one. */
export function defaultInvitees(state: WorldState, hostId: string, kind: ConferenceKind): string[] {
  const host = state.entities[hostId]
  if (kind === 'peace') {
    const wars = activeWarsAmong(state, [hostId])
    const w = wars[0] ?? Object.values(state.wars).filter((x) => x.active).sort((a, b) => a.startTurn - b.startTurn)[0]
    const sides = w ? [w.attackerIds[0], w.defenderIds[0]] : []
    return [...new Set([...sides, ...bigEconomies(state, 5, [hostId])])].filter((id) => id !== hostId)
  }
  if (kind === 'regional' || kind === 'territorial' || kind === 'security')
    return Object.values(state.entities).filter((e) => e.kind === 'country' && e.id !== hostId && geo(e).subregion === geo(host).subregion).map((e) => e.id).slice(0, 12)
  if (kind === 'development')
    return [...bigEconomies(state, 6, [hostId]), ...Object.values(state.entities).filter((e) => e.kind === 'country' && geo(e).region === geo(host).region && e.economy.gdpPerCapitaUsd < 8000 && e.id !== hostId).map((e) => e.id).slice(0, 6)]
  return bigEconomies(state, kind === 'climate' ? 20 : 19, [hostId])
}

/** Creates a conference; invitees answer at once (it meets in a month). */
export interface ConferencePlan {
  series?: string
  /** The agenda, and what each participant came to say, from who came. */
  agenda?: (participantIds: string[]) => { agenda: string[]; positions: Record<string, string> }
}
export function organizeConference(state: WorldState, hostId: string, kind: ConferenceKind, inviteeIds: string[], turn: number, rng: () => number, title?: string, agreed?: string[], plan: ConferencePlan = {}): Conference {
  const sim = state.sim!
  const host = state.entities[hostId]
  const invited = [...new Set(inviteeIds)].filter((id) => id !== hostId && state.entities[id])
  const participants = [hostId]
  const declined: string[] = []
  const positions: Record<string, string> = {}
  for (const id of invited) {
    // `agreed`: those who already gave their word (International Chat).
    if (agreed?.includes(id)) { participants.push(id); continue }
    const s = stanceOn(state, id, { kind: 'attend', hostId, conference: kind }, rng())
    if (s.vote === 'no') { declined.push(id); positions[id] = s.reason }
    else participants.push(id)
  }
  const id = nextSimId(state, 'CONF')
  const conf: Conference = {
    id, kind, title: title ?? `${host.capital} ${CONFERENCE_LABEL[kind].replace(/\b\w/g, (c) => c.toUpperCase())}`, hostId, city: host.capital, invitedIds: invited, participantIds: participants, declinedIds: declined,
    agenda: agendaFor(state, kind, participants), resolutions: [], positions, status: 'scheduled', createdTurn: turn, sessionTurn: turn + 10, declaration: null,
  }
  if (plan.series) conf.series = plan.series
  if (plan.agenda) {
    const a = plan.agenda(participants)
    conf.agenda = a.agenda
    for (const [k, v] of Object.entries(a.positions)) conf.positions[k] ??= v
  }
  sim.conferences[id] = conf
  pushNews(state, turn, `${host.name} Convenes ${conf.title}`, `${host.name} has invited ${invited.length} ${invited.length === 1 ? 'country' : 'countries'} to ${/^[aeiou]/i.test(CONFERENCE_LABEL[kind]) ? 'an' : 'a'} ${CONFERENCE_LABEL[kind].toLowerCase()} in ${host.capital} next month. ${participants.length - 1} accepted${declined.length ? `; ${declined.slice(0, 4).map((d) => state.entities[d].name).join(', ')}${declined.length > 4 ? ` and ${declined.length - 4} others` : ''} declined` : ''}. On the agenda: ${conf.agenda.join('; ').toLowerCase()}.`, [hostId, ...participants.slice(1, 5)], {
    category: 'diplomacy', importance: 'medium', historyCategory: 'conference',
  })
  return conf
}

function agendaFor(state: WorldState, kind: ConferenceKind, ids: string[]): string[] {
  const wars = activeWarsAmong(state, ids)
  const a: string[] = []
  if (kind === 'peace') for (const w of wars.slice(0, 2)) a.push(`Ceasefire between ${state.entities[w.attackerIds[0]]?.name} and ${state.entities[w.defenderIds[0]]?.name}`)
  if (kind === 'peace' || kind === 'security') {
    const agg = aggressorOutside(state, ids)
    if (agg) a.push(`Sanctions on ${state.entities[agg]?.name}`)
  }
  if (kind === 'security' || kind === 'regional' || kind === 'military') a.push('Security cooperation')
  if (kind === 'economic' || kind === 'trade' || kind === 'regional') a.push('Tariff reductions')
  if (kind === 'climate') a.push('Clean-energy pledge')
  if (kind === 'disarmament' || kind === 'military') a.push('Arms-control pledge')
  if (kind === 'development' || kind === 'economic') a.push('Development fund')
  if (kind === 'territorial') a.push('Border commission')
  return a.length ? a : ['Security cooperation']
}

/** An attacker in a war against a participant that did not come itself. */
function aggressorOutside(state: WorldState, ids: string[]): string | null {
  const set = new Set(ids)
  for (const w of activeWarsAmong(state, ids)) {
    const a = w.attackerIds[0]
    if (!set.has(a) && w.defenderIds.some((d) => set.has(d))) return a
  }
  return null
}

/** Monthly: hold the conferences that are due. */
export function advanceConferences(state: WorldState, turn: number, rng: () => number): void {
  const sim = state.sim
  if (!sim) return
  for (const conf of Object.values(sim.conferences)) if (conf.status === 'scheduled' && conf.sessionTurn <= turn) holdConference(state, conf, turn, rng)
  aiConferences(state, turn, rng)
  // Keep the 30 most recent finished conferences.
  const done = Object.values(sim.conferences).filter((c) => c.status !== 'scheduled').sort((a, b) => b.sessionTurn - a.sessionTurn)
  for (const c of done.slice(30)) delete sim.conferences[c.id]
}

export function holdConference(state: WorldState, conf: Conference, turn: number, rng: () => number): void {
  const ids = conf.participantIds.filter((id) => state.entities[id])
  conf.participantIds = ids
  if (ids.length < 2) {
    conf.status = 'failed'
    conf.declaration = 'Too few countries attended for the conference to meet.'
    pushNews(state, turn, `${conf.title} Collapses`, `The ${conf.title.toLowerCase()} was called off: too few of the invited countries came.`, [conf.hostId], { category: 'diplomacy', importance: 'minor', historyCategory: 'conference' })
    return
  }
  const vote = (p: Proposal) => {
    const votes: Record<string, Vote> = {}
    for (const id of ids) {
      const s = stanceOn(state, id, p, rng())
      // The host put the resolution on the agenda; a warring host still
      // decides on a ceasefire like any belligerent.
      votes[id] = id === hostId && p.kind !== 'ceasefire' ? 'yes' : s.vote
      if (!conf.positions[id]) conf.positions[id] = s.reason
    }
    return votes
  }
  const yesOf = (v: Record<string, Vote>) => ids.filter((id) => v[id] === 'yes')
  const majority = (v: Record<string, Vote>) => yesOf(v).length > ids.filter((id) => v[id] === 'no').length
  const resolutions: Resolution[] = []
  const outcomes: string[] = []
  const push = (effect: string, subjectIds: string[], text: string, votes: Record<string, Vote>, passed: boolean) =>
    resolutions.push({ id: `${conf.id}-${resolutions.length + 1}`, effect, subjectIds, text, votes, passed })
  const name = (id: string) => state.entities[id]?.name ?? id
  const hostId = conf.hostId
  const agenda = conf.agenda.join(' ').toLowerCase()

  // Ceasefires.
  if (conf.kind === 'peace' || /ceasefire/.test(agenda)) {
    for (const w of activeWarsAmong(state, ids).slice(0, 2)) {
      const a = w.attackerIds[0]
      const d = w.defenderIds[0]
      const v = vote({ kind: 'ceasefire', proposerId: hostId, sideA: w.attackerIds, sideB: w.defenderIds })
      const parties = [...w.attackerIds, ...w.defenderIds].filter((x) => ids.includes(x))
      const bothSides = w.attackerIds.some((x) => ids.includes(x)) && w.defenderIds.some((x) => ids.includes(x))
      const passed = majority(v) && bothSides && parties.every((x) => v[x] === 'yes')
      push('ceasefire', [a, d], `Calls for an immediate ceasefire between ${name(a)} and ${name(d)}`, v, passed)
      if (passed && applyProposePeace(state, a, d, turn, a === state.playerEntityId || d === state.playerEntityId)) outcomes.push(`${name(a)} and ${name(d)} agreed to a ceasefire`)
      else if (!bothSides) outcomes.push(`no ceasefire: ${!ids.includes(a) ? name(a) : name(d)} was not at the table`)
      else outcomes.push(`no ceasefire: ${parties.filter((x) => v[x] !== 'yes').map(name).join(' and ') || 'the majority'} refused`)
    }
  }
  // Sanctions on an aggressor that stayed away.
  if (conf.kind === 'peace' || conf.kind === 'security' || /sanctions on/.test(agenda)) {
    const agg = aggressorOutside(state, ids)
    if (agg) {
      const v = vote({ kind: 'sanctions', proposerId: hostId, targetId: agg })
      const passed = majority(v)
      push('sanctions', [agg], `Imposes coordinated sanctions on ${name(agg)}`, v, passed)
      if (passed) {
        const yes = yesOf(v).filter((x) => !isSanctioning(state, x, agg))
        for (const x of yes) applySanction(state, x, agg)
        outcomes.push(`${yes.length} countries sanctioned ${name(agg)}`)
      }
    }
  }
  const simple = (effect: 'security' | 'tariff_cut' | 'climate' | 'arms_control' | 'aid', text: string, apply: (yes: string[]) => string | null) => {
    const v = vote({ kind: effect, proposerId: hostId } as Proposal)
    const passed = majority(v) && yesOf(v).length >= 2
    push(effect, [], text, v, passed)
    if (passed) {
      const o = apply(yesOf(v))
      if (o) outcomes.push(o)
    }
  }
  if (/security cooperation/.test(agenda))
    simple('security', 'Commits the signatories to regular security consultation and intelligence sharing', (yes) => {
      for (const a of yes) for (const b of yes) if (a < b) adjustOpinion(state, a, b, 6)
      return `${yes.length} countries agreed closer security ties`
    })
  if (/tariff/.test(agenda))
    simple('tariff_cut', 'Halves the signatories\' duties on each other and lowers general tariffs by a point', (yes) => {
      const set = new Set(yes)
      for (const a of yes) {
        const t = state.sim!.nations[a]?.trade
        if (!t) continue
        for (const [pid, r] of Object.entries(t.tariffsOn)) if (set.has(pid)) setBilateralTariff(state, a, pid, Math.floor(r / 2))
        if (t.tariffPct > 3) t.tariffPct = round(t.tariffPct - 1, 1)
      }
      return `${yes.length} countries cut tariffs`
    })
  if (/clean-energy/.test(agenda))
    simple('climate', 'Pledges a faster shift of new power capacity to clean energy, funded at 0.05% of GDP a year', (yes) => {
      for (const a of yes) {
        const n = state.sim!.nations[a]
        if (!n) continue
        n.bonuses.pledgeRenewable = round(clamp((n.bonuses.pledgeRenewable ?? 0) + 0.04, 0, 0.16), 3)
        state.entities[a].economy.treasuryUsd -= state.entities[a].economy.gdpUsd * 0.0005
      }
      return `${yes.length} countries signed the clean-energy pledge`
    })
  if (/arms-control/.test(agenda))
    simple('arms_control', 'Commits the signatories to cut military spending by 8%', (yes) => {
      for (const a of yes) {
        const ec = state.entities[a].economy
        if (ec.militarySpendingPctOfGdp > 1) ec.militarySpendingPctOfGdp = round(ec.militarySpendingPctOfGdp * 0.92, 2)
        for (const b of yes) if (a < b) adjustOpinion(state, a, b, 4)
      }
      return `${yes.length} countries agreed to cut military spending`
    })
  if (/development fund/.test(agenda))
    simple('aid', 'Creates a development fund paid by the richer signatories (0.02% of GDP)', (yes) => {
      const donors = yes.filter((a) => state.entities[a].economy.gdpPerCapitaUsd > 30000)
      const recipients = ids.filter((a) => state.entities[a].economy.gdpPerCapitaUsd < 15000)
      if (!donors.length || !recipients.length) return null
      let pool = 0
      for (const a of donors) { const x = state.entities[a].economy.gdpUsd * 0.0002; state.entities[a].economy.treasuryUsd -= x; pool += x }
      for (const r of recipients) { state.entities[r].economy.treasuryUsd += pool / recipients.length; for (const a of donors) adjustOpinion(state, r, a, 3) }
      return `$${(pool / 1e9).toFixed(1)} billion pledged for ${recipients.map(name).join(', ')}`
    })
  if (conf.kind === 'territorial') {
    const disputes: string[][] = []
    for (const a of ids) for (const c of doctrineFor(state.entities[a]).claims ?? []) if (ids.includes(c)) disputes.push([a, c])
    for (const pair of disputes.slice(0, 2)) {
      const v = vote({ kind: 'border', proposerId: hostId, partyIds: pair })
      const passed = majority(v) && pair.every((x) => v[x] === 'yes')
      push('border', pair, `Sets up a border commission for ${name(pair[0])} and ${name(pair[1])}`, v, passed)
      if (passed) { adjustOpinion(state, pair[0], pair[1], 12); outcomes.push(`${name(pair[0])} and ${name(pair[1])} agreed a border commission`) }
    }
    if (!disputes.length) outcomes.push('no open border disputes among the participants')
  }

  conf.resolutions = resolutions
  const passed = resolutions.filter((r) => r.passed)
  conf.status = passed.length ? 'concluded' : 'failed'
  conf.declaration = passed.length
    ? `The ${conf.title} closed with a declaration signed in ${conf.city}: ${passed.map((r) => r.text.charAt(0).toLowerCase() + r.text.slice(1)).join('; ')}.`
    : `The ${conf.title} ended without agreement.`
  for (const id of ids) if (id !== hostId) adjustOpinion(state, id, hostId, passed.length ? 3 : 1)
  const tally = resolutions.map((r) => `${RESOLUTION_LABEL[r.effect] ?? r.effect}: ${r.passed ? 'adopted' : 'rejected'} (${Object.values(r.votes).filter((x) => x === 'yes').length}-${Object.values(r.votes).filter((x) => x === 'no').length})`)
  pushNews(state, turn, passed.length ? `${conf.title} Ends in Agreement` : `${conf.title} Ends Without a Deal`, `${conf.declaration} ${ids.length} countries took part. Votes -- ${tally.join('; ')}.${outcomes.length ? ` Outcome: ${outcomes.join('; ')}.` : ''}`, [hostId, ...ids.filter((x) => x !== hostId).slice(0, 5)], {
    category: 'diplomacy', importance: passed.some((r) => r.effect === 'ceasefire') ? 'major' : 'medium', historyCategory: 'conference',
    causes: [`Convened by ${name(hostId)}`], consequences: outcomes,
  })
}

/** The AI calls summits: a neutral power mediates a long war; the big
 *  economies meet once a year; a climate summit each autumn. */
function aiConferences(state: WorldState, turn: number, rng: () => number): void {
  const sim = state.sim!
  // The G7, G20, NATO, EU, Arab League, AU, ASEAN, BRICS and SCO (summits.ts)
  // keep their calendar whatever else is going on.
  if (advanceSummits(state, turn, rng)) return
  if (Object.values(sim.conferences).some((c) => c.status === 'scheduled' && !c.series)) return
  const month = Math.floor((turn % 121.75) / 10.15)
  const year = Math.floor(turn / 121.75)
  const hosts = bigEconomies(state, 20).filter((id) => !state.entities[id].isPlayerControlled)
  const recent = (k: ConferenceKind) => Object.values(sim.conferences).some((c) => c.kind === k && !c.series && turn - c.createdTurn < 100)
  if (month === 10 && !recent('climate') && hosts.length) {
    const h = hosts[(year * 7 + 3) % hosts.length]
    organizeConference(state, h, 'climate', bigEconomies(state, 24, [h]), turn, rng, `COP${32 + year} Climate Summit`)
    return
  }
  if (rng() > 0.3 || recent('peace')) return
  const war = Object.values(state.wars).filter((w) => w.active && turn - w.startTurn > 90).sort((a, b) => a.startTurn - b.startTurn)[0]
  if (!war) return
  const involved = new Set([...war.attackerIds, ...war.defenderIds])
  const mediator = Object.values(state.entities)
    .filter((e) => e.kind === 'country' && !e.isPlayerControlled && !involved.has(e.id) && !(sim.nations[e.id] && activeWarsAmong(state, [e.id]).length))
    .map((e) => ({ id: e.id, s: doctrineFor(e).diplomacy * Math.log10(Math.max(10, e.economy.gdpUsd)) + (doctrineFor(e).neutral ? 2 : 0) }))
    .sort((a, b) => b.s - a.s)[0]
  if (!mediator) return
  organizeConference(state, mediator.id, 'peace', [war.attackerIds[0], war.defenderIds[0], ...bigEconomies(state, 4, [mediator.id, ...involved])], turn, rng,
    `${state.entities[mediator.id].capital} Peace Talks`)
}
