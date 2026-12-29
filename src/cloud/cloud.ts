import { create } from 'zustand'
import { db, deleteSave, loadAdvisorState, onSaved, putDownloaded, renameSave, saveGame, type CloudLink, type SaveRecord } from '@/persistence/db'
import type { WorldState } from '@/domain/schemas'
import type { AdvisorState } from '@/ai/advisorChat'
import { formatGameDate } from '@/simulation/gameDate'
import { useGameStore } from '@/state/gameStore'
import { preferencesOf, usePreferences, type Preferences } from '@/state/preferences'
import { API_URL, ApiError, Offline, api, deviceId, deviceLabel, pack, session, unpack, whenExpired } from './api'

/**
 * Accounts and cloud saves. The browser keeps every campaign as before
 * (so the game plays offline and loses nothing if the network drops); the
 * player's account keeps a copy of each, so the same campaigns open on any
 * device. Every upload names the version it was based on: the server never
 * lets an older copy replace a newer one, and keeps both when they differ
 * (server/src/app.ts). The player then chooses.
 */
export interface CloudUser { id: string; name: string; email: string | null; picture: string | null; createdAt: string; playtimeSeconds: number }
export interface CloudCampaign {
  id: string; name: string; countryId: string; countryName: string; flagCode: string | null; startYear: number | null; startDate: string | null; gameDate: string | null; turn: number
  thumbnail: string | null; version: number; bytes: number; createdAt: string; updatedAt: string; playedAt: string; updatedBy: string | null; conflicts: number
}
export interface Device { id: string; label: string; createdAt: string; lastSeenAt: string; current: boolean }
export interface Account { user: CloudUser; campaigns: number; lastSyncAt: string | null; storage: { bytes: number; limit: number }; devices: Device[] }
export interface CloudVersion { id: string; version: number; kind: 'save' | 'conflict'; current: boolean; bytes: number; device: string | null; gameDate: string | null; turn: number | null; savedAt: string; uploadedAt: string }
/** A campaign changed both here and on another device. */
export interface Conflict { saveId: string; name: string; local: { savedAt: number; turn: number; gameDate: string }; cloud: { savedAt: string; turn: number; gameDate: string | null; device: string | null; version: number }; campaignId: string }

type Status = 'off' | 'connecting' | 'signed-out' | 'signed-in' | 'unreachable'
export type SyncState = 'idle' | 'saving' | 'saved' | 'failed' | 'offline'

interface CloudStore {
  status: Status
  /** The server is taking a while: a free server wakes up in up to a minute. */
  slow: boolean
  user: CloudUser | null
  account: Account | null
  campaigns: CloudCampaign[]
  sync: SyncState
  syncError: string | null
  lastSyncAt: number | null
  /** Saves on this device not yet in the cloud. */
  pending: number
  /** Other devices with the open campaign open too. */
  others: { deviceLabel: string; lastSeenAt: string }[]
  conflict: Conflict | null
  /** A word after signing in, or why it failed. */
  notice: { text: string; kind: 'info' | 'error' } | null
  accountOpen: boolean
  set: (p: Partial<CloudStore>) => void
}
export const useCloud = create<CloudStore>((set) => ({
  status: API_URL ? 'connecting' : 'off', slow: false, user: cachedUser(), account: null, campaigns: [], sync: 'idle', syncError: null, lastSyncAt: null, pending: 0, others: [], conflict: null, notice: null, accountOpen: false,
  set: (p) => set(p),
}))
const S = () => useCloud.getState()
const put = (p: Partial<CloudStore>) => useCloud.setState(p)

const USER = 'historyawaits.cloud.user'
function cachedUser(): CloudUser | null {
  try { return session.get() ? (JSON.parse(localStorage.getItem(USER) ?? 'null') as CloudUser | null) : null } catch { return null }
}
function cacheUser(u: CloudUser | null) {
  try { if (u) localStorage.setItem(USER, JSON.stringify(u)); else localStorage.removeItem(USER) } catch { /* private mode */ }
}

