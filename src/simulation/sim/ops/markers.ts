import type { LonLat, Operation, Region, WorldState } from '@/domain/schemas'
import { formatGameDate, formatShortGameDate, TICKS_PER_YEAR } from '../../gameDate'
import { demilitarized } from '../../modules/peace'
import { TREATY_NAME, areAllied } from '../relations'
import { basesOf } from '../diary/forces'
import { fleetPower, positionOf } from '../navy/fleets'
import { SEA } from '../navy/seas'
import { activeOps, daysTo, findOp, running } from './core'
import { CARRIER_FLEETS } from './data'
import { along, capitalPoint, capitalRegion, km, next, placeOf, pointOf, type Move } from './geo'
import { GROUP_LABEL, groupOf, KIND, opTitle, whereText } from './kinds'
import { upkeepOf } from './month'
import { CONFIDENCE_LABEL, estimate } from '../intel'
import { isStaff, menOf } from '../mil/field'
import { branchName, findFormation, holdingOf, KIND_NAME, kitText, readyOf } from '../mil/formations'

/**
 * What the map shows. Everything here is read from the state of the world
 * each time: the markers hold no facts of their own, and drawing them (see
 * ui/map/opsLayer.ts) is a separate matter.
 */
export type MarkerGroup = 'ground' | 'air' | 'naval' | 'international' | 'humanitarian' | 'territory' | 'installation'
export const MARKER_GROUP_LABEL: Record<MarkerGroup, string> = {
  ground: 'Ground forces', air: 'Air operations', naval: 'Naval operations', international: 'UN and international missions', humanitarian: 'Humanitarian operations', territory: 'Territorial control', installation: 'Military installations',
}
/** Every kind of marker: its name, group and meaning. The legend is this list. */
export const MARKER = {
  invasion: ['Invasion force', 'ground', 'An army attacking another country, moving the way the arrow points'],
  advance: ['Advancing force', 'ground', 'An assault under way on a region; the arrow grows as it gets further'],
  defence: ['Defensive position', 'ground', 'Troops holding a region under attack'],
  reinforcement: ['Reinforcements', 'ground', 'Fresh troops on their way to the front, or holding it'],
  staging: ['Staging area', 'ground', 'Troops gathered and ready to move'],
  encircled: ['Encircled forces', 'ground', 'A region cut off from all friendly ground'],
  division: ['Division', 'ground', 'A brigade, division or corps, where it stands or on the march'],
  retreat: ['Retreating force', 'ground', 'Troops falling back from a region just lost'],
  occupation: ['Occupation forces', 'ground', 'Troops holding land that belongs to another country'],
  border: ['Border deployment', 'ground', 'Troops moved up to a border'],
  withdrawal: ['Withdrawal', 'ground', 'Forces on their way home'],
  checkpoint: ['Military checkpoint', 'ground', 'Control of the roads in occupied land'],
  frontline: ['Front line', 'ground', 'Where two armies at war face each other'],
  contested: ['Contested ground', 'ground', 'A region being fought over'],
  supply: ['Supply hub', 'ground', 'Where an army at war is supplied from'],
  coalition: ['Coalition forces', 'international', 'Troops helping another country at its invitation'],
  joint: ['Joint operation', 'international', 'Forces of several countries under one plan'],
  airstrike: ['Air strike', 'air', 'A place bombed in the last weeks'],
  strike_area: ['Area affected by air strikes', 'air', 'The area an air campaign covers'],
  air_defence: ['Air defence coverage', 'air', 'The area air defence units protect'],
  air_patrol: ['Air patrol zone', 'air', 'Airspace watched by fighters'],
  air_deploy: ['Aircraft deployment', 'air', 'Combat aircraft stationed abroad'],
  recon: ['Reconnaissance zone', 'air', 'Where reconnaissance aircraft fly'],
  no_fly: ['No-fly zone', 'air', 'Airspace closed to an enemy or to all foreign military aircraft'],
  violation: ['Airspace violation', 'air', 'Foreign military aircraft crossed a border'],
  clash: ['Border clash', 'ground', 'An exchange of fire or an incident between soldiers'],
  air_wing: ['Air formation', 'air', 'A wing of fighters, bombers, transport or other aircraft'],
  damaged_airfield: ['Damaged airfield', 'air', 'An airport in a region bombed in the last weeks'],
  fleet: ['Fleet', 'naval', 'Warships; the bow points where they sail'],
  carrier: ['Carrier group', 'naval', 'A fleet that sails with an aircraft carrier'],
  sub_patrol: ['Submarine patrol area', 'naval', 'A rough area only: nobody but its owner knows where the submarine is'],
  blockade: ['Naval blockade', 'naval', 'Warships cut off the ports of an enemy'],
  exclusion: ['Maritime exclusion zone', 'naval', 'Waters closed to foreign ships'],
  naval_battle: ['Naval battle', 'naval', 'Fleets fought here in the last weeks'],
  naval_patrol: ['Naval patrol', 'naval', 'A fleet on patrol, or its route'],
  amphibious: ['Amphibious operation', 'naval', 'A landing from the sea'],
  port_occupation: ['Occupied port', 'naval', 'A port in occupied land'],
  maritime_security: ['Maritime security', 'naval', 'Warships escorting merchant ships through a strait'],
  peacekeepers: ['Peacekeepers', 'international', 'A peacekeeping mission; blue for the United Nations'],
  observers: ['Observer mission', 'international', 'Unarmed observers'],
  monitoring: ['Ceasefire monitoring', 'international', 'A mission watching a ceasefire line'],
  withdrawal_watch: ['Withdrawal monitoring', 'international', 'Witnesses to the departure of foreign troops'],
  dmz: ['Demilitarized zone', 'international', 'Land without troops or fortifications'],
  allied_force: ['Allied formation', 'international', 'Troops or aircraft of a country allied with yours'],
  advisory: ['Military advisers', 'international', 'Advisers to a foreign army; they do not fight'],
  training: ['Training mission', 'international', 'Instructors for a foreign army'],
  un_admin: ['International administration', 'international', 'Land governed by the United Nations for a time'],
  corridor: ['Humanitarian protection zone', 'humanitarian', 'Protected ground for food, medicine and civilians'],
  occupied: ['Occupied territory', 'territory', 'Held by a foreign army, but legally still part of its own country'],
  annexed: ['Annexed territory', 'territory', 'Made part of another country during this campaign'],
  disputed: ['Disputed territory', 'territory', 'Claimed by more than one state'],
  separatist: ['Separatist area', 'territory', 'An armed movement for independence is active here'],
  rebel: ['Rebel-controlled territory', 'territory', 'Held by rebels in a civil war'],
  government: ['Government-controlled territory', 'territory', 'Held by the government in a civil war'],
  autonomous: ['Autonomous region', 'territory', 'Governs itself within its country'],
  new_state: ['Newly independent state', 'territory', 'Became independent in the last ten years'],
  recognized_border: ['Border settled by treaty', 'territory', 'A new border both sides have signed for'],
  claim: ['Unrecognized claim', 'territory', 'A claim by a state that does not control the land'],
  new_base: ['Base under construction', 'installation', 'A military base being built'],
  airbase: ['Air base', 'installation', 'A military airfield'],
  base: ['Military base', 'installation', 'A base, with the flag of the country that uses it'],
} as const satisfies Record<string, readonly [string, MarkerGroup, string]>
export type MarkerType = keyof typeof MARKER
export const MARKER_TYPES = Object.keys(MARKER) as MarkerType[]
export type ZoneStyle = 'strike' | 'nofly' | 'defence' | 'patrol' | 'recon' | 'deploy' | 'blockade' | 'exclusion' | 'sub' | 'peace' | 'human' | 'watch'

