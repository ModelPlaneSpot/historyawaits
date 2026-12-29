import type { HistoryCategory, HistoryRecord, NewsCategory, NewsImportance, WorldState } from '@/domain/schemas'
import { nextSimId } from './ids'

/**
 * The permanent historical record. Every news item the simulation reports
 * becomes a history record (pushNews calls recordFromNews), and systems that
 * know more about an event -- why it happened, what it caused, what it
 * belongs to -- record it directly with causes and consequences.
 *
 * The record is bounded so a century of play stays loadable: when it is
 * full, the oldest minor records go first, then the oldest medium ones;
 * major and critical events are kept for the whole campaign.
 */
export const HISTORY_CAP = 6000

export interface RecordInput {
  turn: number
  category: HistoryCategory
  importance: NewsImportance
  entityIds: string[]
  title: string
  description: string
  regionId?: string | null
  causes?: string[]
  consequences?: string[]
  relatedIds?: string[]
  newsId?: string | null
  threadId?: string | null
}

export function recordHistory(state: WorldState, input: RecordInput): string | null {
  const sim = state.sim
  if (!sim) return null
  // The same event reported twice in one turn (e.g. a dispatch that replaces
  // a module's article) is one historical event.
  for (let i = sim.history.length - 1; i >= 0 && sim.history[i].turn === input.turn; i--) {
    const h = sim.history[i]
    if (h.title === input.title && sameSet(h.entityIds, input.entityIds)) {
      if (input.description.length > h.description.length) h.description = input.description
      for (const c of input.causes ?? []) if (!h.causes.includes(c)) h.causes.push(c)
      for (const c of input.consequences ?? []) if (!h.consequences.includes(c)) h.consequences.push(c)
      return h.id
    }
  }
  const id = nextSimId(state, 'H')
  const threadId = input.threadId ?? null
  const related = [...(input.relatedIds ?? [])]
  // Link to the previous record of the same thread (a war's earlier battle,
  // a crisis' earlier stage).
  if (threadId) {
    for (let i = sim.history.length - 1; i >= 0; i--) {
      if (sim.history[i].threadId === threadId) {
        if (!related.includes(sim.history[i].id)) related.push(sim.history[i].id)
        break
      }
    }
  }
  const rec: HistoryRecord = {
    id,
    turn: input.turn,
    category: input.category,
    importance: input.importance,
    entityIds: [...new Set(input.entityIds)],
    regionId: input.regionId ?? null,
    title: input.title,
    description: input.description,
    causes: input.causes ?? [],
    consequences: input.consequences ?? [],
    relatedIds: related,
    newsId: input.newsId ?? null,
    threadId,
  }
  sim.history.push(rec)
  if (sim.history.length > (sim.historyLimit ?? HISTORY_CAP)) prune(state)
  return id
}

/** Drops the oldest, least important records: minor ones, then notable
 *  ones, the last year (which the news links to) only if that is not
 *  enough. Major and critical events are the permanent record of the
 *  campaign: they are never dropped, only shortened once they are old. */
function prune(state: WorldState): void {
  const h = state.sim!.history
  // The permanent record does not count towards the limit.
  const lasting = h.reduce((n, r) => n + (r.importance === 'major' || r.importance === 'critical' ? 1 : 0), 0)
  const excess = h.length - lasting - Math.floor(HISTORY_CAP * 0.95)
  const now = Math.max(state.turn, h[h.length - 1]?.turn ?? 0)
  // Old records keep their headline, a short account and their links.
  const old = now - 5 * 122
  for (const r of h) {
    if (r.turn >= old || r.importance === 'critical') continue
    if (r.description.length > SHORT) r.description = `${r.description.slice(0, r.description.lastIndexOf(' ', SHORT))}…`
    if (r.causes.length > 2) r.causes = r.causes.slice(0, 2)
    if (r.consequences.length > 2) r.consequences = r.consequences.slice(0, 2)
  }
  // Next time when there are again more than the limit of ordinary records.
  state.sim!.historyLimit = HISTORY_CAP + lasting
  if (excess <= 0) return
  const lastYear = now - 122
  let removed = 0
  const levels: NewsImportance[] = ['minor', 'medium']
  for (const [level, before] of [...levels.map((l) => [l, lastYear] as const), ...levels.map((l) => [l, Infinity] as const)]) {
    if (removed >= excess) break
    const keep: HistoryRecord[] = []
    for (const r of h) {
      if (removed < excess && r.importance === level && r.turn < before) removed++
      else keep.push(r)
    }
    h.splice(0, h.length, ...keep)
  }
}
const SHORT = 280

