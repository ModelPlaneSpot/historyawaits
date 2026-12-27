import { useEffect, useRef } from 'react'
import { openDecisions } from './hub/pending'
import { useGameStore } from '@/state/gameStore'
import { MapView } from './map/MapView'
import { EntityPanel } from './panels/EntityPanel'
import { RegionPanel } from './panels/RegionPanel'
import { NewsPanel } from './panels/NewsPanel'
import { NewsFeedPanel } from './panels/NewsFeedPanel'
import { CommandConsole } from './CommandConsole'
import { AiStatusBadge } from './AiStatusBadge'
import { AdvisorPanel } from './AdvisorPanel'
import { TurnSummaryModal } from './TurnSummaryModal'
import { ActionLibrary } from './actions/ActionLibrary'
import { EventDetailPanel } from './EventDetailPanel'
import { StandingsModal } from './StandingsModal'
import { IgptPanel } from './IgptPanel'
import { WorldHub } from './hub/WorldHub'
import { TalkWindow } from './TalkWindow'
import { TopBarMore, type TopBarAction } from './TopBarMore'
import { formatGameDate, isGameOver, campaignYear, TURN_LENGTH_OPTIONS, TICK_DAYS } from '@/simulation/gameDate'

export function GameScreen() {
  const worldState = useGameStore((s) => s.worldState)
  const selectedEntityId = useGameStore((s) => s.selectedEntityId)
  const selectedRegionId = useGameStore((s) => s.selectedRegionId)
  const selectEntity = useGameStore((s) => s.selectEntity)
  const selectRegionAndEntity = useGameStore((s) => s.selectRegionAndEntity)
  const focusTarget = useGameStore((s) => s.focusTarget)
  const focusNonce = useGameStore((s) => s.focusNonce)
  const cameraTour = useGameStore((s) => s.cameraTour)
  const cameraTourNonce = useGameStore((s) => s.cameraTourNonce)
  const cancelCameraTour = useGameStore((s) => s.cancelCameraTour)
  const endTurn = useGameStore((s) => s.endTurn)
  const saveNow = useGameStore((s) => s.saveNow)
  const returnToMenu = useGameStore((s) => s.returnToMenu)
  const busy = useGameStore((s) => s.busy)
  const toggleAdvisor = useGameStore((s) => s.toggleAdvisor)
  const toggleNews = useGameStore((s) => s.toggleNews)
  const toggleStandings = useGameStore((s) => s.toggleStandings)
  const toggleIgpt = useGameStore((s) => s.toggleIgpt)
  const openHub = useGameStore((s) => s.openHub)
  const openEvent = useGameStore((s) => s.openEvent)
  const openTalk = useGameStore((s) => s.openTalk)
  const openTalks = useGameStore((s) => s.openTalks)
  const turnLengthDays = useGameStore((s) => s.turnLengthDays)
  const setTurnLengthDays = useGameStore((s) => s.setTurnLengthDays)
  const sidePanelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (selectedRegionId) sidePanelRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }, [selectedRegionId])

  if (!worldState) return null

  const player = worldState.entities[worldState.playerEntityId]
  const selectedEntity = selectedEntityId ? worldState.entities[selectedEntityId] : null
  const selectedRegion = selectedRegionId ? worldState.regions[selectedRegionId] : null
  const gameOver = isGameOver(worldState.turn)
  const year = campaignYear(worldState.turn)

  // Governments waiting for an answer, newest first.
  const waiting = Object.entries(worldState.sim?.talks ?? {}).filter(([id, t]) => t.unread && worldState.entities[id]).sort((a, b) => b[1].lastTurn - a[1].lastTurn)

  const pending = openDecisions(worldState)

  // Secondary actions: inline on wide windows, under "More" on narrow ones.
  const actions: TopBarAction[] = [
    ...(waiting.length ? [{ label: `Messages (${waiting.length})`, onClick: () => openTalk(waiting[0][0]), className: 'topbar-messages' }] : []),
    ...(pending.length ? [{ label: `Decisions (${pending.reduce((a, x) => a + x.n, 0)})`, onClick: () => (pending[0].tab === 'events' ? openEvent() : openHub(pending[0].tab, worldState.playerEntityId)), className: 'topbar-messages' }] : []),
    { label: `IGPT${worldState.igpt.autopilot ? ' (autopilot)' : ''}`, onClick: toggleIgpt, className: worldState.igpt.autopilot ? 'igpt-autopilot-on' : undefined },
    { label: 'World', onClick: () => openHub('timeline'), className: 'topbar-world' },
    { label: 'Talks', onClick: openTalks, className: 'topbar-talks' },
    { label: 'Standings', onClick: toggleStandings },
    { label: 'News', onClick: toggleNews },
    { label: 'Advisor', onClick: toggleAdvisor },
    { label: 'Save', onClick: () => void saveNow() },
    { label: 'Menu', onClick: returnToMenu },
  ]

  return (
    <div className="game-screen">
      <div className="top-bar">
        <div className="topbar-identity">
          <span className="color-swatch" style={{ background: player.mapColor }} />
          <span className={`fi fi-${player.flagCode}`} />
          <strong className="topbar-country">{player.name}</strong>
          <span className="turn-label">
            {formatGameDate(worldState.turn)}
            <span className="turn-year"> &middot; {gameOver ? 'Game over' : `Year ${year} of 100`} &middot; Turn {(worldState.turnsPlayed ?? 0) + 1}</span>
          </span>
        </div>
        <div className="spacer" />
        <AiStatusBadge />
        <div className="topbar-inline">
          {actions.map((a, i) => (
            <button key={i} onClick={a.onClick} className={a.className}>
              {a.label}
            </button>
          ))}
        </div>
        <TopBarMore actions={actions} />
        <select
          className="turn-length"
          value={turnLengthDays}
          onChange={(e) => setTurnLengthDays(Number(e.target.value))}
          disabled={busy || gameOver}
          title="How far the world advances when you end your turn. There is one event round every 3 days."
        >
          {TURN_LENGTH_OPTIONS.map((o) => (
            <option key={o.days} value={o.days}>
              {o.label} ({o.days / TICK_DAYS} event{o.days === TICK_DAYS ? '' : 's'})
            </option>
          ))}
        </select>
        <button className="primary" onClick={() => endTurn()} disabled={busy || gameOver}>
          {busy ? 'Simulating...' : gameOver ? 'Game Over' : 'End Turn'}
        </button>
      </div>
      <div className="game-body">
        <MapView
          worldState={worldState}
          selectedEntityId={selectedEntityId}
          selectedRegionId={selectedRegionId}
          onSelectEntity={selectEntity}
          onSelectRegion={selectRegionAndEntity}
          focusTarget={focusTarget}
          focusNonce={focusNonce}
          cameraTour={cameraTour}
          cameraTourNonce={cameraTourNonce}
          onUserCamera={cancelCameraTour}
        />
        <div className="side-panel" ref={sidePanelRef}>
          {selectedRegion && <RegionPanel region={selectedRegion} worldState={worldState} />}
          {selectedEntity && <EntityPanel entity={selectedEntity} />}
          <NewsPanel news={worldState.news} worldState={worldState} />
        </div>
      </div>
      <CommandConsole />
      <AdvisorPanel />
      <NewsFeedPanel />
      <TurnSummaryModal />
      <ActionLibrary />
      <EventDetailPanel />
      <StandingsModal />
      <IgptPanel />
      <WorldHub />
      <TalkWindow />
    </div>
  )
}
