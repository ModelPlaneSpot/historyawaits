import type { NationSim, OwnershipRecord, Region, TransferKind, WorldEntity, WorldState } from '@/domain/schemas'
import { composeBonuses } from '../sim/budget'
import { nationOf } from '../sim/core'
import { clamp, nextSimId, round } from '../sim/ids'
import { forgetHomeRegions, transferRegion } from './territory'
import { pushNews } from './news'

/**
 * Who holds land and who owns it are two different things:
 *  - region.controllerId: whose forces and administration are there;
 *  - region.countryId: the country it is legally part of.
 * Conquest changes the first (an occupation). Only an annexation, a peace
 * treaty or independence changes the second, and with it the people, the
 * output, the resources, the infrastructure and the bases move from one
 * country's books to the other's. Every change goes into the ownership
 * history.
 */
export const TRANSFER_LABEL: Record<TransferKind, string> = { annexation: 'Annexed', cession: 'Ceded', occupation: 'Occupied', liberation: 'Liberated', independence: 'Independent', restoration: 'Returned' } as Record<TransferKind, string>
export type TerritoryStatus = 'national' | 'occupied' | 'contested' | 'annexed' | 'autonomous' | 'independent'
export const STATUS_LABEL: Record<TerritoryStatus, string> = {
  national: 'National territory',
  occupied: 'Occupied territory',
  contested: 'Contested territory',
  annexed: 'Annexed territory',
  autonomous: 'Autonomous territory',
  independent: 'Independent territory',
}
export const STATUS_HINT: Record<TerritoryStatus, string> = {
  national: 'Internationally recognized as part of its country.',
  occupied: 'Held by a foreign army or armed group, but not legally part of its country.',
  contested: 'Claimed by more than one side.',
  annexed: 'Legally made part of the country that holds it.',
  autonomous: 'Governs itself under another country\'s sovereignty.',
  independent: 'Part of a state that became sovereign during this campaign.',
}
const SELF_RULE = 60

export function regionStatus(state: WorldState, r: Region): TerritoryStatus {
  if (r.occupyingOrganizationId || r.controllerId !== r.countryId) return 'occupied'
  if (r.disputed) return 'contested'
  if (r.acquired) return r.acquired.kind === 'independence' ? 'independent' : 'annexed'
  if ((state.sim?.movements ?? []).some((m) => m.status === 'active' && m.autonomy >= SELF_RULE && m.countryId === r.countryId && m.regionIds.includes(r.id))) return 'autonomous'
  return 'national'
}

/** The country whose geography and factbook entries describe the land. */
export const landOf = (r: Region | undefined): string => r?.originCountryId ?? r?.countryId ?? ''

/** Regions of `ownerId` held by `holderId` without being annexed. */
export function occupiedBy(state: WorldState, holderId: string, ownerId?: string | null): Region[] {
  return (state.entities[holderId]?.territoryRegionIds ?? []).map((id) => state.regions[id]).filter((r) => r && r.countryId !== holderId && (!ownerId || r.countryId === ownerId))
}

const HISTORY_KEPT = 1500
export function recordTransfer(state: WorldState, kind: TransferKind, regionIds: string[], fromId: string, toId: string, turn: number, extra: Partial<OwnershipRecord> = {}): OwnershipRecord | null {
  if (!state.sim || !regionIds.length) return null
  const list = (state.sim.ownership ??= [])
  // One advance of a front is one entry, not one per region.
  const last = list[list.length - 1]
  if (last && (kind === 'occupation' || kind === 'liberation') && last.kind === kind && last.fromId === fromId && last.toId === toId && turn - last.turn <= 10) {
    for (const id of regionIds) if (!last.regionIds.includes(id)) last.regionIds.push(id)
    return last
  }
  list.push({ id: nextSimId(state, 'OWN'), turn, kind, regionIds: [...regionIds], fromId, toId, people: 0, gdpUsd: 0, treatyId: null, recognizedBy: [], rejectedBy: [], reversedTurn: null, ...extra })
  if (list.length > HISTORY_KEPT) list.splice(0, list.length - HISTORY_KEPT)
  return list[list.length - 1]
}
export const ownershipHistory = (state: WorldState, regionId: string): OwnershipRecord[] => (state.sim?.ownership ?? []).filter((o) => o.regionIds.includes(regionId))

