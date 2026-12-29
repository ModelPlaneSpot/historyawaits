import { create } from 'zustand'
import type { NewMarker } from '@/simulation/sim/ops'

/**
 * The camera tour of the markers a turn put on the map (presentation only:
 * it never touches the game's state). The map plays it once the turn's
 * summary is closed: one marker after another, each with its notice, then
 * back to where the player was looking.
 */
interface CinemaStore {
  queue: NewMarker[]
  /** The marker being shown, -1 before the first. */
  index: number
  /** Waiting for the turn's summary to close, playing, held, or over. */
  phase: 'idle' | 'waiting' | 'playing' | 'paused'
  /** Markers not yet shown keep out of sight until their turn. */
  hidden: Set<string>
  /** The marker that has just appeared, and when: for its entrance. */
  spotlight: { id: string; at: number } | null
  /** Changes on every move, so the map can follow. */
  nonce: number
  start: (queue: NewMarker[]) => void
  next: () => void
  /** Straight to the next marker. */
  skip: () => void
  pause: () => void
  resume: () => void
  /** The player takes over: the rest shows at once, no more flying. */
  stop: () => void
  /** A notice was clicked: show that marker, and hold there. */
  focus: (i: number) => void
  reveal: (id: string) => void
}
export const useCinema = create<CinemaStore>((set, get) => ({
  queue: [], index: -1, phase: 'idle', hidden: new Set(), spotlight: null, nonce: 0,
  start: (queue) => set((s) => ({ queue, index: -1, phase: queue.length ? 'waiting' : 'idle', hidden: new Set(queue.map((q) => q.marker.id)), spotlight: null, nonce: s.nonce + 1 })),
  next: () => {
    const { index, queue } = get()
    if (index + 1 >= queue.length) { set((s) => ({ phase: 'idle', index: queue.length, hidden: new Set(), nonce: s.nonce + 1 })); return }
    set((s) => ({ index: index + 1, phase: 'playing', nonce: s.nonce + 1 }))
  },
  skip: () => { if (get().phase !== 'idle') get().next() },
  pause: () => set((s) => (s.phase === 'playing' ? { phase: 'paused', nonce: s.nonce + 1 } : {})),
  resume: () => set((s) => (s.phase === 'paused' ? { phase: 'playing', nonce: s.nonce + 1 } : {})),
  stop: () => set((s) => (s.phase === 'idle' && !s.hidden.size && !s.queue.length ? {} : { queue: [], index: -1, phase: 'idle', hidden: new Set(), spotlight: null, nonce: s.nonce + 1 })),
  focus: (i) => set((s) => ({ index: i, phase: 'paused', hidden: new Set([...s.hidden].filter((id) => !s.queue.slice(0, i + 1).some((q) => q.marker.id === id))), spotlight: { id: s.queue[i].marker.id, at: performance.now() }, nonce: s.nonce + 1 })),
  reveal: (id) => set((s) => { const h = new Set(s.hidden); h.delete(id); return { hidden: h, spotlight: { id, at: performance.now() } } }),
}))
if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { __cinema: typeof useCinema }).__cinema = useCinema
