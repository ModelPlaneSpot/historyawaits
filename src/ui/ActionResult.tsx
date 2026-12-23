import type { ExecutedAction, StatChange, WorldState } from '@/domain/schemas'
import { fmtUsd } from './labels'

const STATUS: Record<ExecutedAction['status'], { label: string; icon: string }> = {
  executed: { label: 'Carried out', icon: '✓' },
  refused: { label: 'Refused', icon: '✕' },
  invalid: { label: 'Not possible', icon: '✕' },
  unsupported: { label: 'Not simulated', icon: 'i' },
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

/** A command result as the simulation measured it: one block per step with
 *  its outcome, what came into force, and every statistic that moved. */
export function ActionResult({ executed, state }: { executed: ExecutedAction[]; state: WorldState | null }) {
  const name = (id: string) => state?.entities[id]?.name ?? id
  return (
    <div className="action-result">
      {executed.map((e) => (
        <div key={e.id} className={`ar-step ${e.status}`}>
          <div className="ar-head">
            <span className={`ar-status ${e.status}`} aria-label={STATUS[e.status].label}>
              {STATUS[e.status].icon}
            </span>
            <span className="ar-message">{e.message}</span>
          </div>
          {(e.facts?.length ?? 0) > 0 && (
            <ul className="ar-facts">
              {e.facts!.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          )}
          {e.changes.length > 0 && (
            <table className="ar-changes">
              <tbody>
                {e.changes.map((c) => (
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
  )
}