const INFRA_SHARED = ['highwayKm', 'roadKm', 'railKm', 'hsrKm', 'fossilGw', 'nuclearGw', 'hydroGw', 'solarGw', 'windGw'] as const
const INFRA_COUNTED = ['commercialPorts', 'navalPorts', 'intlAirports', 'regionalAirports', 'industrialZones', 'researchCenters', 'universities', 'hospitals', 'logisticsHubs'] as const

/** Moves the people, economy and installations of `share` of `from` into
 *  `to`. Nothing is created or lost: what one gains the other loses. */
function moveBooks(state: WorldState, from: WorldEntity, to: WorldEntity, people: number, wealth: number, area: number): { people: number; gdp: number } {
  const pop = Math.round(from.population.total * people)
  const gdp = from.economy.gdpUsd * wealth
  const debtFrom = (from.economy.gdpUsd * from.economy.debtToGdpPct) / 100
  const debtTo = (to.economy.gdpUsd * to.economy.debtToGdpPct) / 100
  const wasTo = { pop: to.population.total, gdp: to.economy.gdpUsd }
  from.population.total -= pop
  to.population.total += pop
  from.economy.gdpUsd -= gdp
  to.economy.gdpUsd += gdp
  // Public debt goes with the output that serves it.
  if (to.economy.gdpUsd > 0) to.economy.debtToGdpPct = ((debtTo + debtFrom * wealth) / to.economy.gdpUsd) * 100
  for (const e of [from, to]) if (e.population.total > 0 && e.economy.gdpUsd > 0) e.economy.gdpPerCapitaUsd = e.economy.gdpUsd / e.population.total
  for (const k of Object.keys(from.economy.resources) as (keyof WorldEntity['economy']['resources'])[]) {
    const part = (from.economy.resources[k] ?? 0) * area
    from.economy.resources[k] = Math.max(0, (from.economy.resources[k] ?? 0) - part)
    to.economy.resources[k] = (to.economy.resources[k] ?? 0) + part
  }
  const men = Math.round(from.military.personnelReserve * people)
  from.military.personnelReserve -= men
  to.military.personnelReserve += men
  // Bases and other sites built in the campaign.
  for (const [k, v] of Object.entries(from.built ?? {})) {
    if (['aircraft_carrier', 'submarine', 'destroyer'].includes(k)) continue
    const part = Math.floor(v * people + 1e-6)
    if (!part) continue
    from.built![k] = v - part
    ;(to.built ??= {})[k] = (to.built[k] ?? 0) + part
  }
  const a = nationOf(state, from.id)
  const b = nationOf(state, to.id)
  if (a && b) {
    for (const k of ['prod', 'cons', 'reserves'] as const) for (let i = 0; i < a.trade[k].length; i++) {
      const part = a.trade[k][i] * (k === 'cons' ? people : wealth)
      a.trade[k][i] = round(a.trade[k][i] - part, 4)
      b.trade[k][i] = round((b.trade[k][i] ?? 0) + part, 4)
    }
    for (const k of INFRA_SHARED) { const part = round(a.infra[k] * area, 3); a.infra[k] = round(a.infra[k] - part, 3); b.infra[k] = round(b.infra[k] + part, 3) }
    for (const k of INFRA_COUNTED) { const part = Math.round(a.infra[k] * people); a.infra[k] -= part; b.infra[k] += part }
    if (a.society && b.society) {
      const part = a.society.cohorts.map((x) => Math.round(x * people))
      a.society.cohorts = a.society.cohorts.map((x, i) => Math.max(0, x - part[i]))
      b.society.cohorts = b.society.cohorts.map((x, i) => x + (part[i] ?? 0))
    }
    if (a.climate && b.climate) {
      for (const k of ['co20', 'co2Mt'] as const) { const part = a.climate[k] * wealth; a.climate[k] = round(a.climate[k] - part); b.climate[k] = round(b.climate[k] + part) }
      a.climate.energy0 = 0
      b.climate.energy0 = 0
    }
    if (a.finance) a.finance.realGdpUsd *= 1 - wealth
    if (b.finance && wasTo.gdp > 0) b.finance.realGdpUsd *= to.economy.gdpUsd / wasTo.gdp
    else if (b.finance) b.finance.realGdpUsd = to.economy.gdpUsd
    for (const [n, e] of [[a, from], [b, to]] as [NationSim, WorldEntity][]) {
      n.bonuses.finGdp = e.economy.gdpUsd
      delete n.bonuses.force
      delete n.bonuses.perWorker0
      composeBonuses(n)
    }
  }
  return { people: pop, gdp }
}

