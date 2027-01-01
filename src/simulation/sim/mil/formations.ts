import type { AirType, Formation, FormationKind, LandBranch, MilWorld, WorldEntity, WorldState } from '@/domain/schemas'
import { forcesOf } from '../../modules/military'
import { clamp, hash01, round } from '../ids'
import { enemiesOf } from '../geopolitics'
import { opinionOf } from '../negotiation'
import { poolFor } from '../peopleData'
import { areAllied } from '../relations'
import { along, borderRegions, capitalRegion, pointOf, wayTo } from '../ops/geo'
import { AIR, airCounts, LAND, landCounts, landPeople } from './branches'
import { arrived, formationsOf, isLand, isStaff, menOf } from './field'

/**
 * The organization of the forces: brigades, divisions, corps, armies and
 * air wings. Naval task forces are the fleets of sim/navy. A formation is a
 * share of its country's forces, so what the war takes from the country it
 * takes from its formations, and nothing is counted twice.
 */
export const milOf = (s: WorldState): MilWorld => (s.sim!.mil ??= { formations: {}, programmes: [], pacts: [], nextId: 1 })
const MIN_ACTIVE = 10000
export const ordinal = (n: number): string => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII']
export const KIND_NAME: Record<FormationKind, string> = { brigade: 'Brigade', division: 'Division', corps: 'Corps', army: 'Army', air_wing: 'Air Wing' }
/** Support troops serve in brigades of their own. */
const SUPPORT = new Set<LandBranch>(['artillery', 'air_defence', 'special', 'engineers'])
const RANK: Record<FormationKind, string> = { brigade: 'Brigadier General', division: 'Major General', corps: 'Lieutenant General', army: 'General', air_wing: 'Colonel' }
export const branchName = (f: Formation): string => (isStaff(f) ? 'Headquarters' : f.kind === 'air_wing' ? AIR[f.branch as AirType].name : LAND[f.branch as LandBranch].one)

export function commanderFor(countryId: string, key: string, kind: FormationKind): string {
  const p = poolFor(countryId)
  const at = <T,>(l: T[], k: string): T => l[Math.floor(hash01(`${countryId}|${key}|${k}`) * l.length) % l.length]
  return `${RANK[kind]} ${at(hash01(`${key}|g`) < 0.15 ? p.f : p.m, 'f')} ${at(p.s, 's')}`
}
const kindFor = (men: number): FormationKind => (men < 8000 ? 'brigade' : men < 28000 ? 'division' : men < 70000 ? 'corps' : 'army')
/** Branches that do the fighting, in the order they are raised. */
const ORDER: LandBranch[] = ['infantry', 'mechanized', 'armoured', 'infantry', 'artillery', 'mechanized', 'infantry', 'air_defence', 'armoured', 'infantry', 'special', 'engineers']

/** Regions of its own where a country keeps troops: the capital, then the
 *  most populous ones, spread over the country. */
function garrisons(s: WorldState, e: WorldEntity, n: number): string[] {
  const cap = capitalRegion(s, e.id)
  const l = e.territoryRegionIds.filter((r) => s.regions[r]).sort((a, b) => (s.regions[b].populationShare ?? 0) - (s.regions[a].populationShare ?? 0) || (a < b ? -1 : 1))
  const out = cap ? [cap] : []
  const step = Math.max(1, Math.floor(l.length / Math.max(1, n * 1.5)))
  for (let i = 0; out.length < n && i < l.length; i += step) if (!out.includes(l[i])) out.push(l[i])
  for (const r of l) if (out.length < n && !out.includes(r)) out.push(r)
  return out
}
function make(s: WorldState, e: WorldEntity, x: Partial<Formation> & Pick<Formation, 'kind' | 'branch' | 'name' | 'share' | 'regionId'>, turn: number): Formation {
  const w = milOf(s)
  const id = `FRM-${w.nextId++}`
  const f: Formation = { id, ownerId: e.id, commander: commanderFor(e.id, id, x.kind), parentId: null, homeRegionId: x.regionId, task: 'garrison', foeId: null, move: null, supply: 72, experience: round(clamp(forcesOf(e).training * 0.5, 5, 60), 1), sinceTurn: turn, createdTurn: turn, movedTurn: null, ...x }
  ;(w.formations[e.id] ??= []).push(f)
  return f
}
/** A free number for a new formation's name. */
function freeName(s: WorldState, e: WorldEntity, branch: string, kind: FormationKind): string {
  const used = new Set(formationsOf(s, e.id).map((f) => f.name))
  for (let i = 1; i < 200; i++) {
    const name = nameOfFormation(i, branch, kind)
    if (!used.has(name)) return name
  }
  return nameOfFormation(201, branch, kind)
}
const nameOfFormation = (i: number, branch: string, kind: FormationKind): string =>
  kind === 'air_wing' ? `${ordinal(i)} ${AIR[branch as AirType].one} Wing` : kind === 'corps' ? `${ROMAN[i - 1] ?? i} Corps` : kind === 'army' ? `${ordinal(i)} Army` : `${ordinal(i)} ${LAND[branch as LandBranch].one} ${KIND_NAME[kind]}`

