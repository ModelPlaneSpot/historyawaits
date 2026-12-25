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
}
const KEY = 'historyawaits.preferences'
const RANK: Record<NewsImportance, number> = { minor: 0, medium: 1, major: 2, critical: 3 }
const DEFAULTS: Preferences = { minImportance: 'minor', muted: [], scope: 'world', turnReport: true, views: [] }

function load(): Preferences {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Preferences>
    return { ...DEFAULTS, ...p, muted: Array.isArray(p.muted) ? p.muted : [], views: Array.isArray(p.views) ? p.views : [], minImportance: p.minImportance && p.minImportance in RANK ? p.minImportance : 'minor' }
  } catch {
    return DEFAULTS
  }
}
export const usePreferences = create<Preferences & { change: (p: Partial<Preferences>) => void }>((set, get) => ({
  ...load(),
  change: (p) => {
    set(p)
    const { minImportance, muted, scope, turnReport, views } = get()
    try {
      localStorage.setItem(KEY, JSON.stringify({ minImportance, muted, scope, turnReport, views }))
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