export interface MapMarker {
  id: string
  type: MarkerType
  at: LonLat
  /** Whose it is: its flag is shown. */
  ownerId: string
  org: string | null
  /** The other countries it concerns, for the filters. */
  others: string[]
  title: string
  /** What is shown first when there is little room, 0-100. */
  weight: number
  regionId: string | null
  /** Its position is computed for any moment from these. */
  move?: Move
  fleetId?: string
  /** A division or air wing (sim/mil). */
  formationId?: string
  heading?: number | null
  /** Arrows: where they start, and how far along they are (0-1). */
  from?: LonLat
  progress?: number
  zone?: { km: number; style: ZoneStyle }
  opId?: string
  incidentId?: string
  /** Regions, treaty or war behind it. */
  regionIds?: string[]
  warId?: string
  fact?: string
}
/** Places of the real world, loaded by the map (public/data/region-facts.json). */
export type Sites = Record<string, { airports?: { name: string; large: boolean }[]; ports?: string[]; bases?: { name: string; operatorId?: string }[] }>

const nm = (s: WorldState, id: string | null | undefined) => (id ? (s.entities[id]?.name ?? id) : '')
const PEACE: Partial<Record<Operation['kind'], MarkerType>> = { peacekeeping: 'peacekeepers', observers: 'observers', monitoring: 'monitoring', withdrawal_watch: 'withdrawal_watch', dmz: 'dmz', advisory: 'advisory', training: 'training', un_admin: 'un_admin', corridor: 'corridor', coalition: 'coalition', joint: 'joint' }
const ZONES: Partial<Record<Operation['kind'], ZoneStyle>> = { no_fly: 'nofly', air_defence: 'defence', air_patrol: 'patrol', recon: 'recon', air_campaign: 'strike', exclusion: 'exclusion', sub_patrol: 'sub', peacekeeping: 'peace', observers: 'watch', monitoring: 'watch', withdrawal_watch: 'watch', corridor: 'human' }

