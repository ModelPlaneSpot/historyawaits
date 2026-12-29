import { create } from 'zustand'
import type { NewsCategory, NewsEvent, NewsImportance } from '@/domain/schemas'
import type { HubTab } from './gameStore'
import type { MapLayer } from '@/ui/map/mapLayers'

/** What the player wants to be told about, and views they saved. Kept in
 *  the browser, not in the save: it belongs to the player, not the game. */
export interface SavedView { name: string; tab: HubTab; entityId: string | null; layer: MapLayer }
export interface Preferences {
  /** The least important news that is reported after a turn. */
  minImportance: NewsImportance
  muted: NewsCategory[]
  /** Report news about anyone, or only about the player's own country. */
  scope: 'world' | 'own'
  /** The window with the results of each turn. */
  turnReport: boolean
  views: SavedView[]
  /** After a turn, fly the camera to each new marker on the map. */
  cinematic: boolean
  cinemaSpeed: CinemaSpeed
  /** Play every new marker, or only the first. */
  cinemaAll: boolean
}
export type CinemaSpeed = 'slow' | 'normal' | 'fast'
const KEY = 'historyawaits.preferences'
const RANK: Record<NewsImportance, number> = { minor: 0, medium: 1, major: 2, critical: 3 }
const DEFAULTS: Preferences = { minImportance: 'minor', muted: [], scope: 'world', turnReport: true, views: [], cinematic: true, cinemaSpeed: 'normal', cinemaAll: true }

function load(): Preferences {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Preferences>
    return { ...DEFAULTS, ...p, cinemaSpeed: p.cinemaSpeed && ['slow', 'normal', 'fast'].includes(p.cinemaSpeed) ? p.cinemaSpeed : 'normal', muted: Array.isArray(p.muted) ? p.muted : [], views: Array.isArray(p.views) ? p.views : [], minImportance: p.minImportance && p.minImportance in RANK ? p.minImportance : 'minor' }
  } catch {
    return DEFAULTS
  }
}
export const usePreferences = create<Preferences & { change: (p: Partial<Preferences>) => void }>((set, get) => ({
  ...load(),
  change: (p) => {
    set(p)
    const { minImportance, muted, scope, turnReport, views, cinematic, cinemaSpeed, cinemaAll } = get()
    try {
      localStorage.setItem(KEY, JSON.stringify({ minImportance, muted, scope, turnReport, views, cinematic, cinemaSpeed, cinemaAll }))
    } catch {
      /* not persisted */
    }
  },
}))

/** Whether the player wants to hear about this. Critical news about their
 *  own country always gets through. */
export function wants(p: Pick<Preferences, 'minImportance' | 'muted' | 'scope'>, n: Pick<NewsEvent, 'importance' | 'category' | 'entityIds'>, playerId: string): boolean {
  const own = n.entityIds.includes(playerId)
  if (own && n.importance === 'critical') return true
  return RANK[n.importance] >= RANK[p.minImportance] && !p.muted.includes(n.category) && (p.scope === 'world' || own)
}
