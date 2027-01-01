import type { WorldState } from '@/domain/schemas'
import { findFormation } from '../mil/formations'
import { MARKER, markersOf, type MapMarker, type MarkerType } from './markers'

/**
 * What the map shows of the operations, and in what order.
 *
 * A new game starts with a clean map: the wars, missions and fleets the
 * world already has are known to the game (and listed on the Operations
 * page), but they only appear on the map once something happens to them
 * during the campaign: fighting on a front, a fleet that sails, a mission
 * whose situation changes. Whatever the campaign itself starts appears at
 * once. Borders, territory and bases are always shown. Saves from before
 * this rule have no record of the start and show everything.
 */
export type Key = `op:${string}` | `war:${string}` | `fleet:${string}` | `inc:${string}` | `form:${string}`

/** The operations, wars, fleets and incidents of a new world. */
export function recordStart(state: WorldState): void {
  const ops = state.sim?.ops
  if (!ops) return
  ops.start = {
    turn: state.turn,
    ids: [
      ...ops.list.map((o): Key => `op:${o.id}`),
      ...ops.incidents.map((x): Key => `inc:${x.id}`),
      ...Object.keys(state.wars).map((id): Key => `war:${id}`),
      ...(state.sim?.navy?.fleets ?? []).map((f): Key => `fleet:${f.id}`),
    ],
  }
}

/** What a marker stands for: the operation, war, fleet or incident. */
export function keysOf(m: MapMarker): Key[] {
  const k: Key[] = []
  if (m.incidentId) k.push(`inc:${m.incidentId}`)
  if (m.warId) k.push(`war:${m.warId}`)
  if (m.fleetId) k.push(`fleet:${m.fleetId}`)
  if (m.opId) k.push(`op:${m.opId}`)
  if (m.formationId) k.push(`form:${m.formationId}`)
  return k
}
/** The one thing a marker is about, for the queue of new markers. */
export const mainKey = (m: MapMarker): Key | null => keysOf(m)[0] ?? null

const ALWAYS = new Set(['territory', 'installation'])
/** Fixed places and who holds the land: part of the map from the start. */
export const isFixed = (m: MapMarker): boolean => ALWAYS.has(MARKER[m.type][1])

/** Something the world had at the start, and what has become of it since. */
function stirred(state: WorldState, key: Key, since: number): boolean {
  const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)]
  if (kind === 'war') {
    const w = state.wars[id]
    if (!w) return false
    return (w.lastCaptureTurn ?? -1) > since || (w.offensive?.sinceTurn ?? -1) > since || (w.front?.log ?? []).some((x) => x.turn > since) || (w.phaseLog ?? []).some((x) => x.turn > since)
  }
  if (kind === 'fleet') {
    const f = state.sim?.navy?.fleets.find((x) => x.id === id)
    return !!f && ((f.departedTurn ?? -1) > since || f.sinceTurn > since)
  }
  if (kind === 'form') {
    const f = findFormation(state, id)
    return !!f && ((f.movedTurn ?? -1) > since || f.createdTurn > since)
  }
  if (kind === 'op') {
    const o = state.sim?.ops?.list.find((x) => x.id === id) ?? state.sim?.ops?.archive.find((x) => x.id === id)
    return !!o && (o.log.some((x) => x.turn > since) || (o.endTurn ?? -1) > since)
  }
  return false
}

/** Whether the map shows a marker: `standing` also shows what the world
 *  had at the start and has not moved since. */
export function inPlay(state: WorldState, m: MapMarker, standing = false, start = startSet(state)): boolean {
  if (standing || !start || isFixed(m)) return true
  const keys = keysOf(m)
  if (!keys.length) return true
  // Shown if any of the things it stands for is new or has stirred.
  // Divisions in their barracks are not on the map: only once they have
  // been sent somewhere, or were raised during the campaign.
  return keys.some((k) => (!k.startsWith('form:') && !start.ids.has(k)) || stirred(state, k, start.turn))
}
const starts = new WeakMap<object, { turn: number; ids: Set<string> }>()
function startSet(state: WorldState): { turn: number; ids: Set<string> } | null {
  const s = state.sim?.ops?.start
  if (!s) return null
  let v = starts.get(s)
  if (!v) { v = { turn: s.turn, ids: new Set(s.ids) }; starts.set(s, v) }
  return v
}
export function visibleMarkers(state: WorldState, list: MapMarker[], standing = false): MapMarker[] {
  const start = startSet(state)
  if (!start || standing) return list
  return list.filter((m) => inPlay(state, m, standing, start))
}

// ------------------------------------------------------------------ priority
/** 1 combat and invasions, 2 air strikes and other military activity,
 *  3 occupation and control of land, 4 peacekeeping and international
 *  missions, 5 advisers and trainers, 6 what is over or fixed. */