/** After a region was let go as a new country: its people and output leave
 *  the country it legally belonged to (not always the one that let it go),
 *  whose other regions become a larger part of what remains. */
export function settleIndependence(state: WorldState, ownerId: string, actorId: string, newId: string, region: Region): void {
  const owner = state.entities[ownerId]
  const actor = state.entities[actorId]
  const e = state.entities[newId]
  if (!owner || !actor || !e) return
  const people = clamp(region.populationShare, 0, 1)
  const wealth = clamp(region.gdpShare, 0, 1)
  e.population.total = Math.round(owner.population.total * people)
  e.economy.gdpUsd = owner.economy.gdpUsd * wealth
  e.economy.debtToGdpPct = owner.economy.debtToGdpPct
  e.economy.gdpPerCapitaUsd = e.economy.gdpUsd / Math.max(1, e.population.total)
  e.economy.treasuryUsd = Math.max(0, owner.economy.treasuryUsd * wealth)
  owner.economy.treasuryUsd -= e.economy.treasuryUsd
  owner.population.total -= e.population.total
  owner.economy.gdpUsd -= e.economy.gdpUsd
  if (owner.population.total > 0) owner.economy.gdpPerCapitaUsd = owner.economy.gdpUsd / owner.population.total
  // Its first soldiers and weapons come out of the army that leaves.
  actor.military.personnelActive -= e.military.personnelActive
  actor.military.personnelReserve -= e.military.personnelReserve
  for (const k of ['tanks', 'aircraft', 'ships', 'artillery'] as const) actor.military.equipment[k] -= e.military.equipment[k]
  region.populationShare = 1
  region.gdpShare = 1
  const rest = Object.values(state.regions).filter((r) => r.countryId === ownerId)
  for (const r of rest) {
    r.populationShare = clamp(round(r.populationShare / Math.max(1e-6, 1 - people), 7), 0, 1)
    r.gdpShare = clamp(round(r.gdpShare / Math.max(1e-6, 1 - wealth), 7), 0, 1)
  }
  if (rest.length && !rest.some((r) => r.isCapitalRegion)) pickCapital(state, ownerId)
  forgetHomeRegions(state)
  const rec = (state.sim?.ownership ?? []).findLast((o) => o.kind === 'independence' && o.toId === newId)
  if (rec) Object.assign(rec, { fromId: ownerId, people: e.population.total, gdpUsd: e.economy.gdpUsd })
  const n = nationOf(state, ownerId)
  const c = nationOf(state, newId)
  if (!n || !c) return
  for (const k of ['prod', 'cons', 'reserves'] as const) for (let i = 0; i < n.trade[k].length; i++) {
    const part = n.trade[k][i] * (k === 'cons' ? people : wealth)
    c.trade[k][i] = round(part, 4)
    n.trade[k][i] = round(n.trade[k][i] - part, 4)
  }
  if (n.society) n.society.cohorts = n.society.cohorts.map((x) => Math.round(x * (1 - people)))
  if (n.climate) { for (const k of ['co20', 'co2Mt'] as const) n.climate[k] = round(n.climate[k] * (1 - wealth)); n.climate.energy0 = 0 }
  if (n.finance) n.finance.realGdpUsd *= 1 - wealth
  if (c.finance) c.finance.realGdpUsd = e.economy.gdpUsd
  for (const [x, y] of [[n, owner], [c, e]] as [NationSim, WorldEntity][]) {
    x.bonuses.finGdp = y.economy.gdpUsd
    delete x.bonuses.force
    delete x.bonuses.perWorker0
    composeBonuses(x)
  }
}

/** Makes regions legally part of `toId`: clears every claim marker, moves
 *  the people and the economy, re-shares both countries' figures between
 *  their regions and files the transfer. */
