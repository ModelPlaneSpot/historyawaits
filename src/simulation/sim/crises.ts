import { boundByPact, deterred, nearness } from './relations'
import { buildWorldIndex, isAlive, type WorldIndex } from '@/igpt/context'
import { crisisMove } from './geo/assess'
import { noteDecision } from './geo/month'
import { geoOf, noteIncident, trustBetween } from './geo/record'
import { recallAmbassador } from './life/abroad'
import type { Crisis, CrisisKind, WorldState } from '@/domain/schemas'
import { doctrineFor } from '@/igpt/doctrines'
import { adjustOpinion, applySanction, isSanctioning } from '../modules/diplomacy'
import { applyCallElection } from '../modules/government'
import { pushNews } from '../modules/news'
import { applyDeclareWar } from '../modules/war'
import { organizeConference } from './conferences'
import { GOOD_INDEX } from './goods'
import { clamp, nextSimId, round } from './ids'
import { opinionOf } from './negotiation'

/**
 * Crises (spec part 12): multi-month confrontations that grow out of the
 * world's real state -- a claimed territory, hostile neighbours, debt, an
 * energy shortage, a collapsing government, a war's refugees, an exposed
 * cyber attack. Each has a background, parties, an escalation ladder
 * (0-100), the stances of other countries (backing, condemning,
 * mediating) and a log. Every month each government involved decides
 * whether to press on, hold or look for a way out (crisisMove in
 * geo/assess.ts), and that decision, with its reasons, moves the escalation;
 * at the top of the ladder a crisis turns into war, a bailout, a fallen
 * government or sanctions, and at the bottom it is resolved.
 *
 * The player can respond to any crisis (crisis_response); each response
 * can be used once per crisis and moves the escalation.
 */

export const CRISIS_LABEL: Record<CrisisKind, string> = {
  border_dispute: 'Border dispute',
  maritime_incident: 'Maritime incident',
  diplomatic_confrontation: 'Diplomatic confrontation',
  economic_collapse: 'Economic collapse',
  energy_shortage: 'Energy shortage',
  financial_crisis: 'Financial crisis',
  political_instability: 'Political instability',
  nuclear_proliferation: 'Nuclear proliferation',
  refugee_crisis: 'Refugee crisis',
  natural_disaster: 'Natural disaster',
  terrorism: 'Terrorism',
  cyber_incident: 'Cyber incident',
  territorial_dispute: 'Territorial dispute',
  government_collapse: 'Government collapse',
  diplomatic_expulsion: 'Diplomatic expulsions',
  airspace_violation: 'Airspace violation',
  sanctions_dispute: 'Sanctions dispute',
  intelligence_scandal: 'Intelligence scandal',
  disputed_election: 'Disputed election',
}

const BETWEEN: CrisisKind[] = ['border_dispute', 'maritime_incident', 'diplomatic_confrontation', 'territorial_dispute', 'cyber_incident', 'nuclear_proliferation', 'diplomatic_expulsion', 'airspace_violation', 'sanctions_dispute', 'intelligence_scandal']
const WARLIKE: CrisisKind[] = ['border_dispute', 'maritime_incident', 'territorial_dispute', 'airspace_violation']
const ECONOMIC: CrisisKind[] = ['economic_collapse', 'financial_crisis', 'energy_shortage']
const DOMESTIC: CrisisKind[] = ['political_instability', 'government_collapse', 'terrorism', 'disputed_election']

export function ladderStage(escalation: number): string {
  return escalation >= 75 ? 'Breaking point' : escalation >= 50 ? 'Brink' : escalation >= 25 ? 'Confrontation' : 'Tension'
}

export interface CrisisOption {
  id: string
  /** Headline verb phrase: "Offers to Mediate". */
  news: string
  label: string
  effect: string
}

