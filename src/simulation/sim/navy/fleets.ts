import type { Fleet, FleetMission, Navy, WorldState } from '@/domain/schemas'
import { TICK_DAYS } from '../../gameDate'
import { adjustOpinion } from '../../modules/diplomacy'
import { possessive } from '../../modules/dispatch'
import { pushNews } from '../../modules/news'
import { clamp } from '../ids'
import { opinionOf } from '../negotiation'
import { areAllied, changeConduct, remember } from '../relations'
import { blockedNow } from '../order/supply'
import { coastsOf, distanceKm, hasCoast, KM_PER_DAY, lanesOf, routeBetween, SEA, shoresOf } from './seas'

/**
 * Fleets: the world's navies as forces at sea. The great navies start in
 * their real fleets and stations (the US Sixth Fleet in the Mediterranean,
 * Russia's Black Sea Fleet, China's three fleets...); other coastal
 * countries with a real navy have one fleet in home waters. Fleets sail
 * lane by lane, and what they do where they stand counts: presence off a
 * coast reassures friends and alarms rivals, escorts keep straits open, a
 * blockade strangles an enemy at war, and enemy fleets in the same waters
 * fight.
 */
const REAL: Record<string, [name: string, sea: string, share: number, base?: string][]> = {
  USA: [['US Second Fleet', 'watl', 0.2], ['US Third Fleet', 'epac', 0.22], ['US Fourth Fleet', 'carib', 0.05], ['US Fifth Fleet', 'gulf', 0.1, 'Bahrain'], ['US Sixth Fleet', 'cmed', 0.1, 'Naples, Italy'], ['US Seventh Fleet', 'wpac', 0.23, 'Yokosuka, Japan']],
  RUS: [['Northern Fleet', 'barents', 0.32], ['Pacific Fleet', 'japan', 0.28], ['Black Sea Fleet', 'black', 0.14], ['Baltic Fleet', 'baltic', 0.16], ['Caspian Flotilla', 'caspian', 0.1]],
  CHN: [['North Sea Fleet', 'yellow', 0.3], ['East Sea Fleet', 'ecs', 0.33], ['South Sea Fleet', 'scs', 0.35], ['Gulf of Aden escort task force', 'aden', 0.02, 'Djibouti']],
  GBR: [['Royal Navy home fleet', 'north', 0.6], ['UK Carrier Strike Group', 'natl', 0.3], ['Royal Navy Gulf squadron', 'gulf', 0.1, 'Bahrain']],
  FRA: [['French Atlantic Fleet', 'biscay', 0.45], ['French Mediterranean Fleet', 'wmed', 0.45], ['French Indian Ocean squadron', 'arabian', 0.1, 'Abu Dhabi']],
  IND: [['Indian Western Fleet', 'arabian', 0.5], ['Indian Eastern Fleet', 'bengal', 0.5]],
  JPN: [['Japan Self-Defense Fleet', 'japan', 1]],
  KOR: [['Republic of Korea Fleet', 'yellow', 1]],
  PRK: [['Korean East Sea Fleet', 'japan', 0.5], ['Korean West Sea Fleet', 'yellow', 0.5]],
  TWN: [['Republic of China Navy', 'taiwan', 1]],
  TUR: [['Turkish Southern Task Group', 'emed', 0.65], ['Turkish Northern Task Group', 'black', 0.35]],
  EGY: [['Egyptian Northern Fleet', 'emed', 0.55], ['Egyptian Southern Fleet', 'red', 0.45]],
  IRN: [['Islamic Republic of Iran Navy', 'arabian', 0.4], ['IRGC Navy', 'gulf', 0.6]],
  SAU: [['Saudi Western Fleet', 'red', 0.5], ['Saudi Eastern Fleet', 'gulf', 0.5]],
  CAN: [['Canadian Atlantic Fleet', 'watl', 0.5], ['Canadian Pacific Fleet', 'epac', 0.5]],
  AUS: [['Royal Australian Navy', 'tasman', 1]],
  ITA: [['Italian Navy', 'cmed', 1]], ESP: [['Spanish Navy', 'wmed', 1]], DEU: [['German Navy', 'north', 1]], GRC: [['Hellenic Navy', 'emed', 1]], ISR: [['Israeli Navy', 'emed', 1]],
  PAK: [['Pakistan Navy', 'arabian', 1]], BRA: [['Brazilian Navy', 'satl', 1]], IDN: [['Indonesian Navy', 'java', 1]], VNM: [['Vietnam People\'s Navy', 'scs', 1]], NLD: [['Royal Netherlands Navy', 'north', 1]],
  NOR: [['Royal Norwegian Navy', 'norwegian', 1]], POL: [['Polish Navy', 'baltic', 1]], UKR: [['Ukrainian Navy', 'black', 1]], SWE: [['Swedish Navy', 'baltic', 1]], PHL: [['Philippine Navy', 'scs', 1]],
}
/** Below this, a navy guards its coast and has no fleet to send. */
const MIN_SHIPS = 25

