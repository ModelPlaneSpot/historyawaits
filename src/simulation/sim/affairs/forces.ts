import type { Fleet, Renewal, RenewItem, WorldEntity, WorldState } from '@/domain/schemas'
import { adjustOpinion } from '../../modules/diplomacy'
import { defenceBudgetUsd, forcesOf, UNIT_COST_USD } from '../../modules/military'
import { LANDLOCKED } from '../../modules/projects'
import { formatGameDate } from '../../gameDate'
import { usdText } from '../civicOrders'
import { clamp, round } from '../ids'
import { areAllied, nearness } from '../relations'
import { rivalriesOf } from '../order/blocs'
import { DOCTRINE, ITEM } from '../order/forces'
import { adjectiveless as of, listed, living, nameOf, powerOf } from '../order/base'
import { blockedNow, exposure, STRAIT } from '../order/supply'
import { snapshotValue } from '../rankings'
import { add, headline, monthOf, recently, someone, weighted, yearOf, type Day } from '../diary/base'
import { jot } from '../diary/store'
import { SEA, SEAS, USUAL_FLEETS, type Sea } from './data'
import { affairsOf, newId, put } from './store'

/** Items 9-16: alerts, renewal of equipment, doctrines, arms exports, people
 *  in uniform, fleets abroad, budgets and late projects. */
export const ALERT = ['Normal', 'Raised', 'High', 'Full'] as const
export const alertOf = (state: WorldState, id: string) => { const a = state.sim?.affairs?.alerts[id]; return a && a.untilTurn > state.turn ? a : null }
/** Troops on alert are readier; it costs money, and neighbours notice. */
export function setAlert(state: WorldState, id: string, level: number, why: string, turn: number, ticks = 60): string[] {
  const e = state.entities[id]
  const l = affairsOf(state).alerts
  const was = alertOf(state, id)?.level ?? 0
  if (!level) { delete l[id]; return [] }
  l[id] = { level, turn, untilTurn: turn + ticks, why }
  const up = level - was
  if (up <= 0) return []
  if (e.military.ready) e.military.ready.overall = round(clamp(e.military.ready.overall + up * 3, 0, 100), 1)
  e.military.mobilizationLevel = clamp(e.military.mobilizationLevel + up * 4, 0, 100)
  const near = Object.values(state.entities).filter((x) => x.id !== id && living(state, x.id) && nearness(x, e) === 1 && !areAllied(state, x.id, id))
  for (const x of near) adjustOpinion(state, x.id, id, -up * 1.5)
  return near.map((x) => x.id)
}
export const alertCost = (e: WorldEntity, level: number): number => Math.round((defenceBudgetUsd(e) * 0.03 * level) / 12)
export function alerts(r: Day): void {
  const l = affairsOf(r.state).alerts
  for (const [id, a] of Object.entries(l)) {
    const e = r.state.entities[id]
    if (!e || !living(r.state, id)) { delete l[id]; continue }
    if (a.untilTurn > r.turn) { e.economy.treasuryUsd -= alertCost(e, a.level); continue }
    delete l[id]
    add(r, 'readiness', [id], `${e.name} Returns Its Forces to Normal Alert`, 'The reason for the higher alert has passed.', e.economy.gdpUsd > 5e11 ? 1.5 : 1)
  }
  const E = r.state.entities
  const c: { e: WorldEntity; level: number; why: string; w: number }[] = []
  for (const x of r.order.rivalries) if (x.heat > 55) for (const [p, q] of [[x.a, x.b], [x.b, x.a]]) if (living(r.state, p) && living(r.state, q)) c.push({ e: E[p], level: x.heat > 78 ? 2 : 1, why: `the tension with ${nameOf(r.state, q)}`, w: x.heat / 60 })
  for (const w of Object.values(r.state.wars)) if (w.active && r.turn - w.startTurn < 60) for (const id of [w.attackerIds[0], w.defenderIds[0]]) if (living(r.state, id)) for (const e of r.alive) if (!r.atWar.has(e.id) && nearness(e, E[id]) === 1) c.push({ e, level: 1, why: `the war in ${E[id].name}`, w: 0.8 })
  for (const x of Object.values(r.state.sim!.crises)) if (x.status === 'active' && x.escalation > 60) for (const id of x.partyIds) if (living(r.state, id)) c.push({ e: E[id], level: x.escalation > 82 ? 3 : 2, why: x.title, w: 1.5 })
  const x = weighted(r, c.filter((y) => !y.e.isPlayerControlled && !l[y.e.id] && y.e.military.personnelActive > 5000 && !recently(r.state, 'readiness', [y.e.id], 120)), (y) => y.w * Math.log10(y.e.economy.gdpUsd / 1e9 + 2))
  if (!x || r.rng() > 0.55) return
  setAlert(r.state, x.e.id, x.level, x.why, r.turn, 50 + Math.floor(r.rng() * 50))
  add(r, 'readiness', [x.e.id], `${x.e.name} Puts Its Forces on ${ALERT[x.level]} Alert`, `The government gives as its reason: ${x.why}. Leave is cancelled for many units, and neighbours are watching closely.`, 2 + x.level * 0.5)
}

