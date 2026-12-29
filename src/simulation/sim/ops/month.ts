import type { Operation, OpKind, WorldEntity, WorldState } from '@/domain/schemas'
import { TICKS_PER_YEAR } from '../../gameDate'
import { adjustOpinion } from '../../modules/diplomacy'
import { forcesOf } from '../../modules/military'
import { clamp, round } from '../ids'
import { coastsOf, SEA } from '../navy/seas'
import { opinionOf } from '../negotiation'
import { areAllied } from '../relations'
import { activeOps, available, endOp, incident, note, opsOf, running, startOp, tellOp } from './core'
import { PEACE_ARMIES, SUB_NAVIES } from './data'
import { borderRegions, capitalRegion, neighboursOf, pointOf } from './geo'
import { KIND, opTitle } from './kinds'
import { fighting } from './sync'

/** Once a month: what operations cost and change, and what the other
 *  governments decide to start or end, each for a reason of its own. */
const nm = (s: WorldState, id: string | null | undefined) => (id ? (s.entities[id]?.name ?? id) : '')
const UPKEEP = 4500 // $ a month for one soldier away from home, beyond normal pay
const PLANE = 6e5

/** Operations draw their own dice, so they leave the rest of the world's
 *  chances as they were. */
export function opsRng(turn: number): () => number {
  let s = (Math.imul(turn + 7, 1597334677) ^ 0x2c1b3c6d) >>> 0
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32)
}
export const upkeepOf = (o: Operation): number => (KIND[o.kind].own && !o.since ? o.personnel * UPKEEP + o.aircraft * PLANE : 0)

export function monthOps(state: WorldState, turn: number, rng: () => number): void {
  for (const o of [...activeOps(state)]) {
    const owner = state.entities[o.ownerId]
    const host = o.hostId ? state.entities[o.hostId] : null
    if (!owner || o.status === 'moving') continue
    owner.economy.treasuryUsd -= upkeepOf(o)
    if (o.status !== 'active' || !host) continue
    switch (o.kind) {
      case 'peacekeeping': case 'corridor': case 'un_admin': {
        // The older missions are part of how things stand today.
        if (o.since) break
        const w = Math.min(1, o.personnel / 6000 + (o.kind === 'un_admin' ? 0.6 : 0))
        host.population.unrest = clamp(host.population.unrest - 0.8 * w, 0, 100)
        if (o.kind !== 'corridor') host.government.stability = clamp(host.government.stability + 0.4 * w, 0, 100)
        for (const r of o.regionIds) if (state.regions[r]) state.regions[r].unrest = clamp(state.regions[r].unrest - 2 * w, 0, 100)
        if (!o.org) adjustOpinion(state, host.id, owner.id, 0.4)
        break
      }
      case 'training': case 'advisory': {
        const f = (host.military.forces ??= forcesOf(host))
        const w = Math.min(1, o.personnel / 400)
        if (o.kind === 'training') f.training = round(clamp(f.training + 0.5 * w, 0, 90), 1)
        else f.command = round(clamp((f.command ?? 50) + 0.4 * w, 0, 90), 1)
        adjustOpinion(state, host.id, owner.id, 0.5)
        break
      }
      case 'occupation': {
        const calm = (o.stage ?? 0) >= 1 ? 0.6 : -0.6
        for (const r of o.regionIds) state.regions[r].unrest = clamp(state.regions[r].unrest - calm, 0, 100)
        const unrest = o.regionIds.reduce((s, r) => s + state.regions[r].unrest, 0) / Math.max(1, o.regionIds.length)
        const lost = Math.round(o.personnel * 0.0006 * (unrest / 50))
        if (lost > 20 && rng() < 0.2) { owner.military.personnelActive = Math.max(0, owner.military.personnelActive - lost); note(o, turn, `Attacks on patrols and posts cost about ${lost} soldiers this month.`) }
        break
      }
      case 'no_fly': case 'air_patrol': case 'air_defence': {
        const foe = o.foeId ? state.entities[o.foeId] : null
        const war = o.hostId && o.foeId ? fighting(state, o.hostId, o.foeId) : null
        const w = Math.min(1, (o.aircraft + o.personnel / 60) / 120)
        if (war) war.air = round(clamp((war.air ?? 0) + (war.attackerIds.includes(o.hostId!) ? 0.06 : -0.06) * w, -1, 1), 3)
        if (foe && foe.military.equipment.aircraft >= 20 && rng() < (o.kind === 'no_fly' && war ? 0.3 : 0.06)) intrusion(state, o, turn, rng)
        break
      }
      case 'exclusion': {
        if (o.foeId && rng() < 0.12) { adjustOpinion(state, o.foeId, o.ownerId, -2); note(o, turn, `Ships of ${nm(state, o.foeId)} were turned away.`) }
        break
      }
      case 'monitoring': case 'observers': {
        if (o.since || !o.foeId || rng() > 0.2) break
        note(o, turn, rng() < 0.7 ? 'The monitors report that the line is quiet.' : 'The monitors report shots fired across the line.')
        adjustOpinion(state, o.hostId!, o.foeId, 0.5)
        break
      }
      default:
    }
  }
  aiOps(state, turn, rng)
}

