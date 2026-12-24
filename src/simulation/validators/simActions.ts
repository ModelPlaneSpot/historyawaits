import { produce } from 'immer'
import type { Good, StructuredAction, WorldState } from '@/domain/schemas'
import { GOODS } from '@/domain/schemas'
import { GOOD_INFO, GOOD_INDEX, realPrice } from '../sim/goods'
import { adjustOpinion } from '../modules/diplomacy'
import { ensureSim } from '../sim'
import type { ValidationResult } from './actionValidator'

/**
 * Validators for the living-world orders (trade, research, politics, space,
 * diplomacy, intelligence, crises). Same contract as actionValidator: check
 * everything against the live state, change it only through immer, and say
 * exactly what changed -- or why nothing could.
 */
export function validateSimAction(state: WorldState, actorId: string, a: StructuredAction, turn: number): ValidationResult | null {
  switch (a.action) {
    case 'set_tariff':
      return validateSetTariff(state, actorId, a.target, a.percent)
    case 'impose_embargo':
      return validateEmbargo(state, actorId, a.target, true)
    case 'lift_embargo':
      return validateEmbargo(state, actorId, a.target, false)
    case 'release_reserves':
      return validateReleaseReserves(state, actorId, a.note)
    case 'stockpile_reserves':
      return validateStockpile(state, actorId, a.note, a.quantity)
    default:
      void turn
      return null
  }
}

/** Runs `fn` on a draft that is guaranteed to carry the sim layer. */
export function withSim(state: WorldState, fn: (draft: WorldState) => void): WorldState {
  return produce(state, (draft) => {
    ensureSim(draft)
    fn(draft)
  })
}

const usd = (v: number) => (Math.abs(v) >= 1e12 ? `$${(v / 1e12).toFixed(2)} trillion` : Math.abs(v) >= 1e9 ? `$${(v / 1e9).toFixed(1)} billion` : `$${Math.round(v / 1e6)} million`)

export function parseGood(text: string | null | undefined, fallback: Good | null = null): Good | null {
  if (!text) return fallback
  const t = text.toLowerCase()
  if ((GOODS as readonly string[]).includes(t)) return t as Good
  const map: [RegExp, Good][] = [
    [/\b(oil|petroleum|crude|fuel)\b/, 'oil'],
    [/\b(natural gas|gas|lng)\b/, 'gas'],
    [/\bcoal\b/, 'coal'],
    [/\buranium\b/, 'uranium'],
    [/\biron ore\b|\biron\b/, 'iron_ore'],
    [/\bsteel\b/, 'steel'],
    [/\balumin(i)?um\b/, 'aluminum'],
    [/\bcopper\b/, 'copper'],
    [/\blithium\b/, 'lithium'],
    [/\brare earths?\b|\brare minerals?\b/, 'rare_earths'],
    [/\b(chips?|semiconductors?|microchips?)\b/, 'semiconductors'],
    [/\b(grain|wheat|rice|corn|maize|cereals?)\b/, 'grain'],
    [/\bfood\b/, 'food'],
    [/\b(timber|wood|lumber)\b/, 'timber'],
    [/\b(medicines?|pharmaceuticals?|drugs|vaccines)\b/, 'pharmaceuticals'],
    [/\b(cars?|vehicles?|automobiles?|evs?)\b/, 'vehicles'],
    [/\bmachinery|machines?\b/, 'machinery'],
    [/\bconsumer goods\b/, 'consumer_goods'],
    [/\b(electronics|tech|technology products|computers|phones)\b/, 'high_tech'],
    [/\belectricity|power\b/, 'electricity'],
  ]
  for (const [re, g] of map) if (re.test(t)) return g
  return fallback
}