// ------------------------------------------------ 10 and 16 renewing equipment
export const RENEW: Record<RenewItem, { name: string; one: string }> = { tanks: { name: 'tanks', one: 'tank' }, aircraft: { name: 'aircraft', one: 'aircraft' }, ships: { name: 'warships', one: 'warship' }, artillery: { name: 'artillery', one: 'gun' }, air_defence: { name: 'air defence', one: 'air defence system' } }
const stock = (e: WorldEntity, i: RenewItem): number => (i === 'air_defence' ? forcesOf(e).airDefence : e.military.equipment[i])
export const renewCost = (e: WorldEntity, i: RenewItem, share: number): number => Math.round(Math.max(1, stock(e, i) * share) * (i === 'air_defence' ? 1.5e8 : UNIT_COST_USD[i]) * 0.3)
/** Old tanks, aircraft or ships are brought up to date over some years. */
export function startRenewal(state: WorldState, id: string, item: RenewItem, share: number, turn: number): Renewal {
  const e = state.entities[id]
  return put(affairsOf(state).renewals, { id: newId(state, 'REN'), turn, countryId: id, item, share, costUsd: renewCost(e, item, share), paidUsd: 0, dueTurn: turn + 240 + Math.round(share * 480), delays: 0, checked: false, done: false }, 160)
}
export const renewalsOf = (state: WorldState, id: string): Renewal[] => (state.sim?.affairs?.renewals ?? []).filter((x) => x.countryId === id)
export const progress = (x: Renewal, turn: number): number => clamp((turn - x.turn) / Math.max(1, x.dueTurn - x.turn), 0, 1)
export function renewals(r: Day): void {
  const l = affairsOf(r.state).renewals
  for (const x of l) {
    const e = r.state.entities[x.countryId]
    if (x.done || !e || !living(r.state, x.countryId)) { x.done = true; continue }
    const pay = Math.max(0, x.costUsd * progress(x, r.turn) - x.paidUsd)
    e.economy.treasuryUsd -= pay
    x.paidUsd = Math.round(x.paidUsd + pay)
    const m = e.military
    if (m.ready) m.ready.equipment = round(clamp(m.ready.equipment + x.share * 0.6, 0, 100), 1)
    if (!x.checked && progress(x, r.turn) > 0.6) {
      x.checked = true
      if (r.rng() < clamp(0.32 + (r.state.sim!.nations[e.id].politics.corruption - 40) * 0.004, 0.1, 0.6)) {
        const more = Math.round(x.costUsd * (0.08 + r.rng() * 0.14))
        const ticks = 30 + Math.floor(r.rng() * 90)
        x.costUsd += more
        x.dueTurn += ticks
        x.delays += 1
        const why = ['software that does not work yet', 'missing parts from suppliers', 'quarrels with the manufacturer', 'cracks found in tests', 'a shortage of engineers'][Math.floor(r.rng() * 5)]
        add(r, 'procurement', [e.id], `Modernized ${headline(RENEW[x.item].name)} for ${e.name} Delayed`, `The programme is ${Math.round((ticks * 3) / 30)} months behind and costs ${usdText(more)} more. The reason: ${why}. It should now be complete by ${formatGameDate(x.dueTurn)}.`, 2)
        continue
      }
    }
    if (x.dueTurn > r.turn) continue
    x.done = true
    m.techLevel = round(clamp(m.techLevel + x.share * 6, 0, 100), 2)
    if (m.ready) m.ready.maintenance = round(clamp(m.ready.maintenance + x.share * 10, 0, 100), 1)
    m.morale = clamp(m.morale + 1.5, 0, 100)
    add(r, 'modernization', [e.id], `${e.name} Completes the Renewal of Its ${headline(RENEW[x.item].name)}`, `${Math.round(x.share * 100)}% of the stock has been brought up to date for ${usdText(x.costUsd)}${x.delays ? ', later than planned' : ''}.`, 2)
  }
  if (r.rng() > 0.5) return
  const e = someone(r, (y) => defenceBudgetUsd(y) > 2e9 && y.economy.treasuryUsd > 0 && !l.some((x) => x.countryId === y.id && !x.done) && !recently(r.state, 'modernization', [y.id], 200))
  if (!e) return
  const item = weighted(r, Object.keys(RENEW) as RenewItem[], (i) => { const n = stock(e, i); const usd = renewCost(e, i, 0.25); return n >= 4 && usd < defenceBudgetUsd(e) * 0.6 ? Math.sqrt(usd) : 0 })
  if (!item) return
  const x = startRenewal(r.state, e.id, item, round(0.15 + r.rng() * 0.25, 2), r.turn)
  add(r, 'modernization', [e.id], `${e.name} Renews Its ${headline(RENEW[item].name)}`, `${Math.round(x.share * 100)}% of the ${RENEW[item].name} will be modernized step by step until ${formatGameDate(x.dueTurn)}. The programme costs ${usdText(x.costUsd)}.`, 1.5)
}

