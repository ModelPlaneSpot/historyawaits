import { create } from 'zustand'
import type { WorldState } from '@/domain/schemas'
import { markersOf, type MapMarker, type MarkerFilter, type MarkerGroup, type Sites } from '@/simulation/sim/ops'

/** What the player chose to see of the operations on the map. None of this
 *  is part of the game's state. */
interface OpsStore extends MarkerFilter {
  /** Colours and patterns of who controls which land. */
  territory: boolean
  /** Also the deployments the world had when the campaign began, though
   *  nothing has happened to them since (sim/ops/visibility.ts). */
  standing: boolean
  panel: 'filters' | 'legend' | null
  /** The marker or operation whose details are open. */
  selected: { markerId: string | null; opId: string | null } | null
  /** Other markers in the same spot. */
  stack: string[]
  /** The operation the camera stays with. */
  followId: string | null
  /** A group of markers in one place, opened on the spot (its leading marker). */
  expanded: string | null
  toggleGroup: (g: MarkerGroup) => void
  toggleSide: (s: MarkerFilter['sides'][number]) => void
  set: (p: Partial<Pick<OpsStore, 'countryId' | 'occupation' | 'territory' | 'standing' | 'panel' | 'followId' | 'expanded'>>) => void
  select: (markerId: string | null, stack?: string[]) => void
  selectOp: (opId: string) => void
  clear: () => void
}
const flip = <T,>(l: T[], x: T): T[] => (l.includes(x) ? l.filter((y) => y !== x) : [...l, x])
export const useOpsStore = create<OpsStore>((set) => ({
  countryId: null, sides: [], groups: [], occupation: false, territory: true, standing: false, panel: null, selected: null, stack: [], followId: null, expanded: null,
  toggleGroup: (g) => set((s) => ({ groups: flip(s.groups, g) })),
  toggleSide: (x) => set((s) => ({ sides: flip(s.sides, x) })),
  set: (p) => set(p),
  select: (markerId, stack = []) => set({ selected: markerId ? { markerId, opId: null } : null, stack, followId: null }),
  selectOp: (opId) => set({ selected: { markerId: null, opId }, stack: [], followId: null }),
  clear: () => set({ countryId: null, sides: [], groups: [], occupation: false }),
}))
export const filtersOn = (f: MarkerFilter): number => (f.countryId ? 1 : 0) + f.sides.length + f.groups.length + (f.occupation ? 1 : 0)

let last: { state: WorldState; sites: Sites | null; list: MapMarker[] } | null = null
/** The markers of a state, worked out once and shared by map and panels. */
export function markersFor(state: WorldState, sites: Sites | null): MapMarker[] {
  if (last?.state !== state || last.sites !== sites) last = { state, sites, list: markersOf(state, sites) }
  return last.list
}
/** The marker that stands for the selection, if it is on the map. */
export function selectedMarker(list: MapMarker[], sel: OpsStore['selected']): MapMarker | null {
  if (!sel) return null
  if (sel.markerId) return list.find((m) => m.id === sel.markerId) ?? null
  return list.find((m) => m.id === sel.opId) ?? list.find((m) => m.opId === sel.opId && m.type === 'invasion') ?? list.find((m) => m.opId === sel.opId && !m.incidentId) ?? null
}
if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { __opsStore: typeof useOpsStore }).__opsStore = useOpsStore
