import type { EnergyDeal, WorldState } from '@/domain/schemas'
import { isAlive } from '@/igpt/context'
import { doctrineFor } from '@/igpt/doctrines'
import { adjustOpinion, isSanctioning } from '../modules/diplomacy'
import { pushNews } from '../modules/news'
import { GOOD_INDEX } from './goods'
import { nextSimId, round } from './ids'
import { opinionOf } from './negotiation'
import { atWarTogether, remember } from './relations'

/**
 * Energy supply agreements: an exporter of oil or gas promises an importer
 * a share of what it needs for ten years. While the supplier is not cut off
 * (war, embargo, blockade), that volume is delivered whatever the world
 * price does -- the market only rations the rest (markets.ts). The other
 * side of it is leverage: a supplier whose relations with the buyer
 * collapse, or who goes to war with it or sanctions it, stops deliveries
 * overnight, and the buyer is short at once.
 */
export type EnergyGood = 'oil' | 'gas'
export const ENERGY_DEAL_GOODS: EnergyGood[] = ['oil', 'gas']
const YEARS = 10
const YEAR = 121.75

const dealsOf = (s: WorldState) => (s.sim ? (s.sim.energyDeals ??= []) : [])
export const activeEnergyDeals = (s: WorldState, id?: string): EnergyDeal[] => (s.sim?.energyDeals ?? []).filter((d) => d.active && (!id || d.supplierId === id || d.buyerId === id))

/** What a buyer is promised of a good this tick, in $B a year (starting
 *  prices), from suppliers it can still reach. Used by the market. */
export function securedSupply(s: WorldState, buyerId: string, good: number, need: number, blocked: (supplierId: string) => boolean): number {
  let v = 0
  for (const d of s.sim?.energyDeals ?? []) {
    if (!d.active || d.buyerId !== buyerId || GOOD_INDEX[d.good] !== good || blocked(d.supplierId)) continue
    const sup = s.sim!.nations[d.supplierId]?.trade
    // A supplier can promise only what it really has to spare.
    const spare = sup ? Math.max(0, sup.prod[good] - sup.cons[good]) : 0
    v += Math.min(need * d.share, spare * 0.6)
  }
  return Math.min(need, v)
}

/** Net exports of a good, $B a year at starting prices. */
const spareOf = (s: WorldState, id: string, g: EnergyGood) => { const t = s.sim?.nations[id]?.trade; return t ? t.prod[GOOD_INDEX[g]] - t.cons[GOOD_INDEX[g]] : 0 }
const needOf = (s: WorldState, id: string, g: EnergyGood) => { const t = s.sim?.nations[id]?.trade; return t ? Math.max(0, t.cons[GOOD_INDEX[g]] - t.prod[GOOD_INDEX[g]]) : 0 }

/** Why a supplier would refuse, or null. */
export function supplyRefusal(s: WorldState, supplierId: string, buyerId: string, g: EnergyGood): string | null {
  const S = s.entities[supplierId]
  if (!S || !isAlive(S)) return 'There is no government there.'
  if (spareOf(s, supplierId, g) <= 0.5) return `${S.name} does not export ${g}.`
  if (needOf(s, buyerId, g) <= 0.2) return `We do not need to import ${g}.`
  if (activeEnergyDeals(s).some((d) => d.supplierId === supplierId && d.buyerId === buyerId && d.good === g)) return `We already have a ${g} agreement with ${S.name}.`
  if (atWarTogether(s, supplierId, buyerId)) return 'We are at war with them.'
  if (isSanctioning(s, supplierId, buyerId) || isSanctioning(s, buyerId, supplierId)) return 'Sanctions stand between us.'
  if (doctrineFor(S).rivals?.includes(buyerId)) return `${S.name} will not tie its energy to a rival.`
  const op = opinionOf(s, supplierId, buyerId)
  if (op < 10) return `${S.name}'s government does not trust us enough (its opinion of us is ${Math.round(op)}).`
  return null
}

