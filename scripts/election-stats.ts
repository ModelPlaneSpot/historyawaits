/** Share of elections won by the opposition over N years: npx tsx scripts/election-stats.ts [years] */
import { createNewGame } from '../src/simulation/newGame'
import { advanceTurns } from '../src/simulation/engine/turnEngine'
const years = Number(process.argv[2] ?? 10)
let seed = 9
const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
const s = advanceTurns(createNewGame('FRA'), Math.round(years * 121.75), rng)
const el = s.sim!.history.filter((h) => h.category === 'election' && h.turn > 0)
const wins = el.filter((h) => / Wins Election /.test(h.title)).length
console.log(`elections ${el.length}, changes of government ${wins} (${Math.round((wins / Math.max(1, el.length)) * 100)}%)`)
console.log('save', (JSON.stringify(s).length / 1e6).toFixed(2), 'MB; people', Object.keys(s.sim!.people).length)
