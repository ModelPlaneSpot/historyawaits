import { useEffect } from 'react'
import { useGameStore, type HubTab } from '@/state/gameStore'
import { formatGameDate } from '@/simulation/gameDate'
import { TimelineTab } from './TimelineTab'
import { RankingsTab } from './RankingsTab'
import { MarketsTab } from './MarketsTab'
import { PoliticsTab } from './PoliticsTab'

const HUB_TABS: { id: HubTab; label: string; hint: string }[] = [
  { id: 'timeline', label: 'Timeline', hint: 'Everything that has happened, searchable' },
  { id: 'rankings', label: 'Rankings', hint: 'Global statistics and comparisons' },
  { id: 'politics', label: 'Politics & People', hint: 'Leaders, cabinets, parliaments, approval and elections' },
  { id: 'markets', label: 'Markets & Trade', hint: 'Commodity prices, supply chains, trade of every country' },
]

/** The command center: one window over the map for every world system.
 *  Summaries first; each tab opens the full detail of its system. */
export function WorldHub() {
  const tab = useGameStore((s) => s.hubTab)
  const entityId = useGameStore((s) => s.hubEntityId)
  const openHub = useGameStore((s) => s.openHub)
  const closeHub = useGameStore((s) => s.closeHub)
  const state = useGameStore((s) => s.worldState)

  useEffect(() => {
    if (!tab) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeHub()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tab, closeHub])

  if (!tab || !state) return null
  const setEntity = (id: string | null) => openHub(tab, id)

  return (
    <div className="modal-overlay" onClick={closeHub}>
      <div className="world-hub" onClick={(e) => e.stopPropagation()}>
        <nav className="hub-nav">
          <div className="hub-nav-title">World</div>
          <div className="hub-nav-date">{formatGameDate(state.turn)}</div>
          {HUB_TABS.map((t) => (
            <button key={t.id} className={t.id === tab ? 'on' : ''} onClick={() => openHub(t.id, entityId)} title={t.hint}>
              {t.label}
            </button>
          ))}
        </nav>
        <div className="hub-main">
          <div className="hub-header">
            <strong>{HUB_TABS.find((t) => t.id === tab)?.label}</strong>
            <span className="hub-header-hint">{HUB_TABS.find((t) => t.id === tab)?.hint}</span>
            <button className="advisor-close" onClick={closeHub} aria-label="Close">
              ✕
            </button>
          </div>
          {tab === 'timeline' && <TimelineTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'rankings' && <RankingsTab state={state} />}
          {tab === 'politics' && <PoliticsTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'markets' && <MarketsTab state={state} entityId={entityId} setEntityId={setEntity} />}
        </div>
      </div>
    </div>
  )
}
