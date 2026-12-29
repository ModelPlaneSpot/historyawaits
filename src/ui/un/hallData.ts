import { useEffect, useMemo, useState } from 'react'
import type { UnResolution, UnSession, UnVote, WorldState } from '@/domain/schemas'
import { countUp, draftsIn, isAbsent, leaning, neededFor, openSessions, permanent, sessionsOf, votersOf, type Count } from '@/simulation/sim/order'
import { unAwaiting } from './unData'

/** An order given inside the UN window: a sentence, or a prepared order. */
export type UnOrder = string | { note: string; target?: string | null; label: string }
export type Give = (o: UnOrder) => void
export type Ballot = UnVote | 'absent'
export const VOTE_WORD: Record<Ballot, string> = { yes: 'In favour', no: 'Against', abstain: 'Abstaining', absent: 'Not present' }

/** The meeting on the screens: one chosen by the player, else the one that
 *  waits for our vote, else the latest. */
export function sessionToShow(state: WorldState, id: string | null, council: boolean): UnSession | null {
  const all = sessionsOf(state).filter((x) => x.council === council)
  const picked = id ? all.find((x) => x.id === id) : null
  if (picked) return picked
  const wait = unAwaiting(state).find((x) => x.council === council)?.sessionId
  const open = openSessions(state).filter((x) => x.council === council)
  return open.find((x) => x.id === wait) ?? open[open.length - 1] ?? all[all.length - 1] ?? null
}
/** The draft on the voting board: an open one, else the last one voted on. */
export function draftToShow(state: WorldState, x: UnSession | null, id: string | null): UnResolution | null {
  if (!x) return null
  const l = draftsIn(state, x)
  return l.find((d) => d.id === id) ?? l.find((d) => d.passed === null) ?? l[l.length - 1] ?? null
}
export interface Tally { cast: boolean; by: Map<string, Ballot>; count: Count }
/** Every ballot: as cast, or as things stand before the vote. */
export function tallyOf(state: WorldState, x: UnResolution): Tally {
  const by = new Map<string, Ballot>()
  if (x.passed === null) {
    for (const id of votersOf(state, x)) by.set(id, isAbsent(state, x, id) ? 'absent' : leaning(state, x, id).vote)
    return { cast: false, by, count: countUp(state, x) }
  }
  const of = (v: UnVote) => Object.keys(x.votes).filter((k) => x.votes[k] === v)
  for (const [id, v] of Object.entries(x.votes)) by.set(id, v)
  for (const id of x.absent ?? []) by.set(id, 'absent')
  const c: Count = { yes: of('yes'), no: of('no'), abstain: of('abstain'), absent: x.absent ?? [], veto: x.vetoedBy, needed: 0, passes: !!x.passed }
  c.needed = neededFor(x, c.yes.length + c.no.length)
  return { cast: true, by, count: c }
}
export const useTally = (state: WorldState, x: UnResolution | null): Tally | null => useMemo(() => (x ? tallyOf(state, x) : null), [state, x])
export const isPermanent = (state: WorldState, id: string) => permanent(state).includes(id)

const VOTING_MS = 3600
/** While the votes come in: 0 to 1. Starts when a draft on the screen is
 *  decided, or when the player asks to see it again. */
export function useVoting(x: UnResolution | null): { progress: number; run: number; replay: () => void } {
  const [run, setRun] = useState(0)
  const [progress, setProgress] = useState(1)
  const [seen, setSeen] = useState({ id: x?.id, open: x?.passed === null })
  const now = { id: x?.id, open: x?.passed === null }
  if (seen.id !== now.id || seen.open !== now.open) {
    setSeen(now)
    if (seen.id === now.id && seen.open && !now.open) { setRun(run + 1); setProgress(0) } else setProgress(1)
  }
  useEffect(() => {
    if (!run) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { const t = window.setTimeout(() => setProgress(1), 0); return () => window.clearTimeout(t) }
    const start = performance.now()
    const t = window.setInterval(() => { const p = Math.min(1, (performance.now() - start) / VOTING_MS); setProgress(p); if (p >= 1) window.clearInterval(t) }, 90)
    return () => window.clearInterval(t)
  }, [run])
  return { progress, run, replay: () => { setProgress(0); setRun(run + 1) } }
}
