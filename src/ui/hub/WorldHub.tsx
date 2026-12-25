import { useEffect } from 'react'
import { useGameStore, type HubTab } from '@/state/gameStore'
import { formatGameDate } from '@/simulation/gameDate'
import { TimelineTab } from './TimelineTab'
import { RankingsTab } from './RankingsTab'
import { MarketsTab } from './MarketsTab'
import { PoliticsTab } from './PoliticsTab'
import { InfrastructureTab, ResearchTab, SpaceTab } from './TechTabs'
import { DiplomacyTab } from './DiplomacyTab'
import { CrisesTab, IntelligenceTab } from './IntelTabs'
import { NewspaperTab } from './NewspaperTab'

const HUB_TABS: { id: HubTab; label: string; hint: string }[] = [
  { id: 'newspaper', label: 'Newspaper', hint: 'This turn\'s edition, written from what actually happened' },
  { id: 'timeline', label: 'Timeline', hint: 'Everything that has happened, searchable' },
  { id: 'rankings', label: 'Rankings', hint: 'Global statistics and comparisons' },
  { id: 'politics', label: 'Politics & People', hint: 'Leaders, cabinets, parliaments, approval and elections' },
  { id: 'markets', label: 'Markets & Trade', hint: 'Commodity prices, supply chains, trade of every country' },
  { id: 'diplomacy', label: 'Diplomacy', hint: 'International organizations, memberships, conferences and votes' },
  { id: 'intelligence', label: 'Intelligence', hint: 'Your agency, what it knows, covert operations and reports' },
  { id: 'crises', label: 'Crises', hint: 'Escalating confrontations, who backs whom, and your options' },
  { id: 'research', label: 'Research', hint: 'The technology tree, research budgets and who leads' },
  { id: 'infrastructure', label: 'Infrastructure', hint: 'Transport, power, construction and what they do for growth' },
  { id: 'space', label: 'Space', hint: 'Space agencies, missions, satellites and the space race' },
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
          {tab === 'newspaper' && <NewspaperTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'timeline' && <TimelineTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'rankings' && <RankingsTab state={state} />}
          {tab === 'politics' && <PoliticsTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'markets' && <MarketsTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'diplomacy' && <DiplomacyTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'intelligence' && <IntelligenceTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'crises' && <CrisesTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'research' && <ResearchTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'infrastructure' && <InfrastructureTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'space' && <SpaceTab state={state} entityId={entityId} setEntityId={setEntity} />}
        </div>
      </div>
    </div>
  )
}