export function markersOf(state: WorldState, sites: Sites | null = null): MapMarker[] {
  const out: MapMarker[] = []
  const me = state.playerEntityId
  const add = (m: Omit<MapMarker, 'org' | 'others' | 'regionId'> & Partial<MapMarker>) => out.push({ org: null, others: [], regionId: null, ...m })
  const own = (id: string, others: string[] = []) => (id === me || others.includes(me) ? 12 : 0)

  // Operations of the list.
  for (const o of activeOps(state)) {
    const others = [o.hostId, o.foeId, ...o.partnerIds].filter((x): x is string => !!x && x !== o.ownerId)
    const base = { id: o.id, opId: o.id, ownerId: o.ownerId, org: o.org, others, title: opTitle(state, o), regionId: o.regionIds[0] ?? null, regionIds: o.regionIds }
    const here = placeOf(o, state.turn).at
    const travelling = (o.status === 'moving' || o.status === 'returning') && !!o.move
    const zone = !travelling && ZONES[o.kind] && o.radiusKm > 0 ? { km: o.radiusKm, style: ZONES[o.kind]! } : undefined
    if (o.status === 'returning' || o.kind === 'withdrawal') { add({ ...base, type: 'withdrawal', at: here, move: o.move ?? undefined, weight: 55 + own(o.ownerId, others) }); continue }
    if (['invasion', 'offensive', 'civil_war'].includes(o.kind)) continue // drawn from the war itself, below
    if (o.kind === 'fleet') continue // drawn as the fleet
    if (o.kind === 'occupation') {
      // One marker for the force, at the region it holds nearest its middle.
      add({ ...base, type: 'occupation', at: middle(state, o.regionIds) ?? here, weight: 66 + own(o.ownerId, others) })
      if ((o.stage ?? 0) >= 2) for (const r of o.regionIds.slice(1, 4)) { const p = pointOf(state, r); if (p) add({ ...base, id: `${o.id}|cp|${r}`, type: 'checkpoint', at: p, regionId: r, title: `Checkpoints of ${nm(state, o.ownerId)} in ${state.regions[r].name}`, weight: 20 }) }
      if (sites) for (const r of o.regionIds) { const port = sites[r]?.ports?.[0]; const p = port ? pointOf(state, r) : null; if (p) add({ ...base, id: `${o.id}|port|${r}`, type: 'port_occupation', at: p, regionId: r, title: `The port of ${port}, held by ${nm(state, o.ownerId)}`, weight: 34, fact: port }) }
      continue
    }
    const type: MarkerType = PEACE[o.kind] ?? (o.kind === 'air_campaign' ? 'strike_area' : (o.kind as MarkerType))
    const weight = { border: 48, staging: 40, reinforcement: 52, no_fly: 68, peacekeeping: 60, air_campaign: 62, exclusion: 55, dmz: 50, un_admin: 58, sub_patrol: 22, recon: 26, training: 26, advisory: 34 }[o.kind as string] ?? 42
    add({ ...base, type, at: here, move: travelling ? o.move! : undefined, zone, weight: weight + own(o.ownerId, others) + (o.personnel > 10000 ? 6 : 0) })
  }

  // Wars: arrows, positions and fronts from the state of the fighting.
  for (const w of Object.values(state.wars)) {
    if (!w.active) continue
    const lead = w.attackerIds.find((id) => state.entities[id])
    const foe = w.defenderIds.find((id) => state.entities[id])
    if (!lead || !foe) continue
    const op = activeOps(state).find((o) => o.refId === w.id && (o.kind === 'invasion' || o.kind === 'civil_war'))
    const others = [...w.attackerIds, ...w.defenderIds]
    const sideOf = (id: string) => (w.attackerIds.includes(id) ? w.attackerIds : w.defenderIds)
    const push = 78 + own(lead, others)
    const assaults = Object.entries(w.front?.progress ?? {}).sort((a, b) => b[1].pct - a[1].pct)
    const silent = (w.ceasefireUntil ?? -1) > state.turn
    const front = frontOf(state, w.attackerIds, w.defenderIds)
    // The invasion: from the attacker's side of the front to its main target.
    // Ground hit only from the air is not where the army marches.
    const landing = !front.ours.length
    const main = assaults.find(([r, p]) => w.attackerIds.includes(p.by) && state.regions[r] && (landing || launchPad(state, r, w.attackerIds)))?.[0] ?? front.theirs[0] ?? null
    const goal = main ? pointOf(state, main) : capitalPoint(state, foe)
    const start = main ? launchPad(state, main, w.attackerIds) : null
    const from = start ? pointOf(state, start) : capitalPoint(state, lead)
    if (goal && from && !silent) add({ id: `war|${w.id}`, opId: op?.id, warId: w.id, type: 'invasion', at: goal, from: stretch(from, goal), progress: main ? 0.45 + 0.55 * ((w.front?.progress[main]?.pct ?? 0) / 100) : 0.6, ownerId: lead, others, title: op ? opTitle(state, op) : `${nm(state, lead)} attacks ${nm(state, foe)}`, regionId: main, weight: push + 8 })
    for (const [r, p] of assaults.slice(0, 8)) {
      const at = pointOf(state, r)
      const holder = state.regions[r]?.controllerId
      if (!at || !holder || !state.entities[holder]) continue
      add({ id: `con|${w.id}|${r}`, opId: op?.id, warId: w.id, type: 'contested', at, ownerId: holder, others, title: `${state.regions[r].name}: contested, ${Math.round(p.pct)}% in the hands of ${nm(state, p.by)}`, regionId: r, regionIds: [r], weight: 44, progress: p.pct / 100 })
      if (silent) continue
      const pad = launchPad(state, r, sideOf(p.by))
      const a = pad ? pointOf(state, pad) : null
      if (r !== main || p.by !== lead) {
        if (a) add({ id: `adv|${w.id}|${r}`, opId: op?.id, warId: w.id, type: 'advance', at, from: a, progress: 0.35 + 0.65 * (p.pct / 100), ownerId: p.by, others, title: `${nm(state, p.by)} advances on ${state.regions[r].name}`, regionId: r, weight: 58 })
      }
      if (!a && landing) add({ id: `sea|${w.id}|${r}`, opId: op?.id, warId: w.id, type: 'amphibious', at, from: capitalPoint(state, p.by), progress: 1, ownerId: p.by, others, title: `${nm(state, p.by)} lands in ${state.regions[r].name}`, regionId: r, weight: 70 })
      add({ id: `def|${w.id}|${r}`, opId: op?.id, warId: w.id, type: 'defence', at: shift(at, a), ownerId: holder, others, title: `${nm(state, holder)} defends ${state.regions[r].name}`, regionId: r, weight: 50 })
    }
    if (front.ours.length) {
      const at = pointOf(state, front.ours[Math.floor(front.ours.length / 2)])
      if (at) add({ id: `front|${w.id}`, opId: op?.id, warId: w.id, type: 'frontline', at, ownerId: lead, others, title: `Front between ${nm(state, lead)} and ${nm(state, foe)}${silent ? ' (ceasefire)' : ''}`, regionId: front.ours[0], regionIds: [...front.ours, ...front.theirs], weight: 40 })
    }
    // Cut off, falling back, and where supplies come from.
    for (const side of [w.attackerIds, w.defenderIds]) {
      for (const r of (side === w.attackerIds ? front.ours : front.theirs)) {
        const n = next(r)
        const holder = state.regions[r].controllerId
        if (n.length < 2 || n.some((x) => { const c = state.regions[x]?.controllerId; return !c || side.includes(c) || !(side === w.attackerIds ? w.defenderIds : w.attackerIds).includes(c) })) continue
        const at = pointOf(state, r)
        if (at) add({ id: `enc|${w.id}|${r}`, opId: op?.id, warId: w.id, type: 'encircled', at, ownerId: holder, others, title: `Forces of ${nm(state, holder)} are encircled in ${state.regions[r].name}`, regionId: r, regionIds: [r], weight: 64 })
      }
      const id = side.find((x) => state.entities[x])!
      const hub = supplyHub(state, id, (side === w.attackerIds ? front.ours : front.theirs)[0] ?? null)
      if (hub) add({ id: `sup|${w.id}|${id}`, opId: op?.id, warId: w.id, type: 'supply', at: hub.at, ownerId: id, others, title: hub.title, regionId: hub.regionId, weight: 24 })
    }
    for (const [r, t] of Object.entries(w.front?.takenTurn ?? {})) {
      if (state.turn - t > 6) continue
      const winner = state.regions[r]?.controllerId
      if (!winner || !state.entities[winner]) continue
      const losers = sideOf(winner) === w.attackerIds ? w.defenderIds : w.attackerIds
      const back = next(r).find((x) => losers.includes(state.regions[x]?.controllerId ?? ''))
      const a = pointOf(state, r)
      const b = back ? pointOf(state, back) : null
      if (a && b && back) add({ id: `ret|${w.id}|${r}`, opId: op?.id, warId: w.id, type: 'retreat', at: b, from: a, progress: 0.8, ownerId: state.regions[back].controllerId, others, title: `${nm(state, state.regions[back].controllerId)} falls back from ${state.regions[r].name}`, regionId: r, weight: 46 })
    }
  }

  // Fleets, at their own position.
  for (const f of state.sim?.navy?.fleets ?? []) {
    const p = positionOf(f, state.turn)
    const op = activeOps(state).find((o) => o.kind === 'fleet' && o.refId?.startsWith(`${f.id}|`))
    const others = f.targetId ? [f.targetId] : []
    const there = !f.route.length
    const type: MarkerType = there && f.mission === 'blockade' ? 'blockade' : there && f.mission === 'escort' ? 'maritime_security' : isCarrier(state, f) ? 'carrier' : f.mission === 'patrol' ? 'naval_patrol' : 'fleet'
    add({ id: `fleet|${f.id}`, opId: op?.id, fleetId: f.id, type, at: [p.lon, p.lat], heading: p.heading, ownerId: f.ownerId, others, title: f.name, weight: (f.mission === 'home' ? 18 : 44) + Math.min(14, f.ships / 6) + own(f.ownerId, others), zone: type === 'blockade' ? { km: 330, style: 'blockade' } : undefined })
  }

  formationMarkers(state, add)

  // What happened lately.
  for (const x of state.sim?.ops?.incidents ?? []) {
    const type: MarkerType = x.kind === 'airspace_violation' ? 'violation' : x.kind
    add({ id: x.id, incidentId: x.id, opId: findRunning(state, x.opId), type, at: x.at, ownerId: x.byId, others: x.onId ? [x.onId] : [], title: x.text, regionId: x.regionId, weight: x.kind === 'airstrike' ? 60 : 47, zone: x.kind === 'airstrike' ? { km: 45, style: 'strike' } : undefined })
    const field = x.kind === 'airstrike' && x.regionId ? sites?.[x.regionId]?.airports?.find((a) => a.large)?.name : null
    if (field && x.onId) add({ id: `${x.id}|af`, incidentId: x.id, type: 'damaged_airfield', at: [x.at[0] + 0.25, x.at[1] + 0.2], ownerId: x.onId, others: [x.byId], title: `${field}, damaged by air strikes`, regionId: x.regionId, weight: 30, fact: field })
  }

  territory(state, add)

  // Bases abroad, and bases under construction.
  const seen = new Set<string>()
  for (const e of Object.values(state.entities)) {
    for (const b of e.territoryRegionIds.length ? basesOf(state, e.id) : []) {
      const place = sites ? siteOf(state, sites, b.hostId, b.name) : null
      const n = [...seen].filter((k) => k.startsWith(`${b.hostId}|`)).length
      const p = place?.at ?? spread(capitalPoint(state, b.hostId), n)
      seen.add(`${b.hostId}|${b.name}`)
      const name = b.name.replace(/^the /, '')
      add({ id: `base|${e.id}|${b.hostId}|${b.name}`, type: /\bair (?:base|field)|\bRAF\b/i.test(b.name) ? 'airbase' : 'base', at: p, ownerId: e.id, others: [b.hostId], title: `${name[0].toUpperCase()}${name.slice(1)}`, regionId: place?.regionId ?? capitalRegion(state, b.hostId), weight: 16, fact: `Foreign base in ${nm(state, b.hostId)}` })
    }
    for (const p of e.projects ?? []) if (p.status === 'in_progress' && ['military_base', 'air_base', 'naval_base'].includes(p.type)) add({ id: `new|${p.id}`, type: 'new_base', at: spread(capitalPoint(state, e.id), 2), ownerId: e.id, title: `${nm(state, e.id)} builds ${p.quantity > 1 ? `${p.quantity} ${p.type.replace('_', ' ')}s` : `a${p.type === 'air_base' ? 'n' : ''} ${p.type.replace('_', ' ')}`}`, regionId: capitalRegion(state, e.id), weight: 14, fact: `Ready on ${formatGameDate(p.completeTurn)}` })
  }
  if (sites) for (const [r, s] of Object.entries(sites)) {
    const region = state.regions[r]
    const at = s.bases?.length && region ? pointOf(state, r) : null
    if (!at || !region) continue
    s.bases!.slice(0, 4).forEach((b, i) => {
      if (/\binternational\b/i.test(b.name)) return
      const user = b.operatorId && state.entities[b.operatorId] ? b.operatorId : region.controllerId
      if (!state.entities[user] || seen.has(`${region.countryId}|${b.name}`)) return
      add({ id: `site|${r}|${i}`, type: /\bair(?:\s?(?:base|field|port|station|drome))|\baerodrome|\bRAF\b|\bAFB\b/i.test(b.name) ? 'airbase' : 'base', at: spread(at, i), ownerId: user, others: user !== region.controllerId ? [region.controllerId] : [], title: b.name, regionId: r, weight: 3 })
    })
  }
  return out
}