function sameSet(a: string[], b: string[]): boolean {
  if (a.length !== new Set(b).size) return false
  return b.every((x) => a.includes(x))
}

/** Which history category a news item belongs to. */
export function historyCategoryFor(category: NewsCategory, headline: string): HistoryCategory {
  const h = headline.toLowerCase()
  switch (category) {
    case 'war':
    case 'civil_conflict':
      if (/peace|ceasefire|armistice|surrender|capitulat|ends? (the )?war|truce/.test(h)) return 'peace'
      if (/captur|offensive|battle|front|advance|repel|falls|seize|takes|liberat|counter/.test(h)) return 'battle'
      return 'war'
    case 'politics':
      if (/elect|wins|vote|referendum|poll|ballot/.test(h)) return 'election'
      if (/coup|junta|resign|prime minister|president|succeed|sworn|leader|dies|death|appoint|dismiss|cabinet|minister/.test(h)) return 'leadership'
      if (/protest|riot|strike|demonstrat|unrest|uprising/.test(h)) return 'protest'
      if (/scandal|corruption|bribe|embezzl/.test(h)) return 'scandal'
      return 'government'
    case 'economy':
      if (/recession|crisis|collapse|default|inflation|crash|shortage|downturn|contract/.test(h)) return 'economic_crisis'
      if (/complet|build|construct|railway|highway|port|airport|plant|dam|farm|hospital|universit/.test(h)) return 'infrastructure'
      if (/trade|tariff|embargo|export|import/.test(h)) return 'trade'
      return 'economic_achievement'
    case 'resources':
      return /shortage|price|embargo|export/.test(h) ? 'trade' : 'economic_achievement'
    case 'diplomacy':
    case 'international':
      if (/summit|conference|convention|negotiat|talks/.test(h)) return 'conference'
      if (/joins|leaves|organization|union|bloc|member|withdraws from/.test(h)) return 'organization'
      return 'diplomacy'
    case 'military':
      return 'military'
    case 'territorial':
      return 'territorial'
    case 'disaster':
      return 'disaster'
    case 'technology':
      return /space|satellite|launch|orbit|lunar|moon|station|mars/.test(h) ? 'space' : 'technology'
    case 'terrorism':
      return 'crisis'
    case 'breaking':
    default:
      return 'government'
  }
}

export const HISTORY_CATEGORY_LABELS: Record<HistoryCategory, string> = {
  war: 'Wars',
  battle: 'Battles',
  peace: 'Peace treaties',
  election: 'Elections',
  leadership: 'Leadership changes',
  government: 'Government',
  economic_crisis: 'Economic crises',
  economic_achievement: 'Economic achievements',
  technology: 'Technology',
  infrastructure: 'Infrastructure',
  diplomacy: 'Diplomatic agreements',
  organization: 'International organizations',
  territorial: 'Territorial changes',
  military: 'Military developments',
  space: 'Space exploration',
  disaster: 'Natural disasters',
  protest: 'Protests',
  scandal: 'Political scandals',
  crisis: 'International crises',
  trade: 'Trade',
  intelligence: 'Intelligence',
  conference: 'Conferences',
}

/** History of one country, newest first. */
export function countryHistory(state: WorldState, entityId: string): HistoryRecord[] {
  return (state.sim?.history ?? []).filter((h) => h.entityIds.includes(entityId)).reverse()
}
