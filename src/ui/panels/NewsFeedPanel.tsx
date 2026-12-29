import { formatShortGameDate } from '@/simulation/gameDate'
import { useState } from 'react'
import { useGameStore } from '@/state/gameStore'
import type { NewsCategory } from '@/domain/schemas'
import { CATEGORY_ICONS, CATEGORY_LABELS, ALL_CATEGORIES } from './newsMeta'

export function NewsFeedPanel() {
  const open = useGameStore((s) => s.newsOpen)
  const toggleNews = useGameStore((s) => s.toggleNews)
  const worldState = useGameStore((s) => s.worldState)
  const focusOn = useGameStore((s) => s.focusOn)
  const openStory = useGameStore((s) => s.openStory)
  const openEvent = useGameStore((s) => s.openEvent)
  const cameraAutoFollow = useGameStore((s) => s.cameraAutoFollow)
  const setCameraAutoFollow = useGameStore((s) => s.setCameraAutoFollow)
  const [activeCategories, setActiveCategories] = useState<Set<NewsCategory>>(new Set())
  const [search, setSearch] = useState('')

  if (!open || !worldState) return null

  function toggleCategory(cat: NewsCategory) {
    setActiveCategories((prev) => {
      const next = new Set(prev)
      if (next.has(cat)) next.delete(cat)
      else next.add(cat)
      return next
    })
  }

  const query = search.trim().toLowerCase()
  // Old events are cleared away in time; their news stays, without the link.
  const known = new Set((worldState.sim?.events ?? []).map((e) => e.id))
  const items = [...worldState!.news]
    .reverse()
    .filter((n) => activeCategories.size === 0 || activeCategories.has(n.category))
    .filter((n) => !query || n.headline.toLowerCase().includes(query) || n.body.toLowerCase().includes(query))
    .slice(0, 300)

  const followedStories = Object.values(worldState.storyEvents)
    .filter((s) => s.followed)
    .sort((a, b) => (b.stages.at(-1)?.turn ?? 0) - (a.stages.at(-1)?.turn ?? 0))

  return (
    <div className="advisor-overlay" onClick={toggleNews}>
      <div className="news-feed-panel" onClick={(e) => e.stopPropagation()}>
        <div className="advisor-header">
          <strong>World News</strong>
          <label className="camera-follow-toggle">
            <input type="checkbox" checked={cameraAutoFollow} onChange={(e) => setCameraAutoFollow(e.target.checked)} />
            Auto-camera on critical events
          </label>
          <button onClick={toggleNews} className="advisor-close">
            ✕
          </button>
        </div>

        <div className="news-search-row">
          <input
            className="news-search-input"
            placeholder="Search the world's history (e.g. &quot;Thailand Cambodia&quot;)…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {followedStories.length > 0 && (
          <div className="followed-events-row">
            <span className="followed-events-label">★ Following:</span>
            {followedStories.map((s) => (
              <button key={s.id} className="followed-event-chip" onClick={() => openStory(s.id)}>
                {s.title}
              </button>
            ))}
          </div>
        )}

        <div className="news-category-filters">
          {ALL_CATEGORIES.map((cat) => (
            <button
              key={cat}
              className={`news-filter-chip ${activeCategories.has(cat) ? 'active' : ''}`}
              onClick={() => toggleCategory(cat)}
            >
              {CATEGORY_ICONS[cat]} {CATEGORY_LABELS[cat]}
            </button>
          ))}
          {activeCategories.size > 0 && (
            <button className="news-filter-chip news-filter-clear" onClick={() => setActiveCategories(new Set())}>
              Clear filters
            </button>
          )}
        </div>

        <div className="news-feed-list">
          {items.length === 0 && <div className="advisor-message assistant">No events match this filter yet.</div>}
          {items.map((n) => {
            const clickable = !!(n.locationEntityId || n.locationRegionId)
            return (
              <article key={n.id} className={`news-feed-item importance-${n.importance}`}>
                <header>
                  <span className="news-icon">{CATEGORY_ICONS[n.category]}</span>
                  <span
                    className={`news-feed-headline ${clickable ? 'clickable' : ''}`}
                    onClick={() => { if (!clickable) return; focusOn({ entityId: n.locationEntityId, regionId: n.locationRegionId, opId: n.opId }); if (n.opId) toggleNews() }}
                  >
                    {n.headline}
                  </span>
                  <span className="news-feed-turn">{formatShortGameDate(n.turn)}</span>
                </header>
                <p className="news-feed-body">{n.body}</p>
                {n.worldEventId && known.has(n.worldEventId) && (
                  <button className="read-full-story-link" onClick={() => openEvent(n.worldEventId!)}>
                    Causes, consequences and answers →
                  </button>
                )}
                {n.storyEventId && (
                  <button className="read-full-story-link" onClick={() => openStory(n.storyEventId!)}>
                    Read full story →
                  </button>
                )}
              </article>
            )
          })}
        </div>
      </div>
    </div>
  )
}