export const PRIORITY: Record<MarkerType, 1 | 2 | 3 | 4 | 5 | 6> = {
  invasion: 1, advance: 1, amphibious: 1, contested: 1, encircled: 1, clash: 1, naval_battle: 1, frontline: 1, defence: 1,
  airstrike: 2, strike_area: 2, damaged_airfield: 2, violation: 2, no_fly: 2, air_patrol: 2, air_deploy: 2, air_defence: 2, recon: 2, blockade: 2, exclusion: 2, sub_patrol: 2,
  reinforcement: 2, staging: 2, border: 2, supply: 2, fleet: 2, carrier: 2, naval_patrol: 2, maritime_security: 2, retreat: 2, division: 2, air_wing: 2, allied_force: 4,
  occupation: 3, checkpoint: 3, port_occupation: 3, occupied: 3, annexed: 3, rebel: 3, government: 3, separatist: 3, disputed: 3, claim: 3, autonomous: 3, new_state: 3, recognized_border: 3,
  peacekeepers: 4, observers: 4, monitoring: 4, withdrawal_watch: 4, dmz: 4, un_admin: 4, corridor: 4, coalition: 4, joint: 4,
  advisory: 5, training: 5,
  withdrawal: 6, new_base: 6, airbase: 6, base: 6,
}
/** Which of two markers is shown first when they compete for room. */
export const rank = (m: MapMarker): number => (7 - PRIORITY[m.type]) * 1000 + m.weight

// ------------------------------------------------------------------ new markers
export interface NewMarker { key: Key; marker: MapMarker; priority: number; country: string; category: string; place: string; text: string; detail: string }
const nm = (s: WorldState, id: string | null | undefined) => (id ? (s.entities[id]?.name ?? id) : '')

/** What a turn put on the map: one entry per operation, war, fleet or
 *  incident that is new or newly shown, most important first. Presentation
 *  only: it reads two states and changes neither. */
export function newMarkers(before: WorldState, after: WorldState, beforeList: MapMarker[], afterList: MapMarker[], standing = false): NewMarker[] {
  if (after.turn < before.turn || after.playerEntityId !== before.playerEntityId) return []
  const was = new Set<Key>()
  for (const m of visibleMarkers(before, beforeList, standing)) for (const k of keysOf(m)) was.add(k)
  const best = new Map<Key, MapMarker>()
  for (const m of visibleMarkers(after, afterList, standing)) {
    if (isFixed(m)) continue
    const k = mainKey(m)
    if (!k || was.has(k) || keysOf(m).some((x) => was.has(x))) continue
    const had = best.get(k)
    if (!had || rank(m) > rank(had)) best.set(k, m)
  }
  const me = after.playerEntityId
  return [...best].map(([key, m]) => {
    const place = (m.regionId && after.regions[m.regionId]?.name) || nm(after, m.others.find((x) => after.entities[x]) ?? m.ownerId)
    return { key, marker: m, priority: PRIORITY[m.type], country: nm(after, m.ownerId), category: MARKER[m.type][0], place, text: m.title, detail: describe(after, m) }
  }).sort((a, b) => a.priority - b.priority || Number(b.marker.ownerId === me || b.marker.others.includes(me)) - Number(a.marker.ownerId === me || a.marker.others.includes(me)) || b.marker.weight - a.marker.weight)
}

/** The queue of a turn's camera tour: what is worth flying to, at most 20.
 *  Small background markers (a submarine patrol area, a reconnaissance
 *  zone) are left out unless they are the player's. */
export function cinemaQueue(before: WorldState, after: WorldState, standing = false): NewMarker[] {
  const me = after.playerEntityId
  // Of divisions on the march, one stands for all: the player's own.
  let marching = false
  return newMarkers(before, after, markersOf(before), markersOf(after), standing).filter((x) => {
    if (!x.marker.formationId) return x.marker.weight >= 30 || x.marker.ownerId === me
    if (marching || x.marker.ownerId !== me) return false
    marching = true
    return true
  }).slice(0, 20)
}

/** A sentence on what happened, from the record of the thing itself. */
function describe(s: WorldState, m: MapMarker): string {
  const ops = s.sim?.ops
  if (m.incidentId) { const x = ops?.incidents.find((i) => i.id === m.incidentId); if (x) return x.text }
  if (m.warId) { const w = s.wars[m.warId]; const last = w?.front?.log.at(-1)?.text; if (last) return last }
  if (m.opId) { const o = ops?.list.find((x) => x.id === m.opId) ?? ops?.archive.find((x) => x.id === m.opId); if (o) return o.log.at(-1)?.text ?? o.objective }
  if (m.fleetId) { const f = s.sim?.navy?.fleets.find((x) => x.id === m.fleetId); if (f) return `${f.name}, ${f.ships} warships, ${f.route.length ? 'under way' : 'on station'}: ${MISSION[f.mission] ?? f.mission}.` }
  if (m.formationId) { const f = findFormation(s, m.formationId); if (f) return f.move ? `On the way to ${s.regions[f.regionId]?.name ?? 'its post'}.` : `Now in ${s.regions[f.regionId]?.name ?? 'its garrison'}.` }
  return MARKER[m.type][2]
}
const MISSION: Record<string, string> = { home: 'at its home port', patrol: 'patrolling', deterrence: 'a show of force', escort: 'escorting merchant ships', blockade: 'blockading enemy ports', exercise: 'on exercises' }
