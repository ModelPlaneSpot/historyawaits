import type { Good, WorldState } from '@/domain/schemas'
import { adjustOpinion } from '../modules/diplomacy'
import { GOOD_INFO, GOOD_INDEX } from './goods'

/**
 * Trade-policy changes, shared by the player's orders (validators/
 * simActions.ts) and the AI countries (sim/strategy.ts), so both go through
 * exactly the same rules. Each works in place on a state that already has
 * the sim layer (a draft, or the turn engine's working copy).
 */

/** Extra tariff on one country's goods. Returns the previous rate. */
export function setBilateralTariff(d: WorldState, actorId: string, targetId: string, rate: number): number {
  const t = d.sim!.nations[actorId].trade
  const prev = t.tariffsOn[targetId] ?? 0
  if (rate <= 0) delete t.tariffsOn[targetId]
  else t.tariffsOn[targetId] = rate
  // Duties on a country's exports sour relations in proportion.
  const delta = rate - prev
  if (delta !== 0) adjustOpinion(d, targetId, actorId, -delta * 0.4)
  return prev
}

export function setEmbargo(d: WorldState, actorId: string, targetId: string, on: boolean): void {
  const t = d.sim!.nations[actorId].trade
  if (on && !t.embargoes.includes(targetId)) t.embargoes.push(targetId)
  if (!on) t.embargoes = t.embargoes.filter((x) => x !== targetId)
  adjustOpinion(d, targetId, actorId, on ? -30 : 12)
}

/** Sells half of the strategic reserve of a good: the world price eases in
 *  proportion to the release, the treasury is paid, shortages at home ease. */
export function releaseReserves(d: WorldState, actorId: string, good: Good): { releasedBn: number; priceBefore: number; priceAfter: number } {
  const gi = GOOD_INDEX[good]
  const info = GOOD_INFO[good]
  const t = d.sim!.nations[actorId].trade
  const m = d.sim!.markets[good]
  const releasedBn = t.reserves[gi] * 0.5
  t.reserves[gi] -= releasedBn
  const priceBefore = m.price
  const effect = Math.min(0.2, ((releasedBn * 4) / Math.max(1, m.supply)) * info.k)
  m.price = Math.round(m.price * (1 - effect) * 1000) / 1000
  d.entities[actorId].economy.treasuryUsd += releasedBn * priceBefore * 1e9 * 0.9
  t.shortage[gi] = Math.max(0, t.shortage[gi] - releasedBn * 12)
  return { releasedBn, priceBefore, priceAfter: m.price }
}

/** Buys a good for the strategic reserve (adds to world demand). Returns the
 *  reserve afterwards, $B at base prices. */
export function stockpileGood(d: WorldState, actorId: string, good: Good, spendUsd: number): number {
  const gi = GOOD_INDEX[good]
  const info = GOOD_INFO[good]
  const m = d.sim!.markets[good]
  const t = d.sim!.nations[actorId].trade
  const bn = spendUsd / 1e9 / m.price
  t.reserves[gi] += bn
  d.entities[actorId].economy.treasuryUsd -= spendUsd
  m.price = Math.round(m.price * (1 + Math.min(0.1, ((bn * 4) / Math.max(1, m.demand)) * info.k)) * 1000) / 1000
  return t.reserves[gi]
}
