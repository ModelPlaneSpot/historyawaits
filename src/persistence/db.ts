import Dexie, { type EntityTable } from 'dexie'
import type { WorldState } from '@/domain/schemas'
import type { AdvisorState } from '@/ai/advisorChat'

export interface SaveRecord {
  id: string
  name: string
  savedAt: number
  isAutosave: boolean
  state: WorldState
  /** A small picture of the map, for the campaign library. */
  thumbnail?: string
}

export interface AdvisorRecord {
  saveId: string
  state: AdvisorState
}

/** A save that is also a campaign in a player's cloud account (cloud/sync.ts). */
export interface CloudLink {
  saveId: string
  campaignId: string
  /** The account it belongs to: never uploaded to another. */
  userId: string
  /** The cloud version this copy is based on. */
  baseVersion: number
  syncedAt: number | null
  /** The cloud has moved on since: the player chooses (both are kept). */
  conflict: { cloudVersion: number; cloudSavedAt: string; cloudDevice: string | null; cloudTurn: number; cloudDate: string | null; revisionId: string | null } | null
}

/** A save changed on this device and not yet in the cloud. */
export interface DirtyRecord {
  saveId: string
  savedAt: number
}

class HistoryAwaitsDB extends Dexie {
  saves!: EntityTable<SaveRecord, 'id'>
  advisorChats!: EntityTable<AdvisorRecord, 'saveId'>
  links!: EntityTable<CloudLink, 'saveId'>
  dirty!: EntityTable<DirtyRecord, 'saveId'>

  constructor() {
    super('historyawaits')
    this.version(1).stores({
      saves: 'id, savedAt, isAutosave',
    })
    this.version(2).stores({
      saves: 'id, savedAt, isAutosave',
      advisorChats: 'saveId',
    })
    // Cloud saves: nothing in the saves changes, so every old save stays.
    this.version(3).stores({
      saves: 'id, savedAt, isAutosave',
      advisorChats: 'saveId',
      links: 'saveId, campaignId, userId',
      dirty: 'saveId',
    })
  }
}

export const db = new HistoryAwaitsDB()

/** The single autosave of games from before campaigns had their own. */
export const AUTOSAVE_ID = 'autosave'

type Listener = (saveId: string) => void
const listeners = new Set<Listener>()
/** Called after every save on this device (the cloud uploads it). */
export function onSaved(fn: Listener): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Saves a game, as a new save or over `id`; it is marked for upload. */
export async function saveGame(state: WorldState, name: string, isAutosave = false, id?: string, thumbnail?: string): Promise<string> {
  const key = id ?? (isAutosave ? AUTOSAVE_ID : `save-${Date.now()}`)
  const savedAt = Date.now()
  await db.transaction('rw', db.saves, db.dirty, async () => {
    const old = thumbnail ? null : await db.saves.get(key)
    await db.saves.put({ id: key, name, savedAt, isAutosave, state, thumbnail: thumbnail ?? old?.thumbnail })
    await db.dirty.put({ saveId: key, savedAt })
  })
  for (const fn of listeners) fn(key)
  return key
}

/** Saves the game over its own save, keeping its name. */
export async function updateSave(id: string, state: WorldState, fallbackName: string, thumbnail?: string): Promise<void> {
  const old = await db.saves.get(id)
  await saveGame(state, old?.name ?? fallbackName, old?.isAutosave ?? true, id, thumbnail)
}

/** A save as it came from the cloud: not marked for upload again. */
export async function putDownloaded(record: SaveRecord, advisor: AdvisorState | null): Promise<void> {
  await db.transaction('rw', db.saves, db.advisorChats, db.dirty, async () => {
    await db.saves.put(record)
    if (advisor) await db.advisorChats.put({ saveId: record.id, state: advisor })
    await db.dirty.delete(record.id)
  })
}

export async function renameSave(id: string, name: string): Promise<void> {
  await db.saves.update(id, { name })
}

export async function loadGame(id: string): Promise<WorldState | null> {
  const record = await db.saves.get(id)
  return record?.state ?? null
}

export async function listSaves(): Promise<SaveRecord[]> {
  const all = await db.saves.toArray()
  return all.sort((a, b) => b.savedAt - a.savedAt)
}

export async function deleteSave(id: string): Promise<void> {
  await db.transaction('rw', db.saves, db.advisorChats, db.links, db.dirty, async () => {
    await db.saves.delete(id)
    await db.advisorChats.delete(id)
    await db.links.delete(id)
    await db.dirty.delete(id)
  })
}

export async function saveAdvisorState(saveId: string, state: AdvisorState): Promise<void> {
  await db.advisorChats.put({ saveId, state })
  // The advisor's conversation travels with the campaign.
  const s = await db.saves.get(saveId)
  if (s) {
    await db.dirty.put({ saveId, savedAt: s.savedAt })
    for (const fn of listeners) fn(saveId)
  }
}

export async function loadAdvisorState(saveId: string): Promise<AdvisorState | null> {
  const record = await db.advisorChats.get(saveId)
  return record?.state ?? null
}