function validateSetTariff(state: WorldState, actorId: string, targetId: string | null, percent: number | null): ValidationResult {
  if (percent == null || !Number.isFinite(percent)) return { ok: false, message: 'What tariff rate? For example "impose a 25% tariff on China" or "set tariffs to 5%".' }
  const rate = Math.round(Math.max(0, Math.min(200, percent)) * 10) / 10
  const actor = state.entities[actorId]
  if (targetId) {
    const target = state.entities[targetId]
    if (!target) return { ok: false, message: 'Tariffs on which country?' }
    if (targetId === actorId) return { ok: false, message: `${actor.name} cannot put tariffs on its own goods.` }
    let prev = 0
    let partnerRank = -1
    const next = withSim(state, (d) => {
      const t = d.sim!.nations[actorId].trade
      prev = t.tariffsOn[targetId] ?? 0
      if (rate === 0) delete t.tariffsOn[targetId]
      else t.tariffsOn[targetId] = rate
      partnerRank = t.importPartners.indexOf(targetId)
      // Duties on a country's exports sour relations in proportion.
      const delta = rate - prev
      if (delta !== 0) adjustOpinion(d, targetId, actorId, -delta * 0.4)
    })
    if (rate === prev) return { ok: false, message: `${target.name}'s goods already face a ${rate}% tariff.` }
    const where = partnerRank >= 0 ? `${target.name} is ${actor.name}'s ${['largest', 'second-largest', 'third-largest', 'fourth-largest', 'fifth-largest'][partnerRank]} source of imports, so the duties will be felt quickly.` : `${target.name} is not among ${actor.name}'s five largest suppliers.`
    return {
      ok: true,
      state: next,
      message: rate === 0
        ? `Tariffs on goods from ${target.name} have been removed (they were ${prev}%). Trade will recover at the end of the month.`
        : `Goods from ${target.name} now face an additional ${rate}% tariff (was ${prev}%). ${where} Imports from ${target.name} will fall and the duty revenue goes to the treasury, but prices rise for consumers; ${target.name} may retaliate.`,
    }
  }
  let prev = 0
  let importsUsd = 0
  const next = withSim(state, (d) => {
    const t = d.sim!.nations[actorId].trade
    prev = t.tariffPct
    t.tariffPct = rate
    importsUsd = t.importsUsd
  })
  if (rate === prev) return { ok: false, message: `The general import tariff is already ${rate}%.` }
  const revenue = importsUsd * (rate / 100) * 0.6
  return {
    ok: true,
    state: next,
    message: `The general import tariff is now ${rate}% (was ${prev}%). On about ${usd(importsUsd)} of annual imports that is roughly ${usd(revenue)} a year in duties; higher tariffs also raise prices and cut imports. Effective from the end of the month.`,
  }
}

function validateEmbargo(state: WorldState, actorId: string, targetId: string | null, impose: boolean): ValidationResult {
  const actor = state.entities[actorId]
  const target = targetId ? state.entities[targetId] : null
  if (!target) return { ok: false, message: impose ? 'Embargo which country?' : 'Lift the embargo on which country?' }
  if (targetId === actorId) return { ok: false, message: `${actor.name} cannot embargo itself.` }
  const has = state.sim?.nations[actorId]?.trade.embargoes.includes(target.id) ?? false
  if (impose && has) return { ok: false, message: `${actor.name} already has a trade embargo on ${target.name}.` }
  if (!impose && !has) return { ok: false, message: `${actor.name} has no embargo on ${target.name} to lift.` }
  let exposure = ''
  const next = withSim(state, (d) => {
    const n = d.sim!.nations[actorId]
    const t = n.trade
    if (impose) t.embargoes.push(target.id)
    else t.embargoes = t.embargoes.filter((x) => x !== target.id)
    adjustOpinion(d, target.id, actorId, impose ? -30 : 12)
    const asImport = t.importPartners.indexOf(target.id)
    const asExport = t.exportPartners.indexOf(target.id)
    const parts: string[] = []
    if (asImport >= 0) parts.push(`one of ${actor.name}'s top import sources (#${asImport + 1})`)
    if (asExport >= 0) parts.push(`one of its top export markets (#${asExport + 1})`)
    // Which goods does the actor depend on the target for (target is a net exporter of them)?
    const tn = d.sim!.nations[target.id]
    if (tn) {
      const deps = GOODS.filter((g) => {
        const gi = GOOD_INDEX[g]
        return t.imports[gi] > t.cons[gi] * 0.15 && tn.trade.exports[gi] > d.sim!.markets[g].supply * 0.05
      })
      if (deps.length && impose) parts.push(`a major supplier of ${deps.slice(0, 3).map((g) => GOOD_INFO[g].label.toLowerCase()).join(', ')} that ${actor.name} imports`)
    }
    exposure = parts.length ? ` ${target.name} is ${parts.join(' and ')}.` : ''
  })
  return {
    ok: true,
    state: next,
    message: impose
      ? `A full trade embargo on ${target.name} is in force: no goods move between the two countries.${exposure} Supplies will have to come from elsewhere, or through third countries at a premium; shortages and price rises show up at the end of the month.`
      : `The embargo on ${target.name} has been lifted; trade can resume from the end of the month.`,
  }
}