/** Sets up a country's formations: the player's in full, other countries'
 *  as a few larger ones. */
export function seedCountry(s: WorldState, e: WorldEntity, turn: number): void {
  const w = milOf(s)
  const active = e.military.personnelActive
  if (active < MIN_ACTIVE && !(e.id === s.playerEntityId && active >= 500) || !e.territoryRegionIds.length) return
  w.formations[e.id] = []
  const mine = e.id === s.playerEntityId
  const army = landPeople(e)
  const land = landCounts(e)
  const count = mine ? Math.round(clamp(army / 11000, 3, 24)) : Math.round(clamp(Math.log10(active / 10000) * 3.2 + 2, 2, 8))
  const size = Math.min((army * 0.72) / count, mine ? 18000 : Infinity)
  const aircraft = e.military.equipment.aircraft
  const wings = aircraft < 12 ? 0 : Math.round(mine ? clamp(aircraft / 70, 1, 12) : clamp(Math.log10(aircraft / 10), 1, 3))
  // In the record as old as the world: barracks are not news on the map.
  turn = Math.min(turn, s.sim?.ops?.start?.turn ?? turn)
  const places = garrisons(s, e, count + wings)
  const at = (i: number) => places[i % Math.max(1, places.length)]
  const line: Formation[] = []
  for (let i = 0; i < count; i++) {
    const branch = ORDER[i % ORDER.length]
    // A branch never fields more people than it has.
    const same = Array.from({ length: count }, (_, k) => ORDER[k % ORDER.length]).filter((b) => b === branch).length
    const men = Math.max(300, Math.min(mine && SUPPORT.has(branch) ? Math.min(size, 6500) : size, (land[branch] * 0.9) / same))
    const kind = kindFor(men)
    line.push(make(s, e, { kind, branch, name: freeName(s, e, branch, kind), share: men / Math.max(1, active), regionId: at(i) }, turn))
  }
  // Divisions answer to a corps, and several corps to an army.
  if (mine && count >= 6) {
    const corps: Formation[] = []
    for (let i = 0; i < count; i += 4) {
      const c = make(s, e, { kind: 'corps', branch: 'staff', name: freeName(s, e, 'staff', 'corps'), share: 0, regionId: line[i].regionId }, turn)
      corps.push(c)
      for (const f of line.slice(i, i + 4)) f.parentId = c.id
    }
    if (corps.length >= 3) for (let i = 0; i < corps.length; i += 3) {
      const a = make(s, e, { kind: 'army', branch: 'staff', name: freeName(s, e, 'staff', 'army'), share: 0, regionId: corps[i].regionId }, turn)
      for (const c of corps.slice(i, i + 3)) c.parentId = a.id
    }
  }
  const types = (Object.entries(airCounts(e)) as [AirType, number][]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])
  for (let i = 0; i < wings; i++) {
    const [type, n] = types[i % types.length]
    const same = Array.from({ length: wings }, (_, k) => types[k % types.length][0]).filter((t) => t === type).length
    make(s, e, { kind: 'air_wing', branch: type, name: freeName(s, e, type, 'air_wing'), share: (n * 0.85) / same / Math.max(1, aircraft), regionId: at(count + i) }, turn)
  }
}
/** Formations for every country that should have them. Safe to call again. */
export function ensureMil(s: WorldState, turn = s.turn): void {
  if (!s.sim) return
  const w = milOf(s)
  for (const e of Object.values(s.entities)) if (!w.formations[e.id]) seedCountry(s, e, turn)
  for (const id of Object.keys(w.formations)) if (!s.entities[id]?.territoryRegionIds.length) delete w.formations[id]
}