export const navyOf = (state: WorldState): Navy => (state.sim!.navy ??= { fleets: [], nextId: 1, clashes: [] })
export const fleetsOf = (state: WorldState, id: string): Fleet[] => (state.sim?.navy?.fleets ?? []).filter((f) => f.ownerId === id)
export const fleetsIn = (state: WorldState, seaId: string): Fleet[] => (state.sim?.navy?.fleets ?? []).filter((f) => f.seaId === seaId && !f.route.length)
const ticksFor = (km: number) => Math.max(1, Math.ceil(km / (KM_PER_DAY * TICK_DAYS)))

/**
 * Fighting power of a fleet. Counting hulls alone would put coast-guard
 * boats level with destroyers, so a navy's power grows with its ships and,
 * more, with what its country spends on defence (larger, modern ships);
 * a fleet has its share of it, and readiness counts.
 */
export function navyPower(state: WorldState, id: string): number {
  const e = state.entities[id]
  if (!e?.military) return 0
  const spend = (e.economy.gdpUsd * e.economy.militarySpendingPctOfGdp) / 100 / 1e9
  return Math.pow(Math.max(1, e.military.equipment.ships), 0.6) * Math.sqrt(Math.max(0.1, spend))
}
export function fleetPower(state: WorldState, f: Fleet): number {
  const e = state.entities[f.ownerId]
  if (!e?.military) return 0
  const ready = (e.military.ready?.overall ?? 60) / 100
  return Math.round((navyPower(state, f.ownerId) * Math.min(1, f.ships / Math.max(1, e.military.equipment.ships))) * (0.5 + ready * 0.5))
}

function makeFleet(n: Navy, ownerId: string, name: string, seaId: string, ships: number, turn: number, based = false): Fleet {
  const f: Fleet = { id: `FLT-${n.nextId++}`, ownerId, name, ships, homeSeaId: seaId, seaId, mission: 'home', targetId: null, route: [], departedTurn: null, sinceTurn: turn, based }
  n.fleets.push(f)
  return f
}

/** The fleets of a new game: the real ones, then one for each other navy. */
export function seedFleets(state: WorldState): void {
  const n = navyOf(state)
  if (n.fleets.length) return
  for (const e of Object.values(state.entities)) {
    if (!e.military || e.kind !== 'country' || !hasCoast(e)) continue
    const ships = e.military.equipment.ships
    const real = REAL[e.id]
    if (real) {
      for (const [name, sea, share, base] of real) { const f = makeFleet(n, e.id, name, sea, Math.max(1, Math.round(ships * share)), state.turn, !!base); if (base) f.base = base }
      continue
    }
    const home = coastsOf(state, e.id)[0]
    if (home && (ships >= MIN_SHIPS || (e.isPlayerControlled && ships >= 5))) makeFleet(n, e.id, `${possessive(e.name)} navy`, home, ships, state.turn)
  }
}