/** An aircraft crosses into guarded airspace. */
function intrusion(state: WorldState, o: Operation, turn: number, rng: () => number): void {
  const foe = state.entities[o.foeId!]
  const down = o.kind === 'no_fly' && rng() < 0.35
  if (down) foe.military.equipment.aircraft = Math.max(0, foe.military.equipment.aircraft - 1)
  adjustOpinion(state, foe.id, o.ownerId, down ? -6 : -2)
  const text = down ? `An aircraft of ${foe.name} entered the zone and was shot down.` : `Aircraft of ${foe.name} entered the zone and turned back when met by fighters.`
  note(o, turn, text)
  incident(state, { kind: 'airspace_violation', turn, untilTurn: turn + 12, regionId: o.regionIds[0] ?? null, at: o.at, byId: foe.id, onId: o.hostId, text, opId: o.id })
  tellOp(state, o, turn, down ? `${nm(state, o.ownerId)} Shoots Down an Aircraft of ${foe.name}` : `${foe.name} Tests the Airspace Over ${nm(state, o.hostId) || 'the Border'}`, `${opTitle(state, o)}: ${text}`, down ? 'major' : 'minor')
}

const count = (state: WorldState, kind: OpKind): number => activeOps(state).filter((o) => o.kind === kind && running(o) && !o.since && o.ownerId !== state.playerEntityId).length
const has = (state: WorldState, kind: OpKind, owner: string, other: string): boolean => activeOps(state).some((o) => o.kind === kind && o.ownerId === owner && (o.foeId === other || o.hostId === other))
const hundred = (v: number) => Math.round(v / 100) * 100

/** How badly `a` wants troops on its border with `b`, and why. */
function tension(state: WorldState, a: string, b: string): { score: number; why: string } {
  const op = opinionOf(state, a, b)
  let score = -op
  let why = `Relations with ${nm(state, b)} are very bad.`
  const crisis = Object.values(state.sim?.crises ?? {}).find((c) => c.status === 'active' && c.partyIds.includes(a) && c.partyIds.includes(b))
  if (crisis) { score += 20 + crisis.escalation * 0.3; why = `There is an open crisis with ${nm(state, b)}.` }
  if (activeOps(state).some((o) => o.kind === 'border' && o.ownerId === b && o.foeId === a && running(o))) { score += 30; why = `${nm(state, b)} has moved troops to the border.` }
  const war = Object.values(state.wars).find((w) => w.active && !w.isCivilWar && w.attackerIds.includes(b))
  if (war && op < 0) { score += 25; why = `${nm(state, b)} is at war with ${nm(state, war.defenderIds[0])} next door.` }
  return { score, why }
}