export function incorporate(state: WorldState, toId: string, regionIds: string[], kind: 'annexation' | 'cession' | 'restoration', turn: number, treatyId: string | null = null): OwnershipRecord[] {
  const to = state.entities[toId]
  if (!to) return []
  const byOwner = new Map<string, Region[]>()
  for (const id of new Set(regionIds)) {
    const r = state.regions[id]
    if (!r) continue
    if (r.countryId === toId) {
      // Already legally theirs: only the occupation ends.
      transferRegion(state, id, toId, turn)
      continue
    }
    byOwner.set(r.countryId, [...(byOwner.get(r.countryId) ?? []), r])
  }
  const out: OwnershipRecord[] = []
  for (const [fromId, regions] of byOwner) {
    const from = state.entities[fromId]
    if (!from) continue
    const home = Object.values(state.regions).filter((r) => r.countryId === fromId)
    const all = regions.length === home.length
    const sum = (list: Region[], k: 'populationShare' | 'gdpShare') => list.reduce((a, r) => a + r[k], 0)
    const people = all ? 1 : clamp(sum(regions, 'populationShare') / Math.max(1e-9, sum(home, 'populationShare')), 0, 1)
    const wealth = all ? 1 : clamp(sum(regions, 'gdpShare') / Math.max(1e-9, sum(home, 'gdpShare')), 0, 1)
    // Each region's people and output, before anything moves.
    const abs = new Map(regions.map((r) => [r.id, {
      pop: from.population.total * people * (r.populationShare / Math.max(1e-9, sum(regions, 'populationShare'))),
      gdp: from.economy.gdpUsd * wealth * (r.gdpShare / Math.max(1e-9, sum(regions, 'gdpShare'))),
    }]))
    const before = { pop: to.population.total, gdp: to.economy.gdpUsd }
    const mine = Object.values(state.regions).filter((r) => r.countryId === toId)
    const moved = moveBooks(state, from, to, people, wealth, regions.length / Math.max(1, home.length))
    const popScale = before.pop / Math.max(1, to.population.total)
    const gdpScale = before.gdp / Math.max(1, to.economy.gdpUsd)
    for (const r of mine) {
      r.populationShare = clamp(round(r.populationShare * popScale, 7), 0, 1)
      r.gdpShare = clamp(round(r.gdpShare * gdpScale, 7), 0, 1)
    }
    let capitalMoved = false
    for (const r of regions) {
      transferRegion(state, r.id, toId, turn, false)
      const origin = r.originCountryId ?? r.countryId
      const heldCapital = r.isCapitalRegion
      capitalMoved ||= heldCapital
      r.countryId = toId
      r.populationShare = clamp(round(abs.get(r.id)!.pop / Math.max(1, to.population.total), 7), 0, 1)
      r.gdpShare = clamp(round(abs.get(r.id)!.gdp / Math.max(1, to.economy.gdpUsd), 7), 0, 1)
      r.isCapitalRegion = false
      r.disputed = false
      r.contestedByIds = []
      if (origin === toId) {
        delete r.originCountryId
        delete r.acquired
        r.unrest = clamp(r.unrest - 10, 0, 100)
      } else {
        r.originCountryId = origin
        r.acquired = { kind: kind === 'annexation' ? 'annexation' : 'cession', turn, fromId }
        // People do not change loyalty with the map.
        r.unrest = clamp(r.unrest + (kind === 'annexation' ? 35 : 18), 0, 100)
      }
    }
    // The country that lost land: its other regions are now a larger part.
    for (const r of home) {
      if (r.countryId !== fromId) continue
      r.populationShare = clamp(round(r.populationShare / Math.max(1e-6, 1 - people), 7), 0, 1)
      r.gdpShare = clamp(round(r.gdpShare / Math.max(1e-6, 1 - wealth), 7), 0, 1)
    }
    if (capitalMoved) pickCapital(state, fromId)
    if (!mine.some((r) => r.isCapitalRegion)) pickCapital(state, toId)
    forgetHomeRegions(state)
    if (kind === 'restoration') for (const o of state.sim?.ownership ?? []) if (o.reversedTurn == null && (o.kind === 'annexation' || o.kind === 'cession') && o.fromId === toId && o.regionIds.some((id) => regionIds.includes(id))) o.reversedTurn = turn
    const rec = recordTransfer(state, kind, regions.map((r) => r.id), fromId, toId, turn, { people: moved.people, gdpUsd: moved.gdp, treatyId })
    if (rec) out.push(rec)
  }
  return out
}

/** A country without its capital region governs from its largest region
 *  (or gets its old capital back with the land). */