// ----------------------------------------------------------------- equipment
/** How much of each kind of equipment a formation of a branch holds. */
const KIT: Record<LandBranch, [tanks: number, vehicles: number, guns: number, airDefence: number]> = {
  infantry: [0.1, 0.5, 0.6, 0.3], mechanized: [0.6, 2, 0.7, 0.5], armoured: [3, 1.4, 0.6, 0.5], artillery: [0, 0.3, 4, 0.3], air_defence: [0, 0.3, 0, 6], engineers: [0.1, 0.5, 0, 0], special: [0, 0.3, 0.1, 0.1],
}
export interface Holding { men: number; aircraft: number; tanks: number; vehicles: number; guns: number; airDefence: number }
/** What a formation has. About 70% of a country's heavy equipment is with
 *  its formations; the rest is in depots, schools and repair. */
export function holdingOf(s: WorldState, f: Formation): Holding {
  const e = s.entities[f.ownerId]
  const l = formationsOf(s, f.ownerId)
  if (isStaff(f)) {
    const under = l.filter((x) => x.parentId === f.id).map((x) => holdingOf(s, x))
    const sum = (k: keyof Holding) => under.reduce((a, x) => a + x[k], 0)
    return { men: sum('men'), aircraft: 0, tanks: sum('tanks'), vehicles: sum('vehicles'), guns: sum('guns'), airDefence: sum('airDefence') }
  }
  if (f.kind === 'air_wing') return { men: 0, aircraft: Math.round(e.military.equipment.aircraft * f.share), tanks: 0, vehicles: 0, guns: 0, airDefence: 0 }
  const part = (i: number) => {
    const all = l.filter(isLand).reduce((a, x) => a + x.share * KIT[x.branch as LandBranch][i], 0)
    return all > 0 ? (f.share * KIT[f.branch as LandBranch][i]) / all : 0
  }
  const q = e.military.equipment
  const r = forcesOf(e)
  return { men: menOf(e, f), aircraft: 0, tanks: Math.round(q.tanks * 0.7 * part(0)), vehicles: Math.round((r.ifv + r.apc) * 0.7 * part(1)), guns: Math.round((q.artillery + r.rocketArtillery) * 0.7 * part(2)), airDefence: Math.round(r.airDefence * 0.7 * part(3)) }
}
export function kitText(h: Holding): string {
  const n = (v: number, one: string, many: string) => (v > 0 ? `${v.toLocaleString('en-US')} ${v === 1 ? one : many}` : null)
  return [n(h.aircraft, 'aircraft', 'aircraft'), n(h.tanks, 'tank', 'tanks'), n(h.vehicles, 'armoured vehicle', 'armoured vehicles'), n(h.guns, 'gun', 'guns'), n(h.airDefence, 'air defence system', 'air defence systems')].filter(Boolean).join(', ') || 'light weapons'
}
/** How ready a formation is, 0-100. */
export function readyOf(s: WorldState, f: Formation): number {
  const r = s.entities[f.ownerId]?.military.ready
  if (isStaff(f)) {
    const l = formationsOf(s, f.ownerId).filter((x) => x.parentId === f.id)
    return l.length ? Math.round(l.reduce((a, x) => a + readyOf(s, x), 0) / l.length) : Math.round(r?.overall ?? 70)
  }
  return Math.round(clamp((r?.overall ?? 70) * 0.6 + f.supply * 0.3 + f.experience * 0.1 + (f.move ? -6 : 0), 0, 100))
}
export const findFormation = (s: WorldState, id: string): Formation | null => { for (const l of Object.values(s.sim?.mil?.formations ?? {})) { const f = l.find((x) => x.id === id); if (f) return f } return null }