// ---- Starting up ------------------------------------------------------------
let started = false
let connected = false
export async function initCloud(): Promise<void> {
  if (started || !API_URL) return
  started = true
  // Back from Google: the one-time code is in the address after #.
  const hash = new URLSearchParams(location.hash.slice(1))
  const code = hash.get('ha_login')
  const err = hash.get('ha_login_error')
  if (code || err) history.replaceState(null, '', location.pathname + location.search)
  if (err) put({ notice: { text: err, kind: 'error' } })
  onSaved(owned)
  whenExpired(() => {
    if (S().status !== 'signed-in') return
    expired()
    put({ notice: { text: 'You were signed out of your account on this device. Your games here are safe; sign in again to keep saving to the cloud.', kind: 'info' } })
  })
  wire()
  await connect(code)
}

/** Signs in with the code from Google, or picks up the saved session. */
async function connect(code?: string | null): Promise<void> {
  const slow = setTimeout(() => put({ slow: true }), 2500)
  if (!S().user) put({ status: 'connecting' })
  try {
    if (code) {
      const r = await api<{ token: string; user: CloudUser; isNew: boolean }>('POST', '/api/auth/exchange', { code, deviceId: deviceId(), deviceLabel: deviceLabel() })
      session.set(r.token)
      put({ notice: { text: r.isNew ? `Welcome, ${r.user.name}. Your History Awaits account is ready: your campaigns now save to the cloud.` : `Welcome back, ${r.user.name}.`, kind: 'info' } })
    }
    if (!session.get()) {
      const h = await api<{ signIn: boolean }>('GET', '/api/health')
      put({ status: h.signIn ? 'signed-out' : 'unreachable' })
      return
    }
    await enter()
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { forget(); put({ status: 'signed-out' }); return }
    // No server there (not set up yet): the game is as it was, saving in the browser.
    if (e instanceof ApiError && e.status === 404 && !session.get()) { put({ status: 'off' }); return }
    if (e instanceof ApiError && code) { put({ notice: { text: e.message, kind: 'error' } }); put({ status: 'signed-out' }); return }
    // Signed in before, but the server can't be reached: play on, it syncs later.
    if (S().user) put({ status: 'signed-in', sync: 'offline' })
    else put({ status: 'unreachable' })
  } finally {
    clearTimeout(slow)
    put({ slow: false })
  }
}

/** Signed in: the account, its settings, its campaigns, and anything to upload. */
async function enter(): Promise<void> {
  const account = await api<Account>('GET', '/api/me')
  cacheUser(account.user)
  connected = true
  put({ status: 'signed-in', user: account.user, account, lastSyncAt: account.lastSyncAt ? Date.parse(account.lastSyncAt) : null })
  await pullSettings().catch(() => undefined)
  await adopt()
  await refreshCampaigns().catch(() => undefined)
  void flush()
}

/** Saves on this device that belong to no account yet join this one (the
 *  campaigns of before this update, or played before signing in). */
async function adopt(): Promise<void> {
  const me = S().user?.id
  if (!me) return
  const ids = (await db.saves.toCollection().primaryKeys()) as string[]
  for (const id of ids) {
    if (await db.links.get(id)) continue
    const rec = await db.saves.get(id)
    if (!rec) continue
    await db.links.put({ saveId: id, campaignId: campaignIdFor(id), userId: me, baseVersion: 0, syncedAt: null, conflict: null })
    await db.dirty.put({ saveId: id, savedAt: rec.savedAt })
  }
}

/** A new save made while signed in belongs to this account at once. */
function owned(saveId: string) {
  const me = S().user?.id
  if (!me) return
  void db.links.get(saveId).then(async (l) => {
    if (!l) await db.links.put({ saveId, campaignId: campaignIdFor(saveId), userId: me, baseVersion: 0, syncedAt: null, conflict: null })
    later()
  })
}
const campaignIdFor = (saveId: string) => (/^c-[0-9a-f-]{36}$/.test(saveId) ? saveId.slice(2) : crypto.randomUUID())

// ---- Timers and events ------------------------------------------------------
let soon: ReturnType<typeof setTimeout> | null = null
/** Uploads shortly after a save (several saves in a row go up as one). */
function later(ms = 1200) {
  if (soon) clearTimeout(soon)
  soon = setTimeout(() => void flush(), ms)
}