/** What a country can do about a crisis. */
export function crisisOptions(state: WorldState, c: Crisis, actorId: string): CrisisOption[] {
  if (c.status !== 'active') return []
  const party = c.partyIds.includes(actorId)
  const other = c.partyIds.find((p) => p !== actorId)
  const name = (id: string | undefined) => state.entities[id ?? '']?.name ?? id ?? ''
  const out: CrisisOption[] = []
  const between = BETWEEN.includes(c.kind) || c.kind === 'refugee_crisis'
  if (party && between && other) {
    out.push({ id: 'de_escalate', news: 'Backs Down', label: 'Back down', effect: 'Escalation −15; looks weak at home (approval −2)' })
    out.push({ id: 'talks', news: 'Proposes Talks', label: `Propose talks with ${name(other)}`, effect: 'Escalation −10 and a conference next month' })
    out.push({ id: 'warn', news: 'Issues Warning', label: `Warn ${name(other)}`, effect: `Escalation +10; relations with ${name(other)} −8` })
    out.push({ id: 'mobilize', news: 'Mobilizes Forces', label: 'Mobilize forces', effect: 'Escalation +15; mobilization +10' })
    out.push({ id: 'expel', news: 'Expels Diplomats', label: `Expel diplomats of ${name(other)}`, effect: `Escalation +7; ambassadors go home for six months; relations with ${name(other)} −6` })
    if (!isSanctioning(state, actorId, other)) out.push({ id: 'sanction', news: 'Imposes Sanctions', label: `Sanction ${name(other)}`, effect: 'Escalation +8; sanctions take effect' })
  }
  if (party && ECONOMIC.includes(c.kind)) {
    out.push({ id: 'austerity', news: 'Announces Austerity', label: 'Austerity package', effect: 'Escalation −15; approval −4; saves 0.5% of GDP' })
    out.push({ id: 'stimulus', news: 'Launches Stimulus', label: 'Stimulus package', effect: 'Escalation −10; costs 1% of GDP; approval +2' })
    out.push({ id: 'seek_bailout', news: 'Seeks Bailout', label: 'Seek an international bailout', effect: 'Escalation −25; debt +5% of GDP; stability −3' })
  }
  if (party && DOMESTIC.includes(c.kind)) {
    if (c.kind === 'disputed_election') out.push({ id: 'recount', news: 'Orders a Recount', label: 'Order a recount under observers', effect: 'Escalation −18; stability +2; approval −1' })
    out.push({ id: 'reforms', news: 'Announces Reforms', label: 'Announce reforms', effect: 'Escalation −12; approval +3' })
    out.push({ id: 'crackdown', news: 'Orders Crackdown', label: 'Security crackdown', effect: 'Escalation −8 now; stability +3, unrest falls, approval −3' })
  }
  if (!party) {
    if (between && c.partyIds.length >= 2) out.push({ id: 'mediate', news: 'Offers to Mediate', label: 'Offer to mediate', effect: 'Escalation −12; both parties think better of you' })
    for (const p of c.partyIds) if (state.entities[p]) out.push({ id: `back:${p}`, news: `Backs ${name(p)}`, label: `Back ${name(p)}`, effect: `Escalation +6; ${name(p)} +10, the other side −10` })
    if (!between || c.kind === 'refugee_crisis') out.push({ id: 'aid', news: 'Sends Aid', label: `Send aid to ${name(c.partyIds[0])}`, effect: 'Escalation −10; costs 0.02% of your GDP; goodwill' })
  }
  return out.filter((o) => !c.playerResponses.includes(o.id))
}

