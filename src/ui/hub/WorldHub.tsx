import { useEffect } from 'react'
import { useGameStore } from '@/state/gameStore'
import { formatGameDate } from '@/simulation/gameDate'
import { TimelineTab } from './TimelineTab'
import { RankingsTab } from './RankingsTab'
import { MarketsTab } from './MarketsTab'
import { PoliticsTab } from './PoliticsTab'
import { InfrastructureTab, ResearchTab, SpaceTab } from './TechTabs'
import { DiplomacyTab } from './DiplomacyTab'
import { EventsTab } from './EventsTab'
import { CrisesTab, IntelligenceTab } from './IntelTabs'
import { CompaniesTab, EconomyTab, SocietyTab } from './EconomyTabs'
import { NewspaperTab } from './NewspaperTab'
import { ClimateTab, InvestmentTab, RegionsTab, WorkTab } from './SystemsTabs'
import { PlanningTab } from './PlanningTab'
import { DocumentaryTab } from './DocumentaryTab'
import { DataTab } from './DataTab'
import { openDecisions } from './pending'
import { DiaryTab } from './DiaryTab'
import { AffairsTab, WatchTab } from './AffairsTabs'
import { CabinetTab, MoneyTab } from './HomeTabs'
import { AtlasTab } from './AtlasTab'
import { DiplomaticLifeTab, NationalLifeTab } from './LifeTabs'
import { CalendarTab, ForcesTab, OrderTab, SupplyTab, UnTab } from './OrderTabs'
import { NavyTab } from './NavyTab'
import { OperationsTab } from './OperationsTab'
import { InvestTrackerTab } from './InvestTracker'
import { EconDashTab } from './EconDashTab'
import { PeopleTab } from './PeopleTab'
import { ALL_TABS, HUB_GROUPS } from './tabs'
import { GeoTab } from './GeoTab'
import { MilitaryCommandTab, MilitaryIntelTab } from './MilitaryTabs'


/** The command center: one window over the map for every world system.
 *  Summaries first; each tab opens the full detail of its system. */
export function WorldHub() {
  const tab = useGameStore((s) => s.hubTab)
  const entityId = useGameStore((s) => s.hubEntityId)
  const openHub = useGameStore((s) => s.openHub)
  const closeHub = useGameStore((s) => s.closeHub)
  const eventFocusId = useGameStore((s) => s.eventFocusId)
  const state = useGameStore((s) => s.worldState)

  useEffect(() => {
    if (!tab) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeHub()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tab, closeHub])

  if (!tab || !state) return null
  const waiting = openDecisions(state)
  const setEntity = (id: string | null) => openHub(tab, id)

  return (
    <div className="modal-overlay" onClick={closeHub}>
      <div className="world-hub" onClick={(e) => e.stopPropagation()}>
        <nav className="hub-nav">
          <div className="hub-nav-title">World</div>
          <div className="hub-nav-date">{formatGameDate(state.turn)}</div>
          {HUB_GROUPS.map((g) => (
            <div key={g.title} className="hub-nav-group">
              <div className="hub-nav-heading">{g.title}</div>
              {g.tabs.map((t) => (
                <button key={t.id} className={t.id === tab ? 'on' : ''} onClick={() => openHub(t.id, entityId)} title={t.hint}>
                  {t.label}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="hub-main">
          <div className="hub-header">
            <strong>{ALL_TABS.find((t) => t.id === tab)?.label}</strong>
            <span className="hub-header-hint">{ALL_TABS.find((t) => t.id === tab)?.hint}</span>
            <button className="advisor-close" onClick={closeHub} aria-label="Close">
              ✕
            </button>
          </div>
          {waiting.some((x) => x.tab !== tab) && (
            <div className="hub-row hub-waiting">
              <span className="hub-muted">Waiting for your decision:</span>
              {waiting.map((x) => <button key={x.tab} className="hub-btn" aria-current={x.tab === tab} onClick={() => openHub(x.tab, state.playerEntityId)}>{x.label} ({x.n})</button>)}
            </div>
          )}
          {tab === 'newspaper' && <NewspaperTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'planning' && <PlanningTab state={state} />}
          {tab === 'data' && <DataTab state={state} />}
          {tab === 'documentary' && <DocumentaryTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'work' && <WorkTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'climate' && <ClimateTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'investment' && <InvestmentTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'regions' && <RegionsTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'order' && <OrderTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'command' && <MilitaryCommandTab state={state} />}
          {tab === 'milintel' && <MilitaryIntelTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'forces' && <ForcesTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'operations' && <OperationsTab state={state} />}
          {tab === 'navy' && <NavyTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'econdash' && <EconDashTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'fdi' && <InvestTrackerTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'supply' && <SupplyTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'un' && <UnTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'affairs' && <AffairsTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'watch' && <WatchTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'cabinet' && <CabinetTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'money' && <MoneyTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'atlas' && <AtlasTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'diary' && <DiaryTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'diplolife' && <DiplomaticLifeTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'nationlife' && <NationalLifeTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'calendar' && <CalendarTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'timeline' && <TimelineTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'rankings' && <RankingsTab state={state} />}
          {tab === 'politics' && <PoliticsTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'economy' && <EconomyTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'people' && <PeopleTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'society' && <SocietyTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'companies' && <CompaniesTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'markets' && <MarketsTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'diplomacy' && <DiplomacyTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'intelligence' && <IntelligenceTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'events' && <EventsTab state={state} entityId={entityId} setEntityId={setEntity} focusId={eventFocusId} />}
          {tab === 'geo' && <GeoTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'crises' && <CrisesTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'research' && <ResearchTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'infrastructure' && <InfrastructureTab state={state} entityId={entityId} setEntityId={setEntity} />}
          {tab === 'space' && <SpaceTab state={state} entityId={entityId} setEntityId={setEntity} />}
        </div>
      </div>
    </div>
  )
}
