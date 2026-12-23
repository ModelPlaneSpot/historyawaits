import { useRef, useState } from 'react'
import { useGameStore } from '@/state/gameStore'
import { ActionIcon } from './actions/ActionIcon'
import { ActionResult } from './ActionResult'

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
    <div className="command-console">
      <div className="command-log" ref={logRef}>
        {log.map((entry) => (
          <div key={entry.id} className={`command-log-entry ${entry.kind}`}>
            {entry.kind === 'player' ? '> ' : ''}
            {entry.executed && entry.executed.length > 0 ? <ActionResult executed={entry.executed} state={worldState} /> : entry.text}
            {entry.source === 'ai' && <span style={{ color: 'var(--text-dim)' }}> (AI)</span>}
            {entry.source === 'igpt' && <span style={{ color: 'var(--text-dim)' }}> (IGPT)</span>}
            {entry.source === 'library' && entry.kind === 'player' && <span style={{ color: 'var(--text-dim)' }}> (action library)</span>}
          </div>
        ))}
      </div>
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
          onChange={(e) => handleChange(e.target.value)}
          placeholder='Talk to your government, or type / for the action library'
        />
        <button type="submit" className="primary">
          Send
        </button>
      </form>
    </div>
  )
}