/** Applies a response; returns a sentence describing what happened. */
export function applyCrisisResponse(state: WorldState, c: Crisis, actorId: string, optionId: string, turn: number, rng: () => number): string {
  const a = state.entities[actorId]
  const n = state.sim!.nations[actorId]
  const other = c.partyIds.find((p) => p !== actorId)
  const on = (id: string | undefined) => state.entities[id ?? '']?.name ?? ''
  let delta: number
  let text: string
  const [opt, arg] = optionId.split(':')
  switch (opt) {
    case 'de_escalate': delta = -15; if (n) n.politics.approval = clamp(n.politics.approval - 2, 0, 100); text = `${a.name} stepped back in the ${c.title}`; break
    case 'talks': delta = -10; if (other) organizeConference(state, actorId, c.kind === 'territorial_dispute' || c.kind === 'border_dispute' ? 'territorial' : 'security', [other, ...c.participantIds.filter((x) => x !== actorId && x !== other).slice(0, 3)], turn, rng, `${a.capital} Talks on the ${CRISIS_LABEL[c.kind]}`); text = `${a.name} proposed talks with ${on(other)}`; break
    case 'warn': delta = 10; if (other) adjustOpinion(state, actorId, other, -8); text = `${a.name} issued a stern warning to ${on(other)}`; break
    case 'expel': delta = 7; if (other) { recallAmbassador(state, actorId, other); recallAmbassador(state, other, actorId); adjustOpinion(state, actorId, other, -6); noteIncident(state, actorId, other, -6, `${a.name} expelled diplomats of ${on(other)}`, turn) } text = `${a.name} expelled diplomats of ${on(other)}`; break
    case 'recount': delta = -18; a.government.stability = clamp(a.government.stability + 2, 0, 100); if (n) n.politics.approval = clamp(n.politics.approval - 1, 0, 100); text = `${a.name} ordered a recount watched by observers from abroad`; break
    case 'mobilize': delta = 15; a.military.mobilizationLevel = clamp(a.military.mobilizationLevel + 10, 0, 100); text = `${a.name} mobilized its forces`; break
    case 'sanction': delta = 8; if (other) applySanction(state, actorId, other); text = `${a.name} imposed sanctions on ${on(other)}`; break
    case 'austerity': delta = -15; if (n) n.politics.approval = clamp(n.politics.approval - 4, 0, 100); a.economy.treasuryUsd += a.economy.gdpUsd * 0.005; text = `${a.name} announced an austerity package`; break
    case 'stimulus': delta = -10; a.economy.treasuryUsd -= a.economy.gdpUsd * 0.01; if (n) n.politics.approval = clamp(n.politics.approval + 2, 0, 100); text = `${a.name} launched a stimulus package`; break
    case 'seek_bailout': delta = -25; a.economy.debtToGdpPct += 5; a.economy.treasuryUsd += a.economy.gdpUsd * 0.03; a.government.stability = clamp(a.government.stability - 3, 0, 100); text = `${a.name} agreed an international bailout`; break
    case 'reforms': delta = -12; if (n) n.politics.approval = clamp(n.politics.approval + 3, 0, 100); text = `${a.name}'s government announced reforms`; break
    case 'crackdown': delta = -8; a.government.stability = clamp(a.government.stability + 3, 0, 100); a.population.unrest = clamp(a.population.unrest - 8, 0, 100); if (n) n.politics.approval = clamp(n.politics.approval - 3, 0, 100); text = `${a.name} ordered a security crackdown`; break
    case 'mediate': delta = -12; for (const p of c.partyIds) adjustOpinion(state, actorId, p, 5); c.stances[actorId] = 'mediates'; text = `${a.name} offered to mediate`; break
    case 'back': delta = 6; c.stances[actorId] = `backs:${arg}`; adjustOpinion(state, actorId, arg, 10); for (const p of c.partyIds) if (p !== arg) adjustOpinion(state, actorId, p, -10); text = `${a.name} came out in support of ${on(arg)}`; break
    case 'aid': { delta = -10; const cost = a.economy.gdpUsd * 0.0002; a.economy.treasuryUsd -= cost; state.entities[c.partyIds[0]].economy.treasuryUsd += cost; adjustOpinion(state, actorId, c.partyIds[0], 12); text = `${a.name} sent $${(cost / 1e9).toFixed(2)} billion in aid to ${on(c.partyIds[0])}`; break }
    default: return ''
  }
  if (!c.participantIds.includes(actorId)) c.participantIds.push(actorId)
  if (actorId === state.playerEntityId) c.playerResponses.push(optionId)
  c.escalation = clamp(c.escalation + delta, 0, 100)
  c.peakEscalation = Math.max(c.peakEscalation, c.escalation)
  logCrisis(c, turn, `${text}. Escalation ${delta > 0 ? 'rose' : 'fell'} to ${Math.round(c.escalation)}.`)
  return `${text}: escalation is now ${Math.round(c.escalation)}/100 (${ladderStage(c.escalation).toLowerCase()}).`
}

function logCrisis(c: Crisis, turn: number, text: string): void {
  c.log.push({ turn, text, escalation: Math.round(c.escalation) })
  if (c.log.length > 14) c.log.splice(0, c.log.length - 14)
}

/** Opens a crisis (also used by the intelligence system for exposed operations). */
export function startCrisis(state: WorldState, kind: CrisisKind, partyIds: string[], turn: number, background: string, causes: string[], escalation = 20): Crisis | null {
  const sim = state.sim!
  if (partyIds.some((p) => !state.entities[p])) return null
  // Two countries at war are past a crisis.
  if (BETWEEN.includes(kind) && partyIds.length > 1 && Object.values(state.wars).some((w) => w.active && ((w.attackerIds.includes(partyIds[0]) && w.defenderIds.includes(partyIds[1])) || (w.attackerIds.includes(partyIds[1]) && w.defenderIds.includes(partyIds[0]))))) return null
  const key = [...partyIds].sort().join('|')
  if (Object.values(sim.crises).some((c) => c.status === 'active' && [...c.partyIds].sort().join('|') === key)) return null
  const names = partyIds.map((p) => state.entities[p].name)
  const label = CRISIS_LABEL[kind].replace(/\b\w/g, (x) => x.toUpperCase())
  const title = partyIds.length > 1 ? `${names[0]}–${names[1]} ${label}` : `${names[0]} ${label}`
  const c: Crisis = {
    id: nextSimId(state, 'CR'), kind, title, startTurn: turn, endTurn: null, partyIds, participantIds: [...partyIds], regionId: null, background, causes,
    escalation, peakEscalation: escalation, stances: {}, log: [], status: 'active', outcome: null, playerResponses: [],
  }
  logCrisis(c, turn, background)
  sim.crises[c.id] = c
  updateStances(state, c)
  pushNews(state, turn, `Crisis: ${title}`, `${background} ${causes.length ? `Behind it: ${causes.join('; ')}.` : ''}`, partyIds, {
    category: BETWEEN.includes(kind) ? 'diplomacy' : ECONOMIC.includes(kind) ? 'economy' : 'politics', importance: 'major', historyCategory: 'crisis', threadId: c.id, causes,
  })
  return c
}

