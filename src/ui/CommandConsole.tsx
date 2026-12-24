import { useEffect, useRef, useState } from 'react'
import { useGameStore } from '@/state/gameStore'
import { ActionIcon } from './actions/ActionIcon'
import { ActionResult } from './ActionResult'
import { DispatchCard } from './DispatchCard'

export function CommandConsole() {
  const [input, setInput] = useState('')
  const log = useGameStore((s) => s.log)
  const submitCommand = useGameStore((s) => s.submitCommand)
  const pendingCommand = useGameStore((s) => s.pendingCommand)
  const confirmPendingCommand = useGameStore((s) => s.confirmPendingCommand)
  const cancelPendingCommand = useGameStore((s) => s.cancelPendingCommand)
  const logRef = useRef<HTMLDivElement>(null)
  const setLibraryOpen = useGameStore((s) => s.setLibraryOpen)
  const worldState = useGameStore((s) => s.worldState)
  const busy = useGameStore((s) => s.busy)
  const autoAdvanceDays = useGameStore((s) => s.autoAdvanceDays)
  const setAutoAdvanceDays = useGameStore((s) => s.setAutoAdvanceDays)
  const focusOn = useGameStore((s) => s.focusOn)
  const [expanded, setExpanded] = useState(false)
  const lastResultId = [...log].reverse().find((e) => e.executed?.length)?.id

  // Keep the newest entry in view.
  useEffect(() => {
    requestAnimationFrame(() => logRef.current?.scrollTo({ top: logRef.current.scrollHeight }))
  }, [log.length])

  /** Typing a lone '/' (or sending /starter) opens the action library. */
  function handleChange(value: string) {
    if (value === '/') {
      setInput('')
      setLibraryOpen(true)
      return
    }
    setInput(value)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const text = input.trim()
    if (!text) return
    setInput('')
    if (/^\/(starter|actions?)\b/i.test(text) || text === '/') {
      setLibraryOpen(true)
      return
    }
    await submitCommand(text)
    requestAnimationFrame(() => {
      logRef.current?.scrollTo({ top: logRef.current.scrollHeight })
    })
  }

  async function handleConfirm() {
    await confirmPendingCommand()
    requestAnimationFrame(() => {
      logRef.current?.scrollTo({ top: logRef.current.scrollHeight })
    })
  }

  return (
    <div className={`command-console${expanded ? ' expanded' : ''}`}>
      <button type="button" className="console-expand link-button" onClick={() => setExpanded(!expanded)} aria-pressed={expanded}>
        {expanded ? 'Shrink reports ▾' : 'Enlarge reports ▴'}
      </button>
      <div className="command-log" ref={logRef}>
        {log.map((entry) => (
          <div key={entry.id} className={`command-log-entry ${entry.kind}`}>
            {entry.kind === 'player' ? '> ' : ''}
            {entry.dispatch && entry.executed?.length ? (
              <DispatchCard
                dispatch={entry.dispatch}
                status={entry.executed.some((e) => e.status === 'executed') ? 'executed' : entry.executed.some((e) => e.status === 'refused') ? 'refused' : 'invalid'}
                figures={<ActionResult executed={entry.executed} state={worldState} defaultOpen />}
                defaultFiguresOpen={false}
                key={entry.id === lastResultId ? 'latest' : entry.id}
              />
            ) : entry.executed && entry.executed.length > 0 ? (
              <ActionResult executed={entry.executed} state={worldState} defaultOpen={entry.id === lastResultId} />
            ) : entry.kind === 'turn' ? (
              <div className="turn-entry">
                <div className="turn-line">⏱ {entry.text}</div>
                {entry.events && entry.events.length > 0 && (
                  <ul className="turn-events">
                    {entry.events.map((ev) => {
                      const first = worldState?.entities[ev.entityIds[0]]
                      return (
                        <li key={ev.id}>
                          <button className={`turn-event ${ev.importance}`} onClick={() => first && focusOn({ entityId: first.id, regionId: null })} title="Show on the map">
                            {first && <span className={`fi fi-${first.flagCode}`} />} {ev.headline}
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            ) : (
              entry.text
            )}
            {entry.source === 'ai' && <span style={{ color: 'var(--text-dim)' }}> (AI)</span>}
            {entry.source === 'igpt' && <span style={{ color: 'var(--text-dim)' }}> (IGPT)</span>}
            {entry.source === 'library' && entry.kind === 'player' && <span style={{ color: 'var(--text-dim)' }}> (action library)</span>}
          </div>
        ))}
      </div>
      {busy && <div className="processing-row" role="status">Processing: carrying out the order, then advancing the world...</div>}
      {pendingCommand && (
        <div className="pending-command-row">
          <span>
            Interpreted as: <strong>{pendingCommand.summary}</strong>
          </span>
          <div className="pending-command-actions">
            <button className="primary" onClick={handleConfirm}>
              Confirm
            </button>
            <button onClick={cancelPendingCommand}>Cancel</button>
          </div>
        </div>
      )}
      <form className="command-input-row" onSubmit={handleSubmit}>
        <button type="button" className="library-button" onClick={() => setLibraryOpen(true)} title="Action library (/starter)" aria-label="Open action library">
          <ActionIcon name="scroll" />
          <span className="library-button-label">Actions</span>
        </button>
        <input
          value={input}
          disabled={busy}
          onChange={(e) => handleChange(e.target.value)}
          placeholder={busy ? 'Processing order and advancing the world...' : 'Talk to your government, or type / for the action library'}
        />
        <select className="auto-advance" value={autoAdvanceDays} onChange={(e) => setAutoAdvanceDays(Number(e.target.value))} title="How much time passes automatically after each order that is carried out" aria-label="Time after each order">
          <option value={0}>No time passes</option>
          <option value={3}>+3 days / order</option>
          <option value={30}>+30 days / order</option>
        </select>
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Working...' : 'Send'}
        </button>
      </form>
    </div>
  )
}