/** The player may get a fleet later (a new game as a small navy). */
export function ensurePlayerFleet(state: WorldState, id: string): Fleet | null {
  const e = state.entities[id]
  const mine = fleetsOf(state, id)
  if (mine.length) return mine[0]
  if (!e || !hasCoast(e) || e.military.equipment.ships < 5) return null
  const home = coastsOf(state, id)[0]
  return home ? makeFleet(navyOf(state), id, `${possessive(e.name)} navy`, home, e.military.equipment.ships, state.turn) : null
}

/** Where a fleet is on the map now, between two seas while it sails. */
export function positionOf(f: Fleet, turn: number): { lat: number; lon: number; heading: number | null } {
  const a = SEA[f.seaId]
  if (!f.route.length || f.departedTurn == null) return { lat: a.lat, lon: a.lon, heading: null }
  const next = f.route[0]
  const b = SEA[next.seaId]
  const t = clamp((turn - f.departedTurn) / Math.max(1, next.turn - f.departedTurn), 0, 1)
  let dLon = b.lon - a.lon
  if (dLon > 180) dLon -= 360
  if (dLon < -180) dLon += 360
  let lon = a.lon + dLon * t
  if (lon > 180) lon -= 360
  if (lon < -180) lon += 360
  return { lat: a.lat + (b.lat - a.lat) * t, lon, heading: Math.atan2(-(b.lat - a.lat), dLon) }
}

/**
 * The Montreux Convention: while there is a war on the Black Sea, Turkey
 * keeps the Turkish Straits closed to the warships of countries that do
 * not border it, and lets only the Black Sea fleets of its shore states
 * return to their bases.
 */
export function straitsClosedTo(state: WorldState, ownerId: string, toSeaId: string, fromSeaId: string, homeSeaId: string): boolean {
  if ((toSeaId === 'black') === (fromSeaId === 'black') || ownerId === 'TUR') return false
  const war = Object.values(state.wars).some((w) => w.active && [...w.attackerIds, ...w.defenderIds].some((x) => coastsOf(state, x).includes('black')))
  if (!war) return false
  return toSeaId === 'black' && homeSeaId !== 'black'
}

/** Sends a fleet to a sea, by the sea lanes. Returns the days it takes, or
 *  null when the sea cannot be reached from where it is. */
export function sail(state: WorldState, f: Fleet, toSeaId: string, mission: FleetMission, targetId: string | null, turn: number): number | null {
  // A fleet under way turns at the next sea on its route.
  const from = f.route.length ? f.route[0].seaId : f.seaId
  const r = routeBetween(from, toSeaId)
  if (!r || straitsClosedTo(state, f.ownerId, toSeaId, from, f.homeSeaId)) return null
  const start = f.route.length ? f.route[0].turn : turn
  if (f.route.length) f.route = [f.route[0]]
  else { f.route = []; f.departedTurn = turn }
  let at = start
  for (let i = 1; i < r.path.length; i++) {
    const a = SEA[r.path[i - 1]]
    const b = SEA[r.path[i]]
    at += ticksFor(distanceKm(a.lat, a.lon, b.lat, b.lon))
    f.route.push({ seaId: b.id, turn: at })
  }
  f.mission = mission
  f.targetId = targetId
  if (!f.route.length) { f.sinceTurn = turn; f.departedTurn = null }
  return Math.round((at - turn) * TICK_DAYS)
}

/** Each tick: fleets under way move on. */
export function moveFleets(state: WorldState, turn: number): void {
  for (const f of state.sim?.navy?.fleets ?? []) {
    while (f.route.length && f.route[0].turn <= turn) {
      const step = f.route.shift()!
      f.seaId = step.seaId
      f.departedTurn = f.route.length ? step.turn : null
      if (!f.route.length) { f.sinceTurn = turn; arrived(state, f, turn) }
    }
  }
}

const name = (state: WorldState, id: string | null) => (id ? (state.entities[id]?.name ?? id) : '')
const hostile = (state: WorldState, a: string, b: string) => !areAllied(state, a, b) && (opinionOf(state, a, b) < -25 || Object.values(state.wars).some((w) => w.active && ((w.attackerIds.includes(a) && w.defenderIds.includes(b)) || (w.attackerIds.includes(b) && w.defenderIds.includes(a)))))
export const atWarWith = (state: WorldState, a: string, b: string): boolean => Object.values(state.wars).some((w) => w.active && ((w.attackerIds.includes(a) && w.defenderIds.includes(b)) || (w.attackerIds.includes(b) && w.defenderIds.includes(a))))