export function signEnergyDeal(s: WorldState, supplierId: string, buyerId: string, g: EnergyGood, turn: number): EnergyDeal {
  const need = needOf(s, buyerId, g)
  const share = round(Math.min(0.5, Math.max(0.1, (spareOf(s, supplierId, g) * 0.5) / Math.max(0.1, need))), 2)
  const d: EnergyDeal = { id: nextSimId(s, 'EN'), supplierId, buyerId, good: g, share, signedTurn: turn, untilTurn: turn + Math.round(YEARS * YEAR), active: true, endedWhy: null }
  dealsOf(s).push(d)
  adjustOpinion(s, supplierId, buyerId, 4)
  adjustOpinion(s, buyerId, supplierId, 6)
  remember(s, buyerId, supplierId, 'trade', 6, `Signed a ten-year ${g} supply agreement with us`, turn)
  const S = s.entities[supplierId]
  const B = s.entities[buyerId]
  if (S.isPlayerControlled || B.isPlayerControlled || S.economy.gdpUsd + B.economy.gdpUsd > 1.5e12)
    pushNews(s, turn, `${S.name} and ${B.name} Sign a ${g === 'gas' ? 'Gas' : 'Oil'} Supply Agreement`, `${S.name} will deliver ${Math.round(share * 100)}% of the ${g} ${B.name} imports for ten years, whatever happens to world prices.`, [supplierId, buyerId], { category: 'economy', importance: 'medium', historyCategory: 'trade' })
  return d
}

/** Monthly: deliveries stop when relations break; old contracts run out;
 *  dependent importers look for new suppliers among their friends. */
export function advanceEnergyDeals(s: WorldState, turn: number, rng: () => number): void {
  if (!s.sim) return
  for (const d of dealsOf(s)) {
    if (!d.active) continue
    const S = s.entities[d.supplierId]
    const B = s.entities[d.buyerId]
    if (!S || !B || !isAlive(S) || !isAlive(B)) { d.active = false; d.endedWhy = 'one side no longer exists'; continue }
    if (turn >= d.untilTurn) { d.active = false; d.endedWhy = 'the ten years ran out'; continue }
    const war = atWarTogether(s, d.supplierId, d.buyerId)
    const sanction = isSanctioning(s, d.supplierId, d.buyerId) || isSanctioning(s, d.buyerId, d.supplierId)
    const broke = opinionOf(s, d.supplierId, d.buyerId) <= -40
    if (war || sanction || broke) {
      d.active = false
      d.endedWhy = war ? 'war between them' : sanction ? 'sanctions' : 'relations collapsed'
      remember(s, d.buyerId, d.supplierId, 'sanctions', -12, `Cut off our ${d.good} supply`, turn)
      adjustOpinion(s, d.buyerId, d.supplierId, -10)
      pushNews(s, turn, `${S.name} Cuts Off ${d.good === 'gas' ? 'Gas' : 'Oil'} to ${B.name}`, `${S.name} has stopped deliveries under its ${d.good} agreement with ${B.name} (${d.endedWhy}). ${B.name} must now buy ${Math.round(d.share * 100)}% of its ${d.good} imports elsewhere, at whatever price the market asks.`, [d.supplierId, d.buyerId], { category: 'economy', importance: S.economy.gdpUsd + B.economy.gdpUsd > 1e12 || B.isPlayerControlled ? 'major' : 'medium', historyCategory: 'economic_crisis', causes: [d.endedWhy], consequences: [`${B.name} short of ${d.good}`] })
    }
  }
  // Keep the record short.
  const list = dealsOf(s)
  if (list.length > 120) s.sim.energyDeals = [...list.filter((d) => d.active), ...list.filter((d) => !d.active).slice(-40)]
  // Two new contracts a month at most, from importers that depend on others.
  if (rng() > 0.35) return
  let left = 1
  const buyers = Object.values(s.entities).filter((e) => e.kind === 'country' && isAlive(e) && !e.isPlayerControlled && e.economy.gdpUsd > 30e9).sort(() => rng() - 0.5)
  for (const b of buyers) {
    if (left <= 0) break
    for (const g of ENERGY_DEAL_GOODS) {
      const t = s.sim.nations[b.id]?.trade
      if (!t) continue
      const gi = GOOD_INDEX[g]
      if (needOf(s, b.id, g) < t.cons[gi] * 0.4 || activeEnergyDeals(s, b.id).some((d) => d.buyerId === b.id && d.good === g)) continue
      const sup = Object.values(s.entities)
        .filter((x) => x.id !== b.id && !x.isPlayerControlled && spareOf(s, x.id, g) > 1 && !supplyRefusal(s, x.id, b.id, g) && opinionOf(s, b.id, x.id) >= 15)
        .sort((x, y) => spareOf(s, y.id, g) * (1 + opinionOf(s, b.id, y.id) / 100) - spareOf(s, x.id, g) * (1 + opinionOf(s, b.id, x.id) / 100))[0]
      if (!sup) continue
      signEnergyDeal(s, sup.id, b.id, g, turn)
      left -= 1
      break
    }
  }
}