/** The formation of a country that a text names. */
export function namedIn(s: WorldState, id: string, text: string): Formation | null {
  const low = text.toLowerCase()
  return formationsOf(s, id).filter((f) => low.includes(f.name.toLowerCase())).sort((a, b) => b.name.length - a.name.length)[0] ?? null
}
/** Whether an order is about existing formations, not about a number of
 *  troops to send (sim/ops/orders.ts). */
export const aboutFormations = (s: WorldState, id: string, text: string): boolean => !!namedIn(s, id, text) || (/\b(?:our|the|all) (?:divisions|brigades|formations)\b/i.test(text) && /\b(?:border|front|home|back)\b/i.test(text))

// ------------------------------------------------------------------ movement
/** Whether a country's formations may stand in a region: its own ground, an
 *  ally's, or where it has a base. */
export function mayEnter(s: WorldState, id: string, regionId: string): boolean {
  const c = s.regions[regionId]?.controllerId
  if (!c) return false
  return c === id || areAllied(s, id, c) || Object.values(s.treaties).some((t) => t.active && t.base?.operatorId === id && t.base.hostId === c)
}
export function sendFormation(s: WorldState, f: Formation, regionId: string, task: Formation['task'], foeId: string | null, turn: number): boolean {
  f.task = task
  f.foeId = foeId
  if (f.regionId === regionId) return false
  const at = f.move ? along(f.move, turn).at : (pointOf(s, f.regionId) ?? undefined)
  const way = wayTo(s, f.ownerId, regionId, Math.max(3000, menOf(s.entities[f.ownerId], f)), turn, f.kind === 'air_wing', at ? { regionId: f.regionId, at } : null)
  f.move = { ...way, path: at ? [at, ...way.path.slice(1)] : way.path }
  f.regionId = regionId
  f.sinceTurn = turn
  f.movedTurn = turn
  return true
}
/** Regions at the front with each enemy: where troops are needed most. */
export function frontRegions(s: WorldState, id: string): { regionId: string; foeId: string }[] {
  const out: { regionId: string; foeId: string }[] = []
  for (const foe of enemiesOf(s, id)) for (const r of borderRegions(s, id, foe).slice(0, 8)) if (!out.some((x) => x.regionId === r)) out.push({ regionId: r, foeId: foe })
  return out
}
/** Spreads formations over the regions of a front or border. */
export function deploy(s: WorldState, l: Formation[], where: { regionId: string; foeId: string }[], task: Formation['task'], turn: number): number {
  let n = 0
  l.forEach((f, i) => { const x = where[i % where.length]; if (x && sendFormation(s, f, x.regionId, task, x.foeId, turn)) n += 1 })
  return n
}
export function arrive(s: WorldState, turn: number): void {
  for (const l of Object.values(s.sim?.mil?.formations ?? {})) for (const f of l) if (f.move && f.move.arrive <= turn) { f.move = null; f.sinceTurn = turn }
}

/** Monthly: nobody stays on ground that was lost; other governments send
 *  their formations to the front, to a tense border, or home. Returns what
 *  happened, for the news. */