// ------------------------------------------------------------- 11 doctrines
/** Every change is kept on record; the news about it comes from sim/order. */
export function doctrines(r: Day): void {
  const a = affairsOf(r.state)
  for (const e of r.alive) {
    const now = e.military.doctrine
    if (!now) continue
    const was = a.doctrines[e.id]
    a.doctrines[e.id] = now
    if (!was || was === now) continue
    put(a.doctrineLog, { countryId: e.id, turn: r.turn, from: was, to: now }, 60)
    jot(r.state, 'doctrine', [e.id], `${e.name} Changes Its Military Doctrine`, `From ${DOCTRINE[was as keyof typeof DOCTRINE]?.name.toLowerCase() ?? was} to ${DOCTRINE[now].name.toLowerCase()}. ${DOCTRINE[now].text}`, r.turn)
  }
}

// --------------------------------------------------------------- 12 exports
/** Share of a defence budget that buys weapons. */
const BUYS = 0.18
export interface Exporter { id: string; usd: number; share: number; buyers: [string, number][] }
/** Who sells weapons to whom in a year, from what every army buys abroad. */
export function armsExports(state: WorldState): Exporter[] {
  const m = new Map<string, [string, number][]>()
  for (const b of Object.values(state.entities)) if (living(state, b.id)) for (const [s, share] of Object.entries(powerOf(state, b.id)?.arms.from ?? {})) if (living(state, s) && share > 0) m.set(s, [...(m.get(s) ?? []), [b.id, defenceBudgetUsd(b) * BUYS * share]])
  const all = [...m.values()].flat().reduce((a, x) => a + x[1], 0)
  return [...m].map(([id, l]) => { const usd = l.reduce((a, x) => a + x[1], 0); return { id, usd, share: usd / Math.max(1, all), buyers: l.sort((x, y) => y[1] - x[1]) } }).sort((a, b) => b.usd - a.usd)
}
export const itemName = (i: string): string => (ITEM as Record<string, { name: string }>)[i]?.name ?? i.replace(/_/g, ' ')
export function exportReport(r: Day): void {
  if (monthOf(r.turn) !== 3 || recently(r.state, 'arms_export', [], 60)) return
  const l = armsExports(r.state).slice(0, 5)
  if (l.length < 3) return
  add(r, 'arms_export', l.map((x) => x.id), `The World’s Largest Arms Exporters in ${yearOf(r.turn)}`, `${listed(l.map((x) => `${nameOf(r.state, x.id)} (${Math.round(x.share * 100)}%)`))}. The largest customer of ${nameOf(r.state, l[0].id)} is ${nameOf(r.state, l[0].buyers[0][0])}.`, 2)
}

