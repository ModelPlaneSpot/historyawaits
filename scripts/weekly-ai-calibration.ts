import { produce } from 'immer'
import { createNewGame } from '../src/simulation/newGame'
import { buildWorldIndex } from '../src/igpt/context'
import { think } from '../src/igpt/brain'
import { LESSONS } from '../src/igpt/lessons'
import { budgetBalancePct } from '../src/simulation/modules/economy'
import { readFileSync, writeFileSync } from 'node:fs'

// Small, explicit synthetic fiscal scenarios. These measure agreement with
// the stated preferences, not real-world geopolitical accuracy.
const scenarios = [
  { name: 'High unrest and heavy debt', unrest: 75, debt: 150, expected: 'cut_taxes' },
  { name: 'Very high unrest and heavy debt', unrest: 90, debt: 180, expected: 'cut_taxes' },
  { name: 'Low unrest and heavy debt', unrest: 20, debt: 150, expected: 'raise_taxes' },
  { name: 'Moderate unrest and heavy debt', unrest: 52, debt: 150, expected: 'raise_taxes' },
  { name: 'Moderate unrest and very heavy debt', unrest: 54, debt: 190, expected: 'raise_taxes' },
  { name: 'Rising unrest and heavy debt', unrest: 59, debt: 145, expected: 'cut_taxes' },
  { name: 'Rising unrest and very heavy debt', unrest: 58, debt: 185, expected: 'cut_taxes' },
]
const validationScenarios = [
  { name: 'Unrest crisis', unrest: 82, debt: 135, expected: 'cut_taxes' },
  { name: 'Rising unrest with debt pressure', unrest: 57, debt: 170, expected: 'cut_taxes' },
  { name: 'Stable public with debt pressure', unrest: 35, debt: 165, expected: 'raise_taxes' },
  { name: 'Moderate unrest with debt pressure', unrest: 51, debt: 175, expected: 'raise_taxes' },
]
const base = createNewGame('USA')
const makeCases = (items: typeof scenarios) => items.map((s) => {
  const state = produce(base, (d) => {
    const e = d.entities.USA
    e.population.unrest = s.unrest
    e.economy.debtToGdpPct = s.debt
    e.economy.taxRatePct = 30
  })
  if (budgetBalancePct(state.entities.USA) >= -1) throw new Error('Fiscal scenario has no deficit')
  return { ...s, index: buildWorldIndex(state, state.turn) }
})
const cases = makeCases(scenarios)
const validation = makeCases(validationScenarios)
const lessons = ['fiscal-discipline', 'close-the-deficit', 'taxes-breed-unrest', 'unrest-no-tax-hikes']
  .map((id) => {
    const lesson = LESSONS.find((l) => l.id === id)
    if (!lesson) throw new Error(`Missing lesson ${id}`)
    return lesson
  })
const original = lessons.map((l) => l.delta)
function evaluate(items = cases) {
  return items.map((c) => {
    const options = think(c.index, 'USA').filter((d) => d.move === 'raise_taxes' || d.move === 'cut_taxes')
    const actual = options[0]?.move ?? 'none'
    return { name: c.name, expected: c.expected, actual, correct: actual === c.expected }
  })
}
const baseline = evaluate()
const baselineValidation = evaluate(validation)
const count = (r: ReturnType<typeof evaluate>) => r.filter((v) => v.correct).length
let best = { score: count(baseline), deltas: [...original], results: baseline, validationScore: count(baselineValidation) }
for (let i = 0; i < lessons.length; i++) {
  for (const factor of [0.5, 1.5, 2]) {
    lessons.forEach((l, j) => { l.delta = j === i ? original[j] * factor : original[j] })
    const results = evaluate()
    const validationScore = count(evaluate(validation))
    if (count(results) > count(baseline) && validationScore > count(baselineValidation) &&
        (count(results) > best.score || (count(results) === best.score && validationScore > best.validationScore))) {
      best = { score: count(results), deltas: lessons.map((l) => l.delta), results, validationScore }
    }
  }
}
lessons.forEach((l, i) => { l.delta = original[i] })
console.log('## Weekly IGPT fiscal calibration')
console.log(`\nBaseline: ${count(baseline)}/${cases.length} expected preferences.`)
console.log(`Best candidate: ${best.score}/${cases.length}.`)
console.log(`\nValidation: ${count(baselineValidation)}/${validation.length} baseline, ${best.validationScore}/${validation.length} candidate.`)
console.log('\n| Scenario | Expected | Baseline | Candidate |\n|---|---|---|---|')
baseline.forEach((r, i) => console.log(`| ${r.name} | ${r.expected} | ${r.actual} | ${best.results[i].actual} |`))
console.log('\nCandidate deltas: ' + lessons.map((l, i) => `${l.id}=${best.deltas[i].toFixed(3)}`).join(', '))
const apply = process.argv.includes('--apply')
if (apply && best.score > count(baseline) && best.validationScore > count(baselineValidation)) {
  const path = 'src/igpt/lessons.ts'
  let source = readFileSync(path, 'utf8')
  lessons.forEach((lesson, i) => {
    const marker = `id: '${lesson.id}'`
    const start = source.indexOf(marker)
    if (start < 0 || source.indexOf(marker, start + marker.length) !== -1) throw new Error(`Ambiguous lesson ${lesson.id}`)
    const end = source.indexOf('\n  },', start)
    if (end < 0) throw new Error(`Cannot find end of ${lesson.id}`)
    const block = source.slice(start, end)
    const delta = /\bdelta:\s*(-?\d+(?:\.\d+)?)/g
    if ([...block.matchAll(delta)].length !== 1) throw new Error(`Ambiguous delta for ${lesson.id}`)
    source = source.slice(0, start) + block.replace(delta, `delta: ${Number(best.deltas[i].toFixed(4))}`) + source.slice(end)
  })
  writeFileSync(path, source)
  console.log('\nCandidate applied locally for review. Further tests are required.')
} else {
  console.log('\nNo candidate applied. A change requires a strict improvement on both sets.')
}
console.log('\nSynthetic cases are a narrow calibration signal and do not establish real-world accuracy.')