let played = 0
let tick = Date.now()
function wire() {
  // Every 30 seconds: what changed in the game is saved, and goes up.
  setInterval(() => {
    useGameStore.getState().persistIfChanged()
    if (S().status === 'signed-in' && !connected) void connect()
    else void flush()
  }, 30_000)
  // Every 5 seconds, time played (only while a game is in front of the player).
  setInterval(() => {
    const now = Date.now()
    if (document.visibilityState === 'visible' && useGameStore.getState().screen === 'playing') played += Math.min(10, (now - tick) / 1000)
    tick = now
  }, 5_000)
  setInterval(() => void heartbeat(), 60_000)
  // A server that could not be reached is tried again now and then.
  setInterval(() => { if (S().status === 'unreachable' && !running) void connect() }, 120_000)
  window.addEventListener('online', () => (connected ? void flush() : void connect()))
  window.addEventListener('offline', () => { if (S().status === 'signed-in') put({ sync: 'offline' }) })
  // Leaving: saved on this device at once; the upload is tried, and otherwise
  // happens on the next visit.
  const leave = () => {
    useGameStore.getState().persistIfChanged()
    void flush()
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') leave() })
  window.addEventListener('pagehide', leave)
  usePreferences.subscribe((p, was) => { if (p.updatedAt !== was.updatedAt && p.updatedAt > lastSettingsFromCloud) pushSettingsSoon() })
}

async function heartbeat() {
  if (S().status !== 'signed-in' || !connected) return
  const seconds = Math.round(played)
  played -= seconds
  const saveId = useGameStore.getState().screen === 'playing' ? useGameStore.getState().currentSaveId : null
  const link = saveId ? await db.links.get(saveId) : null
  try {
    const r = await api<{ others: { deviceLabel: string; campaignId: string; lastSeenAt: string }[] }>('POST', '/api/me/heartbeat', { playtime: seconds, campaignId: link?.campaignId ?? null })
    put({ others: link ? r.others.filter((o) => o.campaignId === link.campaignId) : [] })
  } catch {
    played += seconds
  }
}

// ---- Uploading --------------------------------------------------------------
let running: Promise<void> | null = null
let again = false
/** Uploads every save changed on this device, one after another. */
export function flush(): Promise<void> {
  if (S().status !== 'signed-in' || !connected) return Promise.resolve()
  if (running) { again = true; return running }
  running = (async () => {
    do { again = false; await flushOnce() } while (again)
  })().finally(() => { running = null })
  return running
}

async function waiting(): Promise<string[]> {
  const me = S().user?.id
  const out: string[] = []
  for (const d of await db.dirty.toArray()) {
    const l = await db.links.get(d.saveId)
    // Another account's save, or one waiting for the player's choice.
    if (!l || l.userId !== me || l.conflict) continue
    out.push(d.saveId)
  }
  return out
}

async function flushOnce(): Promise<void> {
  // Checks the session too, so a device signed out elsewhere learns it.
  if (!(await db.dirty.count())) {
    put({ pending: 0, ...(S().sync === 'saving' ? { sync: 'saved' as const } : {}) })
    await refreshCampaigns().catch(() => undefined)
    return
  }
  const todo = await waiting()
  put({ pending: todo.length })
  if (!todo.length) { if (S().sync === 'saving') put({ sync: 'saved' }); return }
  if (!navigator.onLine) { put({ sync: 'offline' }); return }
  put({ sync: 'saving', syncError: null })
  for (const id of todo) {
    try {
      await upload(id)
    } catch (e) {
      if (e instanceof Offline) { put({ sync: 'offline' }); connected = false; return }
      if (e instanceof ApiError && e.status === 401) { put({ sync: 'failed', syncError: 'Your session has ended. Sign in again to keep saving to the cloud.' }); expired(); return }
      put({ sync: 'failed', syncError: (e as Error).message })
      return
    }
    put({ pending: Math.max(0, S().pending - 1) })
  }
  put({ sync: S().conflict ? 'failed' : 'saved', lastSyncAt: Date.now(), pending: (await waiting()).length, ...(S().conflict ? { syncError: 'A campaign was also played on another device: choose which version to keep.' } : {}) })
  void refreshCampaigns().catch(() => undefined)
}

interface Payload { format: 1; name: string; savedAt: number; gameDate: string; startDate: string; thumbnail: string | null; state: WorldState; advisor: AdvisorState | null }
async function payloadOf(rec: SaveRecord): Promise<Uint8Array> {
  const s = rec.state
  const p: Payload = { format: 1, name: rec.name.slice(0, 80) || 'Campaign', savedAt: rec.savedAt, gameDate: formatGameDate(s.turn, s.calendarStartYear), startDate: formatGameDate(0, s.calendarStartYear), thumbnail: rec.thumbnail ?? null, state: s, advisor: await loadAdvisorState(rec.id) }
  return pack(JSON.stringify(p))
}

async function upload(saveId: string, baseOverride?: number): Promise<void> {
  const rec = await db.saves.get(saveId)
  const link = await db.links.get(saveId)
  if (!rec || !link) { await db.dirty.delete(saveId); return }
  const base = baseOverride ?? link.baseVersion
  try {
    const r = await api<{ version: number }>('PUT', `/api/campaigns/${link.campaignId}?base=${base}`, await payloadOf(rec), { timeout: 120_000 })
    await db.links.put({ ...link, baseVersion: r.version, syncedAt: Date.now(), conflict: null })
    await clean(saveId, rec.savedAt)
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 409 && e.body.conflict)) throw e
    // The cloud moved on: this copy is kept there beside it, and the player chooses.
    const c = e.body.cloud as CloudCampaign
    await db.links.put({ ...link, conflict: { cloudVersion: c.version, cloudSavedAt: c.playedAt, cloudDevice: c.updatedBy, cloudTurn: c.turn, cloudDate: c.gameDate, revisionId: (e.body.revisionId as string | undefined) ?? null } })
    if (e.body.preserved) await clean(saveId, rec.savedAt)
    await raise(saveId)
  }
}
/** Not dirty any more, unless it changed again while uploading. */
async function clean(saveId: string, savedAt: number) {
  const d = await db.dirty.get(saveId)
  if (d && d.savedAt === savedAt) await db.dirty.delete(saveId)
}