function aiOps(state: WorldState, turn: number, rng: () => number): void {
  const me = state.playerEntityId
  const all = Object.values(state.entities).filter((e) => e.id !== me && e.territoryRegionIds.length > 0 && !e.id.startsWith('REBEL'))
  const wars = Object.values(state.wars).filter((w) => w.active)
  const atWar = new Set(wars.flatMap((w) => [...w.attackerIds, ...w.defenderIds]))
  const powers = all.filter((e) => e.military.equipment.aircraft >= 150 && e.economy.gdpUsd > 4e11 && !atWar.has(e.id)).sort((a, b) => b.military.equipment.aircraft - a.military.equipment.aircraft).slice(0, 25)

  // Troops on the border, and home again when things calm down.
  for (const o of [...activeOps(state)]) if (o.kind === 'border' && o.ownerId !== me && o.foeId && running(o) && turn - o.startTurn > 20 && tension(state, o.ownerId, o.foeId).score < 45) endOp(state, o, turn, `Tension with ${nm(state, o.foeId)} has eased.`)
  let room = 14 - count(state, 'border')
  if (room > 0) for (const a of all) {
    if (room <= 0) break
    if (a.military.personnelActive < 25000 || atWar.has(a.id)) continue
    for (const b of neighboursOf(state, a.id)) {
      if (b.startsWith('REBEL') || has(state, 'border', a.id, b) || fighting(state, a.id, b)) continue
      const t = tension(state, a.id, b)
      if (t.score < 72 || rng() > (t.score - 60) / 200) continue
      const region = borderRegions(state, a.id, b)[0]
      const people = hundred(Math.min(60000, available(state, a.id).personnel * 0.3, a.military.personnelActive * 0.1))
      if (!region || people < 1000) continue
      const o = startOp(state, { kind: 'border', ownerId: a.id, hostId: a.id, foeId: b, regionIds: [region], personnel: people, objective: `Guard the border with ${nm(state, b)}`, reason: t.why }, turn, true)
      adjustOpinion(state, b, a.id, -2)
      tellOp(state, o, turn, `${a.name} Moves Troops to the Border With ${nm(state, b)}`, `About ${people.toLocaleString('en-US')} soldiers are on their way. ${t.why}`, b === me ? 'major' : 'minor')
      room--
      break
    }
  }

  for (const w of wars) {
    const silent = (w.ceasefireUntil ?? -1) > turn
    // Reserves for the sector in most danger.
    if (!silent) for (const side of [w.attackerIds, w.defenderIds]) {
      const lead = side.find((id) => state.entities[id])
      if (!lead || lead === me || side.includes(me)) continue
      if (activeOps(state).some((o) => o.kind === 'reinforcement' && o.refId === w.id && side.includes(o.ownerId))) continue
      const worst = Object.entries(w.front?.progress ?? {}).filter(([r, p]) => !side.includes(p.by) && side.includes(state.regions[r]?.controllerId ?? '') && p.pct >= 30).sort((x, y) => y[1].pct - x[1].pct)[0]
      if (!worst || rng() > 0.6) continue
      const people = hundred(Math.min(available(state, lead).personnel, state.entities[lead].military.personnelActive * 0.05))
      if (people < 300) continue
      startOp(state, { kind: 'reinforcement', ownerId: lead, hostId: state.regions[worst[0]].controllerId, foeId: worst[1].by, regionIds: [worst[0]], personnel: people, refId: w.id, untilTurn: turn + 25, objective: `Hold ${state.regions[worst[0]].name}`, reason: 'The enemy is close to breaking through there.' }, turn, true)
    }
    // Air power over the front, for the side that holds the skies.
    const off = w.offensive && w.offensive.untilTurn >= turn ? w.offensive : null
    if (off && off.byId !== me && !silent) {
      const upper = (w.air ?? 0) * (w.attackerIds.includes(off.byId) ? 1 : -1)
      const E = state.entities[off.byId]
      const mine = w.attackerIds.includes(off.byId) ? w.attackerIds : w.defenderIds
      const target = Object.entries(w.front?.progress ?? {}).find(([, p]) => mine.includes(p.by))?.[0]
      if (E && target && upper > 0.2 && E.military.equipment.aircraft >= 40) strikeOp(state, off.byId, state.regions[target].controllerId, target, turn, w.id)
    }
    if (w.isCivilWar) continue
    // Friends of the victim: advisers, and a watch from the air.
    const victim = w.defenderIds.find((id) => state.entities[id])
    const attacker = w.attackerIds.find((id) => state.entities[id])
    if (!victim || !attacker) continue
    for (const p of powers) {
      if (p.id === victim || p.id === attacker || opinionOf(state, p.id, victim) < 40 || opinionOf(state, p.id, attacker) > -10) continue
      if (victim !== me && count(state, 'advisory') < 6 && !has(state, 'advisory', p.id, victim) && rng() < 0.12) {
        const region = capitalRegion(state, victim)
        if (region) {
          const o = startOp(state, { kind: 'advisory', ownerId: p.id, hostId: victim, foeId: null, regionIds: [region], personnel: 100 + Math.floor(rng() * 4) * 50, refId: null, untilTurn: turn + 180, objective: `Advise the army of ${nm(state, victim)}; not take part in the fighting`, reason: `${nm(state, victim)} is a friend under attack by ${nm(state, attacker)}.` }, turn, true)
          adjustOpinion(state, attacker, p.id, -2)
          tellOp(state, o, turn, `${p.name} Sends Military Advisers to ${nm(state, victim)}`, `About ${o.personnel} advisers will help with planning and training. They have orders to stay out of the fighting.`, 'minor')
        }
      }
      if (count(state, 'recon') < 5 && !has(state, 'recon', p.id, attacker) && rng() < 0.1) {
        const sea = coastsOf(state, attacker).find((s) => coastsOf(state, victim).includes(s)) ?? coastsOf(state, attacker)[0]
        if (sea) startOp(state, { kind: 'recon', ownerId: p.id, hostId: null, foeId: attacker, seaId: sea, at: [SEA[sea].lon, SEA[sea].lat], aircraft: 4 + Math.floor(rng() * 5), untilTurn: turn + 60, objective: `Watch the movements of ${nm(state, attacker)}`, reason: `The war against ${nm(state, victim)} worries ${p.name}.` }, turn)
      }
    }
    if (turn - w.startTurn > 10 && !silent && state.entities[victim].population.unrest > 45 && count(state, 'corridor') < 4 && !activeOps(state).some((o) => o.kind === 'corridor' && o.hostId === victim) && rng() < 0.12) {
      const lead = powers.find((p) => opinionOf(state, p.id, victim) > 10 && p.id !== attacker)
      const region = Object.keys(w.front?.progress ?? {})[0] ?? capitalRegion(state, victim)
      if (lead && region) {
        const o = startOp(state, { kind: 'corridor', org: 'UN', ownerId: lead.id, hostId: victim, regionIds: [region], personnel: 300, untilTurn: turn + 60, objective: 'Let food, medicine and civilians through', reason: `The people of ${nm(state, victim)} suffer badly from the war.` }, turn, true)
        tellOp(state, o, turn, `Humanitarian Zone Opens in ${nm(state, victim)}`, `The United Nations opens a protected zone around ${state.regions[region]?.name} for food, medicine and civilians.`, 'minor')
      }
    }
  }

  // Allies next to a dangerous neighbour get aircraft or air defence.
  if (count(state, 'air_deploy') + count(state, 'air_defence') < 7) for (const w of wars) {
    const attacker = w.attackerIds.find((id) => state.entities[id])
    if (!attacker || w.isCivilWar) continue
    for (const h of neighboursOf(state, attacker)) {
      if (h === me || atWar.has(h) || opinionOf(state, h, attacker) > -35 || rng() > 0.15) continue
      const p = powers.find((x) => x.id !== h && areAllied(state, x.id, h) && !has(state, 'air_deploy', x.id, h) && !has(state, 'air_defence', x.id, h) && available(state, x.id).aircraft > 40)
      const region = borderRegions(state, h, attacker)[0]
      if (!p || !region) continue
      const shield = rng() < 0.4
      const o = startOp(state, { kind: shield ? 'air_defence' : 'air_deploy', ownerId: p.id, hostId: h, foeId: attacker, regionIds: [region], aircraft: shield ? 0 : 12, personnel: shield ? 400 : 250, untilTurn: turn + 180, objective: `Protect the airspace of ${nm(state, h)}`, reason: `${nm(state, h)} is an ally and borders ${nm(state, attacker)}, which is at war.` }, turn, true)
      tellOp(state, o, turn, `${p.name} Sends ${shield ? 'Air Defences' : 'Fighter Aircraft'} to ${nm(state, h)}`, `${o.objective}. ${o.reason}`, 'minor')
      break
    }
  }

  // Training missions for friends whose armies need it.
  if (count(state, 'training') < 8 && rng() < 0.35) {
    const p = powers[Math.floor(rng() * powers.length)]
    const pick = p && all.filter((e) => e.id !== p.id && !atWar.has(e.id) && e.military.personnelActive > 5000 && forcesOf(e).training < 50 && opinionOf(state, p.id, e.id) > 35 && opinionOf(state, e.id, p.id) > 25 && !has(state, 'training', p.id, e.id))
    const h = pick?.length ? pick[Math.floor(rng() * pick.length)] : null
    const region = h ? capitalRegion(state, h.id) : null
    if (p && h && region) {
      const o = startOp(state, { kind: 'training', ownerId: p.id, hostId: h.id, regionIds: [region], personnel: 150, untilTurn: turn + Math.round(TICKS_PER_YEAR * 1.5), objective: `Train the soldiers of ${h.name}`, reason: `${h.name} is a friendly country whose army needs training.` }, turn, true)
      tellOp(state, o, turn, `${p.name} Trains the Army of ${h.name}`, `${o.personnel} instructors are on their way. ${o.reason}`, 'minor')
    }
  }

  // Nuclear powers keep a submarine at sea.
  for (const e of all) if (SUB_NAVIES.has(e.id) && forcesOf(e).warheads > 0 && e.military.equipment.ships >= 30 && !activeOps(state).some((o) => o.kind === 'sub_patrol' && o.ownerId === e.id)) {
    const sea = { USA: 'wpac', RUS: 'barents', CHN: 'scs', GBR: 'natl', FRA: 'natl', IND: 'bengal' }[e.id as 'USA']
    if (sea) startOp(state, { kind: 'sub_patrol', ownerId: e.id, seaId: sea, at: [SEA[sea].lon, SEA[sea].lat], untilTurn: null, objective: 'Keep a nuclear deterrent at sea', reason: 'A submarine nobody can find makes an attack on the country pointless.' }, turn)
  }

  // Monitors where the guns have fallen silent.
  for (const w of Object.values(state.wars)) {
    const quiet = w.active ? (w.ceasefireUntil ?? -1) > turn : w.endTurn != null && turn - w.endTurn < 30
    const known = opsOf(state)
    const ref = `watch|${w.id}`
    const mine = known.list.find((o) => o.refId === ref)
    if (mine && w.active && !quiet) { endOp(state, mine, turn, 'The fighting has begun again.', { failed: true }); continue }
    if (!quiet || w.isCivilWar || mine || known.archive.some((o) => o.refId === ref && turn - (o.endTurn ?? 0) < 60) || rng() > 0.4) continue
    const [A, D] = [w.attackerIds.find((x) => state.entities[x]), w.defenderIds.find((x) => state.entities[x])]
    if (!A || !D) continue
    const lead = neutralLead(all, atWar, (id) => Math.min(opinionOf(state, A, id), opinionOf(state, D, id)))
    const region = borderRegions(state, D, A)[0] ?? capitalRegion(state, D)
    if (!lead || !region) continue
    const o = startOp(state, { kind: 'monitoring', org: 'UN', ownerId: lead.id, hostId: D, foeId: A, regionIds: [region], personnel: 200, refId: ref, untilTurn: turn + 180, objective: `Watch the line between ${nm(state, A)} and ${nm(state, D)}`, reason: w.active ? 'A ceasefire is in force.' : 'The war has ended, and both sides want to be sure of it.' }, turn, true)
    tellOp(state, o, turn, `Ceasefire Monitors Go to ${nm(state, D)}`, `${o.objective}. ${lead.name} leads the mission for the United Nations.`, 'medium')
  }
  // And where a foreign army is leaving.
  for (const x of [...activeOps(state)]) {
    if (x.kind !== 'withdrawal' || x.regionIds.length < 2 || !x.hostId || activeOps(state).some((o) => o.refId === `leave|${x.id}`)) continue
    const lead = neutralLead(all, atWar, (id) => Math.min(opinionOf(state, x.ownerId, id), opinionOf(state, x.hostId!, id)))
    if (lead && pointOf(state, x.regionIds[0])) startOp(state, { kind: 'withdrawal_watch', org: 'UN', ownerId: lead.id, hostId: x.hostId, foeId: x.ownerId, regionIds: [x.regionIds[0]], personnel: 80, refId: `leave|${x.id}`, untilTurn: turn + 30, objective: `Confirm that ${nm(state, x.ownerId)} leaves`, reason: 'Both sides asked for witnesses.' }, turn, true)
  }
}
/** A country both sides can live with. */
function neutralLead(all: WorldEntity[], busy: Set<string>, liked: (id: string) => number): WorldEntity | null {
  return all.filter((e) => !busy.has(e.id) && PEACE_ARMIES.includes(e.id) && liked(e.id) > -15).sort((a, b) => liked(b.id) - liked(a.id) || (a.id < b.id ? -1 : 1))[0] ?? null
}

