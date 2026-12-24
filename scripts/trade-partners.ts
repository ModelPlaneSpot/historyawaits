/** Who a country buys from after N months: npx tsx scripts/trade-partners.ts [months] [id] [tariffOn] [rate] */
import { createNewGame } from '../src/simulation/newGame'
import { advanceMarkets } from '../src/simulation/sim/markets'
const months = Number(process.argv[2] ?? 1)
const id = process.argv[3] ?? 'USA'
const on = process.argv[4]
const rate = Number(process.argv[5] ?? 25)
const s = createNewGame(id)
if (on) s.sim!.nations[id].trade.tariffsOn[on] = rate
for (let i = 0; i < months; i++) advanceMarkets(s, (i + 1) * 10, new Set())
const t = s.sim!.nations[id].trade
console.log(id, 'imports', (t.importsUsd / 1e9).toFixed(0), 'B duties', (t.tariffRevenueUsd / 1e9).toFixed(0), 'B; suppliers', t.importPartners.join(','), '; markets', t.exportPartners.join(','))