async function raise(saveId: string) {
  const rec = await db.saves.get(saveId)
  const link = await db.links.get(saveId)
  if (!rec || !link?.conflict) return
  const k = link.conflict
  put({
    conflict: {
      saveId, name: rec.name, campaignId: link.campaignId,
      local: { savedAt: rec.savedAt, turn: (rec.state.turnsPlayed ?? 0) + 1, gameDate: formatGameDate(rec.state.turn, rec.state.calendarStartYear) },
      cloud: { savedAt: k.cloudSavedAt, turn: k.cloudTurn, gameDate: k.cloudDate, device: k.cloudDevice, version: k.cloudVersion },
    },
  })
}

// ---- Choosing between two versions -------------------------------------------
/** "newest": whichever was saved last. Nothing is lost either way: the
 *  version not chosen stays in the campaign's versions. */
export async function resolve(choice: 'cloud' | 'device' | 'newest'): Promise<void> {
  const k = S().conflict
  if (!k) return
  const pick = choice === 'newest' ? (k.local.savedAt >= Date.parse(k.cloud.savedAt) ? 'device' : 'cloud') : choice
  const link = await db.links.get(k.saveId)
  if (!link?.conflict) { put({ conflict: null }); return }
  if (pick === 'device') {
    // This device's game becomes the current one; the other stays as an earlier version.
    await upload(k.saveId, link.conflict.cloudVersion)
    const after = await db.links.get(k.saveId)
    if (after?.conflict) return
    if (link.conflict.revisionId) await api('DELETE', `/api/campaigns/${link.campaignId}/versions/${link.conflict.revisionId}`).catch(() => undefined)
  } else {
    // First make sure this device's game is kept in the cloud too.
    const rec = await db.saves.get(k.saveId)
    const dirty = await db.dirty.get(k.saveId)
    if (rec && (dirty || !link.conflict.revisionId)) {
      try {
        await api('PUT', `/api/campaigns/${link.campaignId}?base=${link.baseVersion}`, await payloadOf(rec), { timeout: 120_000 })
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 409 && e.body.preserved)) {
          // Could not be kept there: kept here, as a campaign of its own.
          await saveGame(rec.state, `${rec.name} (this device)`.slice(0, 80), false, `c-${crypto.randomUUID()}`, rec.thumbnail)
        }
      }
    }
    await download(link.campaignId, k.saveId)
    if (useGameStore.getState().screen === 'playing' && useGameStore.getState().currentSaveId === k.saveId) await useGameStore.getState().continueFromSave(k.saveId)
  }
  put({ conflict: null, syncError: null })
  await nextConflict()
  void flush()
}