const findRunning = (s: WorldState, id: string | null): string | undefined => (id && findOp(s, id) ? id : undefined)
const isCarrier = (s: WorldState, f: { name: string; ownerId: string; ships: number }): boolean => CARRIER_FLEETS.has(f.name) || (!!s.entities[f.ownerId]?.built?.aircraft_carrier && f.ships === Math.max(...(s.sim?.navy?.fleets ?? []).filter((x) => x.ownerId === f.ownerId).map((x) => x.ships)))
const spread = (p: LonLat, i: number): LonLat => (i === 0 ? p : [p[0] + Math.cos(i * 2.4) * 0.28, p[1] + Math.sin(i * 2.4) * 0.22])
/** The region of the list nearest their common middle. */
function middle(s: WorldState, regions: string[]): LonLat | null {
  const l = regions.map((r) => pointOf(s, r)).filter((p): p is LonLat => !!p)
  if (!l.length) return null
  const c: LonLat = [l.reduce((a, p) => a + p[0], 0) / l.length, l.reduce((a, p) => a + p[1], 0) / l.length]
  return l.sort((a, b) => km(a, c) - km(b, c))[0]
}
/** A defender stands on the far side of the attack. */
const shift = (at: LonLat, from: LonLat | null): LonLat => { if (!from) return [at[0] + 0.3, at[1]]; const d = Math.max(0.5, Math.hypot(at[0] - from[0], at[1] - from[1])); return [at[0] + ((at[0] - from[0]) / d) * 0.45, at[1] + ((at[1] - from[1]) / d) * 0.45] }
/** An arrow short enough to see is drawn longer, away from its target. */
const stretch = (from: LonLat, to: LonLat): LonLat => { const d = Math.hypot(to[0] - from[0], to[1] - from[1]); return d >= 2.2 || d === 0 ? from : [to[0] - ((to[0] - from[0]) / d) * 2.2, to[1] - ((to[1] - from[1]) / d) * 2.2] }
const launchPad = (s: WorldState, region: string, side: string[]): string | null => next(region).find((n) => side.includes(s.regions[n]?.controllerId ?? '')) ?? null

