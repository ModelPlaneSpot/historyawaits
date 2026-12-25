/**
 * Stress test over the campaign types of the design brief: runs whole-world
 * games with the player's country on AI and measures speed, memory, save
 * size, events and plausibility, and that a saved game loads and continues.
 *
 *   npx tsx scripts/stress-test.ts [years=5] [COUNTRY ...]    (default: all ten types)
 */
import { createNewGame } from '../src/simulation/newGame'
import { advanceTurns } from '../src/simulation/engine/turnEngine'
import { ensureSim } from '../src/simulation/sim'
import { WorldState } from '../src/domain/schemas'
import { ratingLabel } from '../src/simulation/sim/finance'
import { soakReport } from '../src/simulation/sim/soak'

const TYPES: Record<string, string> = {
  DEU: 'wealthy industrial', DNK: 'small developed', BGD: 'developing', SAU: 'resource exporter', ITA: 'heavily indebted',
  JPN: 'demographic decline', NGA: 'rapid population growth', LBN: 'weak institutions', USA: 'major military power', KOR: 'import-dependent',
}
const years = Number(process.argv[2] ?? 5)
const ids = process.argv.slice(3).length ? process.argv.slice(3) : Object.keys(TYPES)
let bad = 0
for (const id of ids) {
  let seed = [...id].reduce((a, c) => a * 31 + c.charCodeAt(0), 7)
  const rng = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
  const start = createNewGame(id, 2027)
  start.igpt.autopilot = true
  let s = start
  const times: number[] = []
  const marks: string[] = []
  for (let y = 1; y <= years; y++) {
    const t = performance.now()
    s = advanceTurns(s, 122, rng)
    times.push(performance.now() - t)
    if (years >= 10 && y % (years / 5) === 0) {
      const live = Object.values(s.entities).filter((e) => e.economy.gdpUsd > 0)
      const debts = live.map((e) => e.economy.debtToGdpPct).sort((a, b) => a - b)
      const gdp = live.reduce((a, e) => a + e.economy.gdpUsd, 0)
      const avg = (f: (e: (typeof live)[number]) => number) => (live.reduce((a, e) => a + f(e) * e.economy.gdpUsd, 0) / gdp).toFixed(1)
      marks.push(`  year ${y}: world GDP $${(gdp / 1e12).toFixed(0)}T, people ${(live.reduce((a, e) => a + e.population.total, 0) / 1e9).toFixed(2)}B, inflation ${avg((e) => e.economy.inflationPct)}%, unemployment ${avg((e) => e.economy.unemploymentRatePct)}%, debt median ${debts[debts.length >> 1].toFixed(0)}% / weighted ${avg((e) => e.economy.debtToGdpPct)}%, ${debts.filter((d) => d > 250).length} above 250%, firms ${Object.values(s.sim!.companies!).filter((c) => c.status === 'active').length}, save ${(JSON.stringify(s).length / 1e6).toFixed(1)} MB, ${Math.round(times[y - 1])} ms`)
    }
  }
  const json = JSON.stringify(s)
  const loaded = WorldState.safeParse(JSON.parse(json))
  let resumes = loaded.success
  if (loaded.success) {
    ensureSim(loaded.data)
    resumes = advanceTurns(loaded.data, 5, rng).turn === s.turn + 5
  }
  const r = soakReport(start, s)
  if (!resumes) r.problems.push(`a saved game does not load: ${loaded.error?.issues.slice(0, 3).map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`)
  const e = s.entities[id]
  const f = s.sim!.nations[id].finance!
  const n0 = start.entities[id]
  const ev = (re: RegExp) => s.sim!.history.filter((h) => re.test(h.title)).length
  console.log(`${id} (${TYPES[id] ?? 'custom'}), ${years}y: GDP x${(e.economy.gdpUsd / n0.economy.gdpUsd).toFixed(2)}, people x${(e.population.total / n0.population.total).toFixed(3)}, debt ${n0.economy.debtToGdpPct.toFixed(0)}->${e.economy.debtToGdpPct.toFixed(0)}%, ${ratingLabel(f.rating)}, inflation ${e.economy.inflationPct.toFixed(1)}%, unemployment ${e.economy.unemploymentRatePct.toFixed(1)}%, approval ${Math.round(s.sim!.nations[id].politics.approval)}`)
  console.log(`  ${Math.round(times[0])}->${Math.round(times[times.length - 1])} ms a year, heap ${Math.round(process.memoryUsage().heapUsed / 1e6)} MB, save ${(json.length / 1e6).toFixed(1)} MB, history ${Math.round(s.sim!.history.length / years)}/year; bank crises ${ev(/^Banking Crisis/)}, defaults ${ev(/Defaults on Its/)}, currency crises ${ev(/Currency P/)}, bankruptcies ${ev(/Goes Bankrupt/)}, takeovers ${ev(/ Buys .* for /)}, crashes ${ev(/^Stocks Crash/)}`)
  for (const m of marks) console.log(m)
  for (const p of r.problems) console.log(`  PROBLEM: ${p}`)
  bad += r.problems.length
}
console.log(bad ? `${bad} problems` : 'no problems found')
process.exitCode = bad ? 1 : 0
