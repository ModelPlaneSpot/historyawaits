import type { HistoryRecord, WorldState } from '@/domain/schemas'
import { TICKS_PER_YEAR, turnToDate } from '../gameDate'
import { snapshotValue } from './rankings'

/**
 * The story of the campaign, told from the record: chapters cut from the
 * history log, with the figures of the time. Nothing is made up -- every
 * sentence comes from a recorded event or a monthly snapshot.
 */
export interface Chapter {
  title: string
  from: number
  to: number
  intro: string
  events: HistoryRecord[]
  /** Label, value at the start and at the end of the chapter. */
  figures: { label: string; field: string; from: number; to: number }[]
}
const RANK = { minor: 0, medium: 1, major: 3, critical: 6 } as const
const THEME: Partial<Record<HistoryRecord['category'], string>> = { war: 'War', battle: 'War', peace: 'The Road to Peace', election: 'The Voters Decide', leadership: 'New Leaders', government: 'Years of Reform', economic_crisis: 'Hard Times', economic_achievement: 'Prosperity', technology: 'New Inventions', infrastructure: 'The Builders', diplomacy: 'Alliances and Rivals', organization: 'Alliances and Rivals', territorial: 'Borders Redrawn', military: 'Armies on the Move', space: 'To the Stars', disaster: 'Nature Strikes', protest: 'Anger in the Streets', scandal: 'Scandal', crisis: 'On the Brink', trade: 'The Trade Winds', intelligence: 'Secrets', conference: 'Leaders at the Table' }
const FIGURES = [['gdp', 'GDP'], ['gdp_pc', 'GDP per person'], ['population', 'Population'], ['debt_pct', 'Debt (% of GDP)'], ['influence', 'Influence']] as const

export function buildDocumentary(state: WorldState, entityId: string | null, maxChapters = 10): Chapter[] {
  const sim = state.sim
  if (!sim || state.turn < 20) return []
  const mine = (sim.history ?? []).filter((h) => !entityId || h.entityIds.includes(entityId))
  const years = state.turn / TICKS_PER_YEAR
  const count = Math.max(1, Math.min(maxChapters, Math.ceil(years / Math.max(1, Math.ceil(years / maxChapters)))))
  const span = state.turn / count
  const used = new Set<string>()
  const out: Chapter[] = []
  for (let i = 0; i < count; i++) {
    const from = Math.round(i * span)
    const to = Math.round((i + 1) * span)
    const inside = mine.filter((h) => h.turn >= from && (h.turn < to || i === count - 1))
    // An event weighs more when others follow from it, or it is about this
    // country alone; one thread (a war, a crisis) fills at most two places.
    const threads = new Map<string, number>()
    const best = [...inside].sort((a, b) => weight(b, entityId) - weight(a, entityId) || a.turn - b.turn).filter((h) => {
      if (!h.threadId) return true
      const k = (threads.get(h.threadId) ?? 0) + 1
      threads.set(h.threadId, k)
      return k <= 2
    }).slice(0, 6)
    const top = best[0]
    const theme = (best.map((h) => THEME[h.category]).find((x) => x && !used.has(x)) ?? (top ? THEME[top.category] : undefined)) ?? 'Quiet Years'
    used.add(theme)
    const figures = figuresOf(state, entityId, from, to)
    out.push({ title: theme, from, to, intro: introOf(state, entityId, inside, figures, i), events: best.sort((a, b) => a.turn - b.turn), figures })
  }
  return out
}
const weight = (h: HistoryRecord, id: string | null): number => RANK[h.importance] + Math.min(2, h.consequences.length * 0.4) + (id && h.entityIds[0] === id ? 1.5 : 0)

function figuresOf(state: WorldState, id: string | null, from: number, to: number): Chapter['figures'] {
  const snaps = state.sim!.snapshots
  const near = (t: number) => snaps.reduce<(typeof snaps)[number] | null>((a, s) => (!a || Math.abs(s.turn - t) < Math.abs(a.turn - t) ? s : a), null)
  const a = near(from)
  const b = near(to)
  if (!a || !b || a === b) return []
  if (id) return FIGURES.flatMap(([field, label]) => {
    const x = snapshotValue(a, id, field)
    const y = snapshotValue(b, id, field)
    return x == null || y == null ? [] : [{ label, field, from: x, to: y }]
  })
  const total = (s: (typeof snaps)[number], f: string) => Object.keys(s.rows).reduce((t, c) => t + (snapshotValue(s, c, f) ?? 0), 0)
  return [['gdp', 'World economy'], ['population', 'World population'], ['defense', 'Military spending']].map(([field, label]) => ({ label, field, from: total(a, field), to: total(b, field) }))
}

function introOf(state: WorldState, id: string | null, inside: HistoryRecord[], fig: Chapter['figures'], i: number): string {
  const name = id ? (state.entities[id]?.name ?? 'the country') : 'the world'
  const wars = inside.filter((h) => h.category === 'war').length
  const votes = inside.filter((h) => h.category === 'election').length
  const g = fig.find((f) => f.field === 'gdp')
  const change = g && g.from > 0 ? (g.to / g.from - 1) * 100 : null
  const bits = [
    i === 0 ? `The story of ${name} begins.` : '',
    inside.length ? `${inside.length} events were recorded${wars ? `, ${wars} of them about war` : ''}${votes ? `${wars ? ' and' : ','} ${votes} about elections` : ''}.` : 'Little was recorded in these years.',
    change == null ? '' : Math.abs(change) < 1 ? 'The economy stood still.' : `The economy ${change > 0 ? 'grew' : 'shrank'} by ${Math.abs(change).toFixed(0)}%.`,
  ]
  return bits.filter(Boolean).join(' ')
}
export const chapterYears = (c: Chapter): string => {
  const a = turnToDate(c.from).getUTCFullYear()
  const b = turnToDate(Math.max(c.from, c.to - 1)).getUTCFullYear()
  return a === b ? `${a}` : `${a}–${b}`
}
