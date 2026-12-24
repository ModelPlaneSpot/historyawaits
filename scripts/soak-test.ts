/**
 * Long autonomous campaign check (spec part 20): runs the whole world with
 * every country (the player's too) on AI for N years and reports anything
 * implausible -- runaway debt, collapsing economies, NaN statistics,
 * duplicate leaders, contradictory relations, repeated articles, unsaved
 * events -- plus speed and save size.
 *
 *   npx tsx scripts/soak-test.ts [years=10] [player=USA]
 */
import { createNewGame } from '../src/simulation/newGame'
import { advanceTurns } from '../src/simulation/engine/turnEngine'
import { formatGameDate, TICKS_PER_YEAR } from '../src/simulation/gameDate'
import { WorldState } from '../src/domain/schemas'
import { soakReport } from '../src/simulation/sim/soak'

const YEARS = Number(process.argv[2] ?? 10)
const PLAYER = process.argv[3] ?? 'USA'

let seed = 12345
const rng = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 2 ** 32
}

let state = createNewGame(PLAYER, 2027)
state.igpt.autopilot = true
const start0 = state
const t0 = Date.now()
for (let y = 1; y <= YEARS; y++) {
  const t = Date.now()
  state = advanceTurns(state, Math.round(TICKS_PER_YEAR), rng)
  const size = JSON.stringify(state).length
  console.log(`year ${y} -> ${formatGameDate(state.turn)}: ${Date.now() - t} ms, save ${(size / 1e6).toFixed(2)} MB, history ${state.sim?.history.length ?? 0}, news ${state.news.length}`)
}
console.log(`total ${(Date.now() - t0) / 1000}s`)
WorldState.parse(state)
const report = soakReport(start0, state)
for (const line of report.lines) console.log(line)
if (report.problems.length) {
  console.log(`\n${report.problems.length} PROBLEMS:`)
  for (const p of report.problems) console.log('  - ' + p)
  process.exitCode = 1
} else console.log('\nno problems found')
