import type { Operation, War, WorldState } from '@/domain/schemas'
import { TICKS_PER_YEAR } from '../../gameDate'
import { fleetsOf } from '../navy/fleets'
import { SEA } from '../navy/seas'
import { MISSIONS } from './data'
import { activeOps, archive, available, endOp, incident, note, opsOf, running, startOp, tellOp } from './core'
import { borderRegions, capitalPoint, capitalRegion, pointOf, wayTo } from './geo'
import { KIND, opTitle } from './kinds'

/**
 * Keeps the list of operations in step with the world every tick: arrivals,
 * ends of mandates, and the operations that follow wars, occupations,
 * fleets and international events kept by other systems.
 */
const nm = (s: WorldState, id: string | null | undefined) => (id ? (s.entities[id]?.name ?? id) : '')
export const fighting = (s: WorldState, a: string, b: string): War | null =>
  Object.values(s.wars).find((w) => w.active && ((w.attackerIds.includes(a) && w.defenderIds.includes(b)) || (w.attackerIds.includes(b) && w.defenderIds.includes(a)))) ?? null
const alive = (s: WorldState, id: string | null): boolean => !!id && (s.entities[id]?.territoryRegionIds.length ?? 0) > 0

/** The missions of a new game. */
export function seedOps(state: WorldState): void {
  opsOf(state)
  if (state.turn > 40 || activeOps(state).some((o) => o.since)) return
  for (const m of MISSIONS) {
    const host = state.entities[m.host]
    if (!host || !state.entities[m.lead]) continue
    const region = (m.place && host.territoryRegionIds.find((r) => state.regions[r]?.name === m.place)) || capitalRegion(state, m.host)
    if (!region) continue
    const o = startOp(state, {
      kind: m.kind, name: m.name, ownerId: m.lead, partnerIds: m.with.filter((x) => state.entities[x]), org: m.org, hostId: m.host, regionIds: [region], personnel: m.people, radiusKm: m.km,
      objective: m.what, reason: `Under way since ${m.since}.`, since: m.since, untilTurn: m.leaving ? state.turn + Math.round(TICKS_PER_YEAR * 0.9) : null,
    }, state.turn)
    o.log = [{ turn: state.turn, text: `${m.name} has been at work since ${m.since}, with about ${m.people.toLocaleString('en-US')} people${m.leaving ? '. It is now preparing to leave' : ''}.` }]
  }
}

export function syncOps(state: WorldState, turn: number): void {
  const ops = opsOf(state)
  travel(state, turn)
  wars(state, turn)
  occupations(state, turn)
  fleets(state, turn)
  events(state, turn)
  ops.incidents = ops.incidents.filter((x) => x.untilTurn > turn)
}

