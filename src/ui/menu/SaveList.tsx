import { useEffect, useRef, useState } from 'react'
import type { SaveRecord } from '@/persistence/db'
import { formatGameDate, campaignYear, LEGACY_START_YEAR } from '@/simulation/gameDate'

const SAVED_AT = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** Saved games: whose country, where in the century, and when it was saved. */
export function SaveList({ saves, busy, onLoad, onDelete }: { saves: SaveRecord[]; busy: boolean; onLoad: (id: string) => void; onDelete: (id: string) => Promise<void> }) {
  const [confirming, setConfirming] = useState<SaveRecord | null>(null)

  if (saves.length === 0) {
    return <div className="save-empty">No saved games yet. Your game autosaves at the end of every turn.</div>
  }
  return (
    <>
      <ul className="save-list">
        {saves.map((save) => {
          const state = save.state
          const player = state?.entities?.[state.playerEntityId]
          const turn = state?.turn ?? 0
          // Each save is dated by its own campaign calendar.
          const startYear = state?.calendarStartYear ?? LEGACY_START_YEAR
          const year = campaignYear(turn, startYear)
          return (
            <li key={save.id} className="save-card">
              <div className="save-card-head">
                {player && <span className={`fi fi-${player.flagCode} save-card-flag`} />}
                <div className="save-card-title">
                  <div className="save-card-country">{player?.name ?? 'Unknown country'}</div>
                  <div className="save-card-name">
                    {save.name}
                    {save.isAutosave && <span className="save-badge">Autosave</span>}
                  </div>
                </div>
              </div>
              <div className="save-card-meta">
                <span>
                  {formatGameDate(turn, startYear)} · Year {year} of 100
                </span>
                <span className="save-card-saved">Saved {SAVED_AT.format(save.savedAt)}</span>
              </div>
              <div className="save-card-actions">
                <button className="primary" disabled={busy} onClick={() => onLoad(save.id)}>
                  Load game
                </button>
                <button className="danger-ghost" disabled={busy} onClick={() => setConfirming(save)}>
                  Delete
                </button>
              </div>
            </li>
          )
        })}
      </ul>
      {confirming && (
        <ConfirmDialog
          title="Delete saved game?"
          message={`"${confirming.name}"${confirming.state?.entities?.[confirming.state.playerEntityId] ? ` (${confirming.state.entities[confirming.state.playerEntityId].name})` : ''} will be permanently deleted. This can't be undone.`}
          confirmLabel="Delete"
          onCancel={() => setConfirming(null)}
          onConfirm={async () => {
            await onDelete(confirming.id)
            setConfirming(null)
          }}
        />
      )}
    </>
  )
}

function ConfirmDialog({ title, message, confirmLabel, onCancel, onConfirm }: { title: string; message: string; confirmLabel: string; onCancel: () => void; onConfirm: () => void }) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    cancelRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onCancel])
  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" onClick={(e) => e.stopPropagation()}>
        <h3 id="confirm-title">{title}</h3>
        <p>{message}</p>
        <div className="confirm-actions">
          <button ref={cancelRef} onClick={onCancel}>
            Cancel
          </button>
          <button className="danger" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
