/** Research, space and infrastructure after N years: npx tsx scripts/tech-report.ts [years] */
import { createNewGame } from '../src/simulation/newGame'
import { advanceTurns } from '../src/simulation/engine/turnEngine'
import { TECHS, TECH_BY_ID } from '../src/simulation/sim/techTree'
import { knownShares, researchPerMonthB } from '../src/simulation/sim/research'

const years = Number(process.argv[2] ?? 3)
let seed = 5
const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
const start = createNewGame('DEU')
const gdp0 = Object.values(start.entities).reduce((a, e) => a + e.economy.gdpUsd, 0)
const t0 = Date.now()
const s = advanceTurns(start, Math.round(years * 121.75), rng)
const gdp1 = Object.values(s.entities).reduce((a, e) => a + e.economy.gdpUsd, 0)
console.log(`${years} years in ${((Date.now() - t0) / 1000).toFixed(0)} s; world GDP ${((gdp1 / gdp0 - 1) * 100).toFixed(1)}% higher`)
const shares = knownShares(s)
console.log('tech | holders at start -> now | share of world GDP')
for (const t of TECHS) {
  const a = Object.values(start.sim!.nations).filter((n) => n.tech.done.includes(t.id)).length
  const b = Object.values(s.sim!.nations).filter((n) => n.tech.done.includes(t.id)).length
  if (b > a) console.log(`  ${t.id.padEnd(20)} ${a} -> ${b}  ${Math.round((shares[t.id] ?? 0) * 100)}%`)
}
for (const id of ['USA', 'CHN', 'DEU', 'JPN', 'IND', 'ISR', 'KOR', 'BRA', 'NGA']) {
  const n = s.sim!.nations[id]
  const e = s.entities[id]
  const newT = Object.keys(n.tech.doneTurns ?? {})
  console.log(
    `${id}: $${researchPerMonthB(e, n).toFixed(1)}B/mo, now ${n.tech.current ? TECH_BY_ID[n.tech.current.id].name + ' ' + Math.round(n.tech.current.progress) : '-'}; new: ${newT.join(', ') || '-'}; tech ${n.bonuses.techGrowth} infra ${n.bonuses.infraGrowth} eff ${n.bonuses.techEfficiency} | space fund $${((n.space.fundUsd ?? 0) / 1e9).toFixed(1)}B prestige ${n.space.prestige} missions ${n.space.programs.map((p) => p.kind + ':' + p.status[0]).join(' ')}`,
  )
}
const news = s.news.filter((x) => /Succeeds|Fails|World First|Masters/.test(x.headline))
console.log('tech/space news:', news.length)
for (const x of news.slice(-12)) console.log('  ', x.headline)