function travel(state: WorldState, turn: number): void {
  for (const o of [...activeOps(state)]) {
    if (o.status === 'returning' || (o.kind === 'withdrawal' && o.move)) {
      if (!o.move || o.move.arrive <= turn) {
        note(o, turn, `The last of the forces are home in ${nm(state, o.ownerId)}.`)
        if (o.ownerId === state.playerEntityId) tellOp(state, o, turn, `Our Forces Are Back From ${nm(state, o.hostId) || 'Their Deployment'}`, `${opTitle(state, o).replace(/ \(going home\)$/, '')} is over: the last units have returned.`, 'medium')
        archive(state, o, turn)
      }
      continue
    }
    if (o.status === 'moving' && o.move && o.move.arrive <= turn) {
      o.status = 'active'
      o.move = null
      const place = o.regionIds[0] ? (state.regions[o.regionIds[0]]?.name ?? nm(state, o.hostId)) : nm(state, o.hostId)
      note(o, turn, `The forces have arrived in ${place}.`)
      if (o.kind === 'reinforcement') relieve(state, o)
      if (o.ownerId === state.playerEntityId) tellOp(state, o, turn, `Our Forces Arrive in ${place}`, `${opTitle(state, o)}: the forces have arrived${o.personnel ? `, ${o.personnel.toLocaleString('en-US')} strong,` : ''} and are taking up their positions.`, 'major')
    }
    // What ends an operation.
    if (!alive(state, o.ownerId)) { archive(state, o, turn, 'failed'); continue }
    if (['invasion', 'offensive', 'civil_war', 'fleet', 'occupation'].includes(o.kind)) continue
    if (o.untilTurn != null && o.untilTurn <= turn) { endOp(state, o, turn, o.kind === 'air_campaign' ? 'The strikes have stopped.' : 'Its mandate has run out.'); continue }
    if (o.hostId && o.hostId !== o.ownerId && !alive(state, o.hostId)) { endOp(state, o, turn, `${nm(state, o.hostId)} no longer exists as a state.`); continue }
    if (o.hostId && o.hostId !== o.ownerId && ['coalition', 'air_deploy', 'air_defence', 'advisory', 'training', 'peacekeeping', 'corridor', 'observers', 'monitoring'].includes(o.kind) && fighting(state, o.ownerId, o.hostId)) {
      endOp(state, o, turn, `War broke out between ${nm(state, o.ownerId)} and ${nm(state, o.hostId)}, and the mission had to leave.`, { failed: true })
      continue
    }
    if (o.kind === 'border' && o.foeId && fighting(state, o.ownerId, o.foeId)) {
      // The troops on the border are now the front line.
      endOp(state, o, turn, `War with ${nm(state, o.foeId)}: the forces on the border joined the front.`, { home: false })
      continue
    }
    if (['air_campaign', 'reinforcement'].includes(o.kind) && o.refId && !state.wars[o.refId]?.active) { endOp(state, o, turn, 'The war is over.'); continue }
    if (o.kind === 'reinforcement' && o.regionIds[0]) {
      const w = o.refId ? state.wars[o.refId] : null
      const side = w ? (w.attackerIds.includes(o.ownerId) ? w.attackerIds : w.defenderIds) : [o.ownerId]
      const c = state.regions[o.regionIds[0]]?.controllerId
      if (c && !side.includes(c)) endOp(state, o, turn, `${state.regions[o.regionIds[0]].name} has fallen; what is left of the units falls back.`, { failed: true })
    }
    if (o.kind === 'un_admin' || o.kind === 'dmz') {
      if (!o.regionIds.some((r) => state.regions[r])) archive(state, o, turn)
      else if (o.kind === 'dmz' && o.hostId && o.foeId && fighting(state, o.hostId, o.foeId) && !((fighting(state, o.hostId, o.foeId)!.ceasefireUntil ?? -1) > turn) && o.startTurn < fighting(state, o.hostId, o.foeId)!.startTurn) endOp(state, o, turn, 'War has broken out again and the zone is no longer respected.', { failed: true })
    }
  }
}
/** Fresh troops push an assault back a little. */
function relieve(state: WorldState, o: Operation): void {
  const w = o.refId ? state.wars[o.refId] : null
  const p = w?.front?.progress[o.regionIds[0]]
  if (!w || !p) return
  const mine = w.attackerIds.includes(o.ownerId) ? w.attackerIds : w.defenderIds
  p.pct = mine.includes(p.by) ? Math.min(95, p.pct + 6) : Math.max(1, p.pct - 10)
}

