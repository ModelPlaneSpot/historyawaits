/** Prints the world market and trade picture at the start (or after N months).
 *   npx tsx scripts/market-report.ts [months=0] */
import { createNewGame } from '../src/simulation/newGame'
import { advanceTurns } from '../src/simulation/engine/turnEngine'
import { GOODS } from '../src/domain/schemas'
import { GOOD_INFO, GOOD_INDEX, realPrice } from '../src/simulation/sim/goods'

const months = Number(process.argv[2] ?? 0)
let seed = 99
const rng = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 2 ** 32
}
let s = createNewGame('USA', 2027)
s.igpt.autopilot = true
if (months) s = advanceTurns(s, months * 10, rng)
const sim = s.sim!
for (const g of GOODS) {
  const m = sim.markets[g]
  const gi = GOOD_INDEX[g]
  const top = Object.entries(sim.nations)
    .map(([id, n]) => ({ id, ex: n.trade.exports[gi], sh: n.trade.shortage[gi] }))
    .sort((a, b) => b.ex - a.ex)
  const shortage = top.reduce((a, x) => a + x.sh, 0)
  console.log(`${g.padEnd(16)} ${realPrice(g, m.price).padStart(8)} ${GOOD_INFO[g].unit.padEnd(8)} idx ${m.price.toFixed(2)} S ${m.supply.toFixed(0).padStart(5)} D ${m.demand.toFixed(0).padStart(5)} short ${shortage.toFixed(1).padStart(6)} top exporters ${top.slice(0, 4).map((x) => `${x.id}:${x.ex.toFixed(0)}`).join(' ')}`)
}
for (const id of ['USA', 'CHN', 'DEU', 'JPN', 'SAU', 'RUS', 'IND', 'ISR', 'NGA', 'BRA', 'KOR', 'TWN', 'UKR']) {
  const n = sim.nations[id]
  const e = s.entities[id]
  console.log(`${id} exports $${(n.trade.exportsUsd / 1e9).toFixed(0)}B imports $${(n.trade.importsUsd / 1e9).toFixed(0)}B bal ${(e.economy.tradeBalanceUsd / 1e9).toFixed(0)} open ${n.trade.openness.toFixed(2)} ex ${n.trade.exportPartners.join(',')} im ${n.trade.importPartners.join(',')} gAdd ${n.bonuses.growthAdd ?? 0} iAdd ${n.bonuses.inflationAdd ?? 0} eShort ${n.bonuses.energyShortage ?? 0} fx $${(n.trade.foreignReservesUsd / 1e9).toFixed(0)}B growth ${e.economy.growthRatePct.toFixed(2)} infl ${e.economy.inflationPct.toFixed(1)}`)
}
