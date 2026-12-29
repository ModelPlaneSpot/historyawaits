import type { LonLat, NewsImportance, OpIncident, Operation, Operations, OpKind, WorldState } from '@/domain/schemas'
import { TICK_DAYS } from '../../gameDate'
import { pushNews, withArticles } from '../../modules/news'
import { capitalPoint, placeOf, pointOf, wayTo } from './geo'
import { KIND, opTitle } from './kinds'

/** Starting, following and ending operations. */
const ARCHIVE_KEPT = 240
const LOG_KEPT = 14

export const opsOf = (state: WorldState): Operations => (state.sim!.ops ??= { list: [], archive: [], incidents: [], nextId: 1 })
export const activeOps = (state: WorldState): Operation[] => state.sim?.ops?.list ?? []
export const findOp = (state: WorldState, id: string): Operation | null => activeOps(state).find((o) => o.id === id) ?? state.sim?.ops?.archive.find((o) => o.id === id) ?? null
export const running = (o: Operation): boolean => o.status === 'moving' || o.status === 'active' || o.status === 'suspended'

/** Soldiers and aircraft a country has away on operations of its own. */
export function committed(state: WorldState, id: string): { personnel: number; aircraft: number } {
  let personnel = 0
  let aircraft = 0
  for (const o of activeOps(state)) if (o.ownerId === id && (KIND[o.kind].own || o.kind === 'withdrawal') && !o.since) { personnel += o.personnel; aircraft += o.aircraft }
  return { personnel, aircraft }
}
/** What a country can still send: never more than 60% of its forces away. */
export function available(state: WorldState, id: string): { personnel: number; aircraft: number } {
  const m = state.entities[id]?.military
  const c = committed(state, id)
  return { personnel: Math.max(0, Math.floor((m?.personnelActive ?? 0) * 0.6 - c.personnel)), aircraft: Math.max(0, Math.floor((m?.equipment.aircraft ?? 0) * 0.6 - c.aircraft)) }
}

export function note(o: Operation, turn: number, text: string): void {
  const last = o.log[o.log.length - 1]
  if (last?.text === text) return
  o.log.push({ turn, text })
  if (o.log.length > LOG_KEPT) o.log.splice(1, o.log.length - LOG_KEPT) // the first entry, its beginning, stays
}
export function tellOp(state: WorldState, o: Operation, turn: number, headline: string, body: string, importance: NewsImportance): void {
  const ids = [...new Set([o.ownerId, o.hostId, o.foeId].filter((x): x is string => !!x && !!state.entities[x]))]
  pushNews(state, turn, withArticles(headline), withArticles(body), ids, {
    category: ['peacekeeping', 'observers', 'monitoring', 'withdrawal_watch', 'un_admin', 'corridor', 'dmz'].includes(o.kind) ? 'international' : 'military',
    importance, locationEntityId: o.hostId ?? o.ownerId, locationRegionId: o.regionIds[0] ?? null, opId: o.id,
  })
}

export interface NewOp extends Partial<Operation> { kind: OpKind; ownerId: string; objective: string }
/** Puts a new operation on the list; with `travel`, its forces set out from
 *  home and arrive some days later. */
export function startOp(state: WorldState, n: NewOp, turn: number, travel = false): Operation {
  const ops = opsOf(state)
  const region = n.regionIds?.[0] ?? null
  const at: LonLat = n.at ?? (region ? pointOf(state, region) : null) ?? capitalPoint(state, n.hostId ?? n.ownerId)
  const move = travel && region ? wayTo(state, n.ownerId, region, n.personnel ?? 0, turn, !n.personnel || KIND[n.kind].group === 'air') : null
  const o: Operation = {
    name: null, org: null, partnerIds: [], hostId: null, foeId: null, regionIds: [], seaId: null, radiusKm: KIND[n.kind].km, personnel: 0, aircraft: 0, reason: '', startTurn: turn, untilTurn: null, endTurn: null, refId: null, outcome: null,
    ...n, id: `OP-${ops.nextId++}`, at, status: move ? 'moving' : 'active', move, log: [],
  }
  ops.list.push(o)
  note(o, turn, o.reason ? `${opTitle(state, o)} begins. ${o.reason}` : `${opTitle(state, o)} begins.`)
  return o
}

/** The end of an operation. Forces abroad travel home first; then it goes
 *  to the archive. */
export function endOp(state: WorldState, o: Operation, turn: number, outcome: string, opts: { failed?: boolean; home?: boolean } = {}): void {
  if (!running(o)) return
  o.outcome = outcome
  note(o, turn, outcome)
  const goHome = opts.home !== false && KIND[o.kind].own && (o.personnel > 0 || o.aircraft > 0) && !!state.entities[o.ownerId] && o.regionIds.length > 0
  if (!goHome) return archive(state, o, turn, opts.failed ? 'failed' : 'completed')
  const here = placeOf(o, turn).at
  const back = wayTo(state, o.ownerId, o.regionIds[0], o.personnel, turn, KIND[o.kind].group === 'air')
  o.move = { ...back, path: [here, ...[...back.path].reverse().slice(1)] }
  o.status = 'returning'
}
export function archive(state: WorldState, o: Operation, turn: number, status: 'completed' | 'failed' = 'completed'): void {
  const ops = opsOf(state)
  o.status = status
  o.endTurn = turn
  o.move = null
  ops.list = ops.list.filter((x) => x.id !== o.id)
  ops.archive.push(o)
  if (ops.archive.length > ARCHIVE_KEPT) ops.archive.splice(0, ops.archive.length - ARCHIVE_KEPT)
}

export function incident(state: WorldState, x: Omit<OpIncident, 'id' | 'at'> & { at?: LonLat }): void {
  const ops = opsOf(state)
  const at = x.at ?? (x.regionId ? pointOf(state, x.regionId) : null) ?? (x.onId ? capitalPoint(state, x.onId) : null)
  if (!at) return
  ops.incidents.push({ ...x, at, id: `INC-${ops.nextId++}` })
}
export const daysTo = (o: Operation, turn: number): number => (o.move ? Math.max(0, (o.move.arrive - turn) * TICK_DAYS) : 0)
