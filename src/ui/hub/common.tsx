import { useMemo, useState } from 'react'
import type { WorldState } from '@/domain/schemas'
import { useGameStore } from '@/state/gameStore'
import { isAlive } from '@/igpt/context'

/** A country's flag and name; clicking it shows the country on the map. */
export function CountryChip({ state, id, label }: { state: WorldState; id: string; label?: string }) {
  const goToCountry = useGameStore((s) => s.goToCountry)
  const e = state.entities[id]
  if (!e) return null
  return (
    <button className="hub-chip" onClick={() => goToCountry(id)} title={`Show ${e.name} on the map`}>
      <span className={`fi fi-${e.flagCode}`} /> {label ?? e.name}
    </button>
  )
}

/** Searchable country dropdown ("Whole world" = null). */
export function CountryPicker({ state, value, onChange, allLabel, includeDead = true }: { state: WorldState; value: string | null; onChange: (id: string | null) => void; allLabel?: string; includeDead?: boolean }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const list = useMemo(
    () =>
      Object.values(state.entities)
        .filter((e) => includeDead || isAlive(e))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [state.entities, includeDead],
  )
  const shown = q ? list.filter((e) => e.name.toLowerCase().includes(q.toLowerCase())) : list
  const current = value ? state.entities[value] : null
  return (
    <div className="hub-picker">
      <button className="hub-picker-btn" onClick={() => setOpen((o) => !o)}>
        {current ? (
          <>
            <span className={`fi fi-${current.flagCode}`} /> {current.name}
          </>
        ) : (
          (allLabel ?? 'Choose a country')
        )}{' '}
        ▾
      </button>
      {open && (
        <div className="hub-picker-pop">
          <input autoFocus placeholder="Search countries…" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="hub-picker-list">
            {allLabel && (
              <button
                onClick={() => {
                  onChange(null)
                  setOpen(false)
                }}
              >
                {allLabel}
              </button>
            )}
            {shown.map((e) => (
              <button
                key={e.id}
                className={e.id === value ? 'on' : ''}
                onClick={() => {
                  onChange(e.id)
                  setOpen(false)
                  setQ('')
                }}
              >
                <span className={`fi fi-${e.flagCode}`} /> {e.name}
                {e.id === state.playerEntityId ? ' (you)' : ''}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