function updateStances(state: WorldState, c: Crisis): void {
  if (c.partyIds.length < 2) return
  const [a, b] = c.partyIds
  const powers = Object.values(state.entities).filter((e) => e.kind === 'country' && !c.partyIds.includes(e.id) && !e.isPlayerControlled).sort((x, y) => y.economy.gdpUsd - x.economy.gdpUsd).slice(0, 10)
  for (const e of powers) {
    if (c.stances[e.id] && c.participantIds.includes(e.id)) continue
    const d = doctrineFor(e)
    const oa = opinionOf(state, e.id, a) + ((d.protects ?? []).includes(a) ? 50 : 0) - ((d.rivals ?? []).includes(a) ? 50 : 0)
    const ob = opinionOf(state, e.id, b) + ((d.protects ?? []).includes(b) ? 50 : 0) - ((d.rivals ?? []).includes(b) ? 50 : 0)
    if (Math.abs(oa - ob) > 45) c.stances[e.id] = `backs:${oa > ob ? a : b}`
    else if (d.diplomacy > 0.65) c.stances[e.id] = 'mediates'
    else c.stances[e.id] = 'neutral'
  }
}

// ------------------------------------------------------------------ monthly

const MAX_ACTIVE = 6

export function advanceCrises(state: WorldState, turn: number, rng: () => number): void {
  const sim = state.sim
  if (!sim) return
  const growth: Record<string, number> = {}
  const infl: Record<string, number> = {}
  const index = buildWorldIndex(state, turn)
  for (const c of Object.values(sim.crises)) {
    if (c.status !== 'active') continue
    stepCrisis(state, c, turn, rng, index)
    if (c.status === 'active' && (ECONOMIC.includes(c.kind) || c.kind === 'refugee_crisis' || DOMESTIC.includes(c.kind))) {
      const p = c.partyIds[0]
      growth[p] = (growth[p] ?? 0) - c.escalation / (ECONOMIC.includes(c.kind) ? 35 : 120)
      if (ECONOMIC.includes(c.kind)) infl[p] = (infl[p] ?? 0) + c.escalation / 20
    }
  }
  for (const [id, n] of Object.entries(sim.nations)) {
    // Cyber damage from intelligence operations fades over a few months.
    const cyber = n.bonuses.cyberDamage ?? 0
    if (cyber) n.bonuses.cyberDamage = cyber < 0.02 ? 0 : round(cyber * 0.7, 3)
    n.bonuses.crisisGrowth = round(clamp((growth[id] ?? 0) - cyber, -4, 0), 3)
    n.bonuses.crisisInflation = round(clamp(infl[id] ?? 0, 0, 8), 3)
  }
  if (Object.values(sim.crises).filter((c) => c.status === 'active').length < MAX_ACTIVE && rng() < 0.4) spawnCrisis(state, turn, rng)
  // Keep the 25 most recent finished crises.
  const done = Object.values(sim.crises).filter((c) => c.status !== 'active').sort((a, b) => (b.endTurn ?? 0) - (a.endTurn ?? 0))
  for (const c of done.slice(25)) delete sim.crises[c.id]
}

/** The governments involved each decide on a step, for reasons that go on
 *  record (and into the news when they matter). */
function partiesDecide(state: WorldState, c: Crisis, turn: number, rng: () => number, index: WorldIndex): void {
  if (!BETWEEN.includes(c.kind) || c.partyIds.length < 2) return
  const [a, b] = c.partyIds
  for (const [id, other] of [[a, b], [b, a]]) {
    const e = state.entities[id]
    if (c.status !== 'active' || (e.isPlayerControlled && !state.igpt.autopilot) || !isAlive(e) || rng() > 0.6) continue
    const options = crisisOptions(state, c, id).map((o) => o.id).filter((o) => o !== 'talks' || !c.moves?.some((m) => m.opt === 'talks'))
    const choice = crisisMove(state, index, c, id, other, options, rng())
    if (!choice) continue
    const news = crisisOptions(state, c, id).find((o) => o.id === choice.option)?.news ?? ''
    const before = Math.round(c.escalation)
    const text = applyCrisisResponse(state, c, id, choice.option, turn, rng)
    c.moves = [...(c.moves ?? []), { turn, by: id, opt: choice.option, why: choice.why }].slice(-16)
    const last = c.log[c.log.length - 1]
    last.text += ` Why: ${choice.why}.`
    noteDecision(state, { turn, actorId: id, targetId: other, kind: 'crisis', summary: `${e.name} ${news.toLowerCase()} in the ${c.title}`, reasons: [choice.why.charAt(0).toUpperCase() + choice.why.slice(1), `Escalation went from ${before} to ${Math.round(c.escalation)} of 100`], posture: state.sim!.geo?.postures[id]?.kind ?? null })
    if (choice.option === 'warn' && other !== state.playerEntityId) continue // words alone are not world news
    pushNews(state, turn, `${e.name} ${news} in ${c.title}`, `${text.split(': ')[0]}. Its reasoning, according to officials: ${choice.why}.`, [id, other], { category: 'diplomacy', importance: other === state.playerEntityId ? 'major' : 'medium', historyCategory: 'crisis', threadId: c.id, causes: [choice.why] })
  }
}

