/** Objectives and strategic AI moves after N years: npx tsx scripts/strategy-report.ts [years] */
import { createNewGame } from '../src/simulation/newGame'
import { advanceTurns } from '../src/simulation/engine/turnEngine'
import { OBJECTIVE_LABEL } from '../src/simulation/sim/strategy'
const years = Number(process.argv[2] ?? 3)
let seed = 21
const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
const t0 = Date.now()
const s = advanceTurns(createNewGame('DEU'), Math.round(years * 121.75), rng)
console.log(`${years} years in ${((Date.now() - t0) / 1000).toFixed(0)} s`)
for (const id of ['USA', 'CHN', 'JPN', 'IND', 'RUS', 'ISR', 'IRN', 'GRC', 'NGA']) {
  const n = s.sim!.nations[id]
  console.log(`${id}: ` + n.ai.objectives.map((o) => `${OBJECTIVE_LABEL[o.kind]}${o.targetId ? ` (${o.targetId})` : ''} ${o.priority}`).join('; '))
}
const kinds: Record<string, number> = {}
for (const n of Object.values(s.sim!.nations)) for (const k of Object.keys(n.ai.cooldowns)) kinds[k] = (kinds[k] ?? 0) + 1
console.log('countries that made each move at least once:', JSON.stringify(kinds))
const strat = s.news.filter((x) => /Retaliates|Drops Tariffs|Taps Strategic|Builds Up .* Reserves|Replaces Its|Calls Snap/.test(x.headline))
console.log('strategy news in the last', s.news.length, 'items:', strat.length)
for (const x of strat.slice(-8)) console.log('  ', x.headline)