function validateReleaseReserves(state: WorldState, actorId: string, note: string | null): ValidationResult {
  const good = parseGood(note, 'oil')!
  const gi = GOOD_INDEX[good]
  const info = GOOD_INFO[good]
  const actor = state.entities[actorId]
  const reserves = state.sim?.nations[actorId]?.trade.reserves[gi] ?? 0
  if (reserves <= 0.05) return { ok: false, message: `${actor.name} has no strategic ${info.label.toLowerCase()} reserve to release.` }
  let priceBefore = 1
  let priceAfter = 1
  let releasedBn = 0
  const next = withSim(state, (d) => {
    const t = d.sim!.nations[actorId].trade
    const m = d.sim!.markets[good]
    releasedBn = t.reserves[gi] * 0.5
    t.reserves[gi] -= releasedBn
    // Sold into the market: the treasury is paid, the world price eases
    // (in proportion to the release against a year's world supply).
    priceBefore = m.price
    const effect = Math.min(0.2, ((releasedBn * 4) / Math.max(1, m.supply)) * info.k)
    m.price = Math.round(m.price * (1 - effect) * 1000) / 1000
    priceAfter = m.price
    d.entities[actorId].economy.treasuryUsd += releasedBn * priceBefore * 1e9 * 0.9
    // Covers part of any shortage at home right away.
    t.shortage[gi] = Math.max(0, t.shortage[gi] - releasedBn * 12)
  })
  return {
    ok: true,
    state: next,
    message: `${actor.name} is releasing half of its strategic ${info.label.toLowerCase()} reserve (${usd(releasedBn * 1e9)} at 2027 prices) onto the market. The world price eases from ${realPrice(good, priceBefore)} to ${realPrice(good, priceAfter)} ${info.unit === 'index' ? '(index)' : info.unit.replace('$', '')}, and the sale brings ${usd(releasedBn * priceBefore * 1e9 * 0.9)} into the treasury. The reserve is now ${usd((reserves - releasedBn) * 1e9)}.`,
  }
}

function validateStockpile(state: WorldState, actorId: string, note: string | null, quantity: number | null): ValidationResult {
  const good = parseGood(note, 'oil')!
  const gi = GOOD_INDEX[good]
  const info = GOOD_INFO[good]
  const actor = state.entities[actorId]
  if (good === 'electricity') return { ok: false, message: 'Electricity cannot be stockpiled -- build power plants or storage instead.' }
  const spend = quantity && quantity > 0 ? quantity : actor.economy.gdpUsd * 0.002
  if (actor.economy.treasuryUsd < spend) return { ok: false, message: `Buying ${usd(spend)} of ${info.label.toLowerCase()} would cost more than the treasury holds (${usd(actor.economy.treasuryUsd)}).` }
  let reserve = 0
  const next = withSim(state, (d) => {
    const m = d.sim!.markets[good]
    const t = d.sim!.nations[actorId].trade
    const bn = spend / 1e9 / m.price
    t.reserves[gi] += bn
    reserve = t.reserves[gi]
    d.entities[actorId].economy.treasuryUsd -= spend
    // Buying for the stockpile adds to world demand.
    m.price = Math.round(m.price * (1 + Math.min(0.1, ((bn * 4) / Math.max(1, m.demand)) * info.k)) * 1000) / 1000
  })
  const months = (state.sim?.nations[actorId]?.trade.cons[gi] ?? 0) > 0 ? (reserve / state.sim!.nations[actorId].trade.cons[gi]) * 12 : 0
  return {
    ok: true,
    state: next,
    message: `${actor.name} has bought ${usd(spend)} of ${info.label.toLowerCase()} for its strategic reserve, which now holds ${usd(reserve * 1e9)} at 2027 prices${months ? ` -- about ${months.toFixed(1)} months of national consumption` : ''}.`,
  }
}
