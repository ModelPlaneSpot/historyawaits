/**
 * Long-run report of the finance, society and company systems.
 * Usage: npx tsx scripts/economy-report.ts [years=10] [COUNTRY ...]
 */
import { createNewGame } from '../src/simulation/newGame'
import { advanceTurns } from '../src/simulation/engine/turnEngine'
import { ratingLabel } from '../src/simulation/sim/finance'
import { medianAge } from '../src/simulation/sim/society'
import { soakReport } from '../src/simulation/sim/soak'

const years = Number(process.argv[2] ?? 10)
const ids = process.argv.slice(3).length ? process.argv.slice(3) : ['USA', 'CHN', 'DEU', 'JPN', 'IND', 'NGA', 'SAU', 'ARG', 'TUR', 'ISR', 'ITA', 'EGY']
let seed = 2027
const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
const start = createNewGame(ids[0], 2027)
start.igpt.autopilot = true
let s = start
const t0 = Date.now()
const row = (label: string, st: typeof s) => {
  console.log(`\n${label}`)
  console.log('      GDP$T  nom%  real% infl rate yield rating  debt  bal  unemp fx   reer bank bad  | pop M   tfr  med  net/1000 gini pov  hous crime appr | firms idx')
  for (const id of ids) {
    const e = st.entities[id], n = st.sim!.nations[id], f = n.finance!, o = n.society!
    const c = Object.values(st.sim!.companies ?? {}).filter((x) => x.countryId === id && x.status === 'active').length
    const x = (v: number, d = 1, w = 5) => v.toFixed(d).padStart(w)
    console.log(id, x(e.economy.gdpUsd / 1e12, 2, 7), x(e.economy.growthRatePct), x(f.realGrowthPct), x(e.economy.inflationPct), x(f.policyRatePct), x(f.bondYieldPct), ratingLabel(f.rating).padStart(5), x(e.economy.debtToGdpPct, 0), x(f.balanceAvgPct), x(e.economy.unemploymentRatePct), x(f.fx, 2), x(f.reer, 2), x(f.bankCapitalPct, 1, 4), x(f.badLoansPct, 1, 4), '|', x(e.population.total / 1e6, 1, 7), x(o.tfr, 2, 4), x(medianAge(o)), x(n.demo.migrationRate), x(o.gini), x(o.povertyPct), x(o.housePriceIndex, 2), x(o.crime, 0, 4), x(n.politics.approval, 0, 4), '|', String(c).padStart(3), x(n.stockIndex!.at(-1)!, 0))
  }
}
row('start', s)
for (let y = 1; y <= years; y++) {
  s = advanceTurns(s, 122, rng)
  if (y === 1 || y === years || y % Math.max(1, Math.round(years / 4)) === 0) row(`year ${y}`, s)
}
const count = (re: RegExp) => s.sim!.history.filter((h) => re.test(h.title)).length
console.log('\nevents:', { bankCrises: count(/Banking Crisis/), defaults: count(/Defaults on/), currency: count(/Currency P/), ratings: count(/Credit Rating/), crashes: count(/Stocks Crash/), bankrupt: count(/Goes Bankrupt/), rescues: count(/Rescues/), takeovers: count(/ Buys .* for /) })
const cs = Object.values(s.sim!.companies ?? {})
console.log('companies active/bankrupt/acquired', ['active', 'bankrupt', 'acquired'].map((k) => cs.filter((c) => c.status === k).length).join('/'), 'losing', cs.filter((c) => c.status === 'active' && c.profit < 0).length)
const r = soakReport(start, s)
console.log(r.lines.join('\n'))
console.log(r.problems.length ? 'PROBLEMS\n' + r.problems.join('\n') : 'no problems found')
console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s, save ${(JSON.stringify(s).length / 1e6).toFixed(2)} MB`)
