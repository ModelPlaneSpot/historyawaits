import { useState } from 'react'
import type { WorldState } from '@/domain/schemas'
import { useCinema } from '@/state/cinemaStore'
import { usePreferences, type CinemaSpeed } from '@/state/preferences'

/** The notice of the marker the camera has reached, with the controls of
 *  the tour: one notice at a time, at the bottom of the map. */
export function CinemaNotice({ worldState }: { worldState: WorldState }) {
  const { queue, index, phase, spotlight, hidden } = useCinema()
  const { pause, resume, skip, stop, focus } = useCinema.getState()
  const prefs = usePreferences()
  const [settings, setSettings] = useState(false)
  if (phase === 'idle' || phase === 'waiting' || index < 0) return null
  const item = queue[index]
  if (!item) return null
  const here = spotlight?.id === item.marker.id && !hidden.has(item.marker.id)
  const flag = worldState.entities[item.marker.ownerId]?.flagCode
  return (
    <div className="cine" role="status" aria-live="polite">
      <div className={`cine-card cine-p${item.priority}${here ? ' in' : ''}`}>
        <button className="cine-body" onClick={() => focus(index)} title="Show it on the map">
          <div className="cine-kicker">
            {flag && <span className={`fi fi-${flag}`} />} <strong>{item.country}</strong>
            <span className="cine-cat">{item.category}</span>
            <span className="cine-place">{item.place}</span>
          </div>
          <div className="cine-title">{item.text}</div>
          <div className="cine-text">{item.detail}</div>
        </button>
        <div className="cine-bar">
          <span className="cine-count">{index + 1} of {queue.length}</span>
          <span className="cine-dots" aria-label="New on the map this turn">
            {queue.map((q, i) => (
              <button key={q.key} className={`cine-dot cine-p${q.priority}${i === index ? ' on' : ''}${i < index ? ' seen' : ''}`} onClick={() => focus(i)} title={`${q.country}: ${q.category}, ${q.place}`} aria-label={`${i + 1}: ${q.country}, ${q.category}`} />
            ))}
          </span>
          {phase === 'paused' ? <button className="cine-btn" onClick={resume}>Play</button> : <button className="cine-btn" onClick={pause}>Pause</button>}
          <button className="cine-btn" onClick={skip}>{index + 1 < queue.length ? 'Skip' : 'Finish'}</button>
          {index + 1 < queue.length && <button className="cine-btn" onClick={stop} title="Show everything at once and stop the camera">Skip all</button>}
          <button className="cine-btn cine-gear" onClick={() => setSettings(!settings)} aria-expanded={settings} title="Settings">⚙</button>
        </div>
        {settings && (
          <div className="cine-settings">
            <label><input type="checkbox" checked={prefs.cinematic} onChange={(e) => { prefs.change({ cinematic: e.target.checked }); if (!e.target.checked) stop() }} /> Fly to new markers after each turn</label>
            <label>Speed{' '}
              <select value={prefs.cinemaSpeed} onChange={(e) => prefs.change({ cinemaSpeed: e.target.value as CinemaSpeed })}>
                <option value="slow">Slow</option>
                <option value="normal">Normal</option>
                <option value="fast">Fast</option>
              </select>
            </label>
            <label><input type="checkbox" checked={prefs.cinemaAll} onChange={(e) => prefs.change({ cinemaAll: e.target.checked })} /> Play through all of them (otherwise only the first)</label>
          </div>
        )}
      </div>
    </div>
  )
}
