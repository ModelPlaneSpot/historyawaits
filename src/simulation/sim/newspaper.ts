import type { Article, Edition, HistoryRecord, Masthead, WorldState } from '@/domain/schemas'
import { formatGameDate } from '../gameDate'
import { withArticles } from '../modules/news'
import { ladderStage } from './crises'
import { nextSimId } from './ids'

/**
 * The newspaper (spec part 3): one edition per player turn, written only
 * from that turn's historical records -- nothing is invented. Each article
 * says what happened, the background (what it follows from), why, the
 * reactions (other records of the same days involving the same
 * countries), the economic and political picture of the main country, and
 * the outlook (the war's balance, the crisis' escalation, the next
 * election). Five papers split the stories: world, markets, defence,
 * regional (the player's region) and science.
 *
 * Texts are templates over the simulation's own numbers; no generated
 * text changes any statistic.
 */

export const PAPERS: Record<Masthead, string> = {
  world: 'The World Chronicle',
  markets: 'The Global Ledger',
  defense: 'The Defence Herald',
  regional: 'The Regional Courier',
  science: 'Frontier Science Review',
}

const RANK = { critical: 4, major: 3, medium: 2, minor: 1 } as const
const EDITIONS_KEPT = 8
const ARTICLES_PER_EDITION = 12

function mastheadFor(state: WorldState, h: HistoryRecord): Masthead {
  switch (h.category) {
    case 'war':
    case 'battle':
    case 'military':
    case 'peace':
    case 'intelligence':
      return 'defense'
    case 'economic_crisis':
    case 'economic_achievement':
    case 'trade':
      return 'markets'
    case 'technology':
    case 'space':
    case 'infrastructure':
      return 'science'
    default: {
      const sub = (state.entities[state.playerEntityId] as { subregion?: string } | undefined)?.subregion
      const local = sub && h.entityIds.some((id) => (state.entities[id] as { subregion?: string } | undefined)?.subregion === sub)
      return local && RANK[h.importance] < 3 ? 'regional' : 'world'
    }
  }
}

const firstSentence = (t: string) => (t.match(/^.*?[.!?](\s|$)/)?.[0] ?? t).trim()
const name = (s: WorldState, id: string) => s.entities[id]?.name ?? id

function economicLine(state: WorldState, id: string): string | null {
  const e = state.entities[id]
  if (!e) return null
  const ec = e.economy
  return `${e.name}'s economy is ${ec.growthRatePct >= 0 ? 'growing' : 'shrinking'} at ${Math.abs(ec.growthRatePct).toFixed(1)}% a year, with inflation at ${ec.inflationPct.toFixed(1)}% and public debt at ${Math.round(ec.debtToGdpPct)}% of GDP.`
}

function politicalLine(state: WorldState, id: string): string | null {
  const e = state.entities[id]
  const pol = state.sim?.nations[id]?.politics
  if (!e || !pol) return null
  return `Support for the government stands at ${Math.round(pol.approval)}% and stability at ${Math.round(e.government.stability)}/100${e.government.electionDueTurn != null && e.government.electionDueTurn > state.turn ? `; the next election is due ${formatGameDate(e.government.electionDueTurn)}` : ''}.`
}

function outlookFor(state: WorldState, h: HistoryRecord): string {
  const ids = h.entityIds
  const war = Object.values(state.wars).find((w) => w.active && ids.some((id) => w.attackerIds.includes(id) || w.defenderIds.includes(id)))
  if (war && ['war', 'battle', 'military', 'territorial'].includes(h.category)) {
    const lead = war.warScore > 15 ? name(state, war.attackerIds[0]) : war.warScore < -15 ? name(state, war.defenderIds[0]) : null
    return lead ? `The war goes on, and ${lead} holds the upper hand (war score ${Math.round(Math.abs(war.warScore))}).` : 'The war goes on with neither side clearly ahead.'
  }
  const crisis = Object.values(state.sim?.crises ?? {}).find((c) => c.status === 'active' && (c.id === h.threadId || c.partyIds.some((p) => ids.includes(p))))
  if (crisis) return `${crisis.title} has reached the ${ladderStage(crisis.escalation).toLowerCase()} stage (escalation ${Math.round(crisis.escalation)}/100).`
  if (h.category === 'peace') return 'Attention now turns to reconstruction and whether the ceasefire holds.'
  if (h.category === 'election' || h.category === 'leadership') return politicalLine(state, ids[0]) ?? 'The new government has yet to set out its programme.'
  if (h.consequences.length) return `Expected next: ${h.consequences.join('; ').replace(/\.$/, '')}.`
  return 'Officials say more details will follow.'
}

