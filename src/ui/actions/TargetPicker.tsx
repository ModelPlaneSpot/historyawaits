import { useMemo, useState } from 'react'
import type { WorldEntity, WorldState } from '@/domain/schemas'
import { CONTINENTS, continentOf, type Continent } from '@/simulation/newGame'

/** Country selector for actions with a target: search, continent filter,
 *  flags; single or multiple selection. Nothing is ever pre-selected. */
export function TargetPicker({
  state,
  player,
  multi,
  selectedIds,
  onChange,
  filter,
  emptyHint,
}: {
  state: WorldState
  player: WorldEntity
  multi: boolean
  selectedIds: string[]
  onChange: (ids: string[]) => void
  filter?: (candidate: WorldEntity, state: WorldState, player: WorldEntity) => boolean
  emptyHint?: string
}) {
  const [query, setQuery] = useState('')
  const [continent, setContinent] = useState<Continent | null>(null)

  const candidates = useMemo(
    () =>
      Object.values(state.entities)
        .filter((e) => e.id !== player.id && e.territoryRegionIds.length > 0 && (!filter || filter(e, state, player)))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [state, player, filter],
  )
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return candidates.filter((e) => (!continent || continentOf(e) === continent) && (!q || e.name.toLowerCase().includes(q)))
  }, [candidates, query, continent])

  const toggle = (id: string) => {
    if (multi) onChange(selectedIds.includes(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id])
    else onChange(selectedIds[0] === id ? [] : [id])
  }

  if (candidates.length === 0) return <div className="al-empty">{emptyHint ?? 'No eligible countries.'}</div>

  return (
    <div className="target-picker">
      <div className="target-selected" aria-live="polite">
        {selectedIds.length === 0 ? (
          <span className="dim">{multi ? 'No countries selected -- choose one or more below.' : 'No country selected -- choose one below.'}</span>
        ) : (
          selectedIds.map((id) => {
            const e = state.entities[id]
            return (
              <button key={id} className="target-chip" onClick={() => toggle(id)} title="Remove">
                <span className={`fi fi-${e?.flagCode}`} /> {e?.name ?? id} ×
              </button>
            )
          })
        )}
      </div>
      <input className="target-search" placeholder="Search countries..." value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search target countries" />
      <div className="continent-filters compact" role="group" aria-label="Filter by continent">
        <button className={`chip${continent === null ? ' active' : ''}`} onClick={() => setContinent(null)}>
          All
        </button>
        {CONTINENTS.map((c) => (
          <button key={c} className={`chip${continent === c ? ' active' : ''}`} onClick={() => setContinent(continent === c ? null : c)}>
            {c}
          </button>
        ))}
      </div>
      <div className="target-list" role="listbox" aria-multiselectable={multi} aria-label="Target countries">
        {shown.map((e) => {
          const selected = selectedIds.includes(e.id)
          return (
            <button key={e.id} role="option" aria-selected={selected} className={`target-row${selected ? ' selected' : ''}`} onClick={() => toggle(e.id)}>
              <span className={`target-check${multi ? ' multi' : ''}`} aria-hidden>
                {selected ? '✓' : ''}
              </span>
              <span className={`fi fi-${e.flagCode} entity-picker-flag`} />
              <span className="entity-picker-name">{e.name}</span>
            </button>
          )
        })}
        {shown.length === 0 && <div className="al-empty">No countries match.</div>}
      </div>
    </div>
  )
}