/** Air strikes: one operation for a campaign against one enemy, with every
 *  region it has hit. Called for the player's strikes too. */
export function strikeOp(state: WorldState, byId: string, onId: string, regionId: string | null, turn: number, warId: string | null): Operation {
  let o = activeOps(state).find((x) => x.kind === 'air_campaign' && x.ownerId === byId && x.refId === warId && running(x))
  const place = regionId ? state.regions[regionId]?.name : nm(state, onId)
  if (!o) {
    o = startOp(state, { kind: 'air_campaign', ownerId: byId, hostId: onId, foeId: onId, regionIds: regionId ? [regionId] : [], aircraft: Math.round((state.entities[byId]?.military.equipment.aircraft ?? 0) * 0.3), refId: warId, objective: `Weaken the defences of ${nm(state, onId)}` }, turn)
    if (byId !== state.playerEntityId) tellOp(state, o, turn, `${nm(state, byId)} Bombs ${place}`, `Aircraft of ${nm(state, byId)} attack targets in ${place}, ${nm(state, onId)}.`, 'minor')
  }
  o.untilTurn = turn + 15
  if (regionId) {
    o.regionIds = [regionId, ...o.regionIds.filter((r) => r !== regionId)].slice(0, 12)
    o.at = pointOf(state, regionId) ?? o.at
    if (byId !== state.playerEntityId) state.regions[regionId].infrastructureLevel = Math.max(0, state.regions[regionId].infrastructureLevel - 1)
  }
  note(o, turn, `Strikes on ${place}.`)
  const ops = opsOf(state)
  ops.incidents = ops.incidents.filter((x) => !(x.kind === 'airstrike' && x.regionId === regionId && x.byId === byId))
  incident(state, { kind: 'airstrike', turn, untilTurn: turn + 15, regionId, byId, onId, text: `Air strikes by ${nm(state, byId)} on ${place}.`, opId: o.id })
  return o
}