function wars(state: WorldState, turn: number): void {
  const list = activeOps(state)
  for (const w of Object.values(state.wars)) {
    const lead = w.attackerIds.find((id) => state.entities[id]) ?? w.attackerIds[0]
    const foe = w.defenderIds.find((id) => state.entities[id]) ?? w.defenderIds[0]
    let o = list.find((x) => x.refId === w.id && (x.kind === 'invasion' || x.kind === 'civil_war'))
    if (!w.active) {
      if (o) {
        const took = occupiedFrom(state, w.attackerIds, w.defenderIds)
        endOp(state, o, turn, took ? `The fighting has ended. ${nm(state, lead)} still holds ${took} region${took === 1 ? '' : 's'}.` : 'The fighting has ended.', { home: false })
      }
      for (const x of [...activeOps(state)]) if (x.kind === 'offensive' && x.refId?.startsWith(`${w.id}|`)) endOp(state, x, turn, 'The war is over.', { home: false })
      continue
    }
    if (!state.entities[lead] || !state.entities[foe]) continue
    if (!o) {
      // In a civil war the country it tears apart is the host.
      const host = w.isCivilWar ? (lead.startsWith('REBEL') ? foe : lead) : foe
      o = startOp(state, { kind: w.isCivilWar ? 'civil_war' : 'invasion', ownerId: lead, partnerIds: w.attackerIds.filter((x) => x !== lead), hostId: host, foeId: foe, refId: w.id, objective: w.isCivilWar ? 'Decide who governs the country' : `Defeat ${nm(state, foe)}`, regionIds: [], at: capitalPoint(state, host) }, w.startTurn)
      if (w.id === 'WAR-RUS-UKR-0') o.since = '2022'
      o.log = [{ turn: w.startTurn, text: w.isCivilWar ? `Fighting between the government and the rebels in ${nm(state, host)}.` : `The forces of ${nm(state, lead)} attack ${nm(state, foe)}.` }]
    }
    o.status = (w.ceasefireUntil ?? -1) > turn ? 'suspended' : 'active'
    o.ownerId = lead
    o.partnerIds = w.attackerIds.filter((x) => x !== lead)
    const f = w.front
    o.regionIds = Object.entries(f?.progress ?? {}).sort((a, b) => b[1].pct - a[1].pct).map(([r]) => r).slice(0, 8)
    const p = o.regionIds[0] ? pointOf(state, o.regionIds[0]) : null
    if (p) o.at = p
    for (const [r, t] of Object.entries(f?.takenTurn ?? {})) {
      if (t < turn - 1) continue
      const text = `${nm(state, state.regions[r]?.controllerId)} takes ${state.regions[r]?.name}.`
      if (!o.log.some((l) => l.text === text && turn - l.turn < 4)) note(o, turn, text)
    }
    // Its offensive, if one is running.
    const off = w.offensive && w.offensive.untilTurn >= turn ? w.offensive : null
    const ref = off ? `${w.id}|${off.byId}|${off.sinceTurn}` : null
    for (const x of [...activeOps(state)]) if (x.kind === 'offensive' && x.refId?.startsWith(`${w.id}|`) && x.refId !== ref) endOp(state, x, turn, 'The offensive has run its course.', { home: false })
    if (off && ref) {
      const side = w.attackerIds.includes(off.byId) ? w.defenderIds : w.attackerIds
      const target = side.find((id) => state.entities[id]) ?? side[0]
      let x = activeOps(state).find((y) => y.refId === ref)
      x ??= startOp(state, { kind: 'offensive', ownerId: off.byId, foeId: target, hostId: target, refId: ref, objective: off.objectiveRegionIds[0] ? `Take ${state.regions[off.objectiveRegionIds[0]]?.name}` : 'Break through the front', at: o.at }, off.sinceTurn)
      const mine = w.attackerIds.includes(off.byId) ? w.attackerIds : w.defenderIds
      x.regionIds = Object.entries(f?.progress ?? {}).filter(([, q]) => mine.includes(q.by)).map(([r]) => r).slice(0, 6)
      const at = x.regionIds[0] ? pointOf(state, x.regionIds[0]) : null
      if (at) x.at = at
      x.personnel = Math.round(((state.entities[off.byId]?.military.personnelActive ?? 0) * off.commitmentPct) / 100)
      x.untilTurn = off.untilTurn
    }
  }
}
const occupiedFrom = (s: WorldState, holders: string[], owners: string[]): number => holders.reduce((n, h) => n + (s.entities[h]?.territoryRegionIds ?? []).filter((r) => owners.includes(s.regions[r]?.countryId ?? '')).length, 0)

/** The troops of an occupation set out for home. */
export function goHome(state: WorldState, o: Operation, turn: number): Operation {
  const back = wayTo(state, o.ownerId, o.regionIds[0], o.personnel, turn)
  const x = startOp(state, { kind: 'withdrawal', ownerId: o.ownerId, hostId: o.hostId, regionIds: [...o.regionIds], personnel: o.personnel, objective: `Leave ${nm(state, o.hostId)}`, reason: 'The occupation has ended.' }, turn)
  x.move = { ...back, path: [...back.path].reverse() }
  x.status = 'moving'
  tellOp(state, x, turn, `${nm(state, o.ownerId)} Withdraws From ${nm(state, o.hostId)}`, `The troops of ${nm(state, o.ownerId)} are leaving the land they occupied in ${nm(state, o.hostId)}.`, 'medium')
  return x
}

/** Land held by one country that belongs to another. Rebels holding land in
 *  their own country are a civil war, not an occupation. */
