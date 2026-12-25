import { produce } from 'immer'
import { createNewGame } from '../src/simulation/newGame'
import { buildWorldIndex } from '../src/igpt/context'
import { think } from '../src/igpt/brain'
import { LESSONS } from '../src/igpt/lessons'
import { budgetBalancePct } from '../src/simulation/modules/economy'

// Small, explicit synthetic fiscal scenarios. These measure agreement with
// the stated preferences, not real-world geopolitical accuracy.
const scenarios = [
  { name: 'High unrest and heavy debt', unrest: 75, debt: 150, expected: 'cut_taxes' },
  { name: 'Very high unrest and heavy debt', unrest: 90, debt: 180, expected: 'cut_taxes' },
  { name: 'Low unrest and heavy debt', unrest: 20, debt: 150, expected: 'raise_taxes' },
  { name: 'Moderate unrest and heavy debt', unrest: 52, debt: 150, expected: 'raise_taxes' },
  { name: 'Moderate unrest and very heavy debt', unrest: 54, debt: 190, expected: 'raise_taxes' },
]
const base = createNewGame('USA')
const cases = scenarios.map((s) => {
  const state = produce(base, (d) => {
    const e = d.entities.USA
    e.population.unrest = s.unrest
    e.economy.debtToGdpPct = s.debt
    e.economy.taxRatePct = 30
  })
  if (budgetBalancePct(state.entities.USA) >= -1) throw new Error('Fiscal scenario has no deficit')
  return { ...s, index: buildWorldIndex(state, state.turn) }
})
const lessons = ['fiscal-discipline', 'close-the-deficit', 'taxes-breed-unrest', 'unrest-no-tax-hikes']
  .map((id) => {
    const lesson = LESSONS.find((l) => l.id === id)
    if (!lesson) throw new Error(`Missing lesson ${id}`)
    return lesson
  })
const original = lessons.map((l) => l.delta)
function evaluate() {
  return cases.map((c) => {
    const options = think(c.index, 'USA').filter((d) => d.move === 'raise_taxes' || d.move === 'cut_taxes')
    const actual = options[0]?.move ?? 'none'
    return { name: c.name, expected: c.expected, actual, correct: actual === c.expected }
  })
}
const baseline = evaluate()
const count = (r: ReturnType<typeof evaluate>) => r.filter((v) => v.correct).length
let best = { score: count(baseline), factor: 1, results: baseline }
for (const factor of [0.5, 1.5, 2]) {
  lessons.forEach((l, i) => { l.delta = original[i] * factor })
  const results = evaluate()
  if (count(results) > best.score) best = { score: count(results), factor, results }
}
lessons.forEach((l, i) => { l.delta = original[i] })
console.log('## Weekly IGPT fiscal calibration')
console.log(`\nBaseline: ${count(baseline)}/${cases.length} expected preferences.`)
console.log(`Best candidate: ${best.score}/${cases.length}, lesson multiplier ${best.factor}.`)
console.log('\n| Scenario | Expected | Baseline | Candidate |\n|---|---|---|---|')
baseline.forEach((r, i) => console.log(`| ${r.name} | ${r.expected} | ${r.actual} | ${best.results[i].actual} |`))
console.log('\nCandidate deltas: ' + lessons.map((l, i) => `${l.id}=${(original[i] * best.factor).toFixed(3)}`).join(', '))
console.log('\nThese synthetic cases are a narrow calibration signal. Review on additional scenarios before changing the game. No live settings were changed.')
