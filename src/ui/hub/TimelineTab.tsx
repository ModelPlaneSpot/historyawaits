import { useMemo, useState } from 'react'
import type { HistoryCategory, HistoryRecord, NewsImportance, WorldState } from '@/domain/schemas'
import { HISTORY_CATEGORY_LABELS } from '@/simulation/sim'
import { campaignYear, formatGameDate } from '@/simulation/gameDate'
import { CountryChip, CountryPicker } from './common'
import { LookBack } from './LookBack'

const IMPORTANCE_RANK: Record<NewsImportance, number> = { minor: 0, medium: 1, major: 2, critical: 3 }
const PAGE = 150

/** Searchable record of everything that has happened in the campaign: the
 *  whole world or one country, filtered by category, importance and years. */
export function TimelineTab({ state, entityId, setEntityId }: { state: WorldState; entityId: string | null; setEntityId: (id: string | null) => void }) {
  const [category, setCategory] = useState<HistoryCategory | 'all'>('all')
  const [minImportance, setMinImportance] = useState<NewsImportance>('medium')
  const [query, setQuery] = useState('')
  const [fromYear, setFromYear] = useState(1)
  const [toYear, setToYear] = useState(100)
  const [limit, setLimit] = useState(PAGE)
  const [openId, setOpenId] = useState<string | null>(null)
  const [view, setView] = useState<'events' | 'back'>('events')
  const history = useMemo(() => state.sim?.history ?? [], [state.sim?.history])
  const byId = useMemo(() => new Map(history.map((h) => [h.id, h])), [history])
  const lastYear = campaignYear(state.turn)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const out: HistoryRecord[] = []
    for (let i = history.length - 1; i >= 0; i--) {
      const h = history[i]
      if (entityId && !h.entityIds.includes(entityId)) continue
      if (category !== 'all' && h.category !== category) continue
      if (IMPORTANCE_RANK[h.importance] < IMPORTANCE_RANK[minImportance]) continue
      const y = campaignYear(h.turn)
      if (y < fromYear || y > toYear) continue
      if (q && !(h.title.toLowerCase().includes(q) || h.description.toLowerCase().includes(q))) continue
      out.push(h)
    }
    return out
  }, [history, entityId, category, minImportance, query, fromYear, toYear])

  const counts = useMemo(() => {
    const c: Partial<Record<HistoryCategory, number>> = {}
    for (const h of history) if (!entityId || h.entityIds.includes(entityId)) c[h.category] = (c[h.category] ?? 0) + 1
    return c
  }, [history, entityId])

  const years = Array.from({ length: Math.max(1, lastYear) }, (_, i) => i + 1)
  // Major and critical events by year, for the strip: this country and category, every year.
  const perYear = useMemo(() => {
    const c = new Array<number>(Math.max(1, lastYear)).fill(0)
    for (const h of history) {
      if (IMPORTANCE_RANK[h.importance] < 2 || (entityId && !h.entityIds.includes(entityId)) || (category !== 'all' && h.category !== category)) continue
      const y = campaignYear(h.turn)
      if (y >= 1 && y <= c.length) c[y - 1]++
    }
    return c
  }, [history, entityId, category, lastYear])
  const peak = Math.max(1, ...perYear)
  const oneYear = fromYear === toYear ? fromYear : null
  const showYear = (y: number | null) => { setFromYear(y ?? 1); setToYear(y ?? 100); setLimit(PAGE) }
  // The defining moments: critical events, newest first.
  const moments = useMemo(() => history.filter((h) => h.importance === 'critical' && (!entityId || h.entityIds.includes(entityId))).slice(-8).reverse(), [history, entityId])
  const openMoment = (h: HistoryRecord) => { const y = campaignYear(h.turn); setFromYear(y); setToYear(y); setCategory('all'); setQuery(''); setMinImportance('minor'); setOpenId(h.id); setLimit(5000) }
  let lastHeader = ''

  const pick = (
    <>
      <CountryPicker state={state} value={entityId} onChange={setEntityId} allLabel="Whole world" />
      <button className="hub-btn" aria-pressed={view === 'events'} onClick={() => setView('events')}>All events</button>
      <button className="hub-btn" aria-pressed={view === 'back'} onClick={() => setView('back')}>Look back</button>
    </>
  )
  if (view === 'back') return <div className="hub-tab"><div className="hub-filters">{pick}</div><LookBack state={state} id={entityId} /></div>

  return (
    <div className="hub-tab">
      <div className="hub-filters">
        {pick}
        <select value={category} onChange={(e) => setCategory(e.target.value as HistoryCategory | 'all')}>
          <option value="all">All categories</option>
          {(Object.keys(HISTORY_CATEGORY_LABELS) as HistoryCategory[]).map((c) => (
            <option key={c} value={c}>
              {HISTORY_CATEGORY_LABELS[c]} ({counts[c] ?? 0})
            </option>
          ))}
        </select>
        <select value={minImportance} onChange={(e) => setMinImportance(e.target.value as NewsImportance)}>
          <option value="minor">All events</option>
          <option value="medium">Notable and up</option>
          <option value="major">Major only</option>
          <option value="critical">Critical only</option>
        </select>
        <label className="hub-range">
          Years
          <select value={fromYear} onChange={(e) => setFromYear(Number(e.target.value))}>
            {years.map((y) => (
              <option key={y} value={y}>
                {formatYear(state, y)}
              </option>
            ))}
          </select>
          –
          <select value={Math.min(toYear, lastYear)} onChange={(e) => setToYear(Number(e.target.value))}>
            {years.map((y) => (
              <option key={y} value={y}>
                {formatYear(state, y)}
              </option>
            ))}
          </select>
        </label>
        <input className="hub-search" placeholder="Search events…" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {moments.length > 0 && (
        <div className="tl-moments">
          <span className="hub-muted">Defining moments</span>
          {moments.map((h) => <button key={h.id} className="tl-moment" onClick={() => openMoment(h)} title={h.description}><span className="hub-muted">{formatYear(state, campaignYear(h.turn))}</span> {h.title}</button>)}
        </div>
      )}
      {lastYear > 1 && (
        <div className="tl-strip" role="group" aria-label="Major events by year">
          {perYear.map((n, i) => (
            <button key={i} className={`tl-year${oneYear === i + 1 ? ' on' : ''}`} onClick={() => showYear(oneYear === i + 1 ? null : i + 1)} title={`${formatYear(state, i + 1)}: ${n} major ${n === 1 ? 'event' : 'events'}`} aria-label={`${formatYear(state, i + 1)}, ${n} major events`}>
              <span style={{ height: `${Math.max(4, (n / peak) * 100)}%` }} />
            </button>
          ))}
          <div className="tl-strip-axis"><span>{formatYear(state, 1)}</span><span className="hub-muted">Major events each year: click a year to read it</span><span>{formatYear(state, lastYear)}</span></div>
          {oneYear && <button className="hub-btn tl-all" onClick={() => showYear(null)}>All years</button>}
        </div>
      )}
      <div className="hub-count">
        {filtered.length.toLocaleString()} {filtered.length === 1 ? 'event' : 'events'}
        {entityId ? ` involving ${state.entities[entityId]?.name ?? entityId}` : ' worldwide'} since {formatGameDate(0)}
      </div>
      <div className="hub-scroll">
        {filtered.length === 0 && <div className="hub-empty">Nothing recorded matches these filters yet.</div>}
        {filtered.slice(0, limit).map((h) => {
          const header = formatGameDate(h.turn).replace(/^\w+ \d+, /, '')
          const showHeader = header !== lastHeader
          lastHeader = header
          const open = openId === h.id
          return (
            <div key={h.id}>
              {showHeader && <div className="hub-year">{header}</div>}
              <div className={`hub-record imp-${h.importance} ${open ? 'open' : ''}`} onClick={() => setOpenId(open ? null : h.id)}>
                <div className="hub-record-head">
                  <span className="hub-date">{formatGameDate(h.turn)}</span>
                  <span className={`hub-cat cat-${h.category}`}>{HISTORY_CATEGORY_LABELS[h.category]}</span>
                  <span className="hub-record-title">{h.title}</span>
                </div>
                {open && (
                  <div className="hub-record-body" onClick={(e) => e.stopPropagation()}>
                    <p>{h.description}</p>
                    {h.causes.length > 0 && (
                      <div className="hub-kv">
                        <strong>Causes</strong>
                        <ul>
                          {h.causes.map((c, i) => (
                            <li key={i}>{c}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {h.consequences.length > 0 && (
                      <div className="hub-kv">
                        <strong>Consequences</strong>
                        <ul>
                          {h.consequences.map((c, i) => (
                            <li key={i}>{c}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {h.relatedIds.length > 0 && (
                      <div className="hub-kv">
                        <strong>Related events</strong>
                        <ul>
                          {h.relatedIds.map((id) => {
                            const r = byId.get(id)
                            return r ? (
                              <li key={id}>
                                <button className="hub-link" onClick={() => setOpenId(id)}>
                                  {formatGameDate(r.turn)}: {r.title}
                                </button>
                              </li>
                            ) : null
                          })}
                        </ul>
                      </div>
                    )}
                    <div className="hub-chips">
                      {h.entityIds.map((id) => (
                        <CountryChip key={id} state={state} id={id} />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )
        })}
        {filtered.length > limit && (
          <button className="hub-more" onClick={() => setLimit((l) => l + PAGE)}>
            Show {Math.min(PAGE, filtered.length - limit)} more
          </button>
        )}
      </div>
    </div>
  )
}

function formatYear(state: WorldState, y: number): string {
  return String((state.calendarStartYear ?? 2026) + y - 1)
}