function articleFrom(state: WorldState, h: HistoryRecord, window: HistoryRecord[]): Article {
  const masthead = mastheadFor(state, h)
  const main = h.entityIds[0] ?? state.playerEntityId
  const related = h.relatedIds.map((id) => state.sim!.history.find((x) => x.id === id)).filter((x): x is HistoryRecord => !!x)
  // Background: the linked records, else the last earlier record of the
  // main country, else what the record says beyond its first sentence.
  const earlier = related.length ? related : state.sim!.history.filter((x) => x.turn < h.turn && x.entityIds[0] === main && x.id !== h.id).slice(-1)
  const rest = h.description.slice(firstSentence(h.description).length).trim()
  const background = earlier.length
    ? `This follows ${earlier.slice(0, 2).map((r) => `"${r.title}" (${formatGameDate(r.turn)})`).join(' and ')}.`
    : rest || `There had been no earlier reports from ${name(state, main)}.`
  const reacts = window.filter((x) => x.id !== h.id && x.title !== h.title && x.turn >= h.turn && x.entityIds.some((id) => h.entityIds.includes(id)) && /condemn|welcome|sanction|backs|support|accuses|protest|reacts|warns|offers/i.test(x.title)).slice(0, 3)
  const reactions = reacts.length ? reacts.map((r) => `${firstSentence(r.description)}`).join(' ') : 'No government has yet responded publicly.'
  return {
    id: nextSimId(state, 'ART'),
    masthead,
    paper: masthead === 'regional' ? `The ${(state.entities[state.playerEntityId] as { subregion?: string } | undefined)?.subregion ?? 'Regional'} Courier` : PAPERS[masthead],
    headline: h.title,
    turn: h.turn,
    entityIds: h.entityIds.slice(0, 6),
    historyId: h.id,
    category: h.category,
    importance: h.importance,
    lede: withArticles(firstSentence(h.description)),
    background: withArticles(background),
    why: withArticles(h.causes.length ? `Behind it: ${h.causes.map((c) => c.replace(/[.\s]+$/, '')).join('; ')}.` : earlier.length && rest ? rest : 'The reasons have not been made public.'),
    reactions: withArticles(reactions),
    economic: masthead === 'markets' || masthead === 'world' ? economicLine(state, main) : null,
    political: masthead !== 'science' ? politicalLine(state, main) : null,
    outlook: withArticles(outlookFor(state, h)),
  }
}

/** Prints the edition for the history recorded after `fromTurn`. */
export function printEdition(state: WorldState, fromTurn: number): Edition | null {
  const sim = state.sim
  if (!sim) return null
  const window = sim.history.filter((h) => h.turn > fromTurn)
  if (!window.length) return null
  const player = state.playerEntityId
  const score = (h: HistoryRecord) => RANK[h.importance] * 10 + (h.entityIds.includes(player) ? 15 : 0) + (h.category === 'war' || h.category === 'crisis' || h.category === 'conference' ? 4 : 0) + h.description.length / 400
  const seenThreads = new Set<string>()
  const picked: HistoryRecord[] = []
  for (const h of [...window].sort((a, b) => score(b) - score(a))) {
    if (h.threadId && seenThreads.has(h.threadId)) continue
    if (h.threadId) seenThreads.add(h.threadId)
    picked.push(h)
    if (picked.length >= ARTICLES_PER_EDITION) break
  }
  // News from home is favoured above, but the most important story leads.
  picked.sort((a, b) => RANK[b.importance] - RANK[a.importance])
  const edition: Edition = { id: nextSimId(state, 'ED'), turn: state.turn, fromTurn, articles: picked.map((h) => articleFrom(state, h, window)) }
  sim.editions.push(edition)
  if (sim.editions.length > EDITIONS_KEPT) sim.editions.splice(0, sim.editions.length - EDITIONS_KEPT)
  return edition
}