function arrived(state: WorldState, f: Fleet, turn: number): void {
  if (f.mission === 'home' || f.seaId === f.homeSeaId) return
  const sea = SEA[f.seaId]
  const owner = name(state, f.ownerId)
  const shores = shoresOf(state, f.seaId).filter((id) => id !== f.ownerId)
  const ids = [f.ownerId, ...(f.targetId ? [f.targetId] : []), ...shores.slice(0, 3)]
  const what = f.mission === 'blockade' ? `to blockade ${name(state, f.targetId)}` : f.mission === 'deterrence' ? (f.targetId ? `to deter ${name(state, f.targetId)}` : 'to show force') : f.mission === 'escort' ? 'to escort merchant ships' : f.mission === 'exercise' ? 'for exercises' : 'on patrol'
  const mine = f.ownerId === state.playerEntityId || ids.includes(state.playerEntityId)
  const big = state.entities[f.ownerId]?.military.equipment.ships > 150 || f.mission === 'blockade' || f.mission === 'deterrence'
  if (!mine && !big) return
  pushNews(state, turn, `${owner} Deploys the ${f.name} to ${sea.name.replace(/^the /, 'the ')}`, `The ${f.name} of ${owner}, about ${f.ships} warships, has arrived in ${sea.name} ${what}.${shores.length ? ` Its ships are now off the coasts of ${shores.slice(0, 4).map((x) => name(state, x)).join(', ')}.` : ''}`, ids, { category: 'military', importance: f.mission === 'blockade' ? 'major' : mine ? 'medium' : 'minor', historyCategory: 'military', causes: [`Orders from ${owner}`], consequences: [f.mission === 'blockade' ? 'Shipping to the blockaded country stops' : 'Neighbours watch closely'] })
}

/**
 * Each month: what fleets do where they stand. Presence off a coast moves
 * opinions, escorts protect straits, blockades hurt, enemies in the same
 * waters fight, and deployments end after a year.
 */
