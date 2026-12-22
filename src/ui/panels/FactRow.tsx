import type { ReactNode } from 'react'

/** A labeled fact whose value can be a long sentence (cities, terrain, bases),
 *  so the value sits under the label instead of beside it like a stat-row.
 *  An empty value reads "Not listed in source" rather than inventing one. */
export function FactRow({ label, scope, children }: { label: string; scope?: string; children: ReactNode }) {
  const empty = children === null || children === undefined || children === '' || children === false
  return (
    <div className="fact-row">
      <div className="fact-label">
        {label}
        {scope && <span className="fact-scope">{scope}</span>}
      </div>
      <div className={`fact-value ${empty ? 'empty' : ''}`}>{empty ? 'Not listed in source' : children}</div>
    </div>
  )
}