// ------------------------------------------------------------- 13 personnel
export interface Uniform { active: number; reserve: number; per1000: number; yearPct: number | null }
export const yearAgo = (state: WorldState) => { const l = state.sim?.snapshots ?? []; return l.filter((s) => state.turn - s.turn >= 100 && state.turn - s.turn <= 160).sort((a, b) => Math.abs(state.turn - a.turn - 122) - Math.abs(state.turn - b.turn - 122))[0] ?? null }
export function uniform(state: WorldState, id: string): Uniform {
  const e = state.entities[id]
  const s = yearAgo(state)
  const was = s && snapshotValue(s, id, 'active')
  return { active: e.military.personnelActive, reserve: e.military.personnelReserve, per1000: (e.military.personnelActive / Math.max(1, e.population.total)) * 1000, yearPct: was ? (e.military.personnelActive / was - 1) * 100 : null }
}
export function personnelReport(r: Day): void {
  if (monthOf(r.turn) !== 6) return
  const l = r.alive.filter((e) => e.military.personnelActive > 40000).map((e) => ({ e, u: uniform(r.state, e.id) })).filter((x) => x.u.yearPct != null && Math.abs(x.u.yearPct) > 6 && !recently(r.state, 'personnel', [x.e.id], 100)).sort((a, b) => Math.abs(b.u.yearPct!) * Math.sqrt(b.e.military.personnelActive) - Math.abs(a.u.yearPct!) * Math.sqrt(a.e.military.personnelActive))
  for (const { e, u } of l.slice(0, 2)) add(r, 'personnel', [e.id], `${of(e.name)} Forces ${u.yearPct! > 0 ? 'Grow' : 'Shrink'} by ${Math.abs(u.yearPct!).toFixed(0)}% in a Year`, `${u.active.toLocaleString('en-US')} people now serve, and ${u.reserve.toLocaleString('en-US')} are in reserve. That is ${u.per1000.toFixed(1)} soldiers for every 1,000 people.`, 1.5)
}