export function navalMonth(state: WorldState, turn: number, rng: () => number): void {
  const n = state.sim?.navy
  if (!n) return
  n.fleets = n.fleets.filter((f) => state.entities[f.ownerId] && state.entities[f.ownerId].military)
  for (const f of n.fleets) {
    if (f.route.length) continue
    const away = f.seaId !== f.homeSeaId
    const shores = shoresOf(state, f.seaId).filter((id) => id !== f.ownerId)
    // Presence: friends feel safer, rivals feel threatened.
    if (away && !f.based) {
      for (const s of shores) {
        if (hostile(state, s, f.ownerId) || (f.mission === 'deterrence' && f.targetId === s)) {
          adjustOpinion(state, s, f.ownerId, -0.8)
          if (rng() < 0.12) remember(state, s, f.ownerId, 'threat', -6, `Warships of ${name(state, f.ownerId)} off its coast`, turn)
        } else if (areAllied(state, s, f.ownerId) || opinionOf(state, s, f.ownerId) > 30) adjustOpinion(state, s, f.ownerId, 0.3)
      }
    }
    // Escorts keep a strait open.
    const sid = SEA[f.seaId]?.straitId
    if (sid && f.mission === 'escort') {
      const x = state.sim?.order?.straits[sid]
      if (x && blockedNow(state, sid) && !x.escorts.includes(f.ownerId) && x.byId !== f.ownerId) x.escorts.push(f.ownerId)
    }
    // A blockade hurts an enemy at war; without a war it is an act of war.
    if (f.mission === 'blockade' && f.targetId && state.entities[f.targetId]) {
      const t = state.entities[f.targetId]
      if (!coastsOf(state, t.id).includes(f.seaId)) continue
      const theirs = fleetsIn(state, f.seaId).filter((g) => g.ownerId === t.id).reduce((a, g) => a + fleetPower(state, g), 0)
      const grip = clamp(fleetPower(state, f) / Math.max(20, fleetPower(state, f) + theirs), 0.1, 0.9) * (1 / Math.max(1, coastsOf(state, t.id).length))
      t.economy.gdpUsd *= 1 - 0.004 * grip
      t.population.unrest = clamp(t.population.unrest + 0.8 * grip, 0, 100)
      adjustOpinion(state, t.id, f.ownerId, -1.5)
      const w = Object.values(state.wars).find((x) => x.active && ((x.attackerIds.includes(f.ownerId) && x.defenderIds.includes(t.id)) || (x.defenderIds.includes(f.ownerId) && x.attackerIds.includes(t.id))))
      if (w) w.warScore = clamp(w.warScore + (w.attackerIds.includes(f.ownerId) ? 1 : -1) * 2 * grip, -100, 100)
    }
  }
  // Enemies at war in the same waters fight.
  for (const sea of new Set(n.fleets.filter((f) => !f.route.length).map((f) => f.seaId))) {
    const here = fleetsIn(state, sea)
    for (let i = 0; i < here.length; i++) for (let j = i + 1; j < here.length; j++) {
      const a = here[i]
      const b = here[j]
      if (a.ownerId === b.ownerId || !atWarWith(state, a.ownerId, b.ownerId)) continue
      // Navies avoid battle most of the time: a clash every few months at most.
      if (n.clashes.some((c) => turn - c.turn < 60 && [c.aId, c.bId].includes(a.ownerId) && [c.aId, c.bId].includes(b.ownerId)) || rng() > 0.3) continue
      clash(state, a, b, turn, rng)
    }
  }
  // A deployment lasts about a year; then the fleet comes home.
  for (const f of n.fleets) {
    if (f.route.length || f.seaId === f.homeSeaId || f.ownerId === state.playerEntityId) continue
    const reason = f.targetId && (f.mission === 'blockade' ? atWarWith(state, f.ownerId, f.targetId) : f.mission === 'deterrence' ? Object.values(state.sim?.crises ?? {}).some((c) => c.status === 'active' && c.partyIds.includes(f.targetId!)) : false)
    if (!reason && turn - f.sinceTurn > 120) sail(state, f, f.homeSeaId, 'home', null, turn)
  }
  n.clashes = n.clashes.filter((c) => turn - c.turn < 1200)
}

function clash(state: WorldState, a: Fleet, b: Fleet, turn: number, rng: () => number): void {
  const pa = fleetPower(state, a)
  const pb = fleetPower(state, b)
  if (!pa || !pb) return
  const lostA = Math.min(a.ships, Math.round(a.ships * clamp((pb / (pa + pb)) * 0.08 * (0.6 + rng() * 0.8), 0.01, 0.25)))
  const lostB = Math.min(b.ships, Math.round(b.ships * clamp((pa / (pa + pb)) * 0.08 * (0.6 + rng() * 0.8), 0.01, 0.25)))
  for (const [f, lost] of [[a, lostA], [b, lostB]] as const) {
    f.ships -= lost
    const e = state.entities[f.ownerId]
    e.military.equipment.ships = Math.max(0, e.military.equipment.ships - lost)
  }
  state.sim!.navy!.clashes.push({ turn, seaId: a.seaId, aId: a.ownerId, bId: b.ownerId, lostA, lostB })
  const win = lostA / Math.max(1, a.ships + lostA) < lostB / Math.max(1, b.ships + lostB) ? a : b
  const lose = win === a ? b : a
  changeConduct(state, win.ownerId, { prestige: 3 })
  const w = Object.values(state.wars).find((x) => x.active && [...x.attackerIds, ...x.defenderIds].includes(a.ownerId) && [...x.attackerIds, ...x.defenderIds].includes(b.ownerId))
  if (w) w.warScore = clamp(w.warScore + (w.attackerIds.includes(win.ownerId) ? 3 : -3), -100, 100)
  pushNews(state, turn, `Naval Battle in ${SEA[a.seaId].name.replace(/^the /, 'the ')}: ${name(state, win.ownerId)} Prevails`, `The ${win.name} of ${name(state, win.ownerId)} and the ${lose.name} of ${name(state, lose.ownerId)} met in ${SEA[a.seaId].name}. ${name(state, a.ownerId)} lost ${lostA} ships and ${name(state, b.ownerId)} lost ${lostB}.`, [win.ownerId, lose.ownerId], { category: 'war', importance: 'major', historyCategory: 'battle', causes: ['Two navies at war in the same waters'], consequences: [`${name(state, lose.ownerId)} has fewer warships`] })
  // The weaker fleet withdraws to its home waters.
  if (lose.ships < 3 || fleetPower(state, lose) < fleetPower(state, win) * 0.5) sail(state, lose, lose.homeSeaId, 'home', null, turn)
}

