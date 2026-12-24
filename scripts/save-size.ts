/** What a save is made of after N years: npx tsx scripts/save-size.ts [years] */
import { createNewGame } from '../src/simulation/newGame'
import { advanceTurns } from '../src/simulation/engine/turnEngine'
const years = Number(process.argv[2] ?? 2)
let seed = 5
const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
const s = advanceTurns(createNewGame('DEU'), Math.round(years * 121.75), rng)
const size = (v: unknown) => JSON.stringify(v ?? null).length / 1e6
const rows: [string, number][] = []
for (const [k, v] of Object.entries(s)) if (k !== 'sim') rows.push([k, size(v)])
for (const [k, v] of Object.entries(s.sim ?? {})) rows.push([`sim.${k}`, size(v)])
const n0 = Object.values(s.sim!.nations)
for (const k of Object.keys(n0[0])) rows.push([`sim.nations.*.${k}`, n0.reduce((a, n) => a + size((n as unknown as Record<string, unknown>)[k]), 0)])
for (const [k, v] of rows.sort((a, b) => b[1] - a[1]).slice(0, 22)) console.log(k.padEnd(30), v.toFixed(2), 'MB')
console.log('total', size(s).toFixed(2), 'MB; news', s.news.length, 'stories', Object.keys(s.storyEvents).length, 'history', s.sim!.history.length)