/** Regions of both sides that touch each other. */
export function frontOf(s: WorldState, a: string[], b: string[]): { ours: string[]; theirs: string[] } {
  const small = a.reduce((n, id) => n + (s.entities[id]?.territoryRegionIds.length ?? 0), 0) <= b.reduce((n, id) => n + (s.entities[id]?.territoryRegionIds.length ?? 0), 0)
  const [x, y] = small ? [a, b] : [b, a]
  const mine = new Set<string>()
  const theirs = new Set<string>()
  for (const id of x) for (const r of s.entities[id]?.territoryRegionIds ?? []) for (const n of next(r)) if (y.includes(s.regions[n]?.controllerId ?? '')) { mine.add(r); theirs.add(n) }
  return small ? { ours: [...mine], theirs: [...theirs] } : { ours: [...theirs], theirs: [...mine] }
}
/** The capital or the base abroad nearest to the front. */
function supplyHub(s: WorldState, id: string, front: string | null): { at: LonLat; regionId: string | null; title: string } | null {
  const cap = capitalRegion(s, id)
  const at = capitalPoint(s, id)
  const goal = front ? pointOf(s, front) : null
  let best = { at, regionId: cap, title: `Main supply hub of ${nm(s, id)}: ${s.entities[id]?.capital ?? ''}` }
  if (goal) for (const t of Object.values(s.treaties)) if (t.active && t.base?.operatorId === id) {
    const p = capitalPoint(s, t.base.hostId)
    if (km(p, goal) < km(best.at, goal)) best = { at: p, regionId: capitalRegion(s, t.base.hostId), title: `Supply hub of ${nm(s, id)} at its base in ${nm(s, t.base.hostId)}` }
  }
  return cap && (s.regions[cap]?.controllerId === id || best.regionId !== cap) ? best : null
}
/** The region a named base is in, by the facts of the map. */
function siteOf(s: WorldState, sites: Sites, host: string, name: string): { at: LonLat; regionId: string } | null {
  const core = name.replace(/^the /, '').replace(/\b(?:air|naval|base|support|station|camp|raf|military|at|in|near|garrison)\b/gi, ' ').trim().split(/\s+/)[0]?.toLowerCase()
  if (!core || core.length < 4) return null
  for (const r of s.entities[host]?.territoryRegionIds ?? []) if (sites[r]?.bases?.some((b) => b.name.toLowerCase().includes(core))) { const at = pointOf(s, r); if (at) return { at, regionId: r } }
  return null
}

// ---------------------------------------------------------------- territory
export type Control = 'national' | 'occupied' | 'annexed' | 'contested' | 'rebel' | 'separatist' | 'un_admin' | 'autonomous' | 'dmz' | 'disputed' | 'independent'
export const CONTROL_LABEL: Record<Control, string> = {
  national: 'National control', occupied: 'Foreign-occupied', annexed: 'Annexed', contested: 'Contested in battle', rebel: 'Rebel-controlled', separatist: 'Separatist activity', un_admin: 'Internationally administered', autonomous: 'Autonomous',
  dmz: 'Demilitarized', disputed: 'Disputed claim', independent: 'Newly independent',
}
export const CONTROL_COLOR: Record<Control, string> = { national: '#5b7c5a', occupied: '#2a0b0b', annexed: '#a066d3', contested: '#f2c12e', rebel: '#c2491d', separatist: '#e58a2b', un_admin: '#4aa3df', autonomous: '#3fb59b', dmz: '#dfe6ee', disputed: '#7a3fb0', independent: '#6fcf5a' }
export interface Held { status: Control; /** Who holds or claims it. */ byId: string | null; ownerId: string }

/** Every region that is not simply under its own government. A region has
 *  one status: what matters most on the ground comes first. */
export function controlMap(state: WorldState): Map<string, Held> {
  const out = new Map<string, Held>()
  const fought = new Map<string, string>()
  for (const w of Object.values(state.wars)) if (w.active) for (const [r, p] of Object.entries(w.front?.progress ?? {})) fought.set(r, p.by)
  const admin = new Set<string>()
  const zone = new Set<string>()
  for (const o of activeOps(state)) if (running(o)) for (const r of o.kind === 'un_admin' ? o.regionIds : o.kind === 'dmz' ? o.regionIds : []) (o.kind === 'dmz' ? zone : admin).add(r)
  for (const t of Object.values(state.treaties)) if (t.active && t.terms) for (const x of t.terms) if (x.kind === 'demilitarized') for (const r of x.regionIds) if (demilitarized(state, r)) zone.add(r)
  const armed = new Map<string, Control>()
  for (const m of state.sim?.movements ?? []) if (m.status === 'active' && (m.armed || m.autonomy >= 60)) for (const r of m.regionIds) armed.set(r, m.armed ? 'separatist' : 'autonomous')
  for (const r of Object.values(state.regions)) {
    const put = (status: Control, byId: string | null) => out.set(r.id, { status, byId, ownerId: r.countryId })
    if (fought.has(r.id)) put('contested', fought.get(r.id)!)
    else if (admin.has(r.id)) put('un_admin', null)
    else if (r.controllerId.startsWith('REBEL') || !state.entities[r.controllerId] || (r.occupyingOrganizationId && r.controllerId === r.countryId)) put('rebel', state.entities[r.controllerId] ? r.controllerId : null)
    else if (r.controllerId !== r.countryId) put('occupied', r.controllerId)
    else if (zone.has(r.id)) put('dmz', null)
    else if (r.disputed) put('disputed', r.contestedByIds[0] ?? null)
    else if (r.acquired) { if (state.turn - r.acquired.turn < TICKS_PER_YEAR * 10 || r.acquired.kind !== 'independence') put(r.acquired.kind === 'independence' ? 'independent' : 'annexed', r.countryId) }
    else if (armed.has(r.id)) put(armed.get(r.id)!, null)
  }
  return out
}