function stepCrisis(state: WorldState, c: Crisis, turn: number, rng: () => number, index: WorldIndex): void {
  const [a, b] = c.partyIds
  const ea = state.entities[a]
  if (!ea || (b && !state.entities[b])) return endCrisis(state, c, turn, 'faded', 'One of the parties no longer exists.')
  const before = c.escalation
  const da = doctrineFor(ea)
  let drift = (rng() - 0.5) * 4
  partiesDecide(state, c, turn, rng, index)
  if (b) {
    const db = doctrineFor(state.entities[b])
    const op = opinionOf(state, a, b)
    drift += (da.aggression - 0.4) * 3 + (db.aggression - 0.45) * 2 - op / 50 - (da.diplomacy - 0.5) * 3 - 1
    if (c.kind === 'sanctions_dispute' && !isSanctioning(state, a, b) && !isSanctioning(state, b, a)) return endCrisis(state, c, turn, 'resolved', 'The sanctions behind it have been lifted.')
    // A war between them settles the matter one way or another.
    if (Object.values(state.wars).some((w) => w.active && [...w.attackerIds, ...w.defenderIds].includes(a) && [...w.attackerIds, ...w.defenderIds].includes(b))) return endCrisis(state, c, turn, 'war', 'The crisis has become a war.')
  } else drift += conditionPressure(state, c) * 6 - 2
  for (const s of Object.values(c.stances)) drift += s === 'mediates' ? -0.6 : s.startsWith('backs:') ? 0.4 : 0
  // The AI party responds by its doctrine.
  if (!ea.isPlayerControlled && c.escalation > 55 && rng() < 0.3) drift -= da.riskTolerance < 0.5 ? 10 : 0
  c.escalation = clamp(c.escalation + drift, 0, 100)
  c.peakEscalation = Math.max(c.peakEscalation, c.escalation)
  if (ladderStage(before) !== ladderStage(c.escalation)) {
    const up = c.escalation > before
    logCrisis(c, turn, `${up ? 'Escalated' : 'Eased'} to ${ladderStage(c.escalation).toLowerCase()} (${Math.round(c.escalation)}).`)
    pushNews(state, turn, `${c.title} ${up ? 'Escalates' : 'Eases'}`, `The ${c.title} has ${up ? 'escalated' : 'eased'} to ${ladderStage(c.escalation).toLowerCase()}. ${up ? 'Diplomats warn that the situation could spiral further.' : 'Officials on both sides sound calmer.'}`, c.partyIds, {
      category: BETWEEN.includes(c.kind) ? 'diplomacy' : 'politics', importance: up && c.escalation >= 50 ? 'major' : 'medium', historyCategory: 'crisis', threadId: c.id,
    })
  }
  // Domestic and economic crises wear on their country while they last.
  if (DOMESTIC.includes(c.kind)) ea.government.stability = clamp(ea.government.stability - c.escalation / 60, 0, 100)
  if (c.kind === 'refugee_crisis') { ea.economy.treasuryUsd -= ea.economy.gdpUsd * 0.0002; ea.population.unrest = clamp(ea.population.unrest + 0.5, 0, 100) }
  if ((c.kind === 'diplomatic_confrontation' || c.kind === 'cyber_incident' || c.kind === 'nuclear_proliferation' || c.kind === 'intelligence_scandal' || c.kind === 'diplomatic_expulsion') && b) adjustOpinion(state, a, b, -1)

  if (turn % 30 === 0) updateStances(state, c)
  if (c.escalation >= 85) return topOfLadder(state, c, turn)
  if (c.escalation <= 4) return endCrisis(state, c, turn, 'resolved', 'Tensions have subsided.')
  if (turn - c.startTurn > 180) endCrisis(state, c, turn, 'faded', 'The crisis has faded from the headlines.')
}