async function nextConflict() {
  const me = S().user?.id
  const l = (await db.links.toArray()).find((x) => x.userId === me && x.conflict)
  if (l) await raise(l.saveId)
}

/** Later: the player keeps playing; it stays to be chosen. */
export function postpone() { put({ conflict: null }) }

// ---- Downloading and opening ----------------------------------------------------
async function download(campaignId: string, saveId: string, rev?: string): Promise<SaveRecord> {
  const res = await api<Response>('GET', `/api/campaigns/${campaignId}/data${rev ? `?rev=${rev}` : ''}`, undefined, { raw: true, timeout: 120_000 })
  const version = Number(res.headers.get('x-version') ?? 0)
  const p = JSON.parse(await unpack(await res.arrayBuffer())) as Payload
  const rec: SaveRecord = { id: saveId, name: p.name, savedAt: p.savedAt, isAutosave: true, state: p.state, thumbnail: p.thumbnail ?? undefined }
  await putDownloaded(rec, p.advisor)
  const me = S().user!.id
  await db.links.put({ saveId, campaignId, userId: me, baseVersion: version, syncedAt: Date.now(), conflict: null })
  return rec
}

/** Continue a campaign of the account: the newest version, wherever it was played. */
export async function openCampaign(c: CloudCampaign): Promise<void> {
  let link = await db.links.where('campaignId').equals(c.id).first()
  if (link && (await db.dirty.get(link.saveId))) {
    // Unsent progress here first: the server tells whether the cloud moved on too.
    try { await upload(link.saveId) } catch (e) { if (!(e instanceof Offline)) throw e }
    link = await db.links.get(link.saveId)
  }
  if (link?.conflict) { await raise(link.saveId); return }
  const saveId = link?.saveId ?? `c-${c.id}`
  if (!link || link.baseVersion < c.version || !(await db.saves.get(saveId))) await download(c.id, saveId)
  await useGameStore.getState().continueFromSave(saveId)
}

// ---- The library ------------------------------------------------------------------
export async function refreshCampaigns(): Promise<void> {
  if (S().status !== 'signed-in') return
  const r = await api<{ campaigns: CloudCampaign[] }>('GET', '/api/campaigns')
  put({ campaigns: r.campaigns })
}

export interface LibraryEntry {
  key: string; name: string; countryName: string; flagCode: string | null; startDate: string | null; gameDate: string | null; turn: number; playedAt: number; thumbnail: string | null
  /** Where it is: in the cloud and here alike, newer in the cloud, waiting to upload, here only, or two versions to choose from. */
  where: 'synced' | 'cloud' | 'pending' | 'conflict'
  cloud: CloudCampaign | null; saveId: string | null; isAutosave: boolean
}
/** The account's campaigns, with what this device has of them. */
export async function library(saves: SaveRecord[]): Promise<LibraryEntry[]> {
  const me = S().user?.id
  const links = new Map((await db.links.toArray()).filter((l) => l.userId === me).map((l) => [l.campaignId, l]))
  const dirty = new Set(((await db.dirty.toCollection().primaryKeys()) as string[]))
  const byId = new Map(saves.map((s) => [s.id, s]))
  const out: LibraryEntry[] = []
  const seen = new Set<string>()
  for (const c of S().campaigns) {
    const l = links.get(c.id)
    const rec = l ? byId.get(l.saveId) : undefined
    if (l) seen.add(l.saveId)
    const newerHere = !!(rec && l && dirty.has(l.saveId))
    out.push({
      key: c.id, name: c.name, countryName: c.countryName, flagCode: c.flagCode, startDate: c.startDate, cloud: c, saveId: l?.saveId ?? null, isAutosave: rec?.isAutosave ?? true,
      gameDate: newerHere ? formatGameDate(rec!.state.turn, rec!.state.calendarStartYear) : c.gameDate, turn: newerHere ? (rec!.state.turnsPlayed ?? 0) + 1 : c.turn,
      playedAt: newerHere ? rec!.savedAt : Date.parse(c.playedAt), thumbnail: (newerHere ? rec!.thumbnail : null) ?? c.thumbnail,
      where: l?.conflict || c.conflicts > 0 ? 'conflict' : newerHere ? 'pending' : rec && l && l.baseVersion >= c.version ? 'synced' : 'cloud',
    })
  }
  // On this device, not (yet) in the account's list.
  for (const s of saves) {
    if (seen.has(s.id)) continue
    const l = [...links.values()].find((x) => x.saveId === s.id)
    if (!l) continue
    const p = s.state.entities?.[s.state.playerEntityId]
    out.push({
      key: s.id, name: s.name, countryName: p?.name ?? 'Unknown country', flagCode: p?.flagCode ?? null, startDate: formatGameDate(0, s.state.calendarStartYear), gameDate: formatGameDate(s.state.turn, s.state.calendarStartYear),
      turn: (s.state.turnsPlayed ?? 0) + 1, playedAt: s.savedAt, thumbnail: s.thumbnail ?? null, where: l.conflict ? 'conflict' : 'pending', cloud: null, saveId: s.id, isAutosave: s.isAutosave,
    })
  }
  return out.sort((a, b) => b.playedAt - a.playedAt)
}

