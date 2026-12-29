import type { War, WorldState } from '@/domain/schemas'
import { refuse } from '../civicOrders'
import { opinionOf } from '../negotiation'
import { activeOps, available, daysTo, startOp, tellOp } from './core'
import { PEACE_ARMIES } from './data'
import { borderRegions, capitalRegion } from './geo'

/** Peacekeeping missions that other systems decide on. */
const nm = (s: WorldState, id: string) => s.entities[id]?.name ?? id

/** A Security Council or Assembly mandate: the readiest neutral armies go. */
export function unForce(state: WorldState, war: War, turn: number): void {
  const [a, b] = [war.attackerIds.find((x) => state.entities[x]), war.defenderIds.find((x) => state.entities[x])]
  if (!a || !b || activeOps(state).some((o) => o.kind === 'peacekeeping' && o.refId === `un|${war.id}`)) return
  const parties = new Set([...war.attackerIds, ...war.defenderIds])
  const busy = new Set(Object.values(state.wars).filter((w) => w.active).flatMap((w) => [...w.attackerIds, ...w.defenderIds]))
  const liked = (id: string) => Math.min(opinionOf(state, a, id), opinionOf(state, b, id))
  const givers = Object.values(state.entities)
    .filter((e) => !parties.has(e.id) && !busy.has(e.id) && e.id !== state.playerEntityId && PEACE_ARMIES.includes(e.id) && e.territoryRegionIds.length > 0 && liked(e.id) > -20)
    .sort((x, y) => liked(y.id) - liked(x.id) || (x.id < y.id ? -1 : 1))
    .slice(0, 4)
  const region = Object.keys(war.front?.progress ?? {})[0] ?? borderRegions(state, b, a)[0] ?? capitalRegion(state, b)
  if (!givers.length || !region) return
  const o = startOp(state, {
    kind: 'peacekeeping', org: 'UN', ownerId: givers[0].id, partnerIds: givers.slice(1).map((e) => e.id), hostId: b, foeId: a, regionIds: [region], refId: `un|${war.id}`, untilTurn: turn + 180,
    personnel: Math.round(Math.min(12000, givers.reduce((n, e) => n + e.military.personnelActive * 0.02, 0)) / 100) * 100, objective: `Stand between the armies of ${nm(state, a)} and ${nm(state, b)}`, reason: 'Mandated by a resolution of the United Nations.',
  }, turn, true)
  tellOp(state, o, turn, `UN Peacekeepers Set Out for ${nm(state, b)}`, `About ${o.personnel.toLocaleString('en-US')} blue helmets from ${givers.map((e) => e.name).join(', ')} will stand between the armies.`, 'major')
}

/** Our own peacekeepers; the caller has checked that they are wanted. */
export function sendPeacekeepers(d: WorldState, me: string, host: string, asked: number | null, turn: number): { people: number; days: number } {
  const free = available(d, me).personnel
  const people = asked ?? Math.min(free, Math.max(200, Math.round(Math.min(5000, d.entities[me].military.personnelActive * 0.02) / 100) * 100))
  if (people > free || free < 200) refuse(`We can spare ${free.toLocaleString('en-US')} soldiers at most.`)
  if (people < 50) refuse('A peacekeeping mission needs at least 50 people.')
  if (people > 25000) refuse('That is an army, not a peacekeeping mission. Send up to 25,000.')
  const war = Object.values(d.wars).find((w) => w.active && [...w.attackerIds, ...w.defenderIds].includes(host))
  if (war && [...war.attackerIds, ...war.defenderIds].includes(me)) refuse('We are a party to that war; our soldiers cannot be its peacekeepers.')
  const region = Object.keys(war?.front?.progress ?? {}).find((r) => d.regions[r]?.controllerId === host) ?? capitalRegion(d, host)!
  const o = startOp(d, { kind: 'peacekeeping', ownerId: me, hostId: host, regionIds: [region], personnel: people, untilTurn: turn + 180, objective: `Protect civilians and guard towns and aid convoys in ${nm(d, host)}`, reason: `With the consent of ${nm(d, host)}.` }, turn, true)
  tellOp(d, o, turn, `${nm(d, me)} Sends Peacekeepers to ${nm(d, host)}`, `${people.toLocaleString('en-US')} peacekeepers go to ${d.regions[region].name}. ${o.objective}.`, 'major')
  return { people, days: daysTo(o, turn) }
}