const turnsSinceVote = (state: WorldState, c: Crisis): number => state.turn - (state.sim!.nations[c.partyIds[0]]?.politics.lastElectionTurn ?? -999)
/** How strongly the conditions behind a one-country crisis persist (0..1). */
function conditionPressure(state: WorldState, c: Crisis): number {
  const e = state.entities[c.partyIds[0]]
  const n = state.sim!.nations[e.id]
  switch (c.kind) {
    case 'financial_crisis': return clamp((e.economy.debtToGdpPct - 90) / 60, 0, 1) * (e.economy.growthRatePct < 1 ? 1 : 0.4)
    case 'economic_collapse': return clamp((e.economy.inflationPct - 15) / 30 + (-e.economy.growthRatePct - 2) / 6, 0, 1)
    case 'energy_shortage': { const gi = GOOD_INDEX.electricity; return n ? clamp((n.trade.shortage[gi] / Math.max(1, n.trade.cons[gi])) * 8, 0, 1) : 0 }
    case 'disputed_election': return clamp((turnsSinceVote(state, c) > 40 ? 0 : 0.5) + (45 - e.government.stability) / 60, 0, 1)
    case 'political_instability':
    case 'government_collapse': return clamp((40 - e.government.stability) / 30 + (30 - (n?.politics.approval ?? 50)) / 40, 0, 1)
    case 'terrorism': return clamp((45 - e.government.stability) / 40, 0, 1) * 0.6
    case 'refugee_crisis': return Object.values(state.wars).some((w) => w.active && [...w.attackerIds, ...w.defenderIds].includes(c.partyIds[1] ?? '')) ? 0.8 : 0
    default: return 0.3
  }
}

function topOfLadder(state: WorldState, c: Crisis, turn: number): void {
  const [a, b] = c.partyIds
  const ea = state.entities[a]
  if (WARLIKE.includes(c.kind) && b) {
    if (ea.isPlayerControlled) {
      c.escalation = 84
      logCrisis(c, turn, `At the breaking point: ${ea.name} must choose between war and backing down.`)
      return
    }
    const d = doctrineFor(ea)
    if (d.aggression > 0.4 && !d.neutral && !boundByPact(state, a, b) && !deterred(state, a, b) && applyDeclareWar(state, a, b, turn)) return endCrisis(state, c, turn, 'war', `${ea.name} went to war with ${state.entities[b].name}.`)
    c.escalation = 60
    logCrisis(c, turn, `${ea.name} stepped back from the brink.`)
    return
  }
  if (b && BETWEEN.includes(c.kind)) {
    if (!isSanctioning(state, b, a)) applySanction(state, b, a)
    return endCrisis(state, c, turn, 'resolved', `${state.entities[b].name} imposed sanctions on ${ea.name}.`)
  }
  if (ECONOMIC.includes(c.kind)) {
    ea.economy.treasuryUsd += ea.economy.gdpUsd * 0.02
    ea.economy.debtToGdpPct += 6
    ea.government.stability = clamp(ea.government.stability - 6, 0, 100)
    return endCrisis(state, c, turn, 'resolved', `${ea.name} was forced into an emergency international bailout with tough conditions.`)
  }
  if (c.kind === 'political_instability' || c.kind === 'government_collapse' || c.kind === 'disputed_election') {
    if (ea.government.type === 'democracy' && !ea.isPlayerControlled) applyCallElection(state, ea, turn)
    ea.government.stability = clamp(ea.government.stability - 8, 0, 100)
    return endCrisis(state, c, turn, 'resolved', ea.government.type === 'democracy' ? `The government of ${ea.name} fell and early elections were called.` : `The leadership of ${ea.name} survived only by force.`)
  }
  endCrisis(state, c, turn, 'resolved', 'The crisis peaked and burned out.')
}

function endCrisis(state: WorldState, c: Crisis, turn: number, status: Crisis['status'], outcome: string): void {
  c.status = status
  c.endTurn = turn
  c.outcome = outcome
  logCrisis(c, turn, outcome)
  if (c.partyIds.length === 2 && BETWEEN.includes(c.kind)) noteIncident(state, c.partyIds[0], c.partyIds[1], c.peakEscalation >= 50 ? -8 : -3, `${c.title} (peak ${Math.round(c.peakEscalation)}/100): ${outcome.charAt(0).toLowerCase()}${outcome.slice(1).replace(/\.$/, '')}`, turn)
  if (status === 'war') return // the war module reports the war itself
  pushNews(state, turn, status === 'resolved' ? `${c.title} Ends` : `${c.title} Fades`, `${outcome} The crisis lasted ${Math.max(1, Math.round((turn - c.startTurn) / 10))} months and peaked at ${ladderStage(c.peakEscalation).toLowerCase()}.`, c.partyIds, {
    category: BETWEEN.includes(c.kind) ? 'diplomacy' : 'politics', importance: 'medium', historyCategory: 'crisis', threadId: c.id,
  })
}

