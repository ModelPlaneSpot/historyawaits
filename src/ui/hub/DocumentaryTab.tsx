import { useEffect, useMemo, useState } from 'react'
import { formatShortGameDate } from '@/simulation/gameDate'
import { buildDocumentary, chapterYears } from '@/simulation/sim/documentary'
import { CountryPicker } from './common'
import type { TabProps } from './kit'
import { fmtCount, fmtUsd } from './format'

const fig = (field: string, v: number) => (field === 'debt_pct' ? `${v.toFixed(0)}%` : field === 'population' ? fmtCount(v) : field === 'influence' ? v.toFixed(0) : fmtUsd(v))
const STEP = 1800

/** The campaign retold in chapters, one scene after another. */
export function DocumentaryTab({ state, entityId, setEntityId }: TabProps) {
  const film = useMemo(() => buildDocumentary(state, entityId), [state, entityId])
  const [at, setAt] = useState(0)
  const [shown, setShown] = useState(99)
  const [playing, setPlaying] = useState(false)
  const chapter = Math.min(at, Math.max(0, film.length - 1))
  const c = film[chapter]
  const total = c?.events.length ?? 0
  useEffect(() => {
    if (!playing || !c) return
    const t = setTimeout(() => {
      if (shown < total) setShown(shown + 1)
      else if (chapter < film.length - 1) { setAt(chapter + 1); setShown(0) }
      else setPlaying(false)
    }, shown === 0 ? STEP * 1.5 : STEP + (shown >= total ? STEP : 0))
    return () => clearTimeout(t)
  }, [playing, shown, chapter, total, film.length, c])
  const go = (i: number) => { setAt(i); setShown(99); setPlaying(false) }
  const play = () => {
    if (playing) return setPlaying(false)
    const again = chapter === film.length - 1 && shown >= total
    if (again) setAt(0)
    if (shown >= total) setShown(0)
    setPlaying(true)
  }
  return (
    <div className="hub-sys hub-economy">
      <div className="hub-row">
        <CountryPicker state={state} value={entityId} onChange={(id) => { setEntityId(id); go(0) }} allLabel="The whole world" />
        {c && <button className="hub-btn primary" onClick={play}>{playing ? 'Pause' : 'Play the documentary'}</button>}
      </div>
      {!c ? <div className="hub-empty">The documentary starts after two months of history.</div> : (
        <>
          <div className="hub-subtabs hub-chapters">{film.map((x, i) => <button key={x.from} className={i === chapter ? 'on' : ''} onClick={() => go(i)}>{chapterYears(x)}</button>)}</div>
          <section className="hub-card hub-film" key={`${entityId}-${chapter}`}>
            <div className="hub-film-years">Chapter {chapter + 1} · {chapterYears(c)}</div>
            <h3>{c.title}</h3>
            <p>{c.intro}</p>
            {c.figures.length > 0 && (
              <div className="hub-tiles">
                {c.figures.map((f) => (
                  <div className="hub-tile" key={f.field}>
                    <div className="hub-tile-label">{f.label}</div>
                    <div className="hub-tile-value">{fig(f.field, f.to)}</div>
                    <div className="hub-tile-sub">from {fig(f.field, f.from)}</div>
                  </div>
                ))}
              </div>
            )}
            <ol className="hub-film-events">
              {c.events.slice(0, shown).map((h) => (
                <li key={h.id}>
                  <span className="hub-date">{formatShortGameDate(h.turn)}</span>
                  <div><strong>{h.title}</strong><p>{h.description}</p>{h.causes[0] && <p className="hub-muted">Why: {h.causes.slice(0, 2).join('; ')}</p>}</div>
                </li>
              ))}
            </ol>
            {total === 0 && <div className="hub-muted">Nothing of note was recorded.</div>}
          </section>
          <div className="hub-row">
            <button className="hub-btn" disabled={chapter === 0} onClick={() => go(chapter - 1)}>Previous chapter</button>
            <button className="hub-btn" disabled={chapter === film.length - 1} onClick={() => go(chapter + 1)}>Next chapter</button>
          </div>
        </>
      )}
    </div>
  )
}