type Add = (m: Omit<MapMarker, 'org' | 'others' | 'regionId'> & Partial<MapMarker>) => void
/** One marker for each area of one status, not one for each region. */
function territory(state: WorldState, add: Add): void {
  const groups = new Map<string, { h: Held; list: string[] }>()
  for (const [r, h] of controlMap(state)) {
    if (['contested', 'un_admin', 'dmz', 'autonomous', 'separatist'].includes(h.status)) continue // shown by their own markers
    const k = `${h.status}|${h.byId ?? ''}|${h.ownerId}`
    const g = groups.get(k)
    if (g) g.list.push(r)
    else groups.set(k, { h, list: [r] })
  }
  for (const [k, { h, list }] of groups) {
    const at = middle(state, list)
    if (!at) continue
    const by = nm(state, h.byId)
    const of = nm(state, h.ownerId)
    const place = list.length === 1 ? state.regions[list[0]].name : `${list.length} regions of ${of}`
    const common = { at, regionId: list[0], regionIds: list, others: [h.ownerId] }
    if (h.status === 'occupied') add({ ...common, id: `ter|${k}`, type: 'occupied', at: [at[0] + 0.35, at[1] - 0.25], ownerId: h.byId!, title: `${place}, occupied by ${by}`, weight: 38 })
    else if (h.status === 'annexed') {
      const treaty = state.regions[list[0]].acquired?.kind === 'cession'
      const from = state.regions[list[0]].acquired?.fromId
      add({ ...common, id: `ter|${k}`, type: treaty ? 'recognized_border' : 'annexed', ownerId: h.ownerId, others: from ? [from] : [], title: treaty ? `${place}: border settled by treaty with ${nm(state, from)}` : `${place}, annexed from ${nm(state, from)}`, weight: 36 })
    } else if (h.status === 'rebel') add({ ...common, id: `ter|${k}`, type: 'rebel', ownerId: h.byId ?? h.ownerId, title: `${place}, held by ${by || 'an armed group'}`, weight: 54 })
    else if (h.status === 'independent') add({ ...common, id: `ter|${k}`, type: 'new_state', ownerId: h.ownerId, title: `${of}, independent since ${formatGameDate(state.regions[list[0]].acquired!.turn)}`, weight: 46 })
    else if (h.status === 'disputed') {
      // Land its owner holds, claimed by someone else; a whole country that
      // is claimed is a claim that finds little recognition.
      const whole = state.entities[h.ownerId]?.territoryRegionIds.length === list.length
      add({ ...common, id: `ter|${k}`, type: whole ? 'claim' : 'disputed', ownerId: h.byId ?? h.ownerId, title: `${whole ? of : place}: claimed by ${by || 'more than one state'}`, weight: 28 })
    }
  }
  for (const m of state.sim?.movements ?? []) {
    if (m.status !== 'active' || (!m.armed && m.autonomy < 60)) continue
    const at = middle(state, m.regionIds)
    if (at) add({ id: `mov|${m.id}`, type: m.armed ? 'separatist' : 'autonomous', at, ownerId: m.countryId, title: m.armed ? `${m.name}: armed separatists` : `${m.name}: autonomous region`, regionId: m.regionIds[0], regionIds: m.regionIds, weight: m.armed ? 26 : 8, fact: `Support for independence ${Math.round(m.support)}%, self-rule ${Math.round(m.autonomy)} of 100` })
  }
  for (const w of Object.values(state.wars)) {
    if (!w.active || !w.isCivilWar) continue
    const gov = [...w.attackerIds, ...w.defenderIds].find((id) => state.entities[id] && !id.startsWith('REBEL'))
    if (gov) add({ id: `gov|${w.id}`, warId: w.id, type: 'government', at: capitalPoint(state, gov), ownerId: gov, others: [...w.attackerIds, ...w.defenderIds], title: `Held by the government of ${nm(state, gov)}`, regionId: capitalRegion(state, gov), regionIds: state.entities[gov].territoryRegionIds, weight: 40 })
  }
}

// ------------------------------------------------------------------ details
export interface MarkerDetail {
  kicker: string
  title: string
  flag: string | null
  org: string | null
  rows: [string, string][]
  text: string | null
  log: { turn: number; text: string }[]
  /** An order the player can give from here. */
  order: { label: string; note: string } | null
}
const num = (n: number) => n.toLocaleString('en-US')
const STATUS: Record<Operation['status'], string> = { moving: 'On the way', active: 'Active', suspended: 'Suspended: a ceasefire is in force', returning: 'Going home', completed: 'Completed', failed: 'Failed' }

// ------------------------------------------------------------- formations
/** Divisions and air wings: all of the player's, and of other countries
 *  those on the move, at a front or near a border that the player can know
 *  of: allies', those facing us, and where our intelligence sees enough. */
function formationMarkers(state: WorldState, add: Add): void {
  const me = state.playerEntityId
  const known = state.sim?.nations[me]?.intel.coverage ?? {}
  for (const [id, list] of Object.entries(state.sim?.mil?.formations ?? {})) {
    const mine = id === me
    const ally = !mine && areAllied(state, me, id)
    for (const f of list) {
      if (isStaff(f) || (!mine && (f.task === 'garrison' || (!ally && f.foeId !== me && (known[id] ?? 0) < 30)))) continue
      const at = pointOf(state, f.regionId)
      if (!at) continue
      const air = f.kind === 'air_wing'
      add({
        id: `form|${f.id}`, formationId: f.id, type: ally ? 'allied_force' : air ? 'air_wing' : 'division', at: f.move ? along(f.move, state.turn).at : at, move: f.move ?? undefined,
        ownerId: id, others: f.foeId && f.foeId !== id ? [f.foeId] : [], title: f.name, regionId: f.regionId,
        weight: (mine ? 34 : f.foeId === me ? 40 : 20) + (f.task === 'front' ? 8 : 0) + (f.move ? 4 : 0),
      })
    }
  }
}
const TASK = { garrison: 'In its garrison', border: 'Watching the border', front: 'At the front', exercise: 'On exercises', abroad: 'Stationed abroad' } as const
function formationRows(s: WorldState, id: string, add: (a: string, b: string | null | undefined | false) => void): void {
  const f = findFormation(s, id)
  if (!f) return
  const e = s.entities[f.ownerId]
  const mine = f.ownerId === s.playerEntityId
  add('Country', nm(s, f.ownerId))
  add('Type', `${branchName(f)}, ${KIND_NAME[f.kind].toLowerCase()}`)
  add('Status', f.move ? `On the way to ${s.regions[f.regionId]?.name ?? 'its post'}, about ${Math.max(0, (f.move.arrive - s.turn) * 3)} days to go` : TASK[f.task])
  add('Where', f.move ? null : s.regions[f.regionId]?.name)
  add('Facing', f.foeId && f.foeId !== f.ownerId ? nm(s, f.foeId) : null)
  if (mine) {
    add('Commander', f.commander)
    add('Part of', f.parentId ? findFormation(s, f.parentId)?.name : null)
    add('Soldiers', menOf(e, f) ? num(menOf(e, f)) : null)
    add('Equipment', kitText(holdingOf(s, f)))
    add('Readiness', `${readyOf(s, f)} of 100`)
    add('Supply', `${Math.round(f.supply)} of 100`)
    add('Experience', `${Math.round(f.experience)} of 100`)
  } else {
    const h = holdingOf(s, f)
    const x = estimate(s, s.playerEntityId, f.ownerId, `form|${f.id}`, h.men || h.aircraft)
    add(h.men ? 'Soldiers' : 'Aircraft', `about ${num(h.men ? Math.round(x.value / 500) * 500 : Math.round(x.value))}`)
    add('Source', `Intelligence estimate: ${CONFIDENCE_LABEL[x.confidence].toLowerCase()}`)
  }
}