function pickCapital(state: WorldState, id: string): void {
  const mine = Object.values(state.regions).filter((r) => r.countryId === id)
  const old = mine.find((r) => state.entities[id]?.capital && r.name === state.entities[id].capital)
  const next = old ?? mine.sort((a, b) => Number(b.controllerId === id) - Number(a.controllerId === id) || b.populationShare - a.populationShare)[0]
  if (next) next.isCapitalRegion = true
}

const label = (state: WorldState, ids: string[]) => {
  // All that was ever one country's land goes by its name.
  const home = landOf(state.regions[ids[0]])
  if (ids.length > 2 && ids.every((id) => landOf(state.regions[id]) === home) && Object.values(state.regions).filter((r) => landOf(r) === home).length === ids.length) return state.entities[home]?.name ?? home
  const names = ids.map((id) => state.regions[id]?.name ?? id)
  return names.length > 4 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more regions` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]
}
export const regionList = label

/** Annexation: a region, or everything a country has. The caller has
 *  checked it is allowed (validators). Returns the ownership records. */
export function applyAnnex(state: WorldState, actorId: string, targetId: string | string[], turn: number): OwnershipRecord[] {
  const actor = state.entities[actorId]
  const country = typeof targetId === 'string' ? state.entities[targetId] : undefined
  const ids = Array.isArray(targetId) ? targetId : country ? Object.values(state.regions).filter((r) => r.countryId === country.id && (r.controllerId === actorId || r.controllerId === country.id || !state.entities[r.controllerId])).map((r) => r.id) : [targetId]
  const valid = ids.filter((id) => state.regions[id])
  if (!actor || !valid.length) return []
  const names = country && country.id !== actorId ? country.name : label(state, valid)
  const recs = incorporate(state, actorId, valid, 'annexation', turn)
  if (country) for (const w of Object.values(state.wars)) if (w.active && [...w.attackerIds, ...w.defenderIds].includes(country.id)) endIfOver(state, w.id, turn)
  const people = recs.reduce((a, r) => a + r.people, 0)
  const gdp = recs.reduce((a, r) => a + r.gdpUsd, 0)
  pushNews(state, turn, `${actor.name} annexes ${names}`, country
    ? `${actor.name} has annexed all territory of ${country.name}.`
    : `${actor.name} has annexed ${names}: ${(people / 1e6).toFixed(1)} million people and $${(gdp / 1e9).toFixed(0)} billion of yearly output are now counted as part of it.`, [actorId, ...new Set(recs.map((r) => r.fromId))], {
    category: 'territorial',
    importance: country ? 'critical' : 'major',
    ...(country ? { locationEntityId: country.id } : { locationRegionId: valid[0] }),
  })
  return recs
}

/** A war whose losing side has no land left is over. */
function endIfOver(state: WorldState, warId: string, turn: number): void {
  const w = state.wars[warId]
  const alive = (ids: string[]) => ids.some((id) => (state.entities[id]?.territoryRegionIds.length ?? 0) > 0)
  if (alive(w.attackerIds) && alive(w.defenderIds)) return
  w.active = false
  w.endTurn = turn
  w.settled = true
  w.phase = 'peace'
  for (const a of w.attackerIds) for (const d of w.defenderIds) for (const [x, y] of [[a, d], [d, a]]) {
    const rel = state.entities[x]?.relations.find((r) => r.otherEntityId === y)
    if (rel?.status === 'war') rel.status = 'hostile'
  }
}

/** Voluntary transfer of a region to another country. */
export function applyCedeTerritory(state: WorldState, actorId: string, regionId: string, toEntityId: string, turn: number): boolean {
  const region = state.regions[regionId]
  const actor = state.entities[actorId]
  const to = state.entities[toEntityId]
  if (!region || !actor || !to || region.controllerId !== actorId) return false
  const owner = region.countryId
  if (owner !== actorId && owner !== toEntityId) transferRegion(state, regionId, toEntityId, turn) // an occupation handed on
  else incorporate(state, toEntityId, [regionId], region.originCountryId === toEntityId ? 'restoration' : 'cession', turn)
  pushNews(state, turn, `${actor.name} cedes ${region.name} to ${to.name}`, `${actor.name} has ceded ${region.name} to ${to.name}.`, [actorId, toEntityId], {
    category: 'territorial',
    importance: 'medium',
    locationRegionId: regionId,
  })
  return true
}