function occupations(state: WorldState, turn: number): void {
  const held = new Map<string, string[]>()
  for (const r of Object.values(state.regions)) {
    if (r.controllerId === r.countryId || !state.entities[r.controllerId] || !state.entities[r.countryId]) continue
    if (r.controllerId.startsWith('REBEL') || r.countryId.startsWith('REBEL')) continue
    const k = `${r.controllerId}|${r.countryId}`
    const l = held.get(k)
    if (l) l.push(r.id)
    else held.set(k, [r.id])
  }
  for (const o of [...activeOps(state)]) {
    if (o.kind !== 'occupation' || !running(o)) continue
    const now = held.get(`${o.ownerId}|${o.hostId}`)
    if (now) continue
    // Gone: annexed, or given back and the troops leave.
    const annexed = o.regionIds.some((r) => state.regions[r]?.countryId === o.ownerId)
    endOp(state, o, turn, annexed ? `The land was made part of ${nm(state, o.ownerId)}; the occupation is over.` : `The occupied land is no longer in the hands of ${nm(state, o.ownerId)}.`, { home: false })
    if (annexed || !state.entities[o.ownerId] || !o.regionIds[0] || (o.hostId && fighting(state, o.ownerId, o.hostId))) continue
    goHome(state, o, turn)
  }
  for (const [k, regions] of held) {
    const [holder, owner] = k.split('|')
    let o = activeOps(state).find((x) => x.kind === 'occupation' && running(x) && x.ownerId === holder && x.hostId === owner)
    const e = state.entities[holder]
    const people = regions.reduce((s, r) => s + state.regions[r].populationShare, 0) * state.entities[owner].population.total
    const troops = Math.round(Math.min(e.military.personnelActive * 0.2, Math.max(800 * regions.length, people * 0.004)) / 100) * 100
    if (!o) {
      const since = (state.sim!.ownership ?? []).findLast((x) => x.kind === 'occupation' && x.toId === holder && regions.some((r) => x.regionIds.includes(r)))?.turn ?? turn
      const w = Object.values(state.wars).findLast((x) => [...x.attackerIds, ...x.defenderIds].includes(holder) && [...x.attackerIds, ...x.defenderIds].includes(owner))
      o = startOp(state, { kind: 'occupation', ownerId: holder, hostId: owner, regionIds: regions, personnel: troops, stage: 0, refId: w?.id ?? null, objective: `Hold ${regions.length === 1 ? state.regions[regions[0]].name : `${regions.length} regions`} of ${nm(state, owner)}` }, Math.min(turn, since))
      if (w?.id === 'WAR-RUS-UKR-0' && since === 0) o.since = '2022'
      o.log = [{ turn: o.startTurn, text: `Troops of ${nm(state, holder)} control ${regions.slice(0, 3).map((r) => state.regions[r].name).join(', ')}${regions.length > 3 ? ` and ${regions.length - 3} more regions` : ''}.` }]
      if (turn > 1) tellOp(state, o, turn, `${nm(state, holder)} Occupies Part of ${nm(state, owner)}`, `Troops of ${nm(state, holder)} control ${regions.slice(0, 3).map((r) => state.regions[r].name).join(', ')}. The land still belongs to ${nm(state, owner)} under international law.`, 'medium')
    }
    const added = regions.filter((r) => !o.regionIds.includes(r))
    const lost = o.regionIds.filter((r) => !regions.includes(r))
    if (added.length && o.regionIds.length !== regions.length) note(o, turn, `Control extends to ${added.slice(0, 3).map((r) => state.regions[r].name).join(', ')}${added.length > 3 ? ` and ${added.length - 3} more` : ''}.`)
    if (lost.length) note(o, turn, `${lost.slice(0, 3).map((r) => state.regions[r]?.name).join(', ')} ${lost.length > 1 ? 'are' : 'is'} no longer occupied.`)
    o.regionIds = regions
    o.personnel = Math.max(0, troops)
    o.at = pointOf(state, regions[0]) ?? o.at
    const age = turn - o.startTurn
    // An occupier settles in: an administration after some months.
    if (o.stage === 0 && age >= 20 && holder !== state.playerEntityId) { o.stage = 1; note(o, turn, 'A military administration runs the occupied land.') }
    if (o.stage === 1 && age >= 40 && holder !== state.playerEntityId) { o.stage = 2; note(o, turn, 'Checkpoints control the roads.') }
  }
}

