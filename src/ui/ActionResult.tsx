import { useState } from 'react'
import type { ExecutedAction, StatChange, WorldState } from '@/domain/schemas'
import { buildReport, type ReportSection } from '@/command/actionReport'
import { fmtUsd } from './labels'

const STATUS: Record<ExecutedAction['status'], { label: string; icon: string }> = {
  executed: { label: 'Carried out', icon: '✓' },
  refused: { label: 'Refused', icon: '✕' },
  invalid: { label: 'Not possible', icon: '✕' },
  unsupported: { label: 'Not simulated', icon: 'i' },
}

const SECTION_ICONS: Record<ReportSection['id'], string> = {
  implementation: '⚙',
  economy: '$',
  military: '⛨',
  political: '⚖',
  international: '◎',
}

/** Statistics where a rise is bad news. */
const WORSE_WHEN_HIGHER = new Set(['unrest', 'debt', 'unemployment'])

function fmt(unit: StatChange['unit'], v: number): string {
  switch (unit) {
    case 'usd':
      return fmtUsd(v)
    case 'pct':
      return `${v.toFixed(1)}%`
    case 'pct_gdp':
      return `${v.toFixed(1)}% of GDP`
    case 'count':
      return Math.round(v).toLocaleString()
    default:
      return v.toFixed(1)
  }
}

function delta(c: StatChange): string {
  const d = c.after - c.before
  const sign = d > 0 ? '+' : d < 0 ? '−' : ''
  const a = Math.abs(d)
  switch (c.unit) {
    case 'usd':
      return `${sign}${fmtUsd(a)}`
    case 'count':
      return `${sign}${Math.round(a).toLocaleString()}`
    case 'pct':
    case 'pct_gdp':
      return `${sign}${a.toFixed(1)} pts`
    default:
      return `${sign}${a.toFixed(1)}`
  }
}

/** The detailed report of an order: one card per step, its outcome, then
 *  only the sections the simulation actually recorded something for. */
export function ActionResult({ executed, state, defaultOpen = true }: { executed: ExecutedAction[]; state: WorldState | null; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  if (!state) return null
  const reports = executed.map((e) => ({ e, r: buildReport(e, state) }))
  const hasDetail = reports.some(({ r }) => r.sections.length > 0)
  const name = (id: string) => state.entities[id]?.name ?? id
  return (
    <div className="action-result">
      {reports.map(({ e, r }) => (
        <div key={e.id} className={`ar-step ${e.status}`}>
          <div className="ar-head">
            <span className={`ar-status ${e.status}`} aria-label={STATUS[e.status].label}>
              {STATUS[e.status].icon}
            </span>
            <span className="ar-message">
              <strong className="ar-title">{r.title}</strong> <span className="ar-status-word">· {STATUS[e.status].label}</span>
              <span className="ar-text">{r.message}</span>
            </span>
          </div>
          {open &&
            r.sections.map((sec) => (
              <div key={sec.id} className={`ar-section ${sec.id}`}>
                <div className="ar-section-title">
                  <span className="ar-section-icon" aria-hidden>
                    {SECTION_ICONS[sec.id]}
                  </span>
                  {sec.title}
                </div>
                {sec.paragraphs.map((p) => (
                  <p key={p} className="ar-paragraph">
                    {p}
                  </p>
                ))}
                {sec.bullets.length > 0 && (
                  <ul className="ar-facts">
                    {sec.bullets.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                  </ul>
                )}
                {sec.changes.length > 0 && (
                  <table className="ar-changes">
                    <tbody>
                      {sec.changes.map((c) => (
                        <tr key={`${c.entityId}-${c.stat}`}>
                          <td className="ar-label">
                            {c.entityId !== e.actorId && <span className="ar-who">{name(c.entityId)} · </span>}
                            {c.label}
                          </td>
                          <td className="ar-before">{fmt(c.unit, c.before)}</td>
                          <td className="ar-arrow">→</td>
                          <td className="ar-after">{fmt(c.unit, c.after)}</td>
                          <td className={`ar-delta ${(c.after > c.before) !== WORSE_WHEN_HIGHER.has(c.stat) ? 'up' : 'down'}`}>{delta(c)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            ))}
        </div>
      ))}
      {hasDetail && (
        <button className="link-button ar-toggle" onClick={() => setOpen(!open)}>
          {open ? 'Hide report' : 'Show full report'}
        </button>
      )}
    </div>
  )
}