// ---------------------------------------------------------------- 14 fleets
export const MISSION: Record<Fleet['mission'], string> = { presence: 'showing the flag', escort: 'protecting merchant ships', deterrence: 'deterring an opponent' }
export const fleetsOf = (state: WorldState, id: string): Fleet[] => (state.sim?.affairs?.fleets ?? []).filter((f) => f.ownerId === id)
export const hasNavy = (e: WorldEntity): boolean => !LANDLOCKED.has(e.id) && e.military.equipment.ships >= 3
/** Ships that can still leave: half of a navy must stay at home. */
export const shipsFree = (state: WorldState, id: string): number => Math.max(0, Math.floor(state.entities[id].military.equipment.ships * 0.5) - fleetsOf(state, id).reduce((a, f) => a + f.ships, 0))
export const fleetCost = (ships: number): number => ships * 1.2e6
export function sendFleet(state: WorldState, id: string, sea: Sea, ships: number, mission: Fleet['mission'], turn: number, ticks: number | null): { f: Fleet; pleased: string[]; worried: string[] } {
  const a = affairsOf(state)
  const old = a.fleets.find((f) => f.ownerId === id && f.seaId === sea.id)
  if (old) { old.ships += ships; old.mission = mission; old.untilTurn = ticks == null ? null : turn + ticks; old.turn = turn }
  const f = old ?? put(a.fleets, { id: newId(state, 'FLT'), turn, ownerId: id, seaId: sea.id, ships, mission, untilTurn: ticks == null ? null : turn + ticks }, 200)
  const pleased: string[] = []
  const worried: string[] = []
  for (const x of sea.near) {
    if (x === id || !living(state, x)) continue
    const o = state.entities[x].relations.find((z) => z.otherEntityId === id)?.opinion ?? 0
    if (o > 25) { adjustOpinion(state, x, id, 1); pleased.push(x) } else if (o < -20) { adjustOpinion(state, x, id, mission === 'escort' ? -0.5 : -2); worried.push(x) }
  }
  guard(state, f)
  return { f, pleased, worried }
}
/** Escorts help ships through a blocked strait nearby. */
function guard(state: WorldState, f: Fleet): void {
  const s = SEA[f.seaId]?.strait
  const x = s ? state.sim!.order?.straits[s] : null
  if (x && blockedNow(state, s!) > 0 && x.byId !== f.ownerId && !x.escorts.includes(f.ownerId) && f.mission !== 'presence') x.escorts.push(f.ownerId)
}
export function seedFleets(state: WorldState): void {
  const a = affairsOf(state)
  if (a.fleets.length) return
  for (const [id, sea, n, mission] of USUAL_FLEETS) {
    const e = state.entities[id]
    const ships = e && living(state, id) ? Math.min(n, shipsFree(state, id)) : 0
    if (ships > 0) a.fleets.push({ id: newId(state, 'FLT'), turn: state.turn, ownerId: id, seaId: sea, ships, mission, untilTurn: null })
  }
}
export function fleets(r: Day): void {
  const a = affairsOf(r.state)
  for (const f of a.fleets) {
    const e = r.state.entities[f.ownerId]
    if (!e || !living(r.state, f.ownerId) || !hasNavy(e)) { f.ships = 0; continue }
    f.ships = Math.min(f.ships, Math.floor(e.military.equipment.ships * 0.5))
    e.economy.treasuryUsd -= fleetCost(f.ships)
    const x = (e.military.forces ??= forcesOf(e))
    x.training = round(clamp(x.training + 0.05, 0, 97), 2)
    guard(r.state, f)
    if (f.untilTurn == null || f.untilTurn > r.turn) continue
    add(r, 'fleet', [e.id], `Ships of ${e.name} Return From ${SEA[f.seaId].name}`, `After ${Math.max(1, Math.round((r.turn - f.turn) / 10))} months at sea, ${f.ships} ships come home.`, 1)
    f.ships = 0
  }
  a.fleets = a.fleets.filter((f) => f.ships > 0)
  if (r.rng() > 0.45) return
  const c: { e: WorldEntity; sea: Sea; mission: Fleet['mission']; why: string; w: number }[] = []
  for (const s of SEAS) {
    if (s.strait && blockedNow(r.state, s.strait) > 15) for (const e of r.alive) if (exposure(STRAIT[s.strait], e) > 0.45) c.push({ e, sea: s, mission: 'escort', why: `Ships are held up in ${STRAIT[s.strait].name}.`, w: 3 })
    // Only large navies sail to the other side of the world.
    const far = (e: WorldEntity) => e.military.equipment.ships > 60 && e.economy.gdpUsd > 8e11
    for (const e of r.alive) if (far(e) || s.near.some((x) => r.state.entities[x] && nearness(e, r.state.entities[x]) === 1)) for (const v of rivalriesOf(r.state, e.id)) { const foe = v.a === e.id ? v.b : v.a; if (v.heat > 45 && s.near.includes(foe) && !s.near.includes(e.id)) c.push({ e, sea: s, mission: 'deterrence', why: `The aim is to keep ${nameOf(r.state, foe)} in check.`, w: v.heat / 50 }) }
  }
  for (const e of r.alive) if (e.military.equipment.ships > 60) c.push({ e, sea: SEAS[Math.floor(r.rng() * SEAS.length)], mission: 'presence', why: 'The visit is meant to show presence.', w: 0.5 })
  const ok = c.filter((x) => !x.e.isPlayerControlled && !(x.mission === 'presence' && x.sea.near.includes(x.e.id)) && hasNavy(x.e) && !(x.sea.id === 'black' && !x.sea.near.includes(x.e.id)) && shipsFree(r.state, x.e.id) >= 2 && !a.fleets.some((f) => f.ownerId === x.e.id && f.seaId === x.sea.id) && x.e.economy.treasuryUsd > 0 && !recently(r.state, 'fleet', [x.e.id], 60))
  const x = weighted(r, ok, (y) => y.w * Math.sqrt(y.e.military.equipment.ships))
  if (!x) return
  const ships = clamp(Math.round(x.e.military.equipment.ships * (0.03 + r.rng() * 0.05)), 1, Math.min(15, shipsFree(r.state, x.e.id)))
  const s = sendFleet(r.state, x.e.id, x.sea, ships, x.mission, r.turn, 40 + Math.floor(r.rng() * 60))
  add(r, 'fleet', [x.e.id, ...s.worried.slice(0, 2)], `${x.e.name} Sends ${ships} ${ships === 1 ? 'Ship' : 'Ships'} to ${x.sea.name}`, `${x.why}${s.worried.length ? ` ${listed(s.worried.slice(0, 3).map((y) => nameOf(r.state, y)))} protest${s.worried.length === 1 ? 's' : ''}.` : ''}`, x.mission === 'presence' ? 1.5 : 2.5)
}

// --------------------------------------------------------------- 15 budgets
export interface BudgetRow { id: string; usd: number; pct: number; perHead: number; perSoldier: number; history: { x: number; y: number }[] }
export function budgetRow(state: WorldState, id: string): BudgetRow {
  const e = state.entities[id]
  const usd = defenceBudgetUsd(e)
  const history = (state.sim?.snapshots ?? []).map((s) => ({ x: s.turn, y: snapshotValue(s, id, 'defense') })).filter((p): p is { x: number; y: number } => p.y != null)
  return { id, usd, pct: e.economy.militarySpendingPctOfGdp, perHead: usd / Math.max(1, e.population.total), perSoldier: usd / Math.max(1, e.military.personnelActive), history: [...history, { x: state.turn, y: usd }] }
}
export const defenceRivals = (state: WorldState, id: string): string[] => rivalriesOf(state, id).map((x) => (x.a === id ? x.b : x.a)).filter((x) => living(state, x))
