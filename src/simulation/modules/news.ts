import type { WorldState, NewsCategory, NewsImportance, HistoryCategory } from '@/domain/schemas'
import { historyCategoryFor, recordHistory } from '../sim/history'

let counter = 0

export interface PushNewsOptions {
  category: NewsCategory
  importance: NewsImportance
  locationEntityId?: string | null
  locationRegionId?: string | null
  storyEventId?: string | null
  /** For the historical record: what kind of event, why it happened and
   *  what it led to. Every news item is recorded; these make it richer. */
  historyCategory?: HistoryCategory
  causes?: string[]
  consequences?: string[]
  threadId?: string | null
  relatedIds?: string[]
  /** The military operation it reports. */
  opId?: string
}

/** Country names that read with "the" in running text. */
const WITH_ARTICLE = [
  'United Arab Emirates',
  'United Kingdom',
  'United States',
  'Central African Republic',
  'Dominican Republic',
  'Republic of the Congo',
  'Marshall Islands',
  'Solomon Islands',
  'Netherlands',
  'Philippines',
  'Bahamas',
  'Gambia',
  'Maldives',
  'Comoros',
  'Seychelles',
  'Ivory Coast',
  'Gaza Strip',
  'West Bank',
]
const ARTICLE_RE = new RegExp(`(^|[.!?;]\\s+|[\\s(,])(${WITH_ARTICLE.join('|')})\\b`, 'g')

/** "United States condemned..." -> "The United States condemned...",
 *  "allied with United Kingdom" -> "allied with the United Kingdom".
 *  Names already preceded by "the" are left alone. */
export function withArticles(text: string): string {
  return text.replace(ARTICLE_RE, (match: string, pre: string, nm: string, offset: number) => {
    const before = text.slice(Math.max(0, offset - 4), offset + pre.length).toLowerCase()
    if (/the\s$/.test(before)) return match
    const atStart = offset === 0 || /[.!?]\s+$/.test(pre)
    return `${pre}${atStart ? 'The' : 'the'} ${nm}`
  })
}

export function pushNews(
  state: WorldState,
  turn: number,
  headline: string,
  body: string,
  entityIds: string[],
  opts: PushNewsOptions,
): void {
  counter += 1
  state.news.push({
    id: `NEWS-${turn}-${counter}`,
    turn,
    headline,
    body,
    entityIds: [...entityIds], // a copy: a story's own country list grows as others join it
    category: opts.category,
    importance: opts.importance,
    locationEntityId: opts.locationEntityId ?? entityIds[0] ?? null,
    locationRegionId: opts.locationRegionId ?? null,
    storyEventId: opts.storyEventId ?? null,
    ...(opts.opId ? { opId: opts.opId } : {}),
  })
  recordFromNews(state, state.news[state.news.length - 1], opts)
  // Keep the log bounded -- old news doesn't need to be recomputed or
  // rendered, but the cap is generous so the "permanent world timeline"
  // (see NewsFeedPanel) still covers a full long game.
  if (state.news.length > 2000) state.news.splice(0, state.news.length - 2000)
}

/** Files a news item in the permanent history. A story's background, trigger
 *  and consequences become the record's causes and consequences. */
function recordFromNews(state: WorldState, n: WorldState['news'][number], opts: PushNewsOptions): void {
  if (!state.sim) return
  const story = n.storyEventId ? state.storyEvents[n.storyEventId] : null
  const causes = [...(opts.causes ?? [])]
  const consequences = [...(opts.consequences ?? [])]
  if (story) {
    if (story.stages.length <= 1 && story.trigger && !causes.includes(story.trigger)) causes.push(story.trigger)
    if (story.consequences && !consequences.includes(story.consequences)) consequences.push(story.consequences)
  }
  recordHistory(state, {
    turn: n.turn,
    category: opts.historyCategory ?? historyCategoryFor(n.category, n.headline),
    importance: n.importance,
    entityIds: n.entityIds,
    regionId: n.locationRegionId,
    title: n.headline,
    description: n.body,
    causes,
    consequences,
    relatedIds: opts.relatedIds,
    newsId: n.id,
    threadId: opts.threadId ?? n.storyEventId,
  })
}