/** A new crisis from the world's real conditions, at most one a month. */
function spawnCrisis(state: WorldState, turn: number, rng: () => number): void {
  const sim = state.sim!
  const recent = (kind: CrisisKind, ids: string[]) => Object.values(sim.crises).some((c) => c.kind === kind && turn - c.startTurn < 244 && ids.every((x) => c.partyIds.includes(x)))
  const cands: { w: number; kind: CrisisKind; parties: string[]; bg: string; causes: string[] }[] = []
  const atWar = (x: string) => Object.values(state.wars).some((w) => w.active && [...w.attackerIds, ...w.defenderIds].includes(x))
  for (const e of Object.values(state.entities)) {
    if (e.kind !== 'country') continue
    const n = sim.nations[e.id]
    if (!n) continue
    const d = doctrineFor(e)
    for (const t of d.claims ?? []) {
      if (!state.entities[t] || atWar(e.id) || recent('territorial_dispute', [e.id, t])) continue
      const op = opinionOf(state, e.id, t)
      cands.push({ w: (d.expansionism + d.aggression) * (op < 0 ? 1.5 : 0.5), kind: 'territorial_dispute', parties: [e.id, t], bg: `${e.name} has revived its claim to ${state.entities[t].name}, demanding talks on sovereignty.`, causes: [`${e.name}'s long-standing claim`, `Relations at ${Math.round(op)}`] })
    }
    for (const r of d.rivals ?? []) {
      const re = state.entities[r]
      if (!re || atWar(e.id) || e.id > r) continue
      const op = opinionOf(state, e.id, r)
      const ships = Math.min(e.military.equipment.ships, re.military.equipment.ships)
      if (ships > 20 && !recent('maritime_incident', [e.id, r])) cands.push({ w: 0.4 * (op < -30 ? 1.5 : 0.6), kind: 'maritime_incident', parties: [e.id, r], bg: `Warships of ${e.name} and ${re.name} have had a dangerous close encounter at sea; each accuses the other.`, causes: ['Naval rivalry', `Relations at ${Math.round(op)}`] })
      if ((re as { subregion?: string }).subregion === (e as { subregion?: string }).subregion && op < -30 && !recent('border_dispute', [e.id, r])) cands.push({ w: 0.5, kind: 'border_dispute', parties: [e.id, r], bg: `Troops of ${e.name} and ${re.name} have clashed along their border.`, causes: ['Hostile neighbours', `Relations at ${Math.round(op)}`] })
    }
    if (e.economy.debtToGdpPct > 110 && e.economy.growthRatePct < 0.5 && !recent('financial_crisis', [e.id])) cands.push({ w: 0.8, kind: 'financial_crisis', parties: [e.id], bg: `Investors are dumping ${e.name}'s bonds; borrowing costs have jumped.`, causes: [`Debt at ${Math.round(e.economy.debtToGdpPct)}% of GDP`, `Growth at ${e.economy.growthRatePct.toFixed(1)}%`] })
    if ((e.economy.inflationPct > 30 || e.economy.growthRatePct < -4) && !recent('economic_collapse', [e.id])) cands.push({ w: 0.8, kind: 'economic_collapse', parties: [e.id], bg: `${e.name}'s economy is in free fall: shops are emptying and the currency is sliding.`, causes: [`Inflation at ${e.economy.inflationPct.toFixed(0)}%`, `Growth at ${e.economy.growthRatePct.toFixed(1)}%`] })
    const gi = GOOD_INDEX.electricity
    const short = n.trade.shortage[gi] / Math.max(1, n.trade.cons[gi])
    if (short > 0.06 && !recent('energy_shortage', [e.id])) cands.push({ w: 0.7, kind: 'energy_shortage', parties: [e.id], bg: `Rolling blackouts have hit ${e.name}: the grid cannot meet demand.`, causes: [`${Math.round(short * 100)}% of electricity demand unmet`] })
    if (n.politics.approval < 22 && e.government.stability < 40 && !recent('political_instability', [e.id])) cands.push({ w: 0.6, kind: e.government.stability < 20 ? 'government_collapse' : 'political_instability', parties: [e.id], bg: `Mass protests are calling for the government of ${e.name} to go.`, causes: [`Approval at ${Math.round(n.politics.approval)}%`, `Stability at ${Math.round(e.government.stability)}`] })
    if (e.government.stability < 28 && !recent('terrorism', [e.id])) cands.push({ w: 0.25, kind: 'terrorism', parties: [e.id], bg: `A wave of attacks by armed groups has struck ${e.name}.`, causes: [`Stability at ${Math.round(e.government.stability)}`] })
  }
  // Confrontations between any two countries whose record calls for one.
  for (const [k, p] of Object.entries(geoOf(state).pairs)) {
    const [x, y] = k.split('|')
    const ex = state.entities[x]
    const ey = state.entities[y]
    if (!ex || !ey || !isAlive(ex) || !isAlive(ey) || atWar(x) || atWar(y)) continue
    const op = (opinionOf(state, x, y) + opinionOf(state, y, x)) / 2
    if (op > -20) continue
    const [f, t] = doctrineFor(ex).aggression >= doctrineFor(ey).aggression ? [ex, ey] : [ey, ex]
    const bad = p.incidents.filter((i) => i.v <= -5 && turn - i.turn <= 90 && !/expelled|peak /.test(i.text)).slice(-1)[0]
    const trust = trustBetween(state, x, y)
    if (bad && op < -30 && !recent('diplomatic_expulsion', [x, y])) cands.push({ w: 0.5, kind: 'diplomatic_expulsion', parties: [t.id, f.id], bg: `${t.name} has ordered diplomats of ${f.name} to leave the country, and ${f.name} promises an answer in kind.`, causes: [bad.text, `Relations at ${Math.round(op)}`] })
    if (nearness(ex, ey) >= 1 && Math.min(ex.military.equipment.aircraft, ey.military.equipment.aircraft) > 40 && trust < 45 && !recent('airspace_violation', [x, y])) cands.push({ w: 0.25, kind: 'airspace_violation', parties: [f.id, t.id], bg: `Warplanes of ${f.name} have crossed into the airspace of ${t.name}, which scrambled fighters to turn them back.`, causes: [`Relations at ${Math.round(op)}`, `Trust between the two at ${Math.round(trust)} of 100`] })
  }
  for (const s of Object.values(state.sanctions)) {
    const x = state.entities[s.actorId]
    const y = state.entities[s.targetId]
    if (!x || !y || s.startTurn <= 0 || turn - s.startTurn > 60 || atWar(x.id) || atWar(y.id) || recent('sanctions_dispute', [x.id, y.id])) continue
    cands.push({ w: 0.4, kind: 'sanctions_dispute', parties: [y.id, x.id], bg: `${y.name} calls the sanctions imposed by ${x.name} economic warfare and demands that they end.`, causes: [`New sanctions of ${x.name} on ${y.name}`] })
  }
  for (const e of Object.values(state.entities)) {
    const pol = sim.nations[e.id]?.politics
    const vote = pol?.lastElection
    if (e.kind !== 'country' || !pol || pol.lastElectionTurn == null || turn - pol.lastElectionTurn > 30 || pol.lastElectionTurn <= 0 || e.government.stability > 55) continue
    const two = Object.values(vote?.shares ?? {}).sort((p, q) => q - p)
    const margin = two.length > 1 ? two[0] - two[1] : 99
    if (margin < 6 && !recent('disputed_election', [e.id])) cands.push({ w: 0.8, kind: 'disputed_election', parties: [e.id], bg: `The losing side refuses to accept the result of the election in ${e.name}, decided by ${margin.toFixed(1)} points, and has called its supporters onto the streets.`, causes: [`A margin of ${margin.toFixed(1)} points`, `Stability at ${Math.round(e.government.stability)}`] })
  }
  for (const w of Object.values(state.wars)) {
    if (!w.active) continue
    const victim = state.entities[w.defenderIds[0]]
    if (!victim || victim.population.total < 5e6) continue
    const host = Object.values(state.entities).filter((x) => x.kind === 'country' && x.id !== victim.id && !w.attackerIds.includes(x.id) && !w.defenderIds.includes(x.id) && (x as { subregion?: string }).subregion === (victim as { subregion?: string }).subregion).sort((x, y) => y.economy.gdpUsd - x.economy.gdpUsd)[0]
    if (host && !recent('refugee_crisis', [host.id])) cands.push({ w: 0.6, kind: 'refugee_crisis', parties: [host.id, victim.id], bg: `Hundreds of thousands fleeing the war in ${victim.name} are crossing into ${host.name}.`, causes: [`The war in ${victim.name}`] })
  }
  if (!cands.length) return
  const total = cands.reduce((s, c) => s + c.w, 0)
  let r = rng() * total
  const pick = cands.find((c) => (r -= c.w) <= 0) ?? cands[0]
  startCrisis(state, pick.kind, pick.parties, turn, pick.bg, pick.causes, 15 + Math.round(rng() * 15))
}

/** Finds the crisis an order refers to: by id, by a party's name, or the
 *  one the player is part of. */
export function findCrisis(state: WorldState, text: string | null | undefined, actorId: string): Crisis | null {
  const active = Object.values(state.sim?.crises ?? {}).filter((c) => c.status === 'active')
  if (!active.length) return null
  const t = (text ?? '').toLowerCase()
  const byId = active.find((c) => t.split(/[\s|]+/).includes(c.id.toLowerCase()))
  if (byId) return byId
  const named = active.filter((c) => c.partyIds.some((p) => t.includes((state.entities[p]?.name ?? '#').toLowerCase())))
  if (named.length) return named[0]
  return active.find((c) => c.partyIds.includes(actorId)) ?? (active.length === 1 ? active[0] : null)
}