export function opRows(s: WorldState, o: Operation): [string, string][] {
  const rows: [string, string][] = []
  const E = s.entities[o.ownerId]
  const war = o.refId ? s.wars[o.refId.split('|')[0]] : null
  const fleet = o.kind === 'fleet' ? (s.sim?.navy?.fleets ?? []).find((f) => o.refId?.startsWith(`${f.id}|`)) : null
  const add = (a: string, b: string | null | undefined | false) => { if (b) rows.push([a, b]) }
  add('Status', running(o) && o.status === 'moving' ? `On the way${o.move ? `, about ${daysTo(o, s.turn)} days to go` : ''}` : o.status === 'returning' ? `Going home, about ${daysTo(o, s.turn)} days to go` : STATUS[o.status])
  add('Type', KIND[o.kind].label)
  add('Where', whereText(s, o))
  if (o.kind === 'occupation') {
    add('Current controller', nm(s, o.ownerId))
    add('Belongs to', nm(s, o.hostId))
    add('Control', (o.stage ?? 0) >= 2 ? 'Occupied: administration and checkpoints' : (o.stage ?? 0) === 1 ? 'Occupied: military administration' : 'Occupied: troops only')
    add('Recognition', 'None: under international law it remains part of its country')
  } else if (o.kind === 'peacekeeping' || o.kind === 'observers' || o.kind === 'monitoring' || o.kind === 'withdrawal_watch') {
    add('Organization', o.org ? (s.sim?.orgs[o.org]?.name ?? o.org) : 'None: agreed between governments')
    add(o.partnerIds.length ? 'Main contributors' : 'Contributor', [o.ownerId, ...o.partnerIds].map((x) => nm(s, x)).join(', '))
  } else if (o.kind === 'advisory' || o.kind === 'training') { add('Sent by', nm(s, o.ownerId)); add('Received by', nm(s, o.hostId)); add('Diplomatic status', 'By invitation; not a party to any fighting') } else {
    add('Country', nm(s, o.ownerId))
    add('With', o.partnerIds.map((x) => nm(s, x)).join(', '))
    if (o.foeId) add(o.kind === 'dmz' ? 'And' : o.kind === 'border' ? 'Facing' : 'Opponent', nm(s, o.foeId))
  }
  if (fleet) {
    add('Size', `${fleet.ships} warships, power ${fleetPower(s, fleet)}`)
    if (fleet.route.length) add('Destination', SEA[fleet.route[fleet.route.length - 1].seaId].name)
    add('Based at', fleet.base ?? SEA[fleet.homeSeaId]?.name)
  }
  if (war && o.kind === 'invasion') {
    const men = (ids: string[]) => num(ids.reduce((n, id) => n + (s.entities[id]?.military.personnelActive ?? 0), 0))
    add('Armies in the war', `${men(war.attackerIds)} against ${men(war.defenderIds)}`)
    const loss = (ids: string[]) => num(ids.reduce((n, id) => n + (war.front?.losses[id]?.personnel ?? 0), 0))
    add('Losses', `${nm(s, war.attackerIds[0])} ${loss(war.attackerIds)}, ${nm(s, war.defenderIds[0])} ${loss(war.defenderIds)}`)
    add('Territorial progress', war.warScore > 15 ? `${nm(s, war.attackerIds[0])} is gaining ground` : war.warScore < -15 ? `${nm(s, war.defenderIds[0])} has the upper hand` : 'No side has a clear advantage')
  }
  add('Personnel', o.personnel > 0 && num(o.personnel))
  add('Aircraft', o.aircraft > 0 && num(o.aircraft))
  if (o.radiusKm && ZONES[o.kind]) add('Area', `About ${num(o.radiusKm * 2)} km across`)
  add('Objective', o.objective)
  add('Why', o.reason)
  add('Since', o.since ?? formatGameDate(o.startTurn))
  add('Until', o.endTurn != null ? formatGameDate(o.endTurn) : o.untilTurn != null ? formatGameDate(o.untilTurn) : null)
  if (E && KIND[o.kind].own && running(o) && !o.since) {
    const ready = E.military.ready
    add('Readiness', ready ? `${Math.round(ready.overall)} of 100` : null)
    const f = E.military.forces
    add('Supply', f ? (f.logistics >= 65 ? 'Good' : f.logistics >= 45 ? 'Sufficient' : 'Strained') : null)
    add('Cost', upkeepOf(o) >= 1e6 ? `$${(upkeepOf(o) / 1e6).toFixed(0)} million a month` : null)
  }
  const w2 = o.kind === 'occupation' || o.kind === 'reinforcement' || o.kind === 'air_campaign' ? war : null
  if (w2) add('Conflict', `${nm(s, w2.attackerIds[0])} against ${nm(s, w2.defenderIds[0])}, since ${formatGameDate(w2.startTurn)}`)
  add('Outcome', o.outcome)
  return rows
}