function fleets(state: WorldState, turn: number): void {
  const owners = new Set((state.sim?.navy?.fleets ?? []).map((f) => f.ownerId))
  const seen = new Set<string>()
  for (const id of owners) for (const f of fleetsOf(state, id)) {
    const key = `${f.id}|${f.mission}|${f.targetId ?? ''}`
    if (f.mission === 'home') continue
    seen.add(key)
    const goal = f.route.length ? f.route[f.route.length - 1].seaId : f.seaId
    let o = activeOps(state).find((x) => x.refId === key)
    if (!o) {
      const what = { patrol: 'Patrol', deterrence: 'Deter', escort: 'Escort merchant ships and keep the strait open', blockade: 'Blockade', exercise: 'Exercises', home: '' }[f.mission]
      o = startOp(state, { kind: 'fleet', name: f.name, ownerId: id, foeId: f.mission === 'blockade' || f.mission === 'deterrence' ? f.targetId : null, seaId: goal, refId: key, at: [SEA[goal].lon, SEA[goal].lat], objective: `${what}${f.targetId && (f.mission === 'blockade' || f.mission === 'deterrence') ? ` ${nm(state, f.targetId)}` : f.mission === 'patrol' ? ` in ${SEA[goal].name}` : ''}` }, f.departedTurn ?? turn)
      o.log = [{ turn: o.startTurn, text: `The ${f.name} sets out for ${SEA[goal].name}.` }]
    }
    if (o.seaId !== goal) { o.seaId = goal; o.at = [SEA[goal].lon, SEA[goal].lat]; note(o, turn, `New orders: ${SEA[goal].name}.`) }
    if (!f.route.length && o.log.length === 1 && f.sinceTurn >= o.startTurn) note(o, turn, `On station in ${SEA[goal].name}.`)
    o.status = f.route.length ? 'moving' : 'active' // its position is the fleet's own
  }
  for (const o of [...activeOps(state)]) if (o.kind === 'fleet' && !seen.has(o.refId ?? '')) endOp(state, o, turn, 'The fleet has new orders or is going home.', { home: false })
  // Naval battles of this tick.
  for (const c of state.sim?.navy?.clashes ?? []) {
    if (c.turn < turn - 1 || opsOf(state).incidents.some((x) => x.kind === 'naval_battle' && x.turn === c.turn && x.byId === c.aId && x.onId === c.bId)) continue
    incident(state, { kind: 'naval_battle', turn: c.turn, untilTurn: c.turn + 12, regionId: null, at: [SEA[c.seaId].lon, SEA[c.seaId].lat], byId: c.aId, onId: c.bId, text: `${nm(state, c.aId)} and ${nm(state, c.bId)} fought in ${SEA[c.seaId].name}: ${c.lostA} and ${c.lostB} ships were lost.`, opId: null })
  }
}

/** International events that put soldiers on the ground. */
const LOUD: Record<string, 'airspace_violation' | 'clash'> = { airspace_violation: 'airspace_violation', border_clash: 'clash', border_incident: 'clash', military_accident: 'clash', naval_faceoff: 'clash' }
function events(state: WorldState, turn: number): void {
  const ops = opsOf(state)
  for (const ev of state.sim?.events ?? []) {
    if (ev.status !== 'active' || turn - ev.turn > 12) continue
    const [a, b] = ev.ids
    if (!state.entities[a]) continue
    if (LOUD[ev.def] && b) {
      if (turn - ev.turn > 1 || ops.incidents.some((x) => x.opId === ev.id)) continue
      const r = borderRegions(state, b, a)[0] ?? capitalRegion(state, b)
      incident(state, { kind: LOUD[ev.def], turn: ev.turn, untilTurn: ev.turn + 15, regionId: r, byId: a, onId: b, text: ev.title, opId: ev.id })
      continue
    }
    const kind = ({ peacekeepers: 'peacekeeping', border_buildup: 'border', joint_exercise: 'joint', humanitarian_corridor: 'corridor' } as Record<string, Operation['kind']>)[ev.def]
    if (!kind || !b || !state.entities[b] || [...ops.list, ...ops.archive].some((o) => o.refId === ev.id)) continue
    if (activeOps(state).some((o) => o.kind === kind && o.ownerId === a && (kind === 'border' ? o.foeId : o.hostId) === b)) continue
    if (kind === 'corridor') {
      const war = fighting(state, a, b)
      const host = war ? war.defenderIds[0] : b
      const region = war ? (Object.keys(war.front?.progress ?? {})[0] ?? capitalRegion(state, host)) : capitalRegion(state, host)
      if (region) startOp(state, { kind, ownerId: a, partnerIds: [b], hostId: host, regionIds: [region], refId: ev.id, untilTurn: turn + 60, objective: 'Let food, medicine and civilians through', reason: ev.title }, turn)
      continue
    }
    const region = kind === 'border' ? borderRegions(state, a, b)[0] : capitalRegion(state, b)
    if (!region) continue
    const share = kind === 'peacekeeping' ? 0.03 : 0.06
    const people = Math.round(Math.min(available(state, a).personnel, kind === 'peacekeeping' ? 8000 : 40000, state.entities[a].military.personnelActive * share) / 100) * 100
    if (people < 200) continue
    startOp(state, {
      kind, ownerId: a, hostId: kind === 'border' ? a : b, foeId: kind === 'border' ? b : null, partnerIds: kind === 'joint' ? [b] : [], regionIds: [region], personnel: people, refId: ev.id,
      untilTurn: turn + (kind === 'peacekeeping' ? 180 : kind === 'joint' ? 12 : 60), objective: kind === 'peacekeeping' ? `Protect civilians and guard roads in ${nm(state, b)}` : kind === 'joint' ? 'Train together' : `Watch the border with ${nm(state, b)}`, reason: ev.title,
    }, turn, true)
  }
}

export { KIND }
