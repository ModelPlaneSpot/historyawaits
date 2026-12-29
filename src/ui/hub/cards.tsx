import type { ReactNode } from 'react'
import type { WorldState } from '@/domain/schemas'
import { CountryChip } from './common'

/** Building blocks of the newer pages of the World window. */
export const Meter = ({ label, value, hint, word }: { label: string; value: number; hint?: string; word?: string }) => (
  <div className="wo-meter" title={hint}>
    <span className="wo-meter-label">{label}</span>
    <span className="hub-bar" role="img" aria-label={`${label}: ${Math.round(value)} of 100`}><div style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></span>
    <span className="num">{word ?? Math.round(value)}</span>
  </div>
)
export const Card = ({ title, note, children, id }: { title: string; note?: string; children: ReactNode; id?: string }) => (
  <section className="hub-card" data-card={id}>
    <div className="hub-card-title">{title}</div>
    {note && <p className="hub-muted wo-note">{note}</p>}
    {children}
  </section>
)
export const Chips = ({ state, ids, max = 12 }: { state: WorldState; ids: string[]; max?: number }) => <div className="hub-chips">{ids.slice(0, max).map((id) => <CountryChip key={id} state={state} id={id} />)}{ids.length > max && <span className="hub-muted">and {ids.length - max} more</span>}</div>
export const Btn = ({ label, onClick, on }: { label: string; onClick: () => void; on?: boolean }) => <button className="hub-btn" aria-pressed={on} onClick={onClick}>{label}</button>
/** A table with a heading row; cells of `num` columns are right-aligned. */
export function Table({ head, rows, num = [], me }: { head: string[]; rows: { key: string; cells: ReactNode[]; mine?: boolean }[]; num?: number[]; me?: string }) {
  return (
    <div className="hub-table-wrap"><table className="hub-table">
      <thead><tr>{head.map((h, i) => <th key={h} className={num.includes(i) ? 'num' : undefined}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r) => <tr key={r.key} className={r.mine || r.key === me ? 'is-player' : undefined}>{r.cells.map((c, i) => <td key={i} className={num.includes(i) ? 'num' : undefined}>{c}</td>)}</tr>)}</tbody>
    </table></div>
  )
}
export const Empty = ({ text }: { text: string }) => <span className="hub-muted">{text}</span>
/** For, against and abstained as one bar with the numbers beside it. */
export function VoteBar({ yes, no, abstain }: { yes: number; no: number; abstain: number }) {
  const sum = Math.max(1, yes + no + abstain)
  return (
    <div className="vote">
      <div className="vote-bar" role="img" aria-label={`${yes} for, ${no} against, ${abstain} abstained`}>
        <i className="for" style={{ width: `${(yes / sum) * 100}%` }} /><i className="against" style={{ width: `${(no / sum) * 100}%` }} /><i className="abstain" style={{ width: `${(abstain / sum) * 100}%` }} />
      </div>
      <div className="vote-key"><span className="for">{yes} for</span><span className="against">{no} against</span><span className="abstain">{abstain} abstained</span></div>
    </div>
  )
}
