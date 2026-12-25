import type { WorldState } from '@/domain/schemas'
import { formatGameDate, turnToDate } from '@/simulation/gameDate'
import { METRICS, SNAPSHOT_FIELDS, snapshotValue } from '@/simulation/sim/rankings'
import { isAlive } from '@/igpt/context'

/** Files made from the live simulation: the same figures the game shows. */
const cell = (v: unknown): string => {
  let s = typeof v === 'number' ? (Number.isFinite(v) ? String(Math.round(v * 1000) / 1000) : '') : String(v ?? '')
  // A spreadsheet would run text that starts like a formula.
  if (typeof v === 'string' && /^[=+\-@\t]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
export const toCsv = (rows: unknown[][]): string => rows.map((r) => r.map(cell).join(',')).join('\r\n')
const iso = (turn: number) => turnToDate(turn).toISOString().slice(0, 10)

export const EXPORTS = [
  { id: 'countries', label: 'All countries today', hint: 'Every statistic of every country, one row each', ext: 'csv' },
  { id: 'years', label: 'Statistics over time', hint: 'The main figures of every country, at each recorded date', ext: 'csv' },
  { id: 'history', label: 'History', hint: 'Every recorded event with causes and consequences', ext: 'csv' },
  { id: 'world', label: 'The whole world', hint: 'The complete state of the game, for programmers', ext: 'json' },
] as const
export type ExportId = (typeof EXPORTS)[number]['id']

export function exportText(state: WorldState, id: ExportId): string {
  const name = (x: string) => state.entities[x]?.name ?? x
  if (id === 'world') return JSON.stringify(state)
  if (id === 'countries') return toCsv([['code', 'country', 'date', ...METRICS.map((m) => `${m.label} [${m.unit}]`)], ...Object.values(state.entities).filter(isAlive).map((e) => [e.id, e.name, iso(state.turn), ...METRICS.map((m) => m.value(e, state.sim?.nations[e.id], state))])])
  if (id === 'years') return toCsv([['date', 'code', 'country', ...SNAPSHOT_FIELDS], ...(state.sim?.snapshots ?? []).flatMap((s) => Object.keys(s.rows).map((c) => [iso(s.turn), c, name(c), ...SNAPSHOT_FIELDS.map((f) => snapshotValue(s, c, f))]))])
  return toCsv([['date', 'category', 'importance', 'countries', 'title', 'description', 'causes', 'consequences'], ...(state.sim?.history ?? []).map((h) => [iso(h.turn), h.category, h.importance, h.entityIds.map(name).join('; '), h.title, h.description, h.causes.join('; '), h.consequences.join('; ')])])
}
export function download(state: WorldState, id: ExportId): void {
  const x = EXPORTS.find((y) => y.id === id)!
  // The mark at the start tells spreadsheets the file is UTF-8.
  const blob = new Blob([(x.ext === 'csv' ? '\ufeff' : '') + exportText(state, id)], { type: x.ext === 'csv' ? 'text/csv;charset=utf-8' : 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `history-awaits-${id}-${formatGameDate(state.turn).replace(/[^\w]+/g, '-')}.${x.ext}`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
