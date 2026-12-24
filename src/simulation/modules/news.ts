import type { WorldState, NewsCategory, NewsImportance } from '@/domain/schemas'

let counter = 0

export interface PushNewsOptions {
  category: NewsCategory
  importance: NewsImportance
  locationEntityId?: string | null
  locationRegionId?: string | null
  storyEventId?: string | null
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
    entityIds,
    category: opts.category,
    importance: opts.importance,
    locationEntityId: opts.locationEntityId ?? entityIds[0] ?? null,
    locationRegionId: opts.locationRegionId ?? null,
    storyEventId: opts.storyEventId ?? null,
  })
  // Keep the log bounded -- old news doesn't need to be recomputed or
  // rendered, but the cap is generous so the "permanent world timeline"
  // (see NewsFeedPanel) still covers a full long game.
  if (state.news.length > 2000) state.news.splice(0, state.news.length - 2000)
}
