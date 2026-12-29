import { useEffect, useMemo, useState } from 'react'
import { CONTINENTS, getStartingEntity, listPlayableEntities, type Continent } from '@/simulation/newGame'
import { useGameStore } from '@/state/gameStore'
import { deleteSave } from '@/persistence/db'
import { CountryPreview } from './menu/CountryPreview'
import { SaveList } from './menu/SaveList'
import { AccountChip, CampaignLibrary, SignInPrompt } from './cloud/Cloud'
import { useCloud } from '@/cloud/cloud'

/** The website's "Play as …" button opens /play?country=BRA. */
function countryFromLink(): string | null {
  const id = new URLSearchParams(location.search).get('country')
  return id && getStartingEntity(id) ? id : null
}

export function MainMenu() {
  const [query, setQuery] = useState('')
  const [continent, setContinent] = useState<Continent | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(countryFromLink)
  const startNewGame = useGameStore((s) => s.startNewGame)
  const continueFromSave = useGameStore((s) => s.continueFromSave)
  const refreshSaves = useGameStore((s) => s.refreshSaves)
  const saves = useGameStore((s) => s.saves)
  const busy = useGameStore((s) => s.busy)
  const calendar = useGameStore((s) => s.calendar)
  const refreshCalendar = useGameStore((s) => s.refreshCalendar)
  const signedIn = useCloud((s) => s.status === 'signed-in')

  useEffect(() => {
    refreshSaves()
    refreshCalendar()
  }, [refreshSaves, refreshCalendar])

  const entities = useMemo(() => listPlayableEntities(), [])
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return entities.filter((e) => (!continent || e.continent === continent) && (!q || e.name.toLowerCase().includes(q)))
  }, [entities, query, continent])
  const selected = useMemo(() => (selectedId ? getStartingEntity(selectedId) : null), [selectedId])

  const start = (id: string) => {
    if (!busy) startNewGame(id)
  }

  return (
    <div className="main-menu">
      <div className="main-menu-card">
        <header className="main-menu-header">
          <div className="main-menu-account">
            <AccountChip />
          </div>
          <div className="main-menu-title">HISTORY AWAITS</div>
          <div className="main-menu-subtitle">
            A world simulation. Command your nation with natural language -- a local AI model, running entirely in your browser, translates it into action.
          </div>
        </header>

        <div className="main-menu-layout">
          <section className="menu-section menu-new-game" aria-labelledby="new-game-heading">
            <h3 id="new-game-heading" className="menu-section-title menu-title-row">
              <span>New Game</span>
              <span className="campaign-window" title="New campaigns start on January 1 of the current window and run for 100 years. The window moves forward every December 1. Saved campaigns keep their own dates.">
                Campaign {calendar.startYear}–{calendar.endYear}
              </span>
            </h3>
            <div className="new-game-body">
              <div className="country-select">
                <input className="country-search" placeholder="Search countries..." value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search countries" />
                <div className="continent-filters" role="group" aria-label="Filter by continent">
                  <button className={`chip${continent === null ? ' active' : ''}`} aria-pressed={continent === null} onClick={() => setContinent(null)}>
                    All
                  </button>
                  {CONTINENTS.map((c) => (
                    <button key={c} className={`chip${continent === c ? ' active' : ''}`} aria-pressed={continent === c} onClick={() => setContinent(continent === c ? null : c)}>
                      {c}
                    </button>
                  ))}
                </div>
                <div className="entity-picker" role="listbox" aria-label="Countries">
                  {filtered.map((entity) => (
                    <button
                      key={entity.id}
                      role="option"
                      aria-selected={entity.id === selectedId}
                      className={`entity-picker-row${entity.id === selectedId ? ' selected' : ''}`}
                      onClick={() => setSelectedId(entity.id)}
                      onDoubleClick={() => start(entity.id)}
                    >
                      <span className={`fi fi-${entity.flagCode} entity-picker-flag`} />
                      <span className="entity-picker-name">{entity.name}</span>
                      {entity.kind === 'disputed_entity' && <span className="kind-tag">disputed</span>}
                    </button>
                  ))}
                  {filtered.length === 0 && <div className="entity-picker-empty">No countries match.</div>}
                </div>
                <div className="entity-picker-count">
                  {filtered.length} of {entities.length} countries
                </div>
              </div>
              <CountryPreview entity={selected} busy={busy} startYear={calendar.startYear} onStart={() => selectedId && start(selectedId)} />
            </div>
          </section>

          <section className="menu-section menu-continue" aria-labelledby="continue-heading">
            <h3 id="continue-heading" className="menu-section-title">
              {signedIn ? 'Your campaigns' : 'Continue'}
            </h3>
            <SignInPrompt />
            {signedIn ? <CampaignLibrary saves={saves} /> : <SaveList
              saves={saves}
              busy={busy}
              onLoad={(id) => !busy && continueFromSave(id)}
              onDelete={async (id) => {
                await deleteSave(id)
                await refreshSaves()
              }}
            />}
          </section>
        </div>
      </div>
    </div>
  )
}