export function describeMarker(s: WorldState, m: MapMarker): MarkerDetail {
  const [label, group] = MARKER[m.type]
  const o = m.opId ? findOp(s, m.opId) : null
  const flag = s.entities[m.ownerId]?.flagCode ?? null
  // Markers that are the operation itself.
  if (o && !m.incidentId && !['contested', 'advance', 'defence', 'frontline', 'encircled', 'supply', 'retreat', 'amphibious', 'checkpoint', 'port_occupation'].includes(m.type)) {
    return { kicker: `${label} · ${GROUP_LABEL[groupOf(o)]}`, title: m.title, flag, org: o.org, rows: opRows(s, o), text: null, log: [...o.log].reverse(), order: o.ownerId === s.playerEntityId && running(o) && !['invasion', 'fleet', 'occupation', 'civil_war', 'offensive', 'withdrawal'].includes(o.kind) ? { label: o.personnel || o.aircraft ? 'End it and bring the forces home' : 'End it', note: `end_operation|${o.id}` } : null }
  }
  const rows: [string, string][] = []
  const add = (a: string, b: string | null | undefined | false) => { if (b) rows.push([a, b]) }
  const r: Region | null = m.regionId ? (s.regions[m.regionId] ?? null) : null
  let log: { turn: number; text: string }[] = []
  const w = m.warId ? s.wars[m.warId] : null
  let order: MarkerDetail['order'] = null
  if (m.formationId) {
    formationRows(s, m.formationId, add)
    const f = findFormation(s, m.formationId)
    if (f && f.ownerId === s.playerEntityId && f.regionId !== f.homeRegionId) order = { label: 'Send it back to its garrison', note: `formation_move|${f.id};${f.homeRegionId}` }
  } else if (m.fleetId) {
    const f = s.sim?.navy?.fleets.find((x) => x.id === m.fleetId)
    if (f) {
      add('Country', nm(s, f.ownerId)); add('Status', f.route.length ? `Sailing for ${SEA[f.route[f.route.length - 1].seaId].name}` : `In ${SEA[f.seaId].name}`)
      add('Mission', f.mission === 'home' ? (f.based ? 'Stationed abroad' : 'Home waters') : f.mission); add('Size', `${f.ships} warships, power ${fleetPower(s, f)}`); add('Based at', f.base ?? SEA[f.homeSeaId]?.name)
    }
  } else if (m.incidentId) {
    const x = s.sim?.ops?.incidents.find((i) => i.id === m.incidentId)
    if (x) { add('When', formatGameDate(x.turn)); add('By', nm(s, x.byId)); add('Against', nm(s, x.onId)); add('Where', r?.name) }
    if (o) log = [...o.log].reverse().slice(0, 5)
  } else if (w) {
    add('Region', r?.name); add(m.type === 'frontline' ? 'Attacker' : 'Forces of', nm(s, m.ownerId)); add('Status', (w.ceasefireUntil ?? -1) > s.turn ? 'Ceasefire' : 'Fighting')
    const p = m.regionId ? w.front?.progress[m.regionId] : null
    if (p) add('Assault', `${nm(s, p.by)} holds ${Math.round(p.pct)}% of it`)
    add('War', `${nm(s, w.attackerIds[0])} against ${nm(s, w.defenderIds[0])}, since ${formatGameDate(w.startTurn)}`)
    if (m.type === 'frontline') add('Regions on the front', num(m.regionIds?.length ?? 0))
    if (m.type === 'supply') { const f = s.entities[m.ownerId]?.military.forces; add('Ammunition', f ? `${Math.round(f.munitions)} of 100` : null); add('Logistics', f ? `${Math.round(f.logistics)} of 100` : null) }
    log = [...(w.front?.log ?? [])].reverse()
  } else {
    if (group === 'territory') {
      const status = (m.regionId && controlMap(s).get(m.regionId)?.status) || 'national'
      add('Status', CONTROL_LABEL[status])
      add('Held by', r ? nm(s, r.controllerId) || 'an armed group' : null); add('Belongs to', r ? nm(s, r.countryId) : null)
      if (r?.contestedByIds.length) add('Claimed by', r.contestedByIds.map((x) => nm(s, x)).join(', '))
      if (m.regionIds && m.regionIds.length > 1) add('Regions', m.regionIds.slice(0, 5).map((x) => s.regions[x]?.name).join(', ') + (m.regionIds.length > 5 ? ` and ${m.regionIds.length - 5} more` : ''))
      if (r?.acquired) add('Since', formatGameDate(r.acquired.turn))
      const own = (s.sim?.ownership ?? []).filter((x) => m.regionIds?.some((y) => x.regionIds.includes(y))).slice(-5)
      const last = own.at(-1)
      if (last && (last.kind === 'annexation' || last.kind === 'cession')) add('Recognized by', last.recognizedBy.length ? `${last.recognizedBy.length} countries` : last.treatyId ? 'Both sides, by treaty' : 'No other country')
      log = own.map((x) => ({ turn: x.turn, text: `${{ annexation: 'Annexed', cession: 'Ceded', occupation: 'Occupied', liberation: 'Liberated', independence: 'Independent', restoration: 'Returned' }[x.kind as string] ?? x.kind}: ${nm(s, x.fromId)} to ${nm(s, x.toId)}` })).reverse()
    } else { add('Used by', nm(s, m.ownerId)); add('Region', r ? `${r.name}, ${nm(s, r.countryId)}` : null); const t = Object.values(s.treaties).find((x) => x.active && x.base?.operatorId === m.ownerId && m.others.includes(x.base.hostId)); add('Agreement', t ? `${TREATY_NAME[t.type]}, ${formatShortGameDate(t.signedTurn)}` : null) }
    add('Details', m.fact)
  }
  if (o && (m.type === 'checkpoint' || m.type === 'port_occupation')) { add('Occupied by', nm(s, o.ownerId)); add('Belongs to', nm(s, o.hostId)); log = [...o.log].reverse() }
  return { kicker: label, title: m.title, flag, org: m.org, rows, text: MARKER[m.type][2], log, order }
}

// ------------------------------------------------------------------ filters
export interface MarkerFilter { countryId: string | null; sides: ('own' | 'ally' | 'enemy')[]; groups: MarkerGroup[]; occupation: boolean }
/** Which markers a set of filters leaves. No filter shows everything;
 *  groups add to each other, and country and side narrow them. */
export function filterMarkers(s: WorldState, all: MapMarker[], f: MarkerFilter): MapMarker[] {
  const me = s.playerEntityId
  const foes = new Set(Object.values(s.wars).filter((w) => w.active && [...w.attackerIds, ...w.defenderIds].includes(me)).flatMap((w) => (w.attackerIds.includes(me) ? w.defenderIds : w.attackerIds)))
  const hostile = (id: string) => foes.has(id) || (s.entities[me]?.relations.find((r) => r.otherEntityId === id)?.status === 'hostile')
  return all.filter((m) => {
    if (f.countryId && m.ownerId !== f.countryId && !m.others.includes(f.countryId)) return false
    if (f.sides.length && !((f.sides.includes('own') && m.ownerId === me) || (f.sides.includes('ally') && m.ownerId !== me && areAllied(s, me, m.ownerId)) || (f.sides.includes('enemy') && hostile(m.ownerId)))) return false
    if (!f.groups.length && !f.occupation) return true
    return f.groups.includes(MARKER[m.type][1]) || (f.occupation && ['occupation', 'occupied', 'checkpoint', 'port_occupation', 'annexed'].includes(m.type))
  })
}