/** Each month: AI governments move their fleets. */
export function aiFleets(state: WorldState, turn: number, rng: () => number): void {
  const n = state.sim?.navy
  if (!n) return
  const wars = Object.values(state.wars).filter((w) => w.active && !w.isCivilWar)
  for (const w of wars) {
    for (const [side, other] of [[w.attackerIds, w.defenderIds], [w.defenderIds, w.attackerIds]] as const) {
      for (const id of side) {
        if (state.entities[id]?.isPlayerControlled) continue
        const enemy = other.find((x) => coastsOf(state, x).length)
        if (!enemy) continue
        const free = fleetsOf(state, id).filter((f) => !f.route.length && f.mission !== 'blockade' && !f.based)
        if (!free.length || rng() > 0.35) continue
        // The fleet nearest to the enemy's coasts goes to blockade it, if
        // it is stronger than what defends them.
        const best = free.map((f) => ({ f, to: coastsOf(state, enemy).map((s) => ({ s, r: routeBetween(f.seaId, s) })).filter((x) => x.r && x.r.km < 15000 && !straitsClosedTo(state, id, x.s, f.seaId, f.homeSeaId)).sort((a, b) => a.r!.km - b.r!.km)[0] })).filter((x) => x.to).sort((a, b) => a.to.r!.km - b.to.r!.km)[0]
        if (!best) continue
        const theirs = fleetsOf(state, enemy).reduce((a, g) => a + fleetPower(state, g), 0)
        if (fleetPower(state, best.f) < theirs * 0.6) continue
        sail(state, best.f, best.to.s, 'blockade', enemy, turn)
      }
    }
  }
  // Great powers show force where a partner faces a crisis.
  for (const c of Object.values(state.sim?.crises ?? {})) {
    if (c.status !== 'active' || c.escalation < 45 || rng() > 0.25) continue
    for (const p of (state.sim?.order?.poles ?? []).map((x) => x.id)) {
      if (state.entities[p]?.isPlayerControlled) continue
      const [a, b] = c.partyIds
      const friend = [a, b].find((x) => x && x !== p && (areAllied(state, p, x) || opinionOf(state, p, x) > 45))
      const foe = [a, b].find((x) => x && x !== friend && x !== p)
      // Great powers settle their own crises; others get help nearby.
      if (!friend || !foe || (state.sim?.order?.poles ?? []).some((x) => x.id === friend)) continue
      const sea = coastsOf(state, friend).find((s) => coastsOf(state, foe).includes(s)) ?? coastsOf(state, friend)[0]
      if (!sea || fleetsOf(state, p).some((f) => f.seaId === sea || f.route.some((x) => x.seaId === sea))) continue
      const f = fleetsOf(state, p).filter((x) => !x.route.length && !x.based && x.mission === 'home').map((x) => ({ x, r: routeBetween(x.seaId, sea) })).filter((x) => x.r && x.r.km < 12000 && !straitsClosedTo(state, p, sea, x.x.seaId, x.x.homeSeaId)).sort((m, k) => m.r!.km - k.r!.km)[0]
      if (f) sail(state, f.x, sea, 'deterrence', foe, turn)
    }
  }
  void lanesOf
}