export async function renameCampaign(e: LibraryEntry, name: string): Promise<void> {
  const n = name.trim().slice(0, 80)
  if (!n) return
  if (e.saveId) await renameSave(e.saveId, n)
  if (e.cloud) await api('PATCH', `/api/campaigns/${e.cloud.id}`, { name: n })
  await refreshCampaigns()
}

export async function duplicateCampaign(e: LibraryEntry): Promise<void> {
  const name = `${e.name} (copy)`.slice(0, 80)
  if (e.cloud && e.where !== 'pending') {
    await api('POST', `/api/campaigns/${e.cloud.id}/duplicate`, { name, newId: crypto.randomUUID() })
  } else if (e.saveId) {
    const rec = await db.saves.get(e.saveId)
    if (rec) {
      const id = await saveGame(rec.state, name, rec.isAutosave, `c-${crypto.randomUUID()}`, rec.thumbnail)
      const adv = await loadAdvisorState(e.saveId)
      if (adv) await db.advisorChats.put({ saveId: id, state: adv })
    }
  }
  await refreshCampaigns()
}

/** Gone from the account and from this device: asked for, never silent. */
export async function deleteCampaign(e: LibraryEntry): Promise<void> {
  if (e.cloud) await api('DELETE', `/api/campaigns/${e.cloud.id}`)
  if (e.saveId) await deleteSave(e.saveId)
  await refreshCampaigns()
}

export async function versionsOf(campaignId: string): Promise<CloudVersion[]> {
  return (await api<{ versions: CloudVersion[] }>('GET', `/api/campaigns/${campaignId}/versions`)).versions
}
/** A kept version becomes the current one (the one it replaces is kept). */
export async function restoreVersion(campaignId: string, revisionId: string): Promise<void> {
  await api('POST', `/api/campaigns/${campaignId}/restore`, { revisionId })
  const link = await db.links.where('campaignId').equals(campaignId).first()
  if (link) await db.links.put({ ...link, conflict: null })
  await refreshCampaigns()
  // This device takes the restored version next time the campaign opens.
}

// ---- Settings ----------------------------------------------------------------------
let lastSettingsFromCloud = 0
let settingsTimer: ReturnType<typeof setTimeout> | null = null
function pushSettingsSoon() {
  if (settingsTimer) clearTimeout(settingsTimer)
  settingsTimer = setTimeout(() => void pushSettings(), 2000)
}
async function pushSettings() {
  if (S().status !== 'signed-in' || !connected) return
  const p = usePreferences.getState()
  try {
    const r = await api<{ data: Partial<Preferences>; updatedAt: number }>('PUT', '/api/settings', { data: preferencesOf(p), updatedAt: p.updatedAt || Date.now() })
    if (r.updatedAt > p.updatedAt) take(r.data, r.updatedAt)
  } catch {
    /* sent with the next change, or on the next visit */
  }
}
async function pullSettings() {
  const r = await api<{ data: Partial<Preferences> | null; updatedAt: number }>('GET', '/api/settings')
  const local = usePreferences.getState().updatedAt
  if (r.data && r.updatedAt > local) take(r.data, r.updatedAt)
  else if (local > r.updatedAt) await pushSettings()
}
function take(data: Partial<Preferences>, at: number) {
  lastSettingsFromCloud = at
  usePreferences.getState().apply(data, at)
}