export function commandMonth(s: WorldState, e: WorldEntity, tense: string | null, turn: number): { to: 'front' | 'border'; n: number; foeId: string } | null {
  const l = formationsOf(s, e.id).filter((f) => !isStaff(f))
  if (!l.length) return null
  const foes = enemiesOf(s, e.id)
  const front = foes.length ? frontRegions(s, e.id) : []
  for (const f of l) {
    if (!e.territoryRegionIds.includes(f.homeRegionId)) f.homeRegionId = capitalRegion(s, e.id) ?? e.territoryRegionIds[0]
    if (!mayEnter(s, e.id, f.regionId)) { const back = f.task === 'front' && front.length ? front[0].regionId : f.homeRegionId; sendFormation(s, f, back, f.task === 'front' && front.length ? 'front' : 'garrison', f.task === 'front' ? f.foeId : null, turn) }
    // Fighting teaches, and so do exercises; quiet years make rusty.
    const goal = f.task === 'front' && foes.length ? 88 : f.task === 'exercise' ? Math.max(f.experience, 62) : clamp(forcesOf(e).training * 0.5, 5, 60)
    f.experience = round(f.experience + (goal - f.experience) * (goal > f.experience ? 0.06 : 0.01), 1)
    if (f.task === 'exercise' && arrived(f) && turn - f.sinceTurn >= 10) sendFormation(s, f, f.homeRegionId, 'garrison', null, turn)
    if (f.task === 'front' && !foes.length) sendFormation(s, f, f.homeRegionId, 'garrison', null, turn)
  }
  for (const h of formationsOf(s, e.id)) if (isStaff(h)) { const c = formationsOf(s, e.id).find((x) => x.parentId === h.id); if (c) { h.regionId = c.regionId; h.homeRegionId = c.homeRegionId } }
  // The player decides where the rest goes.
  if (e.isPlayerControlled || e.id === s.playerEntityId) return null
  const land = l.filter((f) => f.kind !== 'air_wing')
  if (front.length) {
    const there = land.filter((f) => f.task === 'front' && front.some((x) => x.regionId === f.regionId))
    const want = Math.ceil(land.length * 0.65)
    const go = land.filter((f) => !there.includes(f) && !f.move).slice(0, Math.max(0, want - there.length))
    if (go.length) { const free = front.filter((x) => !there.some((f) => f.regionId === x.regionId)); return { to: 'front', n: deploy(s, go, free.length ? free : front, 'front', turn), foeId: front[0].foeId } }
    return null
  }
  const posted = land.filter((f) => f.task === 'border')
  if (tense) {
    const line = borderRegions(s, e.id, tense).map((regionId) => ({ regionId, foeId: tense }))
    const go = land.filter((f) => f.task === 'garrison' && !f.move).slice(0, Math.max(0, Math.ceil(land.length / 3) - posted.length))
    if (line.length && go.length) return { to: 'border', n: deploy(s, go, line, 'border', turn), foeId: tense }
  } else for (const f of posted) if (arrived(f) && turn - f.sinceTurn > 60 && (!f.foeId || opinionOf(s, e.id, f.foeId) > -60)) sendFormation(s, f, f.homeRegionId, 'garrison', null, turn)
  return null
}

// -------------------------------------------------------- raising, disbanding
export const RAISE_MEN = 6000
export const raiseCost = (b: LandBranch): number => RAISE_MEN * LAND[b].usd
/** A new brigade from the reserve. */
export function raise(s: WorldState, e: WorldEntity, branch: LandBranch, turn: number): Formation {
  const m = e.military
  const before = m.personnelActive
  m.personnelReserve -= RAISE_MEN
  m.personnelActive += RAISE_MEN
  // The others keep the people they have.
  for (const f of formationsOf(s, e.id)) if (f.kind !== 'air_wing') f.share = (f.share * before) / m.personnelActive
  const f = make(s, e, { kind: 'brigade', branch, name: freeName(s, e, branch, 'brigade'), share: RAISE_MEN / m.personnelActive, regionId: capitalRegion(s, e.id) ?? e.territoryRegionIds[0] }, turn)
  f.experience = 8
  f.supply = 45
  return f
}
export function disband(s: WorldState, e: WorldEntity, f: Formation): number {
  const men = menOf(e, f)
  const before = e.military.personnelActive
  const l = milOf(s).formations[e.id]
  milOf(s).formations[e.id] = l.filter((x) => x.id !== f.id)
  if (men) {
    e.military.personnelActive -= men
    e.military.personnelReserve += men
    for (const x of milOf(s).formations[e.id]) if (x.kind !== 'air_wing') x.share = Math.min(1, (x.share * before) / Math.max(1, e.military.personnelActive))
  }
  return men
}