// ---- The account ----------------------------------------------------------------------
export function signIn(): void {
  if (!API_URL) return
  // The game is saved on this device before leaving for Google.
  useGameStore.getState().persistIfChanged()
  const back = `${location.origin}${location.pathname}`
  location.assign(`${API_URL}/api/auth/google/start?return=${encodeURIComponent(back)}`)
}

export async function refreshAccount(): Promise<void> {
  if (S().status !== 'signed-in') return
  const account = await api<Account>('GET', '/api/me')
  cacheUser(account.user)
  put({ account, user: account.user, lastSyncAt: account.lastSyncAt ? Date.parse(account.lastSyncAt) : S().lastSyncAt })
}

export async function syncNow(): Promise<void> {
  if (!connected) await connect()
  useGameStore.getState().persistIfChanged()
  await flush()
  await heartbeat()
  await Promise.all([refreshCampaigns(), refreshAccount(), pullSettings()]).catch(() => undefined)
  // A choice put off for later comes back.
  if (!S().conflict) await nextConflict()
}

/** Saves of this account not yet in the cloud (signing out would leave them waiting). */
export async function unsent(): Promise<number> {
  return (await waiting()).length + (S().conflict ? 1 : 0)
}

/** Signs this device out. The account's campaigns stay in the cloud; their
 *  copies here are removed (anyone using this browser next can't open
 *  them), except any not yet uploaded, which wait for the next sign-in. */
export async function signOut(): Promise<void> {
  await leaveGame()
  // Sent first if it can be: what can't stays here until the next sign-in.
  await flush().catch(() => undefined)
  await api('POST', '/api/auth/logout').catch(() => undefined)
  await removeLocal(false)
  expired()
}
/** Back to the menu, the game saved on this device first. */
async function leaveGame() {
  const g = useGameStore.getState()
  if (g.screen !== 'playing') return
  await g.persist().catch(() => undefined)
  g.returnToMenu()
}
function expired() {
  forget()
  put({ status: 'signed-out', user: null, account: null, campaigns: [], others: [], conflict: null, sync: 'idle', pending: 0, accountOpen: false })
}
function forget() {
  session.set(null)
  cacheUser(null)
  connected = false
}
async function removeLocal(all: boolean) {
  const me = S().user?.id
  if (!me) return
  for (const l of (await db.links.toArray()).filter((x: CloudLink) => x.userId === me)) {
    if (!all && ((await db.dirty.get(l.saveId)) || l.conflict)) continue
    await deleteSave(l.saveId)
  }
  await useGameStore.getState().refreshSaves()
}

export async function signOutDevice(id: string): Promise<void> {
  await api('DELETE', `/api/me/sessions/${id}`)
  await refreshAccount()
}

/** Deletes the account and all its cloud data, for good. */
export async function deleteAccount(alsoHere: boolean): Promise<void> {
  await leaveGame()
  await api('DELETE', '/api/me', { confirm: 'DELETE' })
  if (alsoHere) await removeLocal(true)
  else {
    // Kept on this device as saves of no account.
    const me = S().user?.id
    for (const l of (await db.links.toArray()).filter((x) => x.userId === me)) await db.links.delete(l.saveId)
  }
  expired()
  await useGameStore.getState().refreshSaves()
  put({ notice: { text: 'Your account and its cloud saves have been deleted.', kind: 'info' } })
}

/** The account's campaign for a save on this device, if any. */
export async function linkOf(saveId: string): Promise<CloudLink | undefined> {
  return db.links.get(saveId)
}

if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { __cloud: unknown }).__cloud = { useCloud, flush, syncNow, resolve, openCampaign, library, db, usePreferences }
